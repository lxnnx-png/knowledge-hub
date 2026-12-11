import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pymupdf

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from extract import aligned_tail, extract, native_layout
from pdf_layout import PdfBlock, indexed_chunks, table_rows


class WordTokenizer:
    def __call__(self, value, **options):
        import re

        offsets = [match.span() for match in re.finditer(r"\S+", value)]
        return {"offset_mapping": offsets, "input_ids": range(len(offsets))}


class PdfLayoutTest(unittest.TestCase):
    def test_field_and_value_stay_on_the_same_line_below_columns(self):
        boxes = [
            (180, 90, 225, 105, "PR-801"),
            (50, 93, 125, 105, "Protokollnummer"),
            (50, 121, 190, 132, "Probelauf dauert 14 Minuten."),
        ]
        self.assertEqual([box[4] for box in aligned_tail(boxes)], [
            "Protokollnummer PR-801", "Probelauf dauert 14 Minuten.",
        ])

    def test_native_borderless_table_preserves_full_rightmost_cell(self):
        with pymupdf.open() as pdf:
            page = pdf.new_page()
            page.insert_text((60, 55), "Prüfprotokoll", fontsize=18)
            for idx, row in enumerate([
                ("Gerät", "Druck", "Prüffrist"),
                ("VX-110", "11 bar", "18 Monate"),
                ("VX-111", "12 bar", "9 Monate"),
                ("VX-112", "13 bar", "6 Monate"),
                ("VX-113", "14 bar", "12 Monate"),
            ]):
                for x, value in reversed(tuple(zip((60, 210, 390), row, strict=True))):
                    page.insert_text((x, 95 + idx * 29), value, fontsize=11)
            blocks = native_layout(page)
        table = next(block for block in blocks if block.kind == "table")
        self.assertIn(("Gerät: VX-110", "Druck: 11 bar", "Prüffrist: 18 Monate"), table.rows)

    def test_cells_resolve_to_headers_and_merged_row_keys(self):
        def cell(r0, r1, c0, c1, text, header=False):
            return SimpleNamespace(
                start_row_offset_idx=r0, end_row_offset_idx=r1,
                start_col_offset_idx=c0, end_col_offset_idx=c1,
                text=text, column_header=header,
            )

        table = SimpleNamespace(table_cells=[
            cell(0, 1, 0, 1, "Gerät", True),
            cell(0, 1, 1, 3, "Betrieb", True),
            cell(1, 2, 1, 2, "Druck", True),
            cell(1, 2, 2, 3, "Temperatur", True),
            cell(2, 4, 0, 1, "AX-31"),
            cell(2, 3, 1, 2, "90 bar"),
            cell(3, 4, 2, 3, "60 °C"),
        ])
        self.assertEqual(table_rows(table), (
            ("Gerät: AX-31", "Betrieb / Druck: 90 bar"),
            ("Gerät: AX-31", "Betrieb / Temperatur: 60 °C"),
        ))

    def test_falls_back_per_page_and_keeps_citations(self):
        with pymupdf.open() as pdf:
            for value in ("Erste Seite", "Unveränderte zweite Seite"):
                pdf.new_page().insert_text((50, 50), value)
            raw = pdf.tobytes()
        with patch.dict(os.environ, {"KH_PDF_PARSER": "docling"}), patch("extract.native_layout", return_value=None), patch(
            "pdf_layout.analyze", return_value={1: [PdfBlock("text", "Geordnete erste Seite")]},
        ):
            sections, metadata, _ = extract(raw, "beispiel.pdf", {"ocr_enabled": False}, lambda _: None)
        self.assertEqual(sections, [(1, "Geordnete erste Seite"), (2, "Unveränderte zweite Seite")])
        self.assertEqual(list(metadata["pdf_blocks"]), [1])

    def test_section_titles_and_row_context_survive_chunking(self):
        rows = tuple((f"Kennung: AX-{index}", "Grenzwert: 12 bar") for index in range(25))
        structure = {3: [
            PdfBlock("heading", "Inbetriebnahme"),
            PdfBlock("text", "Ventil vor dem Einschalten öffnen."),
            PdfBlock("table", "Grenzwerte", rows),
        ]}
        with patch("core.tokenizer", return_value=WordTokenizer()):
            chunks = list(indexed_chunks([(3, "Vorschau")], structure, 100, 25))
        self.assertGreaterEqual(len(chunks), 3)
        self.assertIn("Inbetriebnahme\nVentil", chunks[0][2])
        table_chunks = chunks[1:]
        self.assertTrue(all(page == 3 and body.startswith("Inbetriebnahme\nGrenzwerte\n")
                            and len(body.split()) <= 100 for page, _, body in table_chunks))
        self.assertEqual(sum(body.count("Grenzwert: 12 bar") for _, _, body in table_chunks), len(rows))


if __name__ == "__main__":
    unittest.main()
