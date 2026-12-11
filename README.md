# Knowledge Hub

Knowledge Hub ist eine selbst gehostete Wissensdatenbank für Dokumente und E-Mails. Dateien lassen sich importieren, per Volltext- und Vektorsuche durchsuchen und über einen KI-Chat mit Quellenangaben auswerten. PDFs und Scans werden inklusive OCR verarbeitet. Suche und Dokumentbibliothek funktionieren auch ohne verbundenes Sprachmodell.

<img width="1917" height="961" alt="Knowledge Hub Weboberfläche" src="https://github.com/user-attachments/assets/b7654e51-bc0f-4261-b88c-b3e2a0f8b361" />

## Installation (Linux)

**Voraussetzungen:** Linux, Git, Docker Engine mit Docker Compose v2 sowie Bash, OpenSSL, `ip` und `ss`. Für den ersten Start wird Internetzugang benötigt.

### 1. Voraussetzungen installieren

Auf Ubuntu/Debian:

```bash
sudo apt update
sudo apt install -y git bash openssl iproute2 curl ca-certificates
```

Docker installieren und aktivieren:

```bash
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
sudo systemctl enable --now docker
```

Optional Docker ohne `sudo` nutzen (die Docker-Gruppe vergibt weitreichende Systemrechte):

```bash
sudo usermod -aG docker "$USER"
newgrp docker
```

### 2. Knowledge Hub installieren

```bash
git clone https://github.com/lxnnx-png/knowledge-hub.git
cd knowledge-hub
bash install.sh
```

Das Skript erstellt automatisch eine `.env` mit zufälligen Zugangsdaten, baut das Image, lädt das lokale Embedding-Modell und startet die Container.

**Standardmäßig ist die Weboberfläche nur auf dem Server selbst erreichbar:** `http://127.0.0.1:8787`.

Für den Zugriff aus dem lokalen Netz kann bei der **Erstinstallation** stattdessen eine auf dem Server vorhandene LAN-IP angegeben werden:

```bash
bash install.sh 192.168.1.50 8787
```

Ersetze die IP durch die tatsächliche IP deines Servers. Bei einer bestehenden Installation wird die `.env` nicht überschrieben; dort muss `BIND_ADDRESS` angepasst und der Web-Container neu erstellt werden. Die Weboberfläche sollte nicht ohne geeignete Absicherung ins öffentliche Internet gestellt werden.

### 3. Anmelden

- **Benutzername:** `admin`
- **Passwort anzeigen:**

```bash
sed -n 's/^ADMIN_PASSWORD=//p' .env
```

Um eine nur lokal gebundene Installation von einem anderen Rechner aus aufzurufen, nutze alternativ einen SSH-Tunnel:

```bash
ssh -N -L 8787:127.0.0.1:8787 BENUTZER@DEIN-SERVER
```

Danach `http://127.0.0.1:8787` im lokalen Browser öffnen.

### 4. KI-Modell verbinden (optional)

Unter **Einstellungen → Chatmodell** einen OpenAI-kompatiblen Modellserver oder Ollama auswählen, Serveradresse und ggf. API-Schlüssel eintragen, Modell auswählen und Verbindung testen. Beispiel für einen lokalen OpenAI-kompatiblen Server: `http://192.168.1.50:8000/v1`.

Bei externen Anbietern werden die Chatfrage und relevante Dokumentauszüge an deren API gesendet.

## Aufbau

<img width="1172" height="960" alt="Architektur des Knowledge Hub" src="https://github.com/user-attachments/assets/6da3c5fd-bba8-4677-90f0-9cd7cfd48340" />

| Komponente | Aufgabe |
| --- | --- |
| Weboberfläche / FastAPI | Dokumentbibliothek, Suche, Einstellungen und KI-Chat |
| Import-Worker | Dateiimport, PDF-Verarbeitung, OCR und Indexierung |
| PostgreSQL | Metadaten, Textabschnitte, Einstellungen und Chats |
| Qdrant | Vektordatenbank für semantische Suche |
| E5 Small / optional BGE-M3 | Erzeugt Embeddings für Dokumente und Suchanfragen |
| Externes oder lokales Sprachmodell | Beantwortet Fragen anhand gefundener Quellen |

Der Code liegt in [`backend/`](backend/) und [`frontend/`](frontend/); die optionale DGX-Konfiguration in [`dgx/`](dgx/). Die Daten werden in Docker-Volumes gespeichert.

## Nützliche Befehle

Alle Befehle im Projektordner ausführen.

| Aufgabe | Befehl |
| --- | --- |
| Starten | `docker compose up -d` |
| Stoppen | `docker compose stop` |
| Neustarten | `docker compose restart web worker` |
| Containerstatus | `docker compose ps -a` |
| Logs ansehen | `docker compose logs --tail=80 web worker` |
| Logs live verfolgen | `docker compose logs -f web worker` |
| CPU- und RAM-Auslastung | `docker compose stats --no-stream` |
| Admin-Passwort anzeigen | `sed -n 's/^ADMIN_PASSWORD=//p' .env` |

### Aktualisieren (GitHub)

```bash
git pull --ff-only
docker compose build web
docker compose up -d --no-deps web worker
```

Bei **lokal geändertem Quellcode** ohne `git pull`:

```bash
docker compose build web
docker compose up -d --no-deps --force-recreate web worker
```

**Wichtig:** `docker compose down -v` löscht die Docker-Volumes und damit gespeicherte Daten. Sichere regelmäßig Datenbank, Originaldateien, Qdrant-Daten und `.env`.
