# Knowledge Hub

Knowledge Hub ist eine selbst gehostete Wissensdatenbank für Dokumente und E-Mails. Dateien lassen sich importieren, per Volltext- und Vektorsuche durchsuchen und über einen KI-Chat mit Quellenangaben auswerten. PDFs und Scans werden inklusive OCR verarbeitet. Suche und Dokumentbibliothek funktionieren auch ohne verbundenes Sprachmodell.

<img width="1890" height="956" alt="image" src="https://github.com/user-attachments/assets/ee7d2988-1265-4e5d-a93d-7f8700b7db17" />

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

## Chat und Suche

- Folgefragen beziehen die letzten 16 Nachrichten und passende frühere Belege ein. Die aktuellen Quellenfilter gelten auch für diese Belege.
- **Schnellsuche** liefert eine direkte Antwort. **Tiefensuche** prüft Beleglücken, sucht bei Bedarf nach und überprüft den Antwortentwurf.
- Die hybride Suche kombiniert PostgreSQL-Volltexttreffer mit Qdrant-Vektortreffern. Indexierte PDF-Belege ergänzen die Treffer um erkannte Formeln, Vektordiagramme und Seitenlayout.
- Formeln werden im Chat als LaTeX gesetzt. Über **⋯ → Umbenennen** lässt sich der Titel ändern. Über **Chats auswählen** lassen sich mehrere Unterhaltungen auch über Projektgrenzen hinweg auswählen und löschen.

![Chat auf dem Desktop](<img width="1915" height="934" alt="image" src="https://github.com/user-attachments/assets/3e414c5f-2401-4165-b5af-67b2e1308ffc" />
)

[Mobile Chatansicht](docs/screenshots/Chat-Mobil.png) · [Formel und Folgefrage](docs/screenshots/Chat-Formel.png) · [Mehrfachauswahl](docs/screenshots/Chat-Mehrfachauswahl.png)

## Architektur und nächste Schritte

- [Aktueller Suchmechanismus](docs/Knowledge-Hub-Suchmechanismus.excalidraw)
- [PDF-Import und Indexierung mit Messplan](docs/Knowledge-Hub-PDF-Import-und-Indexierung.excalidraw)

**Geplant: Dokumentimporte beschleunigen.** Zuerst werden Wartezeit, PDF-Analyse und OCR, Embeddings sowie Schreibvorgänge getrennt gemessen. Der größte Zeitanteil wird anschließend optimiert. Vergleichstests prüfen die Qualität von Tabellen, Formeln, Diagrammen und Quellenverweisen.

## Netzwerkzugriff

### Im lokalen Netzwerk (LAN)

Ermittle die lokale IP-Adresse des Servers:

```bash
ip -br -4 addr
```

Bei einer Neuinstallation kannst du die LAN-IP direkt angeben:

```bash
bash install.sh 192.168.1.50 8787
```

Bei einer bestehenden Installation öffne im Projektordner die Datei `.env`:

```bash
nano .env
```

Passe die folgenden Einträge an (ersetze die Beispiel-IP durch deine Server-IP):

```dotenv
BIND_ADDRESS=192.168.1.50
WEB_PORT=8787
```

Übernimm die Änderung:

```bash
docker compose up -d --no-deps --force-recreate web
```

Knowledge Hub ist nun unter `http://192.168.1.50:8787` von anderen Geräten im LAN erreichbar, sofern die Firewall den Zugriff erlaubt.

### Über Tailscale (VPN)

Installiere Tailscale auf dem Docker-Server, falls noch nicht vorhanden:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

Melde den Server und deine Client-Geräte im selben Tailnet an.

**Empfohlen: Tailscale Serve mit HTTPS**

Bei einer lokal gebundenen Installation (`BIND_ADDRESS=127.0.0.1`, `WEB_PORT=8787`) genügt:

```bash
sudo tailscale serve --bg http://127.0.0.1:8787
tailscale serve status
```

Bei einer bereits im LAN erreichbaren Installation verwende stattdessen deren LAN-Adresse als Ziel, beispielsweise:

```bash
sudo tailscale serve --bg http://192.168.1.50:8787
```

Öffne auf einem verbundenen Client die ausgegebene HTTPS-Adresse (z. B. `https://knowledge-server.example.ts.net`). MagicDNS und HTTPS müssen für Serve im Tailnet verfügbar sein. Die Zugriffsregeln des Tailnets gelten weiterhin.

Serve deaktivieren:

```bash
sudo tailscale serve reset
```

**Alternative: Direkter Zugriff über die Tailscale-IP**

```bash
tailscale ip -4
```

Trage die ausgegebene Tailscale-IP als `BIND_ADDRESS` in der `.env` ein und erstelle den Web-Container wie oben neu. Danach ist Knowledge Hub über `http://TAILSCALE-IP:8787` erreichbar, sofern die Zugriffsregeln und Firewall dies erlauben. Diese Variante ersetzt die bisherige LAN-Bindung; für LAN und Tailnet gleichzeitig empfiehlt sich LAN-Bindung mit Serve.

Keine Router-Portfreigabe und kein Tailscale Funnel erforderlich. Knowledge Hub bleibt privat. Bei ausschließlichem HTTPS-Zugriff kann zusätzlich `COOKIE_SECURE=1` in der `.env` gesetzt werden; anschließend Web-Container neu erstellen.

## Aufbau


<img width="1270" height="1093" alt="11Unbenannt-2026-08-30-1504 excalidraw" src="https://github.com/user-attachments/assets/359a37e5-7f2d-42f8-9476-ede7a6ee0a72" />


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
