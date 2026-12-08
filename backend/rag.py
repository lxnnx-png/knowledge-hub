import ipaddress
import json
import math
import re
import socket
from datetime import date
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

from core import COLLECTION, DGX_COLLECTION, DGX_MODEL, VECTOR_SIZES, db, embed, log, qdrant

LOCAL_NETWORKS = tuple(ipaddress.ip_network(network) for network in
                       ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fc00::/7"))


def address_parts(config):
    address = config["address"].strip()
    if not address:
        raise HTTPException(409, "Trage zuerst die lokale DGX-API-Adresse in den Einstellungen ein.")
    try:
        parts = urlsplit(address if "://" in address else "http://" + address)
        port = config["port"] or parts.port
    except ValueError as exc:
        raise HTTPException(400, "Ungültige API-Adresse oder ungültiger Port.") from exc
    if (parts.scheme not in {"http", "https"} or not parts.hostname or parts.username is not None
            or parts.query or parts.fragment or any(char.isspace() for char in address)
            or not re.fullmatch(r"[a-zA-Z0-9._:-]+", parts.hostname)):
        raise HTTPException(400, "Verwende eine lokale HTTP- oder HTTPS-Adresse ohne Zugangsdaten.")
    return parts, port


def local_target(config, suffix, timeout=15):
    parts, port = address_parts(config)
    port = port or (443 if parts.scheme == "https" else 80)
    try:
        resolved = socket.getaddrinfo(parts.hostname, port, type=socket.SOCK_STREAM)
        addresses = list(dict.fromkeys(ipaddress.ip_address(row[4][0]) for row in resolved))
    except (OSError, ValueError) as exc:
        raise HTTPException(502, "Die DGX-Adresse konnte nicht aufgelöst werden.") from exc
    if not addresses or any(not any(address in network for network in LOCAL_NETWORKS) for address in addresses):
        raise HTTPException(400, "Die DGX-API muss eine private LAN- oder Tailscale-Adresse verwenden.")
    ip = addresses[0]
    host = f"[{ip}]" if ip.version == 6 else str(ip)
    original_host = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
    base = parts.path.rstrip("/")
    if config["provider"] == "openai" and not base.endswith("/v1"):
        base += "/v1"
    if config["provider"] == "ollama" and not base.endswith("/api"):
        base += "/api"
    headers = {"Host": f"{original_host}:{port}"}
    if config["api_key"]:
        headers["Authorization"] = "Bearer " + config["api_key"]
    client = httpx.Client(timeout=httpx.Timeout(timeout, connect=5), trust_env=False, headers=headers)
    return client, f"{parts.scheme}://{host}:{port}{base}/{suffix}", {"sni_hostname": parts.hostname}


def list_models(config):
    suffix = "models" if config["provider"] == "openai" else "tags"
    client, url, extensions = local_target(config, suffix)
    with client:
        try:
            response = client.get(url, extensions=extensions)
            response.raise_for_status()
            raw = response.json()
            if config["provider"] == "openai":
                models = [item["id"] for item in raw["data"]]
            else:
                models = [item.get("model") or item["name"] for item in raw["models"]]
            return sorted(set(models))
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            raise HTTPException(502, "Die Modellliste konnte nicht geladen werden. Prüfe Adresse, Port und Zugangsdaten.") from exc


def embedding_connection(config):
    target = {"address": config["embedding_address"], "port": None, "provider": "ollama", "api_key": ""}
    parts, port = address_parts(target)
    if port is None and parts.scheme == "http":
        target["port"] = 11434
    return target


def remote_embeddings(texts, config):
    try:
        client, url, extensions = local_target(embedding_connection(config), "embed", timeout=60)
        with client:
            response = client.post(url, extensions=extensions, json={
                "model": DGX_MODEL, "input": texts, "truncate": False,
            })
            response.raise_for_status()
            vectors = response.json()["embeddings"]
        if len(vectors) != len(texts) or any(
            len(vector) != VECTOR_SIZES[DGX_COLLECTION] or not any(vector)
            or not all(type(value) in (float, int) and math.isfinite(value) for value in vector)
            for vector in vectors
        ):
            raise ValueError("Ungültige Embedding-Antwort")
        return vectors
    except (HTTPException, httpx.HTTPError, ValueError, TypeError, KeyError, OverflowError) as exc:
        raise ValueError("BGE-M3 auf dem DGX ist nicht nutzbar. Prüfe Ollama-Adresse und Modellinstallation.") from exc


CHUNK_FIELDS = """c.id,c.body,c.page,c.position,d.id AS document_id,d.source_id,d.title,d.extension,
                  d.document_date,d.valid_from,d.valid_to,d.outdated,d.category,d.version"""


def add_neighbors(conn, hits):
    if not hits:
        return hits
    nearby = conn.execute(f"""
        SELECT DISTINCT {CHUNK_FIELDS}
        FROM chunks c JOIN documents d ON d.id=c.document_id
        JOIN chunks hit ON hit.document_id=c.document_id AND hit.id=ANY(%s::uuid[])
                         AND c.position BETWEEN hit.position-1 AND hit.position+1
        WHERE c.id<>hit.id AND d.status='ready'
        """, ([hit["id"] for hit in hits],)).fetchall()
    by_position = {(row["document_id"], row["position"]): row for row in nearby}
    seen = {row["id"] for row in hits}
    result = []
    remaining = min(4, len(hits))
    for hit in hits:
        extra = None
        if remaining:
            options = [by_position.get((hit["document_id"], hit["position"] + offset)) for offset in (1, -1)]
            options = [row for row in options if row and row["id"] not in seen]
            extra = max(options, key=lambda row: row["page"] == hit["page"], default=None)
        if extra:
            extra["expired"] = hit["expired"]
            seen.add(extra["id"])
            remaining -= 1
        group = [hit, extra] if extra else [hit]
        result.extend(sorted(group, key=lambda row: row["position"]))
    return result


def fetch_context(question, config, document_ids, categories):
    size = int(config["results"])
    candidates = max(24, size * 5)
    conditions = ["status='ready'", "coalesce(valid_from, '-infinity'::date) <= current_date"]
    params = []
    if document_ids:
        conditions.append("id = ANY(%s::uuid[])")
        params.append(document_ids)
    if categories:
        conditions.append("category = ANY(%s::text[])")
        params.append(categories)
    with db() as conn:
        groups = {}
        for row in conn.execute(
            "SELECT id,embedding_collection FROM documents WHERE " + " AND ".join(conditions), params
        ):
            groups.setdefault(row["embedding_collection"], []).append(row["id"])
        ids = [item for group in groups.values() for item in group]
        if not ids:
            return []
        sem = []
        for collection, group in groups.items():
            if collection == DGX_COLLECTION:
                if not config["embedding_address"]:
                    continue
                try:
                    query = remote_embeddings([question], config)[0]
                except ValueError:
                    log.warning("DGX-Embeddings nicht verfügbar. Verwende Volltexttreffer für BGE-M3-Dokumente.")
                    continue
            else:
                query = embed([question], "query: ")[0]
            sem.extend(qdrant("POST", f"/collections/{collection}/points/query", {
                "query": query, "limit": candidates, "with_payload": False,
                "filter": {"must": [{"key": "document_id", "match": {"any": [str(item) for item in group]}}]},
            })["points"])
        needle = question.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        lexical = conn.execute("""
            WITH search_input AS (SELECT websearch_to_tsquery('simple', %s) AS query, %s::text AS literal)
            SELECT id, ts_rank_cd(search, query, 32) + CASE WHEN body ILIKE literal THEN 1 ELSE 0 END AS score
            FROM chunks CROSS JOIN search_input
            WHERE document_id = ANY(%s::uuid[]) AND (search @@ query OR body ILIKE literal)
            ORDER BY score DESC, id LIMIT %s
            """, (question, "%" + needle + "%", ids, candidates)).fetchall()
        scores = {str(item["id"]): [max(0, min(1, (item["score"] + 1) / 2)), 0] for item in sem}
        peak = max((item["score"] for item in lexical), default=1) or 1
        for item in lexical:
            scores.setdefault(str(item["id"]), [0, 0])[1] = item["score"] / peak
        if not scores:
            return []
        rows = conn.execute(f"""
            SELECT {CHUNK_FIELDS}
            FROM chunks c JOIN documents d ON d.id=c.document_id
            WHERE c.id=ANY(%s::uuid[]) AND d.status='ready'
            """, (list(scores),)).fetchall()
        today = date.today()
        weight = config["recency"] / 100
        for row in rows:
            semantic, exact = scores[str(row["id"])]
            relevance = 0.75 * semantic + 0.25 * exact if lexical else semantic
            reference = row["valid_from"] or row["document_date"]
            freshness = 1 / (1 + max(0, (today - reference).days) / 730) if reference else 0.5
            row["expired"] = bool(row["valid_to"] and row["valid_to"] < today)
            if row["expired"] or row["outdated"]:
                freshness *= 0.15
            row["score"] = (1 - weight) * relevance + weight * freshness
        hits = sorted(rows, key=lambda row: row["score"], reverse=True)[:size]
        return add_neighbors(conn, hits) if config["neighbor_chunks"] else hits


def response_tokens(config, messages):
    openai = config["provider"] == "openai"
    client, url, extensions = local_target(config, "chat/completions" if openai else "chat", timeout=120)
    payload = {"model": config["model"], "messages": messages, "stream": True}
    with client, client.stream("POST", url, extensions=extensions, json=payload) as response:
        response.raise_for_status()
        for line in response.iter_lines():
            if not line:
                continue
            if openai:
                if not line.startswith("data:"):
                    continue
                line = line[5:].strip()
                if line == "[DONE]":
                    break
            item = json.loads(line)
            if item.get("error"):
                raise ValueError("Das Sprachmodell hat einen Fehler gemeldet.")
            if openai:
                choices = item.get("choices") or []
                token = choices[0].get("delta", {}).get("content") if choices else None
            else:
                token = item.get("message", {}).get("content")
            if token:
                yield token
