import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from datetime import date

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
import rag
from retrieval_policy import (budget_context, checked_citations, distinct_pages,
    matching_titles, missing_scope, needs_clarification, search_profile)


class SearchModes(unittest.TestCase):
    def test_profile_is_per_request(self):
        base = {'search_mode':'hybrid', 'results':6}
        with patch.dict(os.environ, {'KH_GAP_SEARCH':'1', 'KH_VERIFY_ANSWER':'1'}):
            fast = search_profile(base, 'fast')
            deep = search_profile(base, 'deep')
        self.assertFalse(fast['answer_verification'] or fast['gap_search'])
        self.assertTrue(deep['answer_verification'] and deep['gap_search'])
        self.assertLess(fast['context_chars'], deep['context_chars'])
        self.assertEqual(base, {'search_mode':'hybrid', 'results':6})

    def test_server_overrides(self):
        with patch.dict(os.environ, {'KH_GAP_SEARCH':'0','KH_VERIFY_ANSWER':'0'}):
            deep = search_profile({}, 'deep')
            self.assertFalse(deep['answer_verification'] or deep['gap_search'])

    def test_history_and_scope(self):
        q = 'Vergleiche die Versionen.'
        self.assertTrue(missing_scope(q, [], False))
        self.assertIsNone(missing_scope(q, [], True))
        self.assertIsNone(missing_scope(q, [{'role':'user'}], False))
        self.assertTrue(needs_clarification('Und davor?', [{}], False))
        self.assertIsNone(missing_scope('Welche Einheiten hat die Tabelle für Ethanol?', [], False))

    def test_document_names(self):
        docs = [dict(id=1,title='DIN-EN 8991-1'),dict(id=2,title='DIN-EN 8991-11'),
                dict(id=3,title='Prüfplan')]
        self.assertEqual(matching_titles('DIN EN 8991-1:2000 und „Prüfplan.pdf“',docs),[1,3])

    def test_distinct_pages_and_unpaged_records(self):
        hits = [dict(document_id=doc,page=page,position=n) for n,(doc,page) in
                enumerate([(1,2),(1,2),(2,2),(3,None),(3,None)])]
        self.assertEqual(distinct_pages(hits,4),[hits[i] for i in [0,2,3,4]])

    def test_oversize_page(self):
        rows = [dict(id=1,body='long paragraph',_match='match')]
        chosen,_ = budget_context(rows,6)
        self.assertEqual(chosen[0]['body'],'match')
        self.assertEqual(chosen[0]['selection_reason'],'oversize_parent_match_only')

    def test_numeric_citation_boundaries(self):
        trace = {}
        value = ''.join(checked_citations(iter(['Wert [','1','][','99','] und [2].']),2,trace))
        self.assertEqual(value, 'Wert [1][Beleg fehlt] und [2].')
        self.assertEqual(trace['invalid_citations'],[99])
        self.assertEqual(trace['cited_sources'],[1,2])

    def test_numeric_math_indices_are_not_citations(self):
        trace = {}
        text = r"Quelle [1]. $$\sqrt[99]{x}$$ und $x[96]$ und \(v[97]\). `x[98]` Falsch [95]."
        result = ''.join(checked_citations(iter(text), 1, trace))
        self.assertEqual(result, text.replace('[95]', '[Beleg fehlt]'))
        self.assertEqual(trace['cited_sources'], [1])
        self.assertEqual(trace['invalid_citations'], [95])

    def test_followup_only_restores_known_conversation_references(self):
        source = {'document_id': 'a', 'page': 2, 'position': 10, 'title': 'Formelquelle',
                  'number': 1, 'text': 'Earlier text is not a current excerpt.'}
        history = [{'role': 'user', 'content': 'Nenne die Formel.'},
                   {'role': 'assistant', 'content': 'Belegt in [1].', 'sources': [source]}]
        def completion(*args):
            yield '{"query":"Formelquelle, Nenner","references":[42,true,1,1]}'
        with patch('rag.response_tokens', side_effect=completion) as model:
            query, question, refs = rag.clarify_question('Und der Nenner?', history, {})
        self.assertEqual((query, question, refs),
                         ('Formelquelle, Nenner', None, [{'document_id': 'a', 'page': 2, 'position': 10}]))
        self.assertNotIn(source['text'], model.call_args.args[1][-1]['content'])

    def test_embedding_cache_only(self):
        rag.local_query_vector.cache_clear()
        with patch('rag.embed', return_value=[[1,2]]) as encoder:
            for _ in range(2):
                self.assertEqual(rag.local_query_vector('test'),[1,2])
            self.assertEqual(encoder.call_count,1)
        rag.local_query_vector.cache_clear()

    def test_hybrid_fallback(self):
        trace = {}
        with patch('rag.local_query_vector',side_effect=OSError()), patch.dict(os.environ, {'KH_VECTOR_FALLBACK':'1'}):
            args=({rag.COLLECTION:['abc']},'question',{},None)
            self.assertEqual(rag.vector_candidates(*args,'hybrid',20,trace),([],{}))
            self.assertEqual(trace['fallbacks'][0]['fallback'],'fulltext')
            with self.assertRaises(rag.HTTPException):
                rag.vector_candidates(*args,'vector',20,{})

    def test_classification_is_separately_citable(self):
        from unittest.mock import Mock
        conn = Mock()
        hits = [dict(document_id='d',page=4,position=10,id='x',body='Klasse A | Klasse B',expired=False)]
        previous = dict(document_id='d',page=3,position=8,id='y',body='Klasse A: Fest | Klasse B: Flüssig')
        conn.execute.return_value.fetchall.return_value = [previous,*hits]
        rows = rag.expand_parents(conn, hits, {}, 'Vergleiche die Klassen')
        self.assertEqual([r['page'] for r in rows],[4,3])
        self.assertNotIn('Fest',rows[0]['body'])

    def test_missing_gap_response(self):
        with patch('rag.response_tokens', return_value=iter(['[]'])):
            self.assertIsNone(rag.evidence_gap('x',[dict(body='y')],{}))

    def test_change_scope_distinct_from_historical_explanation(self):
        from retrieval_policy import evidence_instructions
        self.assertIn('Änderungsumfang', evidence_instructions('Was erläutert die Berichtigung?'))
        formula = evidence_instructions('Korrigierte Formel?')
        self.assertIn('ohne Variablenkürzel', formula)
        self.assertIn('Änderungsumfang', formula)
        self.assertFalse(evidence_instructions('Welche Ausgabe gilt?'))
