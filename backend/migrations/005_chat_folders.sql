CREATE TABLE chat_folders (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX chat_folders_unique_name ON chat_folders (lower(name));

ALTER TABLE conversations ADD COLUMN folder_id uuid REFERENCES chat_folders(id) ON DELETE SET NULL;
CREATE INDEX conversations_folder ON conversations(folder_id);
