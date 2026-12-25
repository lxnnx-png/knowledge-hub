import sys,unittest
from pathlib import Path
from datetime import date
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from retrieval_policy import preserve_query,recency_weight,apply_recency,budget_context,matching_titles

class PolicyTest(unittest.TestCase):
 def test_rewrite_keeps_different_standard_and_filename(self):
  original='Vergleiche ISO 9876-2:2020 und "Prüfplan.pdf" Ausgabe 2021'
  rewritten=preserve_query(original,'Prüfanforderungen vergleichen')
  self.assertIn('ISO 9876-2:2020',rewritten)
  self.assertIn('Prüfplan.pdf',rewritten)
  self.assertIn('2021',rewritten)
 def test_historical_recency(self):
  self.assertEqual(recency_weight('Welche Werte in Ausgabe 1998?',90)[0],0)
  self.assertGreater(recency_weight('Welche Werte gelten aktuell?',90)[0],recency_weight('Wie wird gemessen?',90)[0])
 def test_expired_flag_independent_from_weight(self):
  row=dict(valid_from=None,document_date=date(1998,1,1),valid_to=date(2000,1,1),outdated=False)
  apply_recency(row,.8,0,date(2026,1,1)); self.assertTrue(row['expired']);self.assertEqual(row['score'],.8)
 def test_budget_deduplicates_and_preserves_whole_chunks(self):
  a=dict(id='a',body='abc'); b=dict(id='b',body='def')
  selected,rejected=budget_context([a,a,b],4)
  self.assertEqual(selected,[a]);self.assertEqual(rejected[0]['reason'],'context_budget')
 def test_title_matching_ignores_spacing_but_respects_part(self):
  docs=[dict(id=1,title='DIN EN9876-2.pdf'),dict(id=2,title='DIN EN 9876-20.pdf')]
  self.assertEqual(matching_titles('DIN EN 9876-2',docs),[1])
if __name__=='__main__':unittest.main()

class RetrievalExtensionsTest(unittest.TestCase):
 def test_table_continuation_does_not_join_unrelated_tables(self):
  from rag import table_continuation
  a=dict(page=2,body='Prüfung: A | Druck [bar]: 2 | Zeit [s]: 9')
  self.assertTrue(table_continuation(a,dict(page=3,body='Prüfung: B | Druck [bar]: 3 | Zeit [s]: 8')))
  self.assertFalse(table_continuation(a,dict(page=3,body='Produkt: B | Preis: 3 | Menge: 8')))
 def test_optional_query_failure_preserves_original(self):
  from rag import retrieval_queries
  from unittest.mock import patch
  with patch('rag.response_tokens',return_value=iter(['invalid JSON'])):
   self.assertEqual(retrieval_queries('Prüfvorschrift',{'multi_query':True}),['Prüfvorschrift'])
 def test_query_plan_is_bounded_and_preserves_edition(self):
  from rag import retrieval_queries
  from unittest.mock import patch
  with patch('rag.response_tokens',return_value=iter(['{"queries":["Druck","Zeit","Zusatz"]}'])):
   values=retrieval_queries('ISO 9876:2020 Vergleich',{'multi_query':True})
  self.assertEqual(len(values),3)
  self.assertTrue(all('ISO 9876:2020' in q for q in values))
 def test_visual_fallback_exposes_missing_local_model(self):
  import os
  from unittest.mock import patch,Mock
  from visual_extract import enrich_page
  page=Mock(number=0);page.get_text.return_value='Titel';page.get_drawings.return_value=[{}];page.get_image_info.return_value=[]
  with patch.dict(os.environ,{},clear=True): text,meta=enrich_page(page,'Titel')
  self.assertEqual(text,'');self.assertEqual(meta['visual_status'],'model_not_configured')

class VisionAdapterTest(unittest.TestCase):
 def test_local_adapter_keeps_formula_and_marks_unverified(self):
  import os,pymupdf
  from unittest.mock import patch,MagicMock
  from visual_extract import enrich_page
  client=MagicMock();client.__enter__.return_value=client
  client.post.return_value.json.return_value={'choices':[{'message':{'content':r'$c = m / V$; m: Masse; V: Volumen'}}]}
  with pymupdf.open() as pdf:
   page=pdf.new_page();page.draw_line((20,20),(70,20))
   with patch.dict(os.environ,{'KH_VISION_ADDRESS':'http://192.168.10.20:8000','KH_VISION_MODEL':'local-vision'}),patch('rag.api_target',return_value=(client,'http://fixture/v1/chat/completions',{})):
    text,meta=enrich_page(page,'Titel')
   self.assertIn('m / V',text)
   self.assertEqual(meta['visual_status'],'transcribed_unverified')
   payload=client.post.call_args.kwargs['json']
   self.assertTrue(payload['messages'][1]['content'][0]['image_url']['url'].startswith('data:image/png;base64,'))

class ParentMaterializationTest(unittest.TestCase):
 def test_small_fragments_form_one_complete_page_source(self):
  from rag import expand_parents
  from unittest.mock import Mock
  rows=[dict(id=str(n),document_id='d',page=2,position=n,body=text,expired=False)
        for n,text in [(6,'Berichtigung'),(7,'Folgende Korrekturen'),(8,'Die Gleichung wird ersetzt'),(9,'Variablen und Hinweise')]]
  conn=Mock();conn.execute.return_value.fetchall.return_value=rows
  trace={};parents=expand_parents(conn,[rows[1]],trace)
  self.assertEqual(len(parents),1)
  self.assertIn('Die Gleichung wird ersetzt',parents[0]['body'])
  self.assertIn('Variablen und Hinweise',parents[0]['body'])
  self.assertEqual(len(trace['neighbors'][0]['children']),4)

class GroundedAnswerTest(unittest.TestCase):
 def test_draft_is_replaced_by_checked_answer(self):
  from rag import verified_response_tokens
  outputs=iter(['Unbelegte Zahl 99 Prozent.', 'Die Entscheidungsregel ist nicht belegt [1].'])
  def provider(config,messages): return iter([next(outputs)])
  trace={}
  result=''.join(verified_response_tokens({'answer_verification':True},[], 'Prüfentscheidung?', [{'number':1,'text':'Ein Entscheidungsmaßstab ist hier nicht angegeben.'}],trace,provider))
  self.assertNotIn('99',result)
  self.assertIn('nicht belegt',result)
  self.assertEqual(trace['verification_status'],'completed')
 def test_verifier_failure_marks_draft_as_unchecked(self):
  from rag import verified_response_tokens
  import httpx
  count=0
  def provider(config,messages):
   nonlocal count
   count+=1
   if count==2:raise httpx.ConnectError('fixture')
   return iter(['Entwurf'])
  trace={}
  result=''.join(verified_response_tokens({'answer_verification':True},[],'Frage',[],trace,provider))
  self.assertIn('ungeprüft',result)
  self.assertTrue(result.endswith('Entwurf'))
  self.assertIn('failed_',trace['verification_status'])
 def test_disabled_verification_preserves_stream(self):
  from rag import verified_response_tokens
  calls=[]
  def provider(config,messages):calls.append(messages);return iter(['A','B'])
  self.assertEqual(list(verified_response_tokens({'answer_verification':False},[],'Frage',[],{},provider)),['A','B'])
  self.assertEqual(len(calls),1)
