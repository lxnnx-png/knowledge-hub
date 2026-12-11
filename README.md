
# Knowledge Hub

Knowledge Hub ist eine Wissensdatenbank für eigene Dokumente und E-Mails. Du kannst Dateien importieren, ihren Text durchsuchen und einem KI-Chat Fragen dazu stellen. Der Chat zeigt die verwendeten Quellen an. Die Suche und die Dokumentbibliothek funktionieren auch ohne eingerichteten Chatdienst.

<img width="1917" height="961" alt="image" src="https://github.com/user-attachments/assets/b7654e51-bc0f-4261-b88c-b3e2a0f8b361" />

## Was der Hub kann

- **Dokumente importieren und verwalten.** Unterstützt werden PDFs, Word- und Excel-Dateien, CSV, Text, Markdown, HTML, E-Mails und gängige Bildformate. Kategorien, Tags, Gültigkeitsdaten und Versionen helfen bei der Organisation.
- **PDFs und Scans lesen.** Der Import ordnet Textblöcke nach ihrer Position und behält bei erkannten Tabellen Zeilen, Spaltennamen und Seitenbezüge für die Suche bei. Die Docker-Installation nutzt für schwierige PDF-Seiten zusätzlich Docling mit TableFormer und Tesseract. Tesseract erkennt standardmäßig Deutsch und Englisch gemeinsam. Docling läuft auf der CPU beim Import und benutzt die beim Image-Build bereitgestellten Modellgewichte. Bereits importierte PDFs erhalten die verbesserte Aufteilung beim erneuten Indexieren. In Docker kann `KH_PDF_PARSER=legacy` den bisherigen Importpfad aktivieren.
- **Nach Bedeutung und Wörtern suchen.** Der Hub speichert Textabschnitte bevorzugt entlang von Absatzgrenzen. Er verbindet die Suche nach ähnlichen Inhalten mit der Volltextsuche. Bei Bedarf bekommt der Chat benachbarte Abschnitte als zusätzlichen Kontext.
- **Mehrere Dokumente gemeinsam löschen.** Markiere Einträge in der Wissensdatenbank und klicke auf **Auswahl löschen**. Das Kästchen im Tabellenkopf wählt die verfügbaren Einträge auf der aktuellen Seite aus. Beim Blättern bleibt die Auswahl erhalten. Nach der Bestätigung entfernt der Importdienst auch zugehörige Anhänge, Originaldateien und Sucheinträge.

## Schnellstart auf Linux

### 1. Voraussetzungen prüfen

