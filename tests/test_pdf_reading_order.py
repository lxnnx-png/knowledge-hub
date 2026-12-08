import shutil
import subprocess
import unittest

import pymupdf

from core import DEFAULTS
from extract import extract, pdf_text


class PdfReadingOrderTest(unittest.TestCase):
    def test_rotated_columns_keep_statements_with_their_column(self):
        with pymupdf.open() as pdf:
            page = pdf.new_page(width=600, height=800)
            page.set_rotation(90)
            for x, y, text in (
                (130, 730, "Left heading"),
                (130, 320, "Right heading"),
                (165, 730, "Left first observation"),
                (165, 320, "Right first observation"),
                (200, 730, "Left second observation"),
                (200, 320, "Right second observation"),
            ):
                page.insert_text((x, y), text, rotate=90)
            result = pdf_text(page)
        self.assertLess(result.index("Left heading"), result.index("Left first observation"))
        self.assertLess(result.index("Left first observation"), result.index("Left second observation"))
        self.assertLess(result.index("Left second observation"), result.index("Right heading"))
        self.assertLess(result.index("Right first observation"), result.index("Right second observation"))

    def test_ruled_table_preserves_row_assignments_without_duplicate_text(self):
        with pymupdf.open() as pdf:
            page = pdf.new_page()
            for y in (70, 95, 120, 145):
                page.draw_line((50, y), (450, y))
            for x in (50, 180, 315, 450):
                page.draw_line((x, 70), (x, 145))
            for text, x, y in (
                ("Component", 60, 85), ("Identifier", 185, 85), ("Maximum", 325, 85),
                ("Alpha", 60, 110), ("123-45-6", 185, 110), ("19 mg/kg", 325, 110),
                ("Beta", 60, 135), ("234-56-7", 185, 135), ("45 mg/kg", 325, 135),
            ):
                page.insert_text((x, y), text)
            result = pdf_text(page)

        self.assertIn("Component | Identifier | Maximum", result)
        self.assertIn("Alpha | 123-45-6 | 19 mg/kg", result)
        self.assertIn("Beta | 234-56-7 | 45 mg/kg", result)
        self.assertEqual(result.count("123-45-6"), 1)


    @unittest.skipUnless(shutil.which("tesseract"), "Tesseract ist nicht installiert.")
    def test_scanned_bilingual_pdf_is_extracted_at_its_page_number(self):
        languages = subprocess.run(
            ["tesseract", "--list-langs"], capture_output=True, text=True, check=True,
        ).stdout.splitlines()
        if not {"deu", "eng"}.issubset(languages):
            self.skipTest("Tesseract-Sprachpakete deu und eng fehlen.")
        with pymupdf.open() as original, pymupdf.open() as scan:
            original_page = original.new_page()
            original_page.insert_text((50, 80), "Deutsch: Die Farbe bleibt stabil.", fontsize=20)
            original_page.insert_text((50, 110), "English: The sample remains stable.", fontsize=20)
            scan.new_page()
            page = scan.new_page()
            image = original_page.get_pixmap(matrix=pymupdf.Matrix(3, 3))
            page.insert_image(page.rect, pixmap=image)
            raw = scan.tobytes()
        sections, _, _ = extract(raw, "scan.pdf", DEFAULTS, lambda progress: None)
        self.assertEqual(len(sections), 1)
        self.assertEqual(sections[0][0], 2)
        self.assertIn("Die Farbe bleibt stabil.", sections[0][1])
        self.assertIn("The sample remains stable.", sections[0][1])


if __name__ == "__main__":
    unittest.main()
