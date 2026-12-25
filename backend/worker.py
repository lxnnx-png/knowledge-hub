import logging
import time
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from psycopg.types.json import Jsonb

from core import (COLLECTION, DGX_COLLECTION, DGX_MODEL, FILES, chunks_for, db, embed, ensure_collection, initialize, log, qdrant,
                  remove_vectors, saved_bytes, settings, technical_error, tokenizer)
from extract import extract, validate
from pdf_layout import indexed_chunks
from rag import remote_embeddings


def process(conn, job):
    doc_id = job["id"]
    config = settings(conn)

    def progress(value):
        conn.execute("UPDATE documents SET progress=%s,updated_at=now() WHERE id=%s", (value, doc_id))

    raw = (FILES / str(doc_id)).read_bytes()
    sections, detected, attachments = extract(raw, job["filename"], config, progress,
                                              pasted_email=job["source"] == "E-Mail-Text")
    progress(46)
    pages = detected.pop("pdf_blocks", None)
    if pages:
        chunks = list(indexed_chunks(sections, pages, config["chunk_size"], config["overlap"]))
    else:
        chunks = list(chunks_for(sections, config["chunk_size"], config["overlap"]))
    if not chunks:
        raise ValueError("Der extrahierte Inhalt enthält keine indexierbaren Textabschnitte.")
    if len(chunks) > 16000:
        raise ValueError("Das Dokument erzeugt mehr als 16.000 Textabschnitte.")

    remote = config["embedding_model"] == DGX_MODEL
    collection = DGX_COLLECTION if remote else COLLECTION
    if remote:
        ensure_collection(collection)
    remove_vectors(doc_id)
    rows = []
    batch_size = 24 if remote else 12
    for start in range(0, len(chunks), batch_size):
        batch = chunks[start:start + batch_size]
        bodies = [body for _, _, body in batch]
        vectors = remote_embeddings(bodies, config) if remote else embed(bodies, "passage: ")
        points = []
        for (page, position, body), vector in zip(batch, vectors, strict=True):
            point_id = uuid5(NAMESPACE_URL, f"knowledge-hub:{doc_id}:{position}")
            points.append({"id": str(point_id), "vector": vector, "payload": {
                "document_id": str(doc_id), "source_id": str(job["source_id"]),
                "position": position, "page": page,
            }})
            rows.append((point_id, doc_id, position, page, body))
        qdrant("PUT", f"/collections/{collection}/points?wait=true", {"points": points})
        progress(50 + 47 * min(start + len(batch), len(chunks)) // len(chunks))

    email = job["email"] | detected.get("email", {})
    if detected.get("extraction_telemetry"):
        email["extraction_telemetry"] = detected["extraction_telemetry"]
    notes = []
    depth = conn.execute("""
        WITH RECURSIVE ancestors AS (
          SELECT id,parent_id FROM documents WHERE id=%s
          UNION ALL SELECT d.id,d.parent_id FROM documents d JOIN ancestors a ON a.parent_id=d.id
        ) SELECT count(*) AS depth FROM ancestors
        """, (doc_id,)).fetchone()["depth"]
    with conn.transaction():
        from pdf_evidence import write_pages
        write_pages(conn, job, detected.get("pdf_evidence", {}))
        conn.execute("DELETE FROM chunks WHERE document_id=%s", (doc_id,))
        with conn.cursor() as cursor:
            cursor.executemany("INSERT INTO chunks(id,document_id,position,page,body) VALUES (%s,%s,%s,%s,%s)", rows)
        for name, content in attachments[:40]:
            try:
                if depth >= 3 or content is None:
                    raise ValueError("Anhangsformat oder Verschachtelung nicht unterstützt.")
                validate(content, name)
                child = saved_bytes(conn, content, name, {
                    "category": job["category"], "tags": job["tags"], "valid_from": job["valid_from"],
                    "valid_to": job["valid_to"], "document_date": job["document_date"] or detected.get("document_date"),
                }, parent=job, source="E-Mail-Anhang")
                if not child["duplicate"]:
                    conn.execute("UPDATE documents SET version=%s,outdated=%s WHERE id=%s",
                                 (job["version"], job["outdated"], child["id"]))
            except ValueError as exc:
                notes.append(f"{name}: {exc}")
        if len(attachments) > 40:
            notes.append("Nur die ersten 40 Anhänge werden verarbeitet.")
        if notes:
            email["attachment_notes"] = notes
        title = job["title"]
        if title == Path(job["filename"]).stem and email.get("subject"):
            title = email["subject"][:220]
        conn.execute("""UPDATE documents SET title=%s,document_date=coalesce(document_date,%s),email=%s,sections=%s,
                        embedding_collection=%s,status='ready', progress=100,error=NULL,updated_at=now() WHERE id=%s""",
                     (title, detected.get("document_date"), Jsonb(email), Jsonb(sections), collection, doc_id))
        if job["replaces_id"]:
            conn.execute("UPDATE documents SET outdated=true WHERE source_id=%s AND version < %s",
                         (job["source_id"], job["version"]))


def delete(conn, job):
    children = conn.execute("""
        WITH RECURSIVE subtree AS (
          SELECT id,parent_id FROM documents WHERE id=%s
          UNION ALL SELECT d.id,d.parent_id FROM documents d JOIN subtree s ON d.parent_id=s.id
        ) SELECT id FROM subtree
        """, (job["id"],)).fetchall()
    for child in children:
        remove_vectors(child["id"])
    for child in children:
        (FILES / str(child["id"])).unlink(missing_ok=True)
    conn.execute("DELETE FROM documents WHERE id=%s", (job["id"],))


def work():
    initialize()
    with db(autocommit=True) as conn:
        if not conn.execute("SELECT pg_try_advisory_lock(20260202) AS acquired").fetchone()["acquired"]:
            raise RuntimeError("Es läuft bereits ein Import-Worker.")
        conn.execute("UPDATE documents SET status='queued',progress=0 WHERE status='processing'")
        tokenizer()
        log.info("Import-Worker bereit.")
        while True:
            job = conn.execute("""SELECT * FROM documents WHERE status='queued'
                OR (status='deleting' AND attempts < 5 AND (error IS NULL OR updated_at < now() - interval '20 seconds'))
                ORDER BY (status='deleting') DESC, imported_at LIMIT 1""").fetchone()
            if not job:
                time.sleep(2)
                continue
            deleting = job["status"] == "deleting"
            claimed = conn.execute("""UPDATE documents SET status=%s,progress=4,error=NULL,attempts=attempts+1,
                                      updated_at=now() WHERE id=%s AND status=%s RETURNING *""",
                                   ("deleting" if deleting else "processing", job["id"], job["status"])).fetchone()
            if not claimed:
                continue
            try:
                if deleting:
                    delete(conn, claimed)
                else:
                    process(conn, claimed)
            except Exception as exc:
                log.exception("Worker-Auftrag fehlgeschlagen: %s (%s)", job["id"], type(exc).__name__)
                if not deleting:
                    try:
                        remove_vectors(job["id"])
                    except Exception:
                        log.warning("Vektorbereinigung wird bei Neuindexierung wiederholt: %s", job["id"])
                conn.execute("UPDATE documents SET status=%s,error=%s,updated_at=now() WHERE id=%s",
                             ("deleting" if deleting else "failed", technical_error(exc), job["id"]))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    try:
        work()
    except KeyboardInterrupt:
        log.info("Import-Worker beendet.")
