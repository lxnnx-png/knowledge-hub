import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import pymupdf as fitz

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from pdf_evidence import expression, read_page, scale
from extract import pdf_sections
from rag import attach_geometry


def equation():
    pdf = fitz.open()
    p = pdf.new_page(width=320,height=230)
    p.insert_text((23,38),'Measured quantity and concentration',fontsize=12)
    p.insert_text((34,103),'q',fontsize=12)
    p.insert_text((48,103),'=',fontsize=12)
    p.draw_line((58,100),(102,100))
    p.insert_text((62,96),'B',fontsize=12)
    p.insert_text((70,99),'T',fontsize=7)
    p.insert_text((75,113),'n',fontsize=12)
    return pdf


def graph(second=False, nonlinear=False):
    pdf=fitz.open()
    p=pdf.new_page(width=350,height=260)
    for i in range(3):
        p.insert_text((60+i*110-5,206),str(10+i*10),fontsize=10)
        value = str(10*i if i!=1 or not nonlinear else 13)
        p.insert_text((47-len(value)*5.56,184-70*i),value,fontsize=10)
        p.draw_line((55,180-70*i),(65,180-70*i))
        if second:
            p.insert_text((287,184-70*i),str(i+1),fontsize=10)
    p.insert_text((75,30),'Signal',fontsize=10)
    p.insert_text((175,230),'Zeit / s',fontsize=10)
    p.draw_polyline([(60,169),(115,113),(170,75),(225,105),(280,126)],color=(0,0,1))
    return pdf


class EvidenceTest(unittest.TestCase):
    def test_fraction_indices(self):
        with equation() as doc:
            self.assertIn('q = (B_T) / (n)',read_page(doc[0],'')['formula'])

    def test_import_metadata(self):
        with equation() as doc,patch.dict(os.environ,{'KH_PDF_PARSER':'legacy','KH_VISION_MODEL':''}):
            _,detected,_=pdf_sections(doc.tobytes(),{'ocr_enabled':False},lambda _:None)
            self.assertIn('q = (B_T) / (n)',detected['pdf_evidence'][1]['formula'])

    def test_no_equals_no_fraction(self):
        with fitz.open() as pdf:
            p=pdf.new_page()
            p.insert_text((120,98),'A')
            p.insert_text((120,111),'B')
            p.draw_line((90,100),(150,100))
            self.assertNotIn('formula',read_page(p,''))

    def test_reject_unknown_glyph(self):
        self.assertIsNone(expression([(2,3,10,'A'),(12,3,10,'�')],10))

    def test_axis_fit(self):
        self.assertIsNone(scale([(10,0),(20,1),(90,10)]))
        self.assertIsNone(scale([(10,0),(20,5)]))
        self.assertEqual(scale([(10,0),(50,1),(90,2)])(70),1.5)

    def test_chart(self):
        with graph() as doc:
            body=read_page(doc[0],'')['chart']
            self.assertIn('Zeit / s (10 bis 30)',body)
            self.assertIn('20 → 15',body)
            self.assertIn('blau',body)
            self.assertIn('Näherungen',body)
            self.assertNotIn('Beschriftungspfeil',body)

    def test_two_axes(self):
        with graph(second=True) as doc:
            self.assertNotIn('chart',read_page(doc[0],''))

    def test_nonlinear(self):
        with graph(nonlinear=True) as doc:
            self.assertNotIn('chart',read_page(doc[0],''))

    def test_no_page_leak_or_duplicate(self):
        from unittest.mock import Mock
        conn = Mock()
        conn.execute.return_value.fetchall.return_value = [
            dict(document_id='a',page=4,kind='chart',body='Peak at 400 nm')]
        rows = [dict(document_id=k,page=n,extension='pdf',body='Title') for k,n in [('a',4),('b',4),('a',5)]]
        attach_geometry(conn,rows)
        attach_geometry(conn,rows)
        self.assertEqual(rows[0]['body'].count('Peak'),1)
        self.assertEqual([r['body'] for r in rows[1:]],['Title','Title'])

    def test_inline_power(self):
        with fitz.open() as pdf:
            page=pdf.new_page()
            page.insert_text((60,100),'y = x',fontsize=12)
            page.insert_text((88,96),'2',fontsize=8)
            self.assertIn('y = x^2',read_page(page,'')['formula'])

    def test_comparison(self):
        with graph() as doc:
            p=doc[0]
            p.draw_polyline([(60,170),(170,159),(280,153)],color=(1,0,0))
            self.assertIn('rot liegt unter blau',read_page(p,'')['chart'])

    def test_ocr_duplicate(self):
        from rag import reconcile_legend
        legend='Variablen aus der zugehörigen Legende:\nX_b: Masse der zweiten Probe in g'
        self.assertEqual(reconcile_legend('Xa Masse der zweiten Probe in g.',legend),'X_b Masse der zweiten Probe in g')
        unchanged='Xa Masse der dritten Probe in g.'
        self.assertEqual(reconcile_legend(unchanged,legend),unchanged)

    def test_explicit_and_unlabelled_axes(self):
        from retrieval_policy import visual_instructions
        almost = {'text':'PDF-Geometrie. Einheit der y-Achse nicht ausgewiesen.'}
        percent = {'text':'PDF-Geometrie. Volumen-% Luft'}
        self.assertIn('Skalenteile',visual_instructions([almost]))
        self.assertNotIn('Skalenteile',visual_instructions([percent,almost]))
