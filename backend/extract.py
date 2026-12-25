import csv
import io
import os
import re
import subprocess
import warnings
import zipfile
from datetime import datetime
from itertools import groupby
from email import policy
from email.parser import BytesParser
from email.utils import parsedate_to_datetime
from pathlib import PurePath

from bs4 import BeautifulSoup
from charset_normalizer import from_bytes
from PIL import Image, ImageOps

from core import EXTENSIONS, MAX_FILE, log

MAX_PAGES = 400
MAX_CHARS = 4_000_000
IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "tif", "tiff"}
Image.MAX_IMAGE_PIXELS = 24_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)


def extension(filename):
    return PurePath(filename).suffix.lower().lstrip(".")


def validate(raw, filename):
    ext = extension(filename)
    if ext not in EXTENSIONS:
        raise ValueError(f"Nicht unterstützter Dateityp: {ext or 'unbekannt'}.")
    if not raw or len(raw) > MAX_FILE:
        raise ValueError("Die Datei ist leer oder größer als 32 MB.")
    signatures = {
        "png": (b"\x89PNG\r\n\x1a\n",), "jpg": (b"\xff\xd8\xff",),
        "jpeg": (b"\xff\xd8\xff",), "tiff": (b"II*\x00", b"MM\x00*"),
        "tif": (b"II*\x00", b"MM\x00*"), "msg": (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",),
    }
    if (ext in signatures and not raw.startswith(signatures[ext])) or (ext == "pdf" and b"%PDF-" not in raw[:1024]):
        raise ValueError("Der Dateiinhalt passt nicht zum Dateityp.")
    if ext in {"docx", "xlsx"}:
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                entries = archive.infolist()
                expected = "word/document.xml" if ext == "docx" else "xl/workbook.xml"
                if (len(entries) > 4000 or sum(entry.file_size for entry in entries) > 100 * 1024 * 1024
                        or expected not in archive.namelist()):
                    raise ValueError("Das Office-Dokument ist ungültig oder entpackt zu groß.")
        except zipfile.BadZipFile as exc:
            raise ValueError("Ungültiges Office-Dokument.") from exc
    return ext


def decode(raw):
    for encoding in ("utf-8-sig", "utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8"):
        try:
            return raw.decode(encoding)
        except UnicodeError:
            pass
    match = from_bytes(raw).best()
    return str(match) if match else raw.decode("cp1252", errors="replace")


def clean(text):
    text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]*\n[ \t]*", "\n", re.sub(r"[\t ]+", " ", text))
    return re.sub(r"\n{3,}", "\n\n", text).strip()


# List markers and table rows carry structure even within a PDF text block.
LIST_ITEM = re.compile(r"^(?:[•◦▪‣–-]|\d+[.)]|[a-zA-Z]\))\s+")


def unwrap_paragraph(text):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return ""
    parts = [lines[0]]
    for previous, line in zip(lines, lines[1:]):
        if LIST_ITEM.match(line) or " | " in previous or " | " in line:
            parts.extend(("\n", line))
        elif previous.endswith("\u00ad"):
            parts[-1] = parts[-1][:-1]
            parts.append(line)
        elif re.search(r"[^\W\d_]{2,}[-‐]$", previous) and re.match(r"[a-zäöüß]{2}", line):
            # Keep explicit multi-part compounds such as E-Mail-Adresse intact.
            if not re.search(r"[-‐]", previous.split()[-1][:-1]):
                parts[-1] = parts[-1][:-1]
            parts.append(line)
        else:
            parts.extend((" ", line))
    return "".join(parts).replace("\u00ad", "")


def layout_text(text):
    return clean("\n\n".join(unwrap_paragraph(block) for block in re.split(r"\n[ \t]*\n|\f", text)))


