"""Add reviewable family links without changing source IDs or validity metadata."""
import re
from core import db
from retrieval_policy import reference_keys

def main():
 with db() as conn:
  docs=conn.execute('SELECT id,title,replaces_id FROM documents').fetchall()
  count=0
  for a in docs:
   for b in docs:
    if a['id']==b['id']: continue
    shared=reference_keys(a['title']) & reference_keys(b['title'])
    explicit=a['replaces_id']==b['id']
    if not shared and not explicit:continue
    kind='supersedes' if explicit else ('correction' if re.search(r'bericht|corrig|amend|korrekt',a['title'],re.I) else 'edition')
    conn.execute('''INSERT INTO document_relations(document_id,related_id,relation,verified,reason)
       VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING''',
       (a['id'],b['id'],kind,explicit,'existing replaces_id' if explicit else 'Title identifier match; edition applicability requires review'))
    count+=1
  print({'relation_candidates':count})
if __name__=='__main__':main()
