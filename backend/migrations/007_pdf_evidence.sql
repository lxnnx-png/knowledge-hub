CREATE TABLE IF NOT EXISTS pdf_evidence (
    document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    sha256 text NOT NULL,
    page integer NOT NULL CHECK (page > 0),
    kind text NOT NULL CHECK (kind IN ('formula','chart','layout')),
    body text NOT NULL,
    search tsvector GENERATED ALWAYS AS (to_tsvector('simple',body)) STORED,
    PRIMARY KEY (document_id,page,kind)
);
CREATE INDEX IF NOT EXISTS pdf_evidence_search ON pdf_evidence USING gin(search);