def ordered_blocks(blocks):
    if len(blocks) < 2:
        return blocks
    blocks = sorted(blocks, key=lambda block: (block[1], block[0]))
    # A gutter must separate real text on both sides at comparable heights.
    # Limit candidates to the largest gaps between text start positions.
    starts = sorted({round(block[0]) for block in blocks})
    gaps = sorted(zip(starts, starts[1:]), key=lambda pair: pair[1] - pair[0], reverse=True)
    best = None
    for start, cut in gaps[:12]:
        if cut - start < 35:
            break
        left = [block for block in blocks if block[2] <= cut - 8]
        right = [block for block in blocks if block[0] >= cut - 1]
        if not left or not right:
            continue
        overlap = min(max(b[3] for b in left), max(b[3] for b in right)) - max(
            min(b[1] for b in left), min(b[1] for b in right))
        if overlap < 8:
            continue
        spanning = [block for block in blocks if block[2] > cut - 8 and block[0] < cut - 1]
        score = overlap * min(len(left), len(right)) / (1 + len(spanning))
        if best is None or score > best[0]:
            best = score, left, right, spanning
    if best is None:
        return blocks
    _, left, right, spanning = best
    result = []
    top = float("-inf")
    for divider in [*spanning, (0, float("inf"), 0, 0, "")]:
        for column in (left, right):
            result.extend(ordered_blocks([b for b in column if top <= b[1] < divider[1]]))
        if divider[4]:
            result.append(divider)
        top = divider[1]
    return result


def ruled_tables(page, format_table=None):
    drawings = page.get_drawings()
    if sum(item[0] in {"l", "re"} for drawing in drawings for item in drawing["items"]) < 3:
        return []
    tables = []
    try:
        for table in page.find_tables(strategy="lines_strict", paths=drawings).tables:
            cells = [[" ".join((cell or "").split()) for cell in row] for row in table.extract()]
            if table.col_count < 2 or sum(sum(bool(cell) for cell in row) >= 2 for row in cells) < 2:
                continue
            body = (format_table(cells) if format_table else
                    "\n".join(" | ".join(row) for row in cells if any(row)))
            tables.append((*table.bbox, body))
    except (RuntimeError, ValueError):
        # Keep the original text flow when a PDF grid cannot be interpreted.
        return []
    return tables


def pdf_text_blocks(page, tables=None):
    import pymupdf
    blocks = []
    raw_blocks = page.get_text("dict", flags=pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES)["blocks"]
    directions = {}
    for block in raw_blocks:
        for line in block["lines"]:
            direction = line["dir"]
            directions[direction] = directions.get(direction, 0) + sum(len(span["text"]) for span in line["spans"])
    dx, dy = max(directions, key=directions.get, default=(1, 0))
    # PyMuPDF returns unrotated coordinates, including on landscape slides.
    # Measure boxes along the dominant writing direction before finding columns.
    rotation = pymupdf.Matrix(dx, -dy, dy, dx, 0, 0)
    if tables is None:
        tables = ruled_tables(page) if page.rotation == 0 and (dx, dy) == (1, 0) else []
    table_boxes = [pymupdf.Rect(table[:4]) for table in tables]
    for block in raw_blocks:
        lines = []
        previous = None
        for line in block["lines"]:
            text = "".join(span["text"] for span in line["spans"]).strip()
            if not text:
                continue
            if text.startswith("\x02"):
                text = "• " + text[1:].lstrip()
            box = pymupdf.Rect(line["bbox"]) * rotation
            x0, y0, x1, y1 = box
            if any((box & table_box).get_area() > box.get_area() / 2 for table_box in table_boxes):
                continue
            if previous is not None:
                px0, py0, px1, py1 = previous
                gap = max(x0 - px1, px0 - x1)
                if (gap > 16 or y0 < py0 - 4
                        or y0 - py1 > max(4, (py1 - py0) * 0.55)):
                    blocks.append(text_block(lines))
                    lines = []
            lines.append((x0, y0, x1, y1, text))
            previous = box
        if lines:
            blocks.append(text_block(lines))
    return ordered_blocks(blocks + tables)


def pdf_text(page):
    return layout_text("\n\n".join(block[4] for block in pdf_text_blocks(page)))


def text_block(lines, separator="\n"):
    return (min(line[0] for line in lines), min(line[1] for line in lines),
            max(line[2] for line in lines), max(line[3] for line in lines),
            separator.join(line[4] for line in lines))


def html_text(text):
    soup = BeautifulSoup(text, "html.parser")
    for item in soup(["script", "style", "noscript", "iframe", "template", "svg", "object"]):
        item.decompose()
    return soup.get_text("\n", strip=True)


