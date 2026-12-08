#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
docker compose version
docker info --format 'Docker {{.ServerVersion}}'
free -h
df -h . "$(docker info --format '{{.DockerRootDir}}')" 2>/dev/null || df -h .
docker ps --format 'table {{.Names}}\t{{.Ports}}'
ss -lntu
if [[ ! -f .env ]]; then
  bind_address="${1:-127.0.0.1}"
  web_port="${2:-8787}"
  if [[ ! "$web_port" =~ ^[0-9]{2,5}$ ]] || (( 10#$web_port < 1024 || 10#$web_port > 65535 )); then
    echo "Ungültiger Web-Port." >&2
    exit 1
  fi
  if ss -H -ltn "sport = :$web_port" | read -r entry; then
    echo "Port $web_port ist bereits belegt." >&2
    exit 1
  fi
  if [[ "$bind_address" != 127.0.0.1 ]] && ! ip -br -4 addr show | awk -v ip="$bind_address" '{ for (i=3;i<=NF;i++) { split($i, a, "/"); if (a[1]==ip) found=1 } } END { exit !found }'; then
    echo "Die Bind-IP muss auf diesem Server konfiguriert sein." >&2
    exit 1
  fi
  db_password="$(openssl rand -hex 32)"
  admin_password="$(openssl rand -hex 24)"
  session_secret="$(openssl rand -hex 32)"
  printf 'DB_PASSWORD=%s\nADMIN_PASSWORD=%s\nSESSION_SECRET=%s\nBIND_ADDRESS=%s\nWEB_PORT=%s\n' \
    "$db_password" "$admin_password" "$session_secret" "$bind_address" "$web_port" > .env
fi
docker compose build web
docker compose run --rm --no-deps model
docker compose up -d --no-build web worker
docker compose ps
printf '%s\n' 'Admin-Konto: admin. Kennwort liegt in .env (ADMIN_PASSWORD).'
awk -F= '/^BIND_ADDRESS=/{ip=$2} /^WEB_PORT=/{port=$2} END{print "Web: http://"ip":"port}' .env
