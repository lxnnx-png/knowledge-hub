CREATE TABLE IF NOT EXISTS document_relations (
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  related_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  relation text NOT NULL CHECK (relation IN ('correction','edition','supersedes','related')),
  verified boolean NOT NULL DEFAULT false,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(document_id,related_id,relation),
  CHECK(document_id<>related_id)
);