def ocr(png, settings, dpi=None):
    dpi = dpi or settings["ocr_dpi"]
    try:
        job = subprocess.run(
            [os.environ.get("TESSERACT_EXECUTABLE", "tesseract"), "stdin", "stdout",
             "-l", settings["ocr_languages"], "--psm", "3", "--dpi", str(dpi), "tsv"],
            input=png, capture_output=True, timeout=90, check=True,
        )
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError("OCR") from exc
    except subprocess.CalledProcessError as exc:
        raise ValueError(f"Tesseract fehlgeschlagen. Prüfe die installierten Sprachdaten ({settings['ocr_languages']}).") from exc
    rows = csv.DictReader(io.StringIO(job.stdout.decode("utf-8", errors="replace")),
                          delimiter="\t", quoting=csv.QUOTE_NONE)
    paragraphs = {}
    scale = 72 / dpi
    for row in rows:
        if row["level"] != "5" or not row["text"]:
            continue
        x, y, width, height = (int(row[key]) * scale for key in ("left", "top", "width", "height"))
        key = tuple(row[name] for name in ("page_num", "block_num", "par_num"))
        lines = paragraphs.setdefault(key, {})
        lines.setdefault(row["line_num"], []).append((x, y, x + width, y + height, row["text"]))
    blocks = [text_block([text_block(words, separator=" ") for words in lines.values()])
              for lines in paragraphs.values()]
    return "\n\n".join(block[4] for block in ordered_blocks(blocks))


def legacy_pdf_page(page, settings):
    import pymupdf

    body = pdf_text(page)
    visible = re.sub(r"\s", "", body)
    letters = sum(char.isalnum() for char in visible)
    broken = visible.count("\ufffd") > len(visible) * 0.15
    if settings["ocr_enabled"] and (letters < 200 or broken):
        images = page.get_image_info()
        mostly_image = any(
            (pymupdf.Rect(image["bbox"]) & page.rect).get_area() >= 0.5 * page.rect.get_area()
            for image in images
        )
        needs_ocr = broken or letters < 8 or (images and letters < 45) or mostly_image
        if needs_ocr and (images or visible or page.get_drawings()):
            scale = min(settings["ocr_dpi"] / 72, 3500 / max(page.rect.width, page.rect.height, 1))
            image = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
            recognized = layout_text(ocr(image.tobytes("png"), settings, max(1, round(scale * 72))))
            if recognized and (sum(char.isalnum() for char in recognized) > letters or broken):
                body = recognized
    return clean(body)


def aligned_tail(blocks):
    rows = []
    for block in sorted(blocks, key=lambda item: (item[1], item[0])):
        if rows:
            previous = rows[-1]
            if ("\n" not in previous[4] and "\n" not in block[4] and abs(previous[3] - block[3]) <= 4
                    and (previous[2] <= block[0] or block[2] <= previous[0])):
                rows[-1] = text_block(sorted((previous, block), key=lambda item: item[0]), separator=" ")
                continue
        rows.append(block)
    return rows


