"""Layout analysis for PDF imports. The chat process never loads these models."""

import io
import os
from collections import defaultdict
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path


@dataclass(frozen=True)
class PdfBlock:
    kind: str
    text: str
    rows: tuple[tuple[str, ...], ...] = ()

    def display(self):
        return "\n".join(filter(None, [self.text, *(" | ".join(row) for row in self.rows)]))


@lru_cache(maxsize=1)
def converter(languages, executable, dpi, fast):
    from docling.datamodel.accelerator_options import AcceleratorDevice, AcceleratorOptions
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.backend_options import ThreadedDoclingParseBackendOptions
    from docling.datamodel.pipeline_options import PdfPipelineOptions, TableFormerMode, TesseractCliOcrOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption

    options = PdfPipelineOptions(
        artifacts_path=Path(os.environ["KH_DOCLING_MODELS"]),
        accelerator_options=AcceleratorOptions(device=AcceleratorDevice.CPU, num_threads=2),
        do_ocr=bool(languages),
        ocr_options=TesseractCliOcrOptions(
            lang=list(languages), tesseract_cmd=executable, scale=dpi / 72, replace_broken_text_layer=True,
        ),
        document_timeout=120,
    )
    options.table_structure_options.mode = TableFormerMode.FAST if fast else TableFormerMode.ACCURATE
    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(
        pipeline_options=options,
        backend_options=ThreadedDoclingParseBackendOptions(parser_threads=2),
    )})


def table_rows(data):
    def tidy(value):
        return " ".join(value.split())

    headers = defaultdict(list)
    for cell in data.table_cells:
        if cell.column_header and (label := tidy(cell.text)):
            for col in range(cell.start_col_offset_idx, cell.end_col_offset_idx):
                if label not in headers[col]:
                    headers[col].append(label)
    rows = defaultdict(list)
    for cell in sorted(data.table_cells, key=lambda cell: (cell.start_row_offset_idx, cell.start_col_offset_idx)):
        if cell.column_header or not (value := tidy(cell.text)):
            continue
        columns = range(cell.start_col_offset_idx, cell.end_col_offset_idx)
        labels = list(dict.fromkeys(" / ".join(headers[col]) or f"Spalte {col + 1}" for col in columns))
        field = f"{' / '.join(labels)}: {value}"
        # A vertically merged identifier applies to every row it spans.
        for row in range(cell.start_row_offset_idx, cell.end_row_offset_idx):
            rows[row].append(field)
    return tuple(tuple(fields) for _, fields in sorted(rows.items()))


def analyze(raw, start, end, settings, fast=False):
    from docling.datamodel.base_models import ConversionStatus, DocumentStream
    from docling_core.types.doc import DocItemLabel, TableItem, TextItem

    languages = tuple(settings["ocr_languages"].split("+")) if settings["ocr_enabled"] else ()
    executable = os.environ.get("TESSERACT_EXECUTABLE", "tesseract")
    document_result = converter(languages, executable, settings.get("ocr_dpi", 230), fast).convert(
        DocumentStream(name="document.pdf", stream=io.BytesIO(raw)),
        page_range=(start, end), raises_on_error=False,
    )
    if document_result.status not in {ConversionStatus.SUCCESS, ConversionStatus.PARTIAL_SUCCESS}:
        return {}
    document = document_result.document
    items = [item for item, _ in document.iterate_items() if item.prov]
    pages = defaultdict(list)
    table_captions = {ref.cref for item in items if isinstance(item, TableItem) for ref in item.captions}
    for item in items:
        page = item.prov[0].page_no
        if isinstance(item, TableItem):
            rows = table_rows(item.data)
            if rows:
                pages[page].append(PdfBlock("table", item.caption_text(doc=document).strip(), rows))
            else:
                body = "\n".join(cell.text for cell in item.data.table_cells if cell.text.strip())
                if body:
                    pages[page].append(PdfBlock("text", body))
        elif isinstance(item, TextItem) and item.self_ref not in table_captions and (body := item.text.strip()):
            heading = item.label in {DocItemLabel.TITLE, DocItemLabel.SECTION_HEADER}
            kind = "heading" if heading else "text"
            if all(location.page_no == page for location in item.prov):
                pages[page].append(PdfBlock(kind, body))
                continue
            for location in item.prov:
                first, last = location.charspan
                if part := item.text[first:last].strip():
                    pages[location.page_no].append(PdfBlock(kind, part))
    return pages


def indexed_chunks(sections, pages, size, overlap):
    from core import chunks_for, tokenizer

    tok = tokenizer()
    limit = min(size, 400)
    heading = ""
    position = 0

    def token_count(text):
        return len(tok(text, add_special_tokens=False, verbose=False)["input_ids"])

    def prefix_for(page, title):
        label = next((body for _, _, body in chunks_for([(page, title)], limit // 5, 0)), "")
        return label + "\n" if label else ""

    def contextualize(blocks, page):
        nonlocal heading
        paragraphs = []
        pending_heading = False

        def prose():
            if paragraphs:
                prefix = prefix_for(page, heading)
                budget = limit - token_count(prefix) - 4
                for _, _, body in chunks_for([(page, "\n\n".join(paragraphs))], budget, min(overlap, 40)):
                    yield prefix + body

        for block in blocks:
            if block.kind == "text":
                paragraphs.append(block.text)
                pending_heading = False
                continue
            yield from prose()
            paragraphs.clear()
            if block.kind == "heading":
                if pending_heading:
                    yield from (body for _, _, body in chunks_for([(page, heading)], limit, 0))
                heading = block.text
                pending_heading = True
                continue
            pending_heading = False
            title = "\n".join(filter(None, (heading, block.text)))
            prefix = prefix_for(page, title)
            group = []
            for row in block.rows:
                line = " | ".join(row)
                if group and token_count(prefix + "\n".join([*group, line])) > limit:
                    yield prefix + "\n".join(group)
                    group.clear()
                if token_count(prefix + line) <= limit:
                    group.append(line)
                else:
                    # Preserve whole rows in the normal case and split only oversized rows.
                    budget = limit - token_count(prefix) - 4
                    for _, _, part in chunks_for([(page, "\n".join(row))], budget, 0):
                        yield prefix + part
            if group:
                yield prefix + "\n".join(group)
        yield from prose()
        if pending_heading:
            yield from (body for _, _, body in chunks_for([(page, heading)], limit, 0))

    for page, section in sections:
        if page in pages:
            pieces = contextualize(pages[page], page)
        else:
            pieces = (body for _, _, body in chunks_for([(page, section)], size, overlap))
        for body in pieces:
            position += 1
            yield page, position, body
