CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS settings (
    id int PRIMARY KEY CHECK (id = 1),
    data jsonb NOT NULL DEFAULT '{}'
);
INSERT INTO settings (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS documents (
    id uuid PRIMARY KEY,
    source_id uuid NOT NULL,
    parent_id uuid REFERENCES documents(id) ON DELETE CASCADE,
    replaces_id uuid REFERENCES documents(id) ON DELETE SET NULL,
    title text NOT NULL,
    extension text NOT NULL,
    filename text NOT NULL,
    source text NOT NULL,
    sha256 text NOT NULL,
    size bigint NOT NULL,
    category text NOT NULL DEFAULT '',
    tags text[] NOT NULL DEFAULT '{}',
    document_date date,
    imported_at timestamptz NOT NULL DEFAULT now(),
    valid_from date,
    valid_to date,
    outdated boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 1,
    email jsonb NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'queued',
    progress integer NOT NULL DEFAULT 0,
    error text,
    attempts integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (status IN ('queued','processing','ready','failed','deleting'))
);
CREATE UNIQUE INDEX IF NOT EXISTS unique_original ON documents(sha256) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS unique_attachment ON documents(parent_id, sha256) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS document_jobs ON documents(status, imported_at);
CREATE INDEX IF NOT EXISTS documents_parent ON documents(parent_id);
CREATE INDEX IF NOT EXISTS documents_source ON documents(source_id);

CREATE TABLE IF NOT EXISTS chunks (
    id uuid PRIMARY KEY,
    document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    position integer NOT NULL,
    page integer,
    body text NOT NULL,
    search tsvector GENERATED ALWAYS AS (to_tsvector('simple', body)) STORED
);
CREATE INDEX IF NOT EXISTS chunks_document ON chunks(document_id, position);
CREATE INDEX IF NOT EXISTS chunks_search ON chunks USING gin(search);
CREATE INDEX IF NOT EXISTS chunks_literal ON chunks USING gin(body gin_trgm_ops);

CREATE TABLE IF NOT EXISTS conversations (
    id uuid PRIMARY KEY,
    title text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS messages (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('user','assistant')),
    content text NOT NULL,
    sources jsonb NOT NULL DEFAULT '[]',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, id);