def native_layout(page):
    """Keep good native text and require repeated alignment for inferred table grids."""
    from pdf_layout import PdfBlock

    def format_table(cells):
        headings = [value for value in cells[0] if value]
        has_header = len(headings) >= 2 and all(
            any(char.isalpha() for char in value) and not any(char.isdigit() for char in value) for value in headings
        )
        names, body = (cells[0], cells[1:]) if has_header else ([""] * len(cells[0]), cells)
        rows = [tuple(f"{name or f'Spalte {col}'}: {value}"
                      for col, (name, value) in enumerate(zip(names, row, strict=True), 1) if value) for row in body]
        return PdfBlock("table", "", tuple(row for row in rows if row))

    if page.rotation:
        return None
    words = page.get_text("words")
    if not words or any("\ufffd" in word[4] for word in words):
        return None
    tables = ruled_tables(page, format_table)
    if not tables:
        try:
            for table in page.find_tables(strategy="text", min_words_vertical=4, min_words_horizontal=2).tables:
                if table.col_count < 3 or table.header.external:
                    continue
                cells = []
                for row in table.rows:
                    values = []
                    for box in row.cells:
                        matched = [word for word in words if box
                                   and box[0] <= (word[0] + word[2]) / 2 <= box[2]
                                   and box[1] <= (word[1] + word[3]) / 2 <= box[3]]
                        values.append(" ".join(word[4] for word in sorted(matched, key=lambda word: (word[1], word[0]))))
                    if any(values):
                        cells.append(values)
                if len(cells) < 4 or any(not name or len(name.split()) > 6 for name in cells[0]):
                    continue
                if sum(sum(any(char.isdigit() for char in cell) for cell in row) >= 2
                       for row in cells[1:]) < 0.75 * (len(cells) - 1):
                    continue
                tables.append((*table.bbox, format_table(cells)))
        except (RuntimeError, ValueError):
            return None
    if tables:
        return [item if isinstance(item, PdfBlock) else PdfBlock("text", layout_text(item))
                for *_, item in pdf_text_blocks(page, tables)]

    if page.get_drawings() or page.get_image_info() or page.first_widget:
        return None
    blocks = pdf_text_blocks(page, [])
    if len(blocks) <= 1 or max(block[0] for block in blocks) - min(block[0] for block in blocks) <= 14:
        return [PdfBlock("text", layout_text(block[4])) for block in blocks]

    # Regular columns can be recovered without reordering pairs of paragraphs across the gutter.
    prose = [block for block in blocks if len(block[4].strip()) >= 24]
    starts = sorted({round(block[0]) for block in prose})
    for boundary in starts[1:]:
        left = [block for block in prose if block[2] <= boundary - 20]
        right = [block for block in prose if block[0] >= boundary - 1]
        if len(left) < 2 or len(right) < 2:
            continue
        bottom = min(max(block[3] for block in side) for side in (left, right))
        if max(min(block[1] for block in side) for side in (left, right)) < bottom:
            columns = [block for block in blocks if block[1] < bottom]
            tail = aligned_tail([block for block in blocks if block[1] >= bottom])
            return [PdfBlock("text", layout_text(block[4])) for block in columns + tail]
    return None


