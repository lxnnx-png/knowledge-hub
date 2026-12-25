import sys
import unittest
from pathlib import Path
from unittest.mock import Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from rag import restore_page_text, correction_references


class SourcePages(unittest.TestCase):
    def test_remove_synthetic_heading_only_when_passage_is_retained(self):
        conn = Mock()
        text = 'Wichtige Daten stehen hier in dieser Zeile.'
        conn.execute.return_value.fetchall.return_value = [dict(id='d',page=3,body=text)]
        row = dict(document_id='d',page=3,extension='pdf',body='Vorige Überschrift\n'+text)
        other = row | dict(body='Anderer Text\nZusätzliche Transkription der Tabellenfelder')
        restore_page_text(conn,[row,other])
        self.assertEqual(row['body'],text)
        self.assertTrue('Zusätzliche' in other['body'])

    def test_annex_only_in_matching_document_family(self):
        conn = Mock()
        conn.execute.return_value.fetchall.side_effect = [
            [dict(title='ISO 1234 Berichtigung',body='Anhang C Werte')],
            [dict(title='ISO 1234',body='Anhang C',valid_from=None,valid_to=None,document_date=None,outdated=False),
             dict(title='ISO 4321',body='Anhang C')]]
        rows = correction_references(conn,[dict(id='x',title='ISO 1234 Berichtigung',document_id='d')],['d','e'])
        self.assertEqual([r['title'] for r in rows],['ISO 1234'])

    def test_notation_guard_is_scoped(self):
        from retrieval_policy import notation_guard
        self.assertIn('Originalseite',notation_guard('Wie lautet die Formel?'))
        self.assertFalse(notation_guard('Wo ist das Prüfprotokoll?'))