Du brauchst einen Linux-Rechner, Git, Docker Engine mit Docker Compose v2 sowie Bash, OpenSSL und die Werkzeuge `ip` und `ss`. Dein Konto muss Docker ausführen dürfen. Für den ersten Start braucht Docker Internetzugang, um Container, Bibliotheken und das lokale E5-Modell herunterzuladen. Eine GPU ist für den Standardbetrieb optional. [Docker Compose installieren](https://docs.docker.com/compose/install/)

Vorraussetzungen installieren
```bash
sudo apt update
sudo apt install -y git bash openssl iproute2 curl ca-certificates
```

Docker über das offizielle Installationsskript installieren:
```bash
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
```

Docker aktivieren:
```bash
sudo systemctl enable --now docker
```

Optional Docker ohne sudo verwenden:
```bash
sudo usermod -aG docker "$USER"
newgrp docker
```


### 2. Projekt laden und starten

```bash
git clone https://github.com/lxnnx-png/knowledge-hub.git
cd knowledge-hub
bash install.sh
```

Das Skript erzeugt die Datei `.env` mit zufälligen Zugangsdaten, baut die Anwendung, lädt das E5-Modell und startet die Container. Beim ersten Mal können die Downloads einige Zeit dauern.

### 3. Anmelden

Öffne im Browser auf dem Docker-Rechner [http://127.0.0.1:8787](http://127.0.0.1:8787). Der Benutzername lautet `admin`. Das Kennwort findest du mit diesem Befehl im Projektordner.

```bash
sed -n 's/^ADMIN_PASSWORD=//p' .env
```

Wenn Docker auf einem anderen Rechner läuft, kannst du den Hub über einen SSH-Tunnel öffnen. Ersetze den Benutzernamen und den Servernamen durch deine eigenen Werte und lass das Terminal offen.

```bash
ssh -N -L 8787:127.0.0.1:8787 BENUTZER@DEIN-SERVER
```

Öffne danach dieselbe Adresse in deinem lokalen Browser. Für dauerhaften Zugriff lässt sich der Hub hinter einem privaten HTTPS-Reverse-Proxy betreiben. Setze dort `COOKIE_SECURE=1` für die Sitzungscookies.

### 4. Erstes Dokument ausprobieren

1. Gehe zu **Import** und lade eine kurze PDF- oder Textdatei hoch.
2. Öffne die **Wissensdatenbank** und warte auf den Status **Indexiert**.
3. Öffne den Eintrag und prüfe die Textvorschau. Suche anschließend nach einer Formulierung, die im Dokument vorkommt.
4. Wenn ein Sprachmodell verbunden ist, stelle im **KI-Chat** eine Frage zu dem Dokument und öffne eine der angegebenen Quellen.

## Ein Sprachmodell für den Chat verbinden

Öffne **Einstellungen → Chatmodell**. Du kannst einen DGX Spark, einen anderen Modellserver in deinem privaten Netz oder einen öffentlichen Anbieter verbinden.

1. Wähle für einen lokalen Dienst **OpenAI-kompatibel (lokal)** oder **Ollama**. Für externe Anbieter findest du die Einrichtung im Abschnitt zu DeepSeek.
2. Trage Adresse und Port des Modellservers ein. Beispiele sind `http://192.168.1.50:8000/v1` und `http://192.168.1.50:11434`. Verwende die private Adresse deines Servers. `127.0.0.1` würde aus dem Docker-Container auf den Container selbst zeigen.
3. Trage bei Bedarf den API-Schlüssel ein. Speichere die Einstellungen, rufe die verfügbare Modellliste ab und speichere die Auswahl des Chatmodells.
4. Verwende **Verbindung testen** und probiere anschließend eine Frage im Chat aus.

### DeepSeek oder einen anderen öffentlichen Anbieter verbinden

1. Wähle unter **Einstellungen → Chatmodell** die Option **OpenAI-kompatibel (öffentlich)**.
2. Trage für DeepSeek `https://api.deepseek.com` und deinen DeepSeek-API-Schlüssel ein. Bei anderen Anbietern übernimm die HTTPS-Basisadresse inklusive API-Pfad, etwa `/v1`, aus deren Dokumentation. [DeepSeek API-Dokumentation](https://api-docs.deepseek.com/)
3. Rufe **Modelle abrufen** auf, wähle ein Chatmodell wie `deepseek-flash` und speichere. Du kannst die Modell-ID auch direkt eingeben.

Der Chat verwendet den API-Schlüssel des eingestellten Anbieters. Bei einem öffentlichen Anbieter sendet Knowledge Hub die Chatfrage, den jüngsten Gesprächsverlauf und passende Dokumentauszüge an dessen API.

## Suchmodi vergleichen

Unter **Einstellungen → Embeddings und Suche** ist **Bisherige Suche** vorbelegt. Sie verwendet die bisherige Kombination mit unveränderten Gewichten. Für Vergleiche stehen Volltextsuche, Vektorsuche und hybride Suche mit Rangfusion zur Auswahl. Die Volltextsuche berücksichtigt deutsche und englische Wortformen sowie typische Schreibvarianten von Norm- und CAS-Nummern. Die Vektorsuche kann alle vorhandenen Modellindizes oder nur den ausgewählten Modellindex abfragen. Die Auswahl des **Embedding-Modells** darüber gilt für neue Importe und explizite Neuindexierungen.

**Reranking** lässt sich unabhängig zuschalten. MiniLM sortiert die besten Kandidaten lokal neu. Der Download ist optional. Ist das Modell zur Laufzeit nicht verfügbar, bleibt die ursprüngliche Reihenfolge erhalten. [MiniLM-Modellkarte](https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1)

```bash
docker compose --profile setup run --rm model python download_model.py --reranker
```

Die PDF-Erkennung verwendet die Schreibrichtung für gedrehte Seiten und übernimmt eindeutig erkannte Rastertabellen zeilenweise. Die Korrekturen greifen beim Import. Bei Bedarf können bestehende Dokumente mit **Alle Dokumente neu indexieren** erneut verarbeitet werden. Der Worker liest dabei die vorhandenen Originaldateien.

### Rückkehr zur vorherigen Konfiguration

Für einen Suchvergleich kannst du ohne Neuindexierung **Bisherige Suche**, **Alle vorhandenen Modellindizes** und deaktiviertes Reranking wählen. Notiere vor einer Änderung die tatsächlich gespeicherten Werte, den Stand der Anwendung und die Collection-Konfigurationen. Vor einer produktiven Neuindexierung sichere bei pausierten Web- und Worker-Diensten die PostgreSQL-Datenbank (einschließlich der Tabelle `settings`), die beiden vorhandenen Qdrant-Collections als Snapshots und das Volume mit den Originaldateien. Ein konsistenter Rücksprung stellt Datenbank und Snapshots aus demselben Sicherungszeitpunkt gemeinsam wieder her. Prüfe den Restore zuerst in einer separaten Instanz. [Qdrant-Snapshots](https://qdrant.tech/documentation/concepts/snapshots/)

Die reguläre Neuindexierung kann den alten Vektorbestand eines Dokuments bereits ersetzen, bevor der neue fertig ist. Verwende für einen Modellvergleich deshalb bevorzugt eine Kopie des Bestands. [Docker-Volumes sichern](https://docs.docker.com/engine/storage/volumes/#back-up-restore-or-migrate-data-volumes)

## Optional mit BGE-M3 auf einem DGX Spark indexieren

Ein **Embedding-Modell** wandelt einen Text in eine Zahlenliste um. Ähnlich gemeinte Texte lassen sich dadurch auch dann finden, wenn sie unterschiedliche Wörter benutzen. Standardmäßig erledigt E5 Small das auf der CPU des Hub-Servers. BGE-M3 kann diese Aufgabe auf einem GPU-Rechner übernehmen. Wie schnell die Indexierung wird, hängt auch von Dateityp, OCR, Netzwerk und GPU-Auslastung ab.

## Fehlersuche

Die passenden Docker-Befehle stehen unter [Nützliche Befehle](#nützliche-befehle).

- **Import bleibt hängen.** Prüfe zuerst den Status in der Wissensdatenbank und dann das Protokoll des Workers.
- **Ein Scan liefert keinen Text.** Prüfe in den Einstellungen, ob OCR aktiv ist und Deutsch sowie Englisch ausgewählt sind. Die Ausgabe von `tesseract --list-langs` sollte `deu` und `eng` enthalten.
- **BGE-M3 lässt sich nicht testen.** Prüfe, ob der Ollama-Container läuft, das Modell geladen wurde und der Hub die private IP samt Port erreichen kann. Die Chat-API und die Embedding-API können auf unterschiedlichen Ports laufen.
- **Die Website ist nur lokal erreichbar.** Das ist die Voreinstellung. Für den Zugriff von einem anderen Rechner verwende den SSH-Tunnel aus dem Schnellstart.

## Wie die Teile zusammenarbeiten

<img width="1172" height="960" alt="Unbenannt-2026-08-31-1442 excalidraw" src="https://github.com/user-attachments/assets/6da3c5fd-bba8-4677-90f0-9cd7cfd48340" />

| Bestandteil | Aufgabe |
| --- | --- |
| Weboberfläche und FastAPI | Anmeldung, Bibliothek, Einstellungen und Chat |
| Import-Worker | Liest Dateien, führt OCR aus, teilt Texte auf und erstellt Embeddings |
| PostgreSQL | Speichert Einstellungen, Metadaten, Textabschnitte, Aufträge und Chats |
| Qdrant | Speichert die Vektoren für die Suche nach ähnlichen Inhalten |
| E5 Small oder Ollama mit BGE-M3 | Erzeugt die Vektoren |
| Sprachmodell nach Wahl | Formuliert Chatantworten anhand der gefundenen Quellen |

Die Originaldateien, Modelle und Datenbanken liegen in Docker-Volumes. PostgreSQL und Qdrant sind in der Compose-Konfiguration nur im internen Docker-Netz erreichbar. Sichere bei Bedarf die Datei `.env`, einen PostgreSQL-Dump, das Volume mit den Originaldateien und die Qdrant-Daten an einem geschützten Ort. `docker compose down -v` löscht die Compose-Volumes samt Daten.

Im Quellcode liegen die API und der Import unter [backend/](backend/), die Oberfläche unter [frontend/](frontend/) und die DGX-Konfiguration unter [dgx/](dgx/). Für Windows gibt es ein [natives Installationsskript](windows/install-native.ps1), das separat bereitgestellte Laufzeitpakete und ein gebautes Frontend erwartet. Für den Einstieg ist der Linux-Compose-Weg oben vollständig beschrieben.

## Nützliche Befehle

Führe die Befehle im Ordner der laufenden Docker-Installation aus. Dort liegen `compose.yaml` und `.env`. Falls dein Konto für Docker `sudo` braucht, führe die Docker-Befehle in einem interaktiven Terminal mit `sudo` aus.

### Knowledge Hub aktualisieren

Führe bei einer Installation aus dem Git-Repository auf dem Branch `main` diese Befehle aus:

```bash
git pull --ff-only &&
docker compose build web &&
docker compose up -d --no-deps web worker
```

Git holt den neuen Quellcode. Docker baut daraus ein gemeinsames Image für die Weboberfläche und den Import-Worker. Compose startet beide mit dem neuen Image und bindet die vorhandenen Volumes wieder ein. Dokumente, Datenbanken und Einstellungen bleiben dadurch erhalten. Die Weboberfläche kann beim Wechsel kurz ausfallen. Ein regulärer Neustart verwendet das bisherige Image weiter.

### Knowledge Hub aus lokalen Dateien aktualisieren

Wenn du den Code direkt im Ordner der laufenden Compose-Installation bearbeitet hast, führe dort diesen Befehl aus. Er verwendet den vorhandenen Quellcode auf dem Server und braucht kein `git pull`.

```bash
docker compose build web &&
docker compose up -d --no-deps --force-recreate web worker
```

Liegen die geänderten Dateien getrennt von der laufenden Installation, baue das Image aus dem Quellordner und starte es über die vorhandene Compose-Konfiguration. Ersetze bei Bedarf die beiden Pfade. Das Beispiel zeigt die Verzeichnisse dieser Serverinstallation und verwendet ein interaktives SSH-Terminal für `sudo`.

```bash
sudo docker build -t knowledge-hub:local /home/user/knowledge-hub-audit &&
sudo docker compose --project-directory /opt/knowledge-hub \
  up -d --no-deps --force-recreate web worker
```

Das neue Image enthält die geänderte Weboberfläche und den Import-Worker. Compose verwendet die vorhandenen Daten-Volumes weiter. Wenn du nur die laufenden Dienste mit ihrem aktuellen Image neu starten willst, genügt im Installationsordner `docker compose restart web worker`.

### Alltag und Fehlersuche

| Aufgabe | Befehl |
| --- | --- |
| Knowledge Hub starten | `docker compose up -d` |
| Knowledge Hub anhalten | `docker compose stop` |
| Containerstatus nach einem Update prüfen | `docker compose ps -a` |
| Letzte Meldungen von Weboberfläche und Import-Worker lesen | `docker compose logs --tail=80 web worker` |
| CPU- und RAM-Auslastung anzeigen | `docker compose stats --no-stream` |