def pdf_sections(raw, settings, progress):
    import pymupdf

    from pdf_layout import analyze

    mode = os.environ.get("KH_PDF_PARSER", "legacy")
    use_layout = mode in {"docling", "docling-fast"}
    structured = {}
    metadata = {}
    with pymupdf.open(stream=raw, filetype="pdf") as pdf:
        if pdf.needs_pass:
            raise ValueError("Das PDF ist passwortgeschützt.")
        if len(pdf) > MAX_PAGES:
            raise ValueError("Das PDF umfasst mehr als 400 Seiten.")
        date = pdf.metadata.get("creationDate", "")
        sections = []
        characters = 0
        for start in range(1, len(pdf) + 1, 8):
            end = min(start + 7, len(pdf))
            blocks = {}
            if use_layout:
                layout_pages = []
                scale = settings.get("ocr_dpi", 230) / 72 if settings["ocr_enabled"] else 1
                for number in range(start, end + 1):
                    page = pdf[number - 1]
                    if items := native_layout(page):
                        blocks[number] = items
                    elif scale * max(page.rect.width, page.rect.height) <= 3500:
                        layout_pages.append(number)
                for _, group in groupby(enumerate(layout_pages), key=lambda pair: pair[1] - pair[0]):
                    pages = [number for _, number in group]
                    try:
                        blocks.update(analyze(raw, pages[0], pages[-1], settings, fast=mode == "docling-fast"))
                    except (ImportError, OSError, RuntimeError, TypeError, ValueError, KeyError) as exc:
                        log.warning("PDF-Layoutanalyse fehlgeschlagen, Seiten %s–%s (%s).",
                                    pages[0], pages[-1], type(exc).__name__)
            for number in range(start, end + 1):
                items = blocks.get(number, [])
                body = "\n\n".join(filter(None, (item.display() for item in items)))
                if body:
                    structured[number] = items
                else:
                    body = legacy_pdf_page(pdf[number - 1], settings)
                    if body and use_layout:
                        log.info("PDF-Seite %s mit PyMuPDF/Tesseract gelesen.", number)
                from visual_extract import enrich_page
                from pdf_evidence import read_page
                page = pdf[number - 1]
                paths = page.get_drawings()
                evidence = read_page(page, body, paths)
                if evidence:
                    metadata.setdefault("pdf_evidence", {})[number] = evidence
                    # Give image-only pages a real page anchor for scoped retrieval.
                    if not body.strip():
                        body = "\n".join(evidence.values())
                visual, telemetry = enrich_page(page, body, paths)
                telemetry["geometry"] = list(evidence)
                metadata.setdefault('extraction_telemetry', []).append(telemetry)
                if visual:
                    body += '\n\n' + visual
                    from pdf_layout import PdfBlock
                    structured[number] = list(items) + [PdfBlock('text', visual)] if items else [PdfBlock('text', body)]
                characters += len(body)
                if characters > MAX_CHARS:
                    raise ValueError("Das Dokument enthält mehr als vier Millionen Zeichen.")
                sections.append((number, body))
                progress(8 + 36 * number // max(1, len(pdf)))
    if structured:
        metadata["pdf_blocks"] = structured
    if date.startswith("D:"):
        try:
            metadata["document_date"] = datetime.strptime(date[2:10], "%Y%m%d").date()
        except ValueError:
            pass
    return sections, metadata, []


def image_sections(raw, settings, progress):
    if not settings["ocr_enabled"]:
        raise ValueError("Für Bilder muss OCR in den Einstellungen aktiviert sein.")
    with Image.open(io.BytesIO(raw)) as image:
        if image.n_frames > 50:
            raise ValueError("Ein Bild darf höchstens 50 Seiten enthalten.")
        sections = []
        for number in range(image.n_frames):
            image.seek(number)
            frame = ImageOps.exif_transpose(image).convert("RGB")
            frame.thumbnail((3500, 3500))
            data = io.BytesIO()
            frame.save(data, format="PNG")
            sections.append((number + 1, layout_text(ocr(data.getvalue(), settings))))
            progress(8 + 36 * (number + 1) // image.n_frames)
    return sections, {}, []


def email_result(subject, sender, to, cc, date, body, attachments):
    names = [name for name, _ in attachments]
    metadata = {"subject": subject, "sender": sender, "to": to, "cc": cc,
                "date": date.isoformat() if date else "", "attachments": names}
    headers = [f"Betreff: {subject}", f"Von: {sender}", f"An: {to}"]
    if cc:
        headers.append(f"Cc: {cc}")
    if date:
        headers.append(f"Datum: {date.isoformat()}")
    info = {"email": metadata}
    if date:
        info["document_date"] = date.date()
    return [(None, clean("\n".join(headers) + "\n\n" + body))], info, attachments


def eml_sections(raw, pasted=False):
    if pasted:
        text = decode(raw).lstrip("\r\n")
        parts = re.split(r"\r?\n\r?\n", text, maxsplit=1)
        headers = parts[0]
        body = parts[1] if len(parts) == 2 else ""
        names = {"von": "From", "an": "To", "betreff": "Subject", "gesendet": "Date",
                 "gesendet am": "Date", "datum": "Date"}
        headers = re.sub(r"^(von|an|betreff|gesendet(?: am)?|datum):",
                         lambda match: names[match[1].lower()] + ":", headers, flags=re.IGNORECASE | re.MULTILINE)
        if not re.search(r"^content-type:", headers, flags=re.IGNORECASE | re.MULTILINE):
            headers += "\nContent-Type: text/plain; charset=utf-8"
        raw = (headers + "\n\n" + body).encode()
    message = BytesParser(policy=policy.default).parsebytes(raw)
    if not any(message.get(key) for key in ("From", "To", "Subject", "Date", "Content-Type")):
        raise ValueError("Die E-Mail enthält keine erkennbaren Kopfzeilen. Wähle bei freiem Inhalt „Text“.")
    body_part = message.get_body(preferencelist=("plain", "html"))
    body = body_part.get_content() if body_part else ""
    if body_part and body_part.get_content_type() == "text/html":
        body = html_text(body)
    attachments = []
    for item in message.walk():
        if item is body_part or not (item.get_filename() or item.is_attachment()):
            continue
        raw_attachment = item.get_payload(decode=True)
        if item.get_content_type() == "message/rfc822" and isinstance(item.get_payload(), list):
            raw_attachment = item.get_payload()[0].as_bytes()
        attachments.append((item.get_filename() or ("Nachricht.eml" if item.get_content_type() == "message/rfc822"
                                                     else "Unbenannter Anhang"), raw_attachment))
    try:
        date = parsedate_to_datetime(str(message.get("Date", "")))
    except (ValueError, TypeError):
        date = None
        if pasted and (local_date := re.search(r"\d{1,2}\.\d{1,2}\.\d{4}(?:\s+\d{1,2}:\d{2})?",
                                               str(message.get("Date", "")))):
            value = local_date[0]
            try:
                date = datetime.strptime(value, "%d.%m.%Y %H:%M" if ":" in value else "%d.%m.%Y")
            except ValueError:
                pass
    return email_result(str(message.get("Subject", "")), str(message.get("From", "")), str(message.get("To", "")),
                        str(message.get("Cc", "")), date, body, attachments)


def msg_sections(raw):
    import extract_msg
    with extract_msg.openMsg(raw) as message:
        body = message.body or html_text(decode(message.htmlBody or b""))
        attachments = []
        for attachment in message.attachments:
            name = attachment.longFilename or attachment.shortFilename or "Unbenannter Anhang"
            content = attachment.data
            if not isinstance(content, bytes):
                content = None
            attachments.append((name, content))
        return email_result(message.subject or "", message.sender or "", message.to or "", message.cc or "",
                            message.date, body, attachments)


def office_sections(raw, ext):
    if ext == "docx":
        from docx import Document
        doc = Document(io.BytesIO(raw))
        sections = [(None, "\n\n".join(paragraph.text for paragraph in doc.paragraphs))]
        sections.extend((None, "\n".join(" | ".join(cell.text for cell in row.cells) for row in table.rows))
                        for table in doc.tables)
        date = doc.core_properties.created
        return sections, {"document_date": date.date()} if date else {}, []

    from openpyxl import load_workbook
    workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True, keep_links=False)
    try:
        sections = []
        characters = 0
        for sheet in workbook.worksheets:
            lines = [sheet.title]
            if (sheet.max_column or 0) > 500 or (sheet.max_row or 0) > 100_000:
                raise ValueError("Ein Tabellenblatt überschreitet das Zeilen- oder Spaltenlimit.")
            for row in sheet.iter_rows(values_only=True):
                if not any(cell is not None for cell in row):
                    continue
                line = " | ".join("" if cell is None else str(cell) for cell in row)
                characters += len(line) + 1
                if characters > MAX_CHARS:
                    raise ValueError("Das Tabellenblatt enthält zu viel Text.")
                lines.append(line)
            sections.append((None, "\n".join(lines)))
        date = workbook.properties.created
        return sections, {"document_date": date.date()} if date else {}, []
    finally:
        workbook.close()


def extract(raw, filename, settings, progress, pasted_email=False):
    ext = validate(raw, filename)
    if ext == "pdf":
        result = pdf_sections(raw, settings, progress)
    elif ext in IMAGE_EXTENSIONS:
        result = image_sections(raw, settings, progress)
    elif ext == "msg":
        result = msg_sections(raw)
    elif ext == "eml":
        result = eml_sections(raw, pasted_email)
    elif ext in {"docx", "xlsx"}:
        result = office_sections(raw, ext)
    else:
        body = decode(raw)
        if ext in {"html", "htm"}:
            body = html_text(body)
        if ext == "csv":
            try:
                dialect = csv.Sniffer().sniff(body[:8192], delimiters=",;\t|")
                body = "\n".join(" | ".join(row) for row in csv.reader(io.StringIO(body), dialect))
            except csv.Error:
                pass
        result = [(None, body)], {}, []
    sections, metadata, attachments = result
    if sum(len(body) for _, body in sections) > MAX_CHARS:
        raise ValueError("Das Dokument enthält mehr als vier Millionen Zeichen.")
    sections = [(page, text) for page, body in sections if (text := clean(body))]
    if not sections:
        raise ValueError("Kein Text gefunden. Prüfe bei Scans und Bildern die OCR-Einstellungen.")
    return sections, metadata, attachments
