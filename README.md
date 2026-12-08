
# Knowledge Hub

Knowledge Hub ist eine Wissensdatenbank für eigene Dokumente und E-Mails. Du kannst Dateien importieren, ihren Text durchsuchen und einem KI-Chat Fragen dazu stellen. Der Chat zeigt die verwendeten Quellen an. Die Suche und die Dokumentbibliothek funktionieren auch ohne eingerichteten Chatdienst.

<img width="1917" height="961" alt="image" src="https://github.com/user-attachments/assets/b7654e51-bc0f-4261-b88c-b3e2a0f8b361" />

## Was der Hub kann

- **Dokumente importieren und verwalten.** Unterstützt werden PDFs, Word- und Excel-Dateien, CSV, Text, Markdown, HTML, E-Mails und gängige Bildformate. Kategorien, Tags, Gültigkeitsdaten und Versionen helfen bei der Organisation.
- **Scans lesen.** Tesseract erkennt standardmäßig Deutsch und Englisch gemeinsam. Bei PDFs mit Textebene berücksichtigt der Hub die Position der Textblöcke und liest mehrspaltige Inhalte möglichst in ihrer Lesereihenfolge. Umgebrochene Zeilen und typische Worttrennungen werden beim Import bereinigt.
- **Nach Bedeutung und Wörtern suchen.** Der Hub speichert Textabschnitte bevorzugt entlang von Absatzgrenzen. Er verbindet die Suche nach ähnlichen Inhalten mit der Volltextsuche. Bei Bedarf bekommt der Chat benachbarte Abschnitte als zusätzlichen Kontext.
- **Mehrere Dokumente gemeinsam löschen.** Markiere Einträge in der Wissensdatenbank und klicke auf **Auswahl löschen**. Das Kästchen im Tabellenkopf wählt die verfügbaren Einträge auf der aktuellen Seite aus. Beim Blättern bleibt die Auswahl erhalten. Nach der Bestätigung entfernt der Importdienst auch zugehörige Anhänge, Originaldateien und Sucheinträge.

## Schnellstart auf Linux

### 1. Voraussetzungen prüfen

Du brauchst einen Linux-Rechner, Git, Docker Engine mit Docker Compose v2 sowie Bash, OpenSSL und die Werkzeuge `ip` und `ss`. Dein Konto muss Docker ausführen dürfen. Für den ersten Start braucht Docker Internetzugang, um Container, Bibliotheken und das lokale E5-Modell herunterzuladen. Eine GPU ist für den Standardbetrieb optional. [Docker Compose installieren](https://docs.docker.com/compose/install/)

```bash
git --version
docker compose version
docker info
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

Öffne **Einstellungen → DGX Spark**. Du kannst einen DGX Spark oder einen anderen erreichbaren Modellserver in deinem privaten Netz oder externe Anbieter nutzen.

1. Wähle **OpenAI-kompatibel**, etwa für SGLang oder vLLM, **Ollama** oder externe Anbieter.
2. Trage Adresse und Port des Modellservers ein. Beispiele sind `http://192.168.1.50:8000/v1` und `http://192.168.1.50:11434`. Verwende die private Adresse deines Servers. `127.0.0.1` würde aus dem Docker-Container auf den Container selbst zeigen.
3. Trage bei Bedarf den API-Schlüssel ein. Speichere die Einstellungen, rufe die verfügbare Modellliste ab und speichere die Auswahl des Chatmodells.
4. Verwende **Verbindung testen** und probiere anschließend eine Frage im Chat aus.

## Optional mit BGE-M3 auf einem DGX Spark indexieren

Ein **Embedding-Modell** wandelt einen Text in eine Zahlenliste um. Ähnlich gemeinte Texte lassen sich dadurch auch dann finden, wenn sie unterschiedliche Wörter benutzen. Standardmäßig erledigt E5 Small das auf der CPU des Hub-Servers. BGE-M3 kann diese Aufgabe auf einem GPU-Rechner übernehmen. Wie schnell die Indexierung wird, hängt auch von Dateityp, OCR, Netzwerk und GPU-Auslastung ab.

## Betrieb und Fehlersuche

Führe diese Befehle im Hub-Projektordner aus.

| Aufgabe | Befehl |
| --- | --- |
| Status der Container prüfen | `docker compose ps` |
| Protokolle von Website und Importdienst lesen | `docker compose logs --tail=80 web worker` |
| Installierte OCR-Sprachen anzeigen | `docker compose exec worker tesseract --list-langs` |
| Hub stoppen | `docker compose stop` |
| Hub wieder starten | `docker compose up -d` |
| Nach einem Quellcode-Update neu bauen | `docker compose build web && docker compose up -d --no-deps web worker` |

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



## **Nützliche Befehle**

Alle Befehle werden im Projektordner `knowledge-hub` ausgeführt.

| Aktion                           | Befehl                                                                  |
| -------------------------------- | ----------------------------------------------------------------------- |
| Knowledge Hub starten            | `docker compose up -d`                                                  |
| Knowledge Hub stoppen            | `docker compose stop`                                                   |
| Knowledge Hub neustarten         | `docker compose restart`                                                |
| Containerstatus anzeigen         | `docker compose ps -a`                                                  |
| CPU- und RAM-Auslastung anzeigen | `docker compose stats`                                                  |
| Logs live anzeigen               | `docker compose logs -f`                                                |
| Import-Worker neustarten         | `docker compose restart worker`                                         |
| Admin-Passwort anzeigen          | `sed -n 's/^ADMIN_PASSWORD=//p' .env`                                   |
| Updates herunterladen            | `git pull`                                                              |
| Anwendung neu bauen und starten  | `docker compose build web && docker compose up -d --no-deps web worker` |

**Hinweis:** `docker compose down -v` löscht sämtliche Compose-Volumes und damit auch die gespeicherten Daten. Dieser Befehl sollte nicht für einen regulären Neustart verwendet werden.
