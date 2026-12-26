# VideoStudio – Bestandsaufnahme und Umsetzungsplan

Stand: 9. Dezember 2026 · Status: **Plan freigegeben, alle sechs Phasen umgesetzt. Phase 6 (Tests und Qualitätsprüfung) hat der Nutzer am 8. Dezember 2026 abgenommen. Danach: zwei Nachbesserungen aus dem ersten echten Video. Von Phase 7 (Montage) sind alle vier Stufen freigegeben und umgesetzt: 7a (mehrere Clips), 7b (Ton) und 7c (Bilder, Effekte, Zeitlupe, Standbild) am 8. Dezember 2026, 7d (Oberfläche) am 9. Dezember 2026. Stufe 7d hat der Nutzer am 9. Dezember 2026 abgenommen. Danach: Start per Doppelklick ohne zweites Studio, Verknüpfung für den Desktop und Bedienungsanleitung (Abschnitt 14). Seit dem 9. Dezember 2026 steht das Studio unter der MIT-Lizenz öffentlich, Namen von Personen, Orten und Ordnern aus dem Material sind in diesem Dokument durch neutrale Beispiele ersetzt, die Bestandsaufnahme des Rechners ist gekürzt**
Der Plan der Phasen 2 bis 6 ist unverändert der freigegebene Stand. Was in den Phasen tatsächlich gebaut und gemessen wurde und wo es vom Plan abweicht, steht in [Abschnitt 12](#12-stand-der-umsetzung). Plan und Stand von Phase 7 stehen in [Abschnitt 13](#13-phase-7-montage-stufen-7a-bis-7c-umgesetzt-am-8-dezember-2026-7d-am-9-dezember-2026). Der Nachtrag zum Starten per Doppelklick und zur Bedienungsanleitung steht in [Abschnitt 14](#14-nachtrag-start-per-doppelklick-und-bedienungsanleitung-9-dezember-2026).

---

## 1. Kurzfassung

- Der Rechner ist für das Vorhaben geeignet. Node.js, Python, uv, FFmpeg, Git und Claude Code sind bereits installiert. **Es sind keine systemweiten Installationen nötig**, alles Weitere landet im Projektordner (plus ein einmaliger Modell-Download).
- Wichtigste Einschränkung: **keine NVIDIA-Grafikkarte** (Radeon RX 550). Die Transkription läuft deshalb auf der CPU. Mit 6 Kernen und 64 GB RAM ist das für Social-Media-Längen unkritisch, die echte Geschwindigkeit messe ich in Phase 2.
- Dein vorhandenes Material ist Hochkant-Handyvideo mit **variabler Bildrate und Dreh-Markierung**. Das braucht einen festen Normalisierungsschritt, sonst laufen Bild, Ton und Untertitel auseinander.
- Architektur: lokale Weboberfläche (React) + lokaler Node-Server als Zentrale, der FFmpeg, die Python-Transkription und Remotion steuert. Schnitte werden **nicht-destruktiv** als Schnittplan gespeichert und erst beim Rendern angewendet.
- Geschätzter Aufwand: rund 10–14 Stunden reine Bauzeit, verteilt auf fünf Phasen mit je einer Freigabe durch dich.

---

## 2. Bestandsaufnahme

### System und Hardware

| Bereich | Befund | Bewertung |
|---|---|---|
| Betriebssystem | Windows 11 Pro, Build 22631, 64-Bit | passt |
| Mainboard / CPU | Gigabyte B550M AORUS ELITE, AMD Ryzen 5 5600 (6 Kerne / 12 Threads) | gut für Rendering und CPU-Transkription |
| Arbeitsspeicher | 64 GB (ca. 43 GB frei) | sehr gut |
| Grafikkarte | AMD Radeon RX 550 (ca. 4 GB), 4K-Monitor | **kein CUDA**, siehe Abschnitt 3 |
| Speicherplatz | SSD, mehrere hundert GB frei | reicht |
| Lange Pfade | in Windows aktiviert | passt |

### Entwicklungswerkzeuge

| Werkzeug | Version | Hinweis |
|---|---|---|
| Node.js / npm | 24.19.0 / 11.17.0 | passt für Remotion 4 |
| Python (Standard) | 3.14.4 (64-Bit) | sehr neu, siehe Abschnitt 3 |
| Weitere Python | mehrere weitere Versionen nebeneinander, darunter 3.12 über uv | viele parallele Versionen → eigene Projektumgebung |
| uv | 0.12.5 | wird für die Python-Umgebung genutzt |
| FFmpeg / ffprobe | 8.1.1 „full build“ (winget) | libx264, AAC, loudnorm, ebur128, silencedetect vorhanden |
| Git | 2.54.0 | Ordner ist noch kein Repository |
| Claude Code | 2.1.333 | vorhanden |
| Google Chrome | 158 | Remotion lädt zusätzlich eine eigene Headless-Variante |
| VS Code, GitHub CLI, winget | vorhanden | |
| pnpm, yarn, bun, conda (im PATH), nvidia-smi | nicht vorhanden | nicht nötig |

GPU-Encoding: `h264_amf` (AMD) wurde mit einem 1-Sekunden-Testbild erfolgreich geprüft. Es wird nicht gebraucht, steht aber als Option bereit.

### Vorhandene Videoprogramme

Auf dem Rechner sind mehrere Schnitt- und Wiedergabeprogramme installiert. Keines davon wird vom VideoStudio benötigt. Ein Schnittprogramm und ein Wiedergabeprogramm sind praktisch zur Gegenkontrolle der Exporte.

### Bereits vorhandene Bausteine

- Im Hugging-Face-Cache liegt schon das Modell `faster-whisper-base` (klein, für Deutsch nur mäßig genau).
- Im globalen Python ist außer `numpy` nichts Relevantes installiert.

### Projektordner

Der Projektordner (im Benutzerordner, der Benutzername enthält ein Leerzeichen) enthält nur den Ordner `rohmaterial\video brücke` mit 11 Videodateien (515 MB). Reine Metadaten-Prüfung, die Dateien wurden nicht verändert:

| Dateien | Format | Auffälligkeit |
|---|---|---|
| `1.mp4` bis `7.mp4` und eine MP4-Datei im Unterordner `Cutted` | H.264, 1920×1080 mit Dreh-Markierung −90° (also Hochkant 1080×1920), ca. 20 Mbit/s, AAC 48 kHz Stereo, SDR (BT.709), 11–57 s | **variable Bildrate** (Durchschnitt knapp 30, nominell bis 120 fps) |
| `Cutted\*.mov` (3 Dateien) | H.264, 1080×1920, konstant 30 fps, AAC 44,1 kHz | bereits geschnittene Exporte |

---

## 3. Was aus der Bestandsaufnahme folgt

1. **Transkription auf der CPU.** faster-whisper beschleunigt nur über NVIDIA/CUDA. Ich plane mit dem Modell `large-v3-turbo` in 8-Bit-Quantisierung auf der CPU. Erwartung: schneller als Echtzeit. Das ist eine Annahme, gemessen wird in Phase 2. Das Modell bleibt in der Konfiguration umstellbar (`large-v3` genauer und langsamer, `small` schneller).
2. **Eigene Python-Umgebung mit 3.12.** Für Python 3.14 gibt es zwar inzwischen alle nötigen Pakete, aber 3.12 ist die erprobtere Basis und über uv schon vorhanden. Die Umgebung liegt im Projektordner, an den anderen Python-Installationen ändert sich nichts.
3. **Normalisierung beim Import ist Pflicht.** Aus jedem Original entsteht eine Arbeitskopie mit konstant 30 fps, angewandter Drehung und 48-kHz-Ton. Vorschau, Untertitel und Export arbeiten nur mit der Arbeitskopie, das Original wird ausschließlich gelesen.
4. **Pfade mit Leerzeichen und Umlauten** (Benutzerordner mit Leerzeichen, `video brücke`). Alle Programmaufrufe laufen mit Argumentlisten statt zusammengebauter Befehlszeilen, interne Projektordner bekommen bereinigte Namen. Dafür gibt es eigene Tests.
5. **Rendern läuft auf der CPU.** Die RX 550 hilft Remotion kaum. Deshalb kommt die Sofort-Vorschau ohne Rendern aus (Remotion Player im Browser), und es gibt einen schnellen Entwurfs-Export in halber Auflösung.

---

## 4. Technische Architektur

### Erwogene Ansätze

| Ansatz | Vorteil | Nachteil | Entscheidung |
|---|---|---|---|
| **A: React-Oberfläche + Node-Server, Python nur als Transkriptions-Werkzeug** | eine Zentrale, dieselben Remotion-Komponenten für Vorschau und Export, wenig bewegliche Teile | Python wird als Unterprozess gestartet | **gewählt** |
| B: Nur Remotion Studio als Oberfläche | am schnellsten gebaut | kein Transkript-Editor, keine Schnittfreigabe, erfüllt deine Bereiche A–E nicht | nur als Zwischenlösung in Phase 3 |
| C: Python-Server (FastAPI) + React | Python-Logik direkt erreichbar | Remotion braucht ohnehin Node, also zwei Server und doppelte Datenmodelle | verworfen |
| D: Desktop-App (Electron/Tauri) | „echtes“ Programmfenster | Verpackungsaufwand ohne Nutzen für den Ablauf | später möglich |

Zweite Grundentscheidung, der Schnitt selbst:

| Ansatz | Bewertung |
|---|---|
| **Nicht-destruktiv:** Der Schnittplan ist eine Liste behaltener Abschnitte. Remotion spielt nur diese Abschnitte ab, Untertitelzeiten werden rechnerisch umgerechnet. | **gewählt.** Änderungen am Schnitt sind sofort in der Vorschau sichtbar, es gibt nur einen Kodierdurchgang, das Original bleibt unberührt. |
| FFmpeg schneidet zuerst eine neue Datei, Remotion legt danach Grafiken darüber. | verworfen: jede Schnittänderung kostet einen neuen Kodierdurchgang, zusätzlicher Qualitätsverlust. |

### Bausteine und Datenfluss

```
Original (wird nur gelesen)
   │ ffprobe ──────────────► analysis/<projekt>/probe.json
   ▼
FFmpeg: Normalisierung ────► projects/<projekt>/media/arbeitskopie.mp4  (30 fps konstant, gedreht)
   │                         projects/<projekt>/media/audio_16k.wav
   ▼
Python / faster-whisper ───► transcript.json (Wörter mit Zeitmarken) + .srt
   ▼
Schnittplanung ────────────► cutplan.json   [Status: vorgeschlagen]
   (lokale Regeln + optional Claude)
   ▼
Prüfung und Freigabe in der Oberfläche ► cutplan.json [Status: freigegeben]
   ▼
Zeitleisten-Berechnung (eine gemeinsame, getestete Funktion):
   behaltene Abschnitte + umgerechnete Untertitel + Overlays
   ▼
Remotion ──► Player in der Oberfläche (Sofort-Vorschau, kein Rendern)
        └──► Renderer (Entwurf 540×960 oder Final 1080×1920)
   ▼
FFmpeg: Lautheit angleichen, Bild unverändert übernehmen ► output/<projekt>/<name>.mp4
   ▼
Qualitätsprüfung ──────────► analysis/<projekt>/qc.json + Anzeige in der Oberfläche
```

- **Oberfläche:** React + TypeScript mit Vite, fünf Bereiche (Import, Transkription, Schnittplanung, Gestaltung, Export). Die Vorschau nutzt `@remotion/player` mit genau den Komponenten, die auch exportiert werden.
- **Server:** Node + Express, läuft nur auf `localhost`. Er verwaltet Projekte, startet FFmpeg, Python und den Remotion-Renderer als Aufträge mit Fortschrittsanzeige und öffnet auf Wunsch den Ergebnisordner.
- **Rendering:** `@remotion/bundler` + `@remotion/renderer`. Export als H.264 (libx264), yuv420p, 30 fps, AAC 48 kHz, MP4 mit „faststart“.
- **Transkription:** Python-Kommandozeilenwerkzeug, das Fortschritt als JSON-Zeilen meldet. Sprache Deutsch voreingestellt, Wort-Zeitmarken und Sprechpausen-Erkennung aktiv.
- **Start:** ein Befehl bzw. eine `start.bat`, die Server und Oberfläche startet und den Browser öffnet.

### Zentrale Dateien

| Datei | Inhalt |
|---|---|
| `config/design.json` | das zentrale Gestaltungssystem: Schriften, Farben, Abstände, Sicherheitsränder, Untertitel-Stile, Bauchbinden-Vorgaben, Logo-Position, Animationsvarianten |
| `config/studio.json` | Pfade, Whisper-Modell, Export-Vorgaben, Lautheitsziel |
| `projects/<projekt>/project.json` | Quelle (Pfad, Größe, Prüfsumme), Bildausschnitt und Zoom, gewählter Stil, Bauchbinde, Logo, Texteinblendungen |
| `projects/<projekt>/transcript.json` | Sätze und Wörter mit Zeitmarken, deine Korrekturen getrennt vom Rohergebnis |
| `projects/<projekt>/cutplan.json` | jeder Vorschlag mit Start, Ende, Grund, Herkunft (Regel oder Claude) und Status (vorgeschlagen / behalten / entfernt), dazu der Freigabestatus |

Alle Dateien werden über gemeinsame Schemas geprüft, die Oberfläche, Server und Remotion gleichermaßen verwenden.

### Schnittplanung und die Rolle von Claude

Zwei Stufen, beide schreiben nur Vorschläge in `cutplan.json`:

1. **Lokale Regeln (immer verfügbar, ohne Internet):** lange Pausen aus den Wortabständen, Füllwörter, abgebrochene Sätze und Wiederholungen (zweiter Anlauf desselben Satzes).
2. **Claude-Analyse (auf Knopfdruck):** Der Server ruft Claude Code im Hintergrund auf (`claude -p`) und nutzt deine bestehende Anmeldung, es ist kein zusätzlicher API-Schlüssel nötig. Claude bekommt nur den **Transkripttext mit Satznummern**, kein Bild und keinen Ton, und liefert: unnötige Passagen, die stärksten Aussagen, einen dramaturgischen Vorschlag und Ideen für Texteinblendungen.

Sicherungen:

- Claude nennt **Satznummern, keine Zeiten**. Die Zeitpunkte berechnet das Programm und legt jeden Schnitt in die nächstliegende Sprechpause. So kann kein Schnitt mitten im Wort landen.
- Vorgeschlagen werden nur Streichungen ganzer Sätze oder Pausen, Aussagen werden nie umgestellt oder verändert.
- Ohne deine Freigabe wird nichts gerendert, was vom ungeschnittenen Video abweicht.
- An jedem Schnitt gibt es einen kurzen Sicherheitsabstand und eine wenige Millisekunden lange Tonblende gegen Knackser.

Hinweis zur Vorgabe „alles lokal“: Die Claude-Analyse ist der einzige Schritt, bei dem Daten den Rechner verlassen, und zwar ausschließlich der Transkripttext. Wer das für ein Video nicht möchte, nutzt nur Stufe 1.

### Bildgestaltung

- Standard ist ein zentrierter 9:16-Ausschnitt. In der Oberfläche liegt der Ausschnittsrahmen sichtbar über dem ganzen Quellbild und lässt sich verschieben und zoomen.
- „Keine unbemerkten Bildverluste“: Die Oberfläche zeigt, wie viel Prozent des Bildes abgeschnitten werden, und warnt ab einem Schwellwert. Der Wert steht auch im QC-Bericht.
- Digitale Zooms sind zeitlich steuerbar (Start, Ende, Stärke, weich oder hart).
- Gesichtsverfolgung ist vorbereitet, aber nicht Teil der ersten Version: Der Ausschnitt wird über eine Liste von Stützpunkten gesteuert, die später auch automatisch erzeugt werden kann.

### Gestaltungskomponenten

`Captions`, `LowerThird`, `AnimatedTitle`, `LogoOverlay`, `TextCallout`, `Transition`, `ZoomEffect`, `BackgroundGraphic`. Alle lesen ihre Werte aus `config/design.json`, pro Projekt überschreibbar. Schriften liegen als Dateien in `assets/fonts` (frei lizenzierte Schriften), damit jeder Export ohne Internet gleich aussieht.

---

## 5. Projektstruktur

Meine Festlegung: Der bestehende Ordner `ClaudeVideo` wird selbst zur Wurzel (kein zusätzlicher Unterordner `VideoStudio`), damit Claude Code immer im Projekt startet. Dein Rohmaterial bleibt, wo es ist.

```
ClaudeVideo/
├── rohmaterial/            vorhandenes Rohmaterial, bleibt unangetastet, nicht in Git
├── input/                  abgelegte oder hochgeladene Originale (nur lesen)
├── projects/<projekt>/     project.json, transcript.json, cutplan.json, media/, renders/
├── analysis/<projekt>/     probe.json, Pausen, QC-Berichte, Protokolle
├── output/<projekt>/       fertige MP4 und SRT
├── assets/
│   ├── logos/  fonts/  graphics/  music/
├── config/                 design.json, studio.json
├── src/
│   ├── components/         die acht Gestaltungskomponenten
│   ├── compositions/       TalkingHead-Komposition, Root
│   ├── shared/             Typen, Schemas, Zeitleisten-Berechnung (von allen Teilen genutzt)
│   ├── services/           Node-Server: FFmpeg, Transkription, Schnittplan, Render, QC, Aufträge
│   └── ui/                 React-Oberfläche
├── python/                 Transkriptions-Werkzeug, eigene Umgebung (.venv)
├── scripts/                start.bat, setup.ps1, check-env.ps1
├── public/
├── tests/                  Vitest (TypeScript), pytest (Python), Durchlauftest
├── docs/                   dieser Plan, später Installations- und Bedienanleitung
├── package.json · requirements.txt · README.md · CLAUDE.md
```

`src/shared/` ist die einzige Ergänzung zu deinem Vorschlag: Dort liegt alles, was Oberfläche, Server und Remotion identisch brauchen.

---

## 6. Benötigte Abhängigkeiten

Versionen laut Abfrage vom 7.12.2026, sie werden beim Einrichten fest eingetragen (Lockfile).

**Node (im Projektordner):**
- `remotion`, `@remotion/player`, `@remotion/bundler`, `@remotion/renderer`, `@remotion/cli`, `@remotion/captions`, `@remotion/fonts` (alle 4.0.549)
- `react`, `react-dom` (19.x), `vite` (8.x), `express` (5.x), `zod` (in der von Remotion verlangten Version)
- Entwicklung: `typescript`, `vitest`, `tsx`

**Python 3.12 (in `python/.venv`, über uv):**
- `faster-whisper` 1.2.1 (bringt `ctranslate2`, `av`, `onnxruntime`, `tokenizers`, `huggingface-hub` mit)
- Entwicklung: `pytest`

**Einmalige Downloads:**
- Whisper-Modell `large-v3-turbo`, ca. 1,6 GB (von Hugging Face in den Benutzer-Cache)
- Chrome Headless Shell für Remotion, ca. 0,2 GB
- zwei bis drei frei lizenzierte Schriftfamilien

**Speicherbedarf Werkzeuge:** grob 3 GB. Pro Videoprojekt kommen Arbeitskopie und Exporte dazu, meist deutlich unter 1 GB.

**Bereits vorhanden und unverändert genutzt:** Node.js, uv, FFmpeg, Git, Claude Code.

**Lizenzhinweis:** Remotion ist für Einzelpersonen und Unternehmen bis drei Beschäftigte kostenlos, darüber braucht es eine Firmenlizenz. Bitte kurz prüfen, ob das auf dich zutrifft.

---

## 7. Installationsschritte nach deiner Freigabe

Nichts davon braucht Administratorrechte, nichts ändert den PATH oder bestehende Installationen.

1. `git init` im Projektordner, `.gitignore` für Videodateien, `node_modules`, `.venv`, `projects/*/media`, `output`, `rohmaterial`.
2. Ordnerstruktur anlegen.
3. `npm install` der oben genannten Pakete.
4. `uv venv --python 3.12 python/.venv` und Installation von `faster-whisper` aus `requirements.txt`.
5. Chrome Headless Shell für Remotion laden (`npx remotion browser ensure`).
6. Whisper-Modell beim ersten Transkriptionslauf laden.
7. `scripts/check-env.ps1` prüft danach alle Werkzeuge und Versionen und meldet Abweichungen.

Alle Schritte landen in `scripts/setup.ps1` und in der README, damit sich der Zustand jederzeit neu herstellen lässt.

---

## 8. Phasen und geschätzter Aufwand

Die Zeiten sind Schätzungen für die reine Bauzeit. Nach jeder Phase zeige ich dir ein prüfbares Ergebnis und warte auf deine Freigabe.

| Phase | Inhalt | Ergebnis, das du prüfen kannst | Bauzeit |
|---|---|---|---|
| 2 Grundsystem | Repo, Struktur, Einrichtung, FFmpeg-Dienst (Analyse, Normalisierung, Ton), Transkription, erste Tests | Testvideo wird importiert, du bekommst `transcript.json` und `.srt` auf Deutsch, plus gemessene Transkriptionsdauer | 1–2 h |
| 3 Erste Komposition | `design.json`, Hochkant-Komposition, Untertitel, Bauchbinde, Logo, Ausschnitt und Zoom, Export per Skript | fertige 1080×1920-MP4 mit Untertiteln, Bauchbinde und Logo. Vorschau vorübergehend in Remotion Studio | 2–3 h |
| 4 Schnittautomatisierung | lokale Regeln, Claude-Analyse, Schnittplan, Zeitumrechnung, Freigabestatus, Texteinblendungs-Vorschläge | Schnittplan zum Testvideo, geschnittener Export, Untertitel bleiben synchron | 2 h |
| 5 Oberfläche | fünf Bereiche, Sofort-Vorschau, Transkript- und Schnitt-Editor, Gestaltung, Export mit Fortschritt | kompletter Ablauf im Browser | 3–5 h |
| 6 Tests | Durchlauf mit echtem Video, QC-Bericht, Geschwindigkeit, README | Abnahme gegen die acht Punkte der Definition of Done | 1–2 h |

Summe: **etwa 10–14 Stunden Bauzeit**, dazu deine Prüfzeit von grob 20–40 Minuten pro Phase. Die Definition of Done ist nach Phase 5 vollständig erfüllbar, Punkte 2 bis 6 und 8 schon nach Phase 3.

Als Testvideo schlage ich `rohmaterial\video brücke\7.mp4` vor (57 s, Hochkant, variable Bildrate, also genau der schwierige Normalfall). Es wird nur gelesen.

---

## 9. Qualitätssicherung

Nach jedem Export läuft automatisch eine Prüfung, das Ergebnis steht in `qc.json` und in der Oberfläche:

| Prüfung | Wie |
|---|---|
| Dateiformat, Codec | ffprobe: MP4, H.264, AAC, yuv420p |
| Auflösung, Bildrate | exakt 1080×1920, konstant 30 fps |
| Videolänge | Soll-Länge aus dem Schnittplan gegen Ist-Länge, Toleranz ein Bild |
| Tonspur | vorhanden, 48 kHz, nicht stumm |
| Lautstärke | EBU-R128-Messung, Ziel −14 LUFS, Spitze höchstens −1 dBTP (einstellbar) |
| Untertitel-Synchronität | fertiges Video wird mit dem kleinen Modell erneut transkribiert, Wortanfänge werden mit den eingeblendeten Untertiteln verglichen |
| Bildausschnitt | keine schwarzen Ränder, Anteil des abgeschnittenen Quellbildes wird ausgewiesen |
| Overlays vorhanden | an jedem geplanten Einblendzeitpunkt wird ein Bild entnommen und im Overlay-Bereich mit dem Quellbild verglichen |
| Exportfehler | Rückgabewerte und Protokolle aller Schritte, schwarze oder eingefrorene Abschnitte |

Dazu kommen automatische Tests für die fehleranfälligen Kernstücke: Zeitumrechnung nach Schnitten, Schnittplan-Regeln (nie mitten im Wort), Untertitel-Gruppierung, Konfigurationsprüfung, SRT-Ausgabe, Pfade mit Leerzeichen und Umlauten.

Grundregeln im Code: Originale werden nur zum Lesen geöffnet, Ausgaben bekommen bei Namensgleichheit eine laufende Nummer statt zu überschreiben, alle Zwischenergebnisse bleiben im Projektordner erhalten.

---

## 10. Technische Risiken

| Risiko | Auswirkung | Gegenmaßnahme |
|---|---|---|
| Keine NVIDIA-GPU | Transkription langsamer als mit CUDA | Turbo-Modell, 8-Bit, Messung in Phase 2, Modell umstellbar |
| Variable Bildrate und Dreh-Markierung im Handymaterial | Bild/Ton-Versatz, falsche Ausrichtung | feste Normalisierung beim Import, Prüfung in der QC |
| Ungenaue Wort-Zeitmarken (typisch ±0,1–0,3 s), falsch erkannte Namen | Untertitel leicht versetzt, Schreibfehler | Pausen-Erkennung, editierbares Transkript, eigene Wortliste für Namen, Synchronitäts-Prüfung |
| Hörbare oder sichtbare Schnitte | unruhiges Ergebnis | Schnitte nur in Pausen, Tonblenden, optional leichter Zoomwechsel am Schnitt |
| Rendergeschwindigkeit auf der CPU | Wartezeit beim Export | Sofort-Vorschau ohne Rendern, Entwurfs-Export, Abstimmung der Parallelität in Phase 6 |
| Ruckelnde Browser-Vorschau bei 1080p | zähe Bedienung | bei Bedarf leichte Vorschaukopie (540p) nur für den Player |
| Sehr neue Paketversionen (TypeScript 7, React 19, Vite 8) | Unverträglichkeiten mit Remotion | Versionen an die offizielle Remotion-Vorlage angleichen und festschreiben |
| Claude-Analyse liefert unbrauchbares Format | kein Vorschlag | strenge Formatprüfung, ein Wiederholungsversuch, lokale Regeln als Rückfall |
| HDR- oder HEVC-Material von anderen Geräten | falsche Farben | Erkennung beim Import und Umrechnung nach SDR. Dein aktuelles Material ist SDR und H.264, also nicht betroffen |
| Remotion-Lizenz | bei mehr als drei Beschäftigten kostenpflichtig | vorab klären |

---

## 11. Meine Festlegungen und ein offener Punkt

Festlegungen, die ich getroffen habe und die du jederzeit ändern kannst:

1. `ClaudeVideo` ist die Projektwurzel, mit lokalem Git-Repository. Rohmaterial ist von Git ausgeschlossen.
2. Schnitt nicht-destruktiv über den Schnittplan, kein Vorschnitt mit FFmpeg.
3. Node-Server als Zentrale, Python nur für die Transkription.
4. Whisper `large-v3-turbo` auf der CPU, Python 3.12 in eigener Umgebung.
5. Claude-Anbindung über Claude Code im Hintergrund, es wird nur Transkripttext übertragen. Lokale Regeln funktionieren ohne Internet.
6. Lautheitsziel −14 LUFS.
7. Schriften als lokale Dateien.
8. Testvideo `7.mp4`.

**Offener Punkt: ein Video oder mehrere Clips pro Projekt?**
Dein Auftrag spricht von einzelnen Videos, im Ordner liegen aber sieben Clips und ein Unterordner mit Szenen.

- **Variante A (mein Vorschlag):** In der ersten Version hat ein Projekt genau ein Quellvideo. Das Datenmodell führt Abschnitte aber schon mit Quell-Kennung, sodass mehrere Clips später ohne Umbau dazukommen können.
- **Variante B:** Mehrere Clips pro Projekt von Anfang an, mit Reihenfolge und Übergängen. Das macht Schnittplanung und Oberfläche spürbar aufwendiger (grob 3–4 Stunden mehr) und verschiebt das erste fertige Video nach hinten.

Ohne andere Ansage baue ich Variante A.

**Entschieden am 7. Dezember 2026:** Mit der Freigabe von Phase 2 kam keine andere Ansage, gebaut wird Variante A.

---

## 12. Stand der Umsetzung

### Phase 2 Grundsystem: umgesetzt am 7. Dezember 2026

| Baustein | Ergebnis |
|---|---|
| Repository und Struktur | lokales Git-Repository, Ordnerstruktur, Rohmaterial und Arbeitsdaten von Git ausgenommen |
| Remotion | Version 4.0.549, Komposition `TalkingHead` mit 1080 × 1920 und 30 fps als Grundgerüst, Standbild-Rendering getestet |
| FFmpeg | Analyse mit ffprobe, Arbeitskopie mit fester Bildrate und eingerechneter Drehung, Tonspur für die Transkription |
| Python | eigene Umgebung mit Python 3.12 unter `python/.venv`, faster-whisper 1.2.1 |
| Transkription | Wörter mit Zeitstempeln, Satzbildung, `transcript.json` und `transcript.srt` |
| Bedienung | Kommandozeile `studio.cmd` mit `check-env`, `import`, `transcribe`, `list` |
| Einrichtung | `scripts/setup.ps1` und README |

Messung mit dem Testvideo `7.mp4` (57 Sekunden):

| Schritt | Ergebnis |
|---|---|
| Import | 25 s, Arbeitskopie 1080 × 1920, konstant 30 fps, Bild und Ton beginnen bei 0 |
| Transkription | Modell laden 4 s, Erkennung 17 bis 18 s (gut 3-fache Echtzeit), 92 Wörter in 15 Sätzen, Sprache Deutsch |
| Originale | alle 11 Dateien im Rohmaterial-Ordner vor und nach dem Lauf identisch (SHA-256, Größe, Änderungsdatum) |

Abweichungen vom Plan:

1. **PyAV ist auf 18.1.1 festgeschrieben.** faster-whisper 1.2.1 läuft nicht mit PyAV 19. Zusätzlich hält `requirements.lock.txt` den getesteten Stand aller Python-Pakete fest.
2. **Die Umgebungsprüfung ist kein eigenes PowerShell-Skript**, sondern der Befehl `.\studio.cmd check-env`. So gibt es nur eine Stelle, die die Werkzeuge kennt, und sie ist mitgetestet.
3. **Das Whisper-Modell wird schon bei der Einrichtung geladen**, nicht erst beim ersten Transkriptionslauf. Der erste Lauf wartet dadurch nicht auf 1,6 GB Download.
4. **`studio.cmd` als Startdatei**, weil PowerShell bei `npm run … -- …` die Optionen nicht durchreicht.
5. **Untertitel ohne Einzelwort-Reste.** Am echten Video stand ein einzelnes Schlusswort 0,18 s allein. Die letzten beiden Untertitel eines Satzes werden jetzt ausgeglichen.

Nach Phase 2 noch offen und für die folgenden Phasen vorgesehen: `config/design.json`, Videokomposition mit Untertiteln, Bauchbinde und Logo, Export, Schnittplanung, Oberfläche, Qualitätsprüfung nach dem Export.

### Phase 3 Erste Videokomposition: umgesetzt am 7. Dezember 2026

| Baustein | Ergebnis |
|---|---|
| Gestaltungssystem | `config/design.json` mit Schriften, Farben, Schutzrändern, Untertiteln, Bauchbinde, Logo und Zoom. Streng geprüft, unbekannte Felder sind Fehler |
| Entscheidungen je Video | `projects/<projekt>/edit.json`: Bildausschnitt, Zooms, Bauchbinden, Untertitel und Logo an/aus, Abweichungen von der Gestaltung |
| Komposition | `TalkingHead`, vollständig aus Daten aufgebaut, Länge aus der Bildspur der Arbeitskopie |
| Untertitel | Seiten aus den Wort-Zeitstempeln, höchstens 2 Zeilen, gesprochenes Wort farbig hervorgehoben, Einblendung „pop“ |
| Bauchbinde | Fläche mit Akzentbalken, Einblendung „slide“, Lage in einer Ecke innerhalb der Schutzränder |
| Logo | Datei aus `assets/logos/`, Ecke, Breite, Deckkraft, Einblendung. Mitgeliefert ist ein neutraler Platzhalter |
| Bildausschnitt und Zoom | Vergrößerung und Blickpunkt für das ganze Video, dazu zeitlich begrenzte Zooms mit weichem Übergang. Schwarze Ränder sind ausgeschlossen |
| Export | `studio render`: MP4 mit H.264 und AAC, 1080 × 1920, 30 fps, Lautheit −14 LUFS, fortlaufend nummeriert, Untertiteldatei daneben, Bericht unter `analysis/` |
| Entwurf und Kontrollbilder | `studio render --draft` (halbe Auflösung) und `studio still` (einzelne Bilder als PNG) |
| Vorschau | `studio preview` öffnet das Projekt im Remotion Studio, als Übergang bis zur Oberfläche |
| Schrift | Inter als lokale Datei (SIL Open Font License), 133 KB |

Messung mit dem Testvideo `7.mp4` (57 Sekunden, 1706 Bilder):

| Schritt | Ergebnis |
|---|---|
| Fertiges Video | 134 bis 142 s, davon Rendern 128 bis 135 s (12,6 bis 13,4 Bilder pro Sekunde), also rund das 2,4-Fache der Videolänge. Datei 92 MB |
| Entwurf | 101 s, davon Rendern 98 s (17,5 Bilder pro Sekunde). Datei 7 MB |
| Kontrollbild | 5 s |
| Prüfung der fertigen Datei | 1080 × 1920, H.264, yuv420p, alle 1706 Bilder exakt gleich lang, 56,87 s, AAC 48 kHz, ohne Abweichung |
| Lautheit | Original −14,47 LUFS, fertige Datei −14,0 LUFS (unabhängig mit `ebur128` nachgemessen), Spitze −0,8 dBTP |
| Gleichlauf | Ton der fertigen Datei gegen die Arbeitskopie: Versatz 0,00 ms. Bildinhalt zeitgleich zur Arbeitskopie (SSIM 0,99, mit einem Bild Versatz 0,93) |
| Originale | alle 11 Dateien im Rohmaterial-Ordner weiterhin identisch (SHA-256, Größe, Änderungsdatum) |
| Tests | 237 Unit- und Integrationstests, 25 Python-Tests, 18 Render-Tests, Typprüfung: alle bestanden |

Abweichungen vom Plan:

1. **Eigene Datei `edit.json` statt Einträgen in `project.json`.** `project.json` beschreibt, was importiert wurde, `edit.json`, wie gerendert wird. So bleibt die Importbeschreibung unverändert, wenn an der Gestaltung gearbeitet wird.
2. **Eigene Berechnung der Untertitel-Seiten statt `@remotion/captions`.** Das Paket fasst Wörter nach ihrem zeitlichen Abstand zusammen, nicht nach Zeilenlänge und Satzgrenzen. Die eigene Berechnung hält Zeilenlänge und Zeilenzahl aus `design.json` ein und ist als reine Funktion getestet. Das Paket steht deshalb nicht in `package.json` und wird vom Projekt nicht benutzt (es liegt nur als Bestandteil des Remotion Studios in `node_modules`).
3. **Ein Paket mehr als geplant:** `@remotion/media` für das Video in der Komposition, in Version 4.0.549 wie alle Remotion-Pakete. `@remotion/fonts` für die lokalen Schriften war geplant und ist jetzt in Gebrauch.
4. **Remotions öffentlicher Ordner ist `assets/`**, nicht `public/`. Schriften und Logos liegen damit an einer Stelle.
5. **Eine Schrift statt zwei bis drei.** Inter deckt Untertitel und Bauchbinde ab. Weitere Schriften lassen sich als Datei ergänzen.
6. **Lautheit und Formatprüfung sind schon in Phase 3 Teil des Exports**, nicht erst in Phase 6. Die übrigen Prüfungen aus Abschnitt 9 (Untertitel-Synchronität per erneuter Transkription, Einblendungen, schwarze Abschnitte, Lautheit an der fertigen Datei) bleiben für Phase 6.
7. **Der Ton wird getrennt vom Bild gerendert und erst am Ende einmal als AAC kodiert.** Der erste Ansatz (unkomprimierter Ton in einer Matroska-Zwischendatei) führte zu ungleich langen Bildern (abwechselnd 33 und 34 ms), weil Remotion sein internes Zwischenvideo dann als Matroska anlegt und Matroska Zeitstempel auf Millisekunden rundet. Die Exportprüfung hat das am echten Video gemeldet. Jetzt schreibt Remotion das Bild als MP4 und den Ton als WAV (`separateAudioTo`), FFmpeg führt beides zusammen. Die Prüfung misst seitdem die Länge jedes einzelnen Bildes, weil der Vergleich von Nenn- und Durchschnittsbildrate den Fehler bei manchen Videolängen übersehen hätte.
8. **Wiederholung bei vorübergehenden Netzwerkfehlern des Render-Browsers.** Einmal trat `net::ERR_NO_BUFFER_SPACE` beim Laden der Komposition auf, in sechs weiteren Läufen nicht mehr. Die Messung zeigte keine Ursache im eigenen Code (19 Verbindungen zum Medienserver für das ganze Video). Solche Fehler werden bis zu dreimal neu versucht und im Bericht vermerkt.
9. **`captions.outlineWidth` meint die sichtbare Konturbreite.** Technisch wird die doppelte Breite gezeichnet, weil die innere Hälfte von der Schrift verdeckt wird.

Bekannte Einschränkungen nach Phase 3:

- Die Lautheit wurde beim Testvideo dynamisch statt gleichmäßig angepasst, weil die Spitzen des Originals bei −0,13 dBTP liegen und gleichmäßiges Anheben die Grenze überschritten hätte. Das entscheidet FFmpeg von selbst, die Ausgabe nennt es.
- Der Spitzenpegel im Bericht gilt vor der AAC-Kodierung (−1,0 dBTP), an der fertigen Datei gemessen sind es −0,8 dBTP.
- Bauchbinde und Logo des Testprojekts sind Platzhalter („Vorname Nachname“, neutrales Logo).
- Die Vorschau zeigt den Stand beim Start, Änderungen brauchen einen Neustart. Das Remotion Studio ist, solange es läuft, auch aus dem lokalen Netz erreichbar.
- Der erste Export des Testvideos (`testvideo-bruecke-7-v001.mp4`) stammt aus der Zeit vor der Korrektur aus Punkt 7 und hat die ungleichen Bildabstände. Gültig ist `v002`.

Noch offen und für die nächsten Phasen vorgesehen: Schnittplanung mit Freigabe, Oberfläche, Qualitätsprüfung nach dem Export.

### Phase 4 Schnittautomatisierung: umgesetzt am 7. Dezember 2026

| Baustein | Ergebnis |
|---|---|
| Schnittplan | `projects/<projekt>/cutplan.json`: jeder Vorschlag mit Start, Ende, Art, Grund, Herkunft (Regel, Claude, Nutzer), Wortlaut, Satznummern und Entscheidung (vorgeschlagen, entfernt, behalten), dazu Claude-Analyse und Freigabe. Streng geprüft, die lesbare Fassung steht in `analysis/<projekt>/schnittplan.txt` |
| Lokale Regeln | stille Sprechpausen, Wiederholungen und erste Anläufe, abgebrochene Sätze, Füllwörter am Satzrand. Ohne Internet |
| Stille-Messung | FFmpeg misst die stillen Stellen der Arbeitskopie, Ergebnis in `analysis/<projekt>/stille.json` |
| Claude-Analyse | auf Wunsch (`--claude`): unnötige Passagen, stärkste Aussagen, dramaturgischer Aufbau, Ideen für Texteinblendungen. Übertragen wird nur der Satztext mit Satznummern |
| Zeitumrechnung | Schnitte auf ganze Bilder, nach innen gerundet. Untertitel, Bauchbinden, Zooms und Untertiteldatei folgen der geschnittenen Zeit |
| Prüfen und Entscheiden | `studio cut show`, `remove`, `keep`, `set`, `add`. Grenzen mitten im Wort werden abgelehnt |
| Bearbeitungsvorschau | `studio render --draft --cut-preview`: Entwurf mit den geplanten Schnitten, im Bild durchgehend als nicht freigegeben gekennzeichnet, mit einer Marke nach jedem Schnitt. Auch für `still` und `preview` |
| Freigabe | `studio cut approve`. Jede spätere Änderung nimmt die Freigabe zurück, jeder freigegebene Stand wird nummeriert abgelegt |
| Export mit Schnitt | nur mit freigegebenem Plan. Tonblende von 8 ms je Seite an jeder Schnittstelle, Bericht mit angewendeten Schnitten, Untertiteldatei passend zum Schnitt |
| Umgebungsprüfung | `check-env` prüft Claude Code als freiwilliges Werkzeug |

Messung mit dem Testvideo `7.mp4` (57 Sekunden, 1706 Bilder):

| Schritt | Ergebnis |
|---|---|
| Schnittplan nur mit lokalen Regeln | 2,8 s einschließlich Stille-Messung, 3 Vorschläge (stille Pausen), zusammen 4,2 s |
| Schnittplan mit Claude-Analyse | 5 Vorschläge: 3 stille Pausen (Regel), 2 unnötige Passagen (Claude, Antwort im ersten Versuch verwertbar). Alle zusammen kürzen von 56,9 s auf 39,2 s |
| Schnittvorschau (Entwurf, 540 × 960) | 66 s, davon Rendern 63 s (18,7 Bilder pro Sekunde). 39,2 s lang, 5 MB, Prüfung ohne Abweichung |
| Fertiges Video mit allen 5 Schnitten | 95 s, davon Rendern 88 s (13,3 Bilder pro Sekunde). 1080 × 1920, 1177 Bilder, 39,23 s, 62 MB, Prüfung ohne Abweichung. Gemessen in einer Wegwerf-Kopie des Projekts |
| Lautheit mit Schnitt | −13,71 LUFS vor, −13,97 LUFS nach der Anpassung, Spitze −1,0 dBTP (dynamisch angepasst) |
| Gleichlauf nach dem Schnitt | Ton aller sechs behaltenen Abschnitte liegt gegenüber der Arbeitskopie genau am berechneten Ort (Versatz 0,00 ms, Korrelation 0,99 bis 1,00). Erstes und letztes Bild jedes Abschnitts stimmen mit dem erwarteten Bild der Arbeitskopie überein (SSIM 0,98 bis 0,99, die Nachbarbilder liegen mit 0,90 bis 0,97 darunter) |
| Tonblende | an allen fünf Schnittstellen fällt der Pegel für einen Moment auf nahezu null (Spitze 0,0003 bis 0,003 bei 0,006 bis 0,03 Umgebungspegel, Vollaussteuerung = 1) |
| Untertiteldatei | 12 statt 17 Untertitel, jeder um genau die davor entfernte Zeit verschoben (9,10 s, 9,70 s, 14,03 s, 14,70 s, 17,63 s) |
| Originale | alle 11 Dateien im Rohmaterial-Ordner weiterhin identisch (SHA-256, Größe, Änderungsdatum) |
| Tests | 458 Unit- und Integrationstests, 25 Python-Tests, 40 Render-Tests, Typprüfung: alle bestanden |

Abweichungen vom Plan:

1. **Pausen werden nur gekürzt, wo der Ton gemessen still ist.** Der Plan nannte lange Pausen aus den Wortabständen. Wortabstände allein reichen nicht: Zwischen zwei Wörtern kann gelacht, geklatscht oder etwas gezeigt werden. Im Testvideo liegen zwischen Satz 2 und Satz 3 knapp neun Sekunden ohne Worte, aber nicht ohne Ton. Dort schlägt die Regel deshalb nichts vor. Solche Stellen lassen sich mit `cut add` von Hand aufnehmen.
2. **Die Schnittvorschau ist eine bewusste Ausnahme** von „ohne Freigabe wird nichts gerendert, was vom ungeschnittenen Video abweicht“. Ohne sie ließe sich ein Schnitt nur am Text beurteilen. Sie entsteht nur auf ausdrücklichen Wunsch, nur als Entwurf in halber Auflösung, trägt durchgehend die Kennzeichnung „SCHNITTVORSCHAU · nicht freigegeben“ und liegt nie im Ausgabeordner.
3. **Auch ein gewöhnlicher Entwurf wird abgelehnt, solange der Plan nicht freigegeben ist.** Sonst sähe ein ungeschnittener Entwurf aus wie das Ergebnis des Schnitts. Wer ohne Schnitte rendern will, sagt das mit `--uncut`. Standbild und Vorschau zeigen in diesem Fall ungeschnitten und weisen darauf hin.
4. **Die Tonblende läuft als eigener Schritt nach dem Rendern,** nicht in der Komposition: einmal über die unkomprimierte Tonspur, vor der Lautheitsanpassung, auf das Sample genau. Außerhalb der Blenden bleibt der Ton Bit für Bit gleich. Entwürfe haben keine Blende.
5. **Die Untertiteldatei für geschnittene Videos entsteht in TypeScript,** nicht in Python. Der Export kennt die umgerechneten Zeiten, ein weiterer Python-Aufruf nur für die Datei wäre ein Umweg. Ein Test vergleicht beide Wege an denselben Daten.
6. **Füllwörter werden nur am Satzrand vorgeschlagen,** und nur, wenn eine kleine Pause sie vom Satz trennt. Mitten im Satz wäre der Schnitt hörbar.
7. **Zusätzliche Dateien für die Nachvollziehbarkeit:** `stille.json`, `schnittplan.txt`, je Freigabe `schnittplan-freigabe-vNNN.json` und `.txt`, bei neuem Transkript `schnittplan-veraltet-vNNN.*`.
8. **Ein Plan zu einem älteren Transkript gilt als veraltet.** Der Plan merkt sich, zu welchem Transkript er gehört. Nach einer neuen Transkription lässt er sich nicht mehr ändern oder anwenden, `cut propose` legt ihn beiseite und beginnt neu.
9. **Claude Code läuft als reiner Textdienst:** `claude -p` mit festem Antwortformat (`--json-schema`), ohne Werkzeuge, ohne MCP-Server, ohne Einstellungen des Nutzers, ohne gespeicherte Sitzung, in einem leeren Ordner. Die Anfrage kommt über die Standardeingabe.

Bekannte Einschränkungen nach Phase 4:

- **Für das echte Testvideo gibt es noch keinen geschnittenen Export.** Der Schnittplan liegt mit fünf offenen Vorschlägen vor, entscheiden und freigeben ist Sache des Nutzers. Der Export mit Schnitt ist an einer Wegwerf-Kopie des Projekts und in den Render-Tests geprüft.
- Die Ideen für Texteinblendungen stehen nur im Schnittplan. Eine eigene Einblendung für freien Text gibt es noch nicht, übernehmen lässt sich eine Idee derzeit nur als Bauchbinde in `edit.json`.
- Der im Plan als Möglichkeit genannte leichte Zoomwechsel am Schnitt ist nicht gebaut. Ein Schnitt ist ein harter Bildwechsel. Ein Zoom lässt sich über `edit.json` von Hand an die Stelle legen.
- Die Regeln erkennen Wiederholungen nur zwischen aufeinanderfolgenden Sätzen. Inhaltliche Wiederholungen mit anderen Worten findet nur die Claude-Analyse.
- Bedient wird der Schnittplan bis zur Oberfläche über die Kommandozeile.

Noch offen und für die nächsten Phasen vorgesehen: Oberfläche, Qualitätsprüfung nach dem Export.

### Phase 5 Benutzeroberfläche: umgesetzt am 7. Dezember 2026

Start: Doppelklick auf `start.bat` oder `.\studio.cmd ui`. Ein Programm startet Server und Oberfläche und öffnet den Browser unter `http://127.0.0.1:5177`.

| Baustein | Ergebnis |
|---|---|
| Zentrale Steuerung | Ablauf in fünf Schritten (Video, Transkript, Schnitt, Gestaltung, Export) mit dem Stand jedes Schritts und dem Hinweis, was als Nächstes ansteht. Projekt und Schritt stehen in der Adresse, Zurück und Vor im Browser funktionieren |
| A. Video | Datei aus `input/` wählen, hochladen (Dateidialog oder Ablegen) oder Pfad angeben. Vor dem Import Vorschau, technische Daten und Projektname. Liste der vorhandenen Projekte mit ihrem Stand |
| B. Transkript | „Analysieren“ startet Spracherkennung und Schnittvorschläge in einem Lauf, auf Wunsch mit Claude. Erkannte Sprache, Sätze mit Zeitmarken (Klick spielt den Satz ab), einzelne Sätze korrigieren und Korrektur zurücknehmen |
| C. Schnitt | Transkript mit allen Vorschlägen an Ort und Stelle. Je Vorschlag Entfernen, Behalten, Ansehen, Zeiten ändern. Eigenen Schnitt aufnehmen, alle offenen auf einmal entscheiden, Plan freigeben. Länge vorher und nachher |
| D. Gestaltung | Bildausschnitt mit Rahmen über dem ganzen Quellbild (verschieben, vergrößern, Anteil des abgeschnittenen Bildes, Warnung ab der Hälfte), Zooms, vier Untertitelstile, Schrift, Größe und Lage, Farben, Logo wählen oder hochladen, Bauchbinden, Texteinblendungen, Art der Bewegung für Untertitel, Bauchbinde, Texteinblendung und Logo. Abweichungen von der Vorgabe sind gekennzeichnet und lassen sich zurücksetzen |
| E. Export | Ausgabeformat, mit oder ohne Schnitt, Entwurf, gekennzeichnete Schnittvorschau, fertiges Video. Fortschritt mit Schritt und Prozent, Liste der fertigen Videos und Entwürfe mit Prüfergebnis, Abspielen im Browser, Ergebnisordner öffnen |
| Sofort-Vorschau | `@remotion/player` mit derselben Komposition wie der Export. Drei Ansichten: ungeschnitten, geplante Schnitte, freigegeben. Leiste mit den Schnittstellen |
| Server | Express, nur auf `127.0.0.1`. Ruft dieselben Dienste auf wie die Kommandozeile. Lange Arbeiten als Auftrag mit Fortschritt, immer nur einer zur selben Zeit. Schutz vor Anfragen fremder Webseiten |
| Textkorrekturen | getrennt vom Ergebnis der Spracherkennung gespeichert (`transcript.roh.json`, `transcript.korrekturen.json`), `transcript.json` wird aus beidem berechnet |
| Texteinblendungen | neuer Baustein der Komposition: freier Text mit Beginn und Dauer (`edit.json`: `textOverlays`), Aussehen in `design.json` (`textOverlay`). Ideen aus der Claude-Analyse lassen sich mit einem Klick übernehmen und danach bearbeiten |
| Gestaltung als Vorgabe | „Als Vorgabe für alle Videos speichern“ schreibt `config/design.json` und legt den vorigen Stand nummeriert unter `analysis/gestaltung/` ab |

Messung, alles in einer Wegwerf-Kopie des Projekts (eigene Datenwurzel), damit der echte Schnittplan und die echte Gestaltung unberührt bleiben:

| Schritt | Ergebnis |
|---|---|
| Vorschau im Browser | läuft bei 1080 × 1920 in Echtzeit (6,0 s Video in 6,0 s). Die im Plan als Möglichkeit genannte leichte Vorschaukopie ist deshalb nicht gebaut |
| Import über die Oberfläche | 5 bis 6 s für Videos von 11 bis 14 s, auch aus einem Pfad mit Leerzeichen und Umlauten |
| Hochladen | Kopie in `input/` mit derselben Prüfsumme (SHA-256) wie die Quelldatei |
| „Analysieren“ | 12 bis 14 s für Videos von 11 bis 14 s (Spracherkennung und Schnittvorschläge mit lokalen Regeln) |
| Entwurf des geschnittenen Testvideos | 69 s für 39,7 s Video |
| Fertiges Video aus der Oberfläche | 93 s für das geschnittene Testvideo (39,7 s, 1080 × 1920), 31 s für ein ungeschnittenes Video von 11,2 s. Prüfung der fertigen Datei ohne Abweichung |
| Schnittvorschau | 20 s für ein Video von 11 Sekunden |
| Originale | alle 11 Dateien im Rohmaterial-Ordner weiterhin identisch (SHA-256, Größe, Änderungsdatum) |
| Echtes Projekt | Schnittplan unverändert mit fünf offenen Vorschlägen und ohne Freigabe, `edit.json`, `config/design.json` und `assets/logos/` von den Prüfungen im Browser nicht berührt |
| Tests | 658 Unit- und Integrationstests, 25 Python-Tests, 41 Render-Tests, Typprüfung: alle bestanden |

Im Browser an der Kopie durchgespielt: Projekt öffnen und wechseln, Import über Pfad und über Hochladen, Analyse, Satz korrigieren und Korrektur zurücknehmen (mit Warnung bei geänderter Wortzahl), neu transkribieren mit Rückfrage, veralteten Plan neu berechnen, Vorschläge einzeln entscheiden, Stelle ansehen, Zeiten ändern (abgelehnt, weil mitten im Wort), eigenen Schnitt aufnehmen (angenommen und abgelehnt), Plan freigeben, Bildausschnitt mit der Maus ziehen, Untertitelstil wechseln, Schriftgröße ändern, Logo hochladen, Bauchbinde anlegen, Idee von Claude als Texteinblendung übernehmen, Gestaltung als Vorgabe speichern und auf die Vorgabe zurücksetzen, Entwurf, Schnittvorschau und fertiges Video rendern, fertiges Video im Browser abspielen, Adresse und Zurück im Browser, schmale Fenster (820 und 600 Bildpunkte). Nicht jeder einzelne Regler wurde bewegt: Farben, Zooms und die Einstellungen der Bauchbinde sind über die Tests der Rechenlogik und der Speicherung abgedeckt, im Browser nur angesehen.

Abweichungen vom Plan:

1. **Ohne `@vitejs/plugin-react`.** Vite läuft eingebettet im Server und übersetzt die Oberfläche beim Abruf. Das Plugin brächte nur das automatische Nachladen beim Entwickeln und wäre eine Abhängigkeit mehr. Neu dazugekommen sind damit drei Pakete: `express`, `vite` und `@remotion/player` (Version 4.0.549 wie alle Remotion-Pakete), für die Typprüfung außerdem `@types/express`. Alle stehen in `package.json`, `scripts/setup.ps1` installiert sie mit `npm install`.
2. **Kein Build-Schritt und keine getrennten Prozesse.** Server und Oberfläche sind ein Programm auf einem Port. `start.bat` startet genau das.
3. **Ein Ausgabeformat.** Die Auswahl im Export ist vorhanden, eingerichtet ist Hochkant 9:16 mit 1080 × 1920. Weitere Formate bräuchten eigene Schutzränder und Lagen in der Gestaltung und sind nicht Teil der Definition of Done.
4. **„Analysieren“ als ein Knopf.** Spracherkennung und Schnittvorschläge laufen als ein Auftrag, weil der gewünschte Ablauf nur fünf Handgriffe haben soll. Beides lässt sich weiterhin einzeln auslösen.
5. **Texteinblendungen sind ein eigener Baustein** mit eigener Lage und eigenem Aussehen, statt Ideen nur als Bauchbinde übernehmen zu können (Einschränkung aus Phase 4).
6. **Ein Plan ohne Vorschläge braucht keine Freigabe.** Findet die Analyse nichts zu kürzen, gibt es nichts zu entscheiden. Die Oberfläche führt dann direkt zur Gestaltung, der Export rendert das ganze Video.
7. **Die Ansichten der Oberfläche haben keine automatischen Tests.** Getestet sind der Server mit allen Routen und die Rechenlogik der Oberfläche als reine Funktionen. Die React-Ansichten selbst sind im Browser geprüft. Eine Testumgebung für Ansichten (jsdom, Testing Library) wären zwei weitere Abhängigkeiten gewesen.
8. **Aufträge lassen sich nicht abbrechen.** Ein laufender Import, eine Analyse oder ein Export endet nur mit dem Programm.

Bei der Prüfung im Browser gefunden und behoben: Die Adresse folgte Zurück, Vor und Lesezeichen nicht. Nach neuer Transkription und neuem Vorschlag gingen Entscheidungen und eigene Schnitte ohne Hinweis verloren (der alte Plan wird aufgehoben, jetzt sagt die Oberfläche das und nennt die Datei). Ein Plan ohne Vorschläge verlangte eine Freigabe. Die Meldung zu einer Grenze mitten im Wort begann mit „Der Ende des Schnitts“. Ein abgelehntes Zeitfeld zeigte weiter die abgelehnte Zahl. Dazu Zählformen („1 Sätze“), das Verhalten der Vorschau nach einer Freigabe und die Darstellung in schmalen Fenstern.

Bekannte Einschränkungen nach Phase 5:

- **Nicht geprüft:** der Ton der fertigen Videos nach Gehör (gemessen sind Format, Lautheit und Länge), der Knopf „Ergebnisordner öffnen“ im Browser (er öffnet ein Fenster des Explorers; die Route dahinter ist getestet), das Ablegen einer Datei mit der Maus (geprüft ist der Dateidialog), die Analyse mit Claude aus der Oberfläche heraus (geprüft mit einer Attrappe in den Servertests und in Phase 4 über die Kommandozeile) und das selbsttätige Öffnen des Browsers beim Start (`start.bat` ist mit `--no-open` gelaufen: Server und Oberfläche antworten, das echte Projekt wurde dabei nur gelesen).
- **Für das echte Testvideo gibt es weiterhin keinen geschnittenen Export.** Entscheiden und Freigeben ist Sache des Nutzers, jetzt in der Oberfläche unter „Schnitt“.
- Zwei Browserfenster auf demselben Projekt gleichen sich nicht ab. Jedes zeigt den Stand, den es zuletzt geladen hat.
- Die Reihenfolge der Sätze, Wort-Zeitmarken und das Zusammenlegen oder Teilen von Sätzen lassen sich nicht bearbeiten, nur der Wortlaut eines Satzes.
- Schriften lassen sich in der Oberfläche auswählen, aber nicht hochladen. Neue Schriftdateien kommen wie bisher nach `assets/fonts/` und in `design.json`.
- Die übrigen Prüfungen aus Abschnitt 9 (Untertitel-Synchronität per erneuter Transkription, Einblendungen an den geplanten Stellen, schwarze oder eingefrorene Abschnitte, Lautheit an der fertigen Datei) bleiben für Phase 6.

Noch offen und für die nächste Phase vorgesehen: Durchlauf mit dem echten Video, Qualitätsbericht nach dem Export, Geschwindigkeit, Abnahme gegen die acht Punkte der Definition of Done.

### Phase 6 Tests und Qualitätsprüfung: umgesetzt und abgenommen am 8. Dezember 2026

Nach jedem Export eines fertigen Videos läuft jetzt die Qualitätsprüfung aus Abschnitt 9. Das Ergebnis steht in der Ausgabe von `studio render`, in der Oberfläche beim Video und als `analysis/<projekt>/<projekt>-vNNN.qc.json`. Ein vorhandenes Video lässt sich mit `.\studio.cmd qc <projekt>` oder „Erneut prüfen“ noch einmal prüfen.

| Prüfpunkt aus Abschnitt 9 | Umsetzung |
|---|---|
| Dateiformat, Codec, Auflösung, Bildrate, Videolänge | Prüfpunkt „Dateiformat“: `verifyExport` an der fertigen Datei, einschließlich der Länge jedes einzelnen Bildes und der Soll-Länge nach dem Schnittplan auf ein Bild genau |
| Tonspur, Lautstärke | Prüfpunkt „Ton“: Lautheit und Spitzenpegel der fertigen Datei nach EBU R 128. Fehler bei fehlender oder stummer Tonspur und bei einer Spitze über der Grenze, Hinweis bei mehr als 1 LU Abstand zum Ziel |
| Untertitel-Synchronität | Prüfpunkt „Untertitel“: Das fertige Video wird mit dem Modell `base` erneut transkribiert. Die Wortanfänge werden mit den eingeblendeten Untertiteln verglichen, für das ganze Video und für jeden Abschnitt zwischen zwei Schnitten. Erlaubt sind 0,25 s |
| Bildausschnitt | Prüfpunkt „Bildausschnitt“: Kontrollbilder gegen das Bild, das Quellvideo und Bildausschnitt erwarten lassen. Schwarze Ränder und Abweichungen außerhalb der Einblendungen sind Fehler, der abgeschnittene Anteil des Quellbildes wird ausgewiesen |
| Overlays vorhanden | Prüfpunkt „Einblendungen“: An jedem geplanten Zeitpunkt wird die Fläche der Einblendung mit dem Quellbild verglichen. Bauchbinden, Texteinblendungen und Logo vollständig, Untertitel als Stichprobe |
| Exportfehler | Prüfpunkte „Schwarzbild und Standbild“ (schwarze Abschnitte ab 0,5 s, eingefrorene ab 1,5 s, soweit das Quellvideo sie nicht genauso hat) und „Ablauf des Exports“ (Prüfergebnis und Hinweise aller Schritte aus dem Exportbericht) |

Dazu gekommen ist, was die Prüfung aufgedeckt hat: Der Spitzenpegel der fertigen Datei lag nach der AAC-Kodierung über der eingestellten Grenze (bekannt seit Phase 3). Der Export misst jetzt an der fertigen Datei nach und kodiert den Ton bei Bedarf mit mehr Abstand neu, höchstens dreimal. Das Bild wird dabei nur kopiert.

**Rendergeschwindigkeit** (Risiko aus Abschnitt 10). Gemessen am geschnittenen Testvideo (39,7 s, 1080 × 1920) in einer Wegwerf-Kopie, die ganze Messreihe steht in der [README](../README.md#abstimmung-der-rendergeschwindigkeit):

| Einstellung | Renderdauer |
|---|---|
| bisher: 6 parallele Tabs (Vorgabe von Remotion), Bild in Software | 105 s |
| 3 Tabs, Bild in Software | 88 und 92 s |
| 3 Tabs, Bild über die Grafikkarte (`export.gl: "angle"`) | 74 und 73 s |
| 10 Tabs, Bild in Software | 122 s |

Mehr Tabs sind auf diesem Rechner langsamer, die Grafikkarte (Radeon RX 550) ist bei jeder Tab-Zahl schneller als Software. Eingestellt sind `concurrency: 3` und `gl: "angle"`. Das Bild ist gleichwertig: Die Qualitätsprüfung besteht, der Vergleich mit dem in Software gerenderten Video ergibt SSIM 0,990 (zwei Software-Läufe untereinander 0,998). Am echten ungeschnittenen Video (56,9 s) dauert das Rendern damit 104 s statt 128 bis 135 s.

**Durchlauf mit dem echten Video.** Der ganze Ablauf wurde in der Oberfläche an einer frischen, leeren Datenwurzel durchgespielt (nur Konfiguration, Gestaltung, Schriften und Logo, eigener Port), damit Entscheiden und Freigeben nicht am echten Projekt geschieht. Quelle war das Original `rohmaterial\video brücke\7.mp4`, es wurde nur gelesen.

| Schritt | Ergebnis |
|---|---|
| 1. Video auswählen | Import über den Pfad der Datei: 29 s, Arbeitskopie 56,9 s |
| 2. Analyse starten | 23 s: Deutsch erkannt, 15 Sätze, 92 Wörter, drei Schnittvorschläge (Sprechpausen) |
| 3. Schnittvorschlag kontrollieren | zwei Vorschläge entfernt, einer behalten, Plan freigegeben: 53,3 s statt 56,9 s |
| 4. Gestaltung | Bildausschnitt 1,15-fach vergrößert und verschoben, Logo in die Ecke oben links, eine Bauchbinde (1 bis 5 s), eine Texteinblendung (24,5 bis 27,5 s) |
| 5. Export, Entwurf | 540 × 960 in 73 s, davon Rendern 70 s (22,9 Bilder pro Sekunde), Datei geprüft |
| 5. Export, fertiges Video | 1080 × 1920, H.264 und AAC, 53,3 s, 73 MB. Export 109 s, davon Rendern 98 s (16,3 Bilder pro Sekunde). Der Ton wurde zweimal kodiert, die Spitze der Datei liegt bei −1,01 dBTP (Grenze −1), die Lautheit bei −14,1 LUFS |
| Qualitätsprüfung | lief von selbst nach dem Export, 18 s: alle 7 Prüfungen bestanden. 74 von 92 Wörtern wiedererkannt, Untertitel im Mittel 0,00 s neben der Sprache, Bild an 29 Stellen gleich dem Quellvideo, 24 % des Quellbildes abgeschnitten (das entspricht der Vergrößerung), gefunden: 12 von 23 Untertiteln als Stichprobe, die Bauchbinde, die Texteinblendung, das Logo. „Erneut prüfen“ in der Oberfläche: 16 s, gleiches Ergebnis |
| Echtes Projekt | `output/testvideo-bruecke-7/testvideo-bruecke-7-v003.mp4`, ungeschnitten, mit der Gestaltung des Projekts: Export 116 s, davon Rendern 104 s (16,4 Bilder pro Sekunde), Spitze der Datei −1,19 dBTP. Qualitätsprüfung 15 s: alle 7 Prüfungen bestanden, 80 von 92 Wörtern wiedererkannt, Untertitel im Mittel 0,02 s nach der Sprache. Der Prüfbericht liegt unter `analysis/testvideo-bruecke-7/testvideo-bruecke-7-v003.qc.json` |

Nach dem Durchlauf nachgeprüft:

| Was | Ergebnis |
|---|---|
| Originale | alle 11 Dateien im Rohmaterial-Ordner identisch mit dem Stand vor der Phase (SHA-256, Größe, Änderungsdatum), keine neue Datei |
| Echtes Projekt | `cutplan.json` (fünf offene Vorschläge, keine Freigabe), `edit.json`, `project.json`, `transcript.json`, `config/design.json` und das Logo haben dieselbe Prüfsumme wie vor der Phase. Neu sind nur das Video v003 mit Untertiteldatei unter `output/`, seine Berichte unter `analysis/` und ein Kontrollbild unter `projects/testvideo-bruecke-7/renders/` |
| Tests | 800 Unit- und Integrationstests (39 s), 25 Python-Tests, 46 Render-Tests (84 s), Typprüfung: alle bestanden |

**Abnahme gegen die Definition of Done.** Belegt ist jeder Punkt am Durchlauf oben, also am echten Video und über die Oberfläche:

| Nr. | Punkt | Beleg |
|---|---|---|
| 1 | Eigenes Talking-Head-Video importieren | Import des Originals über den Pfad, Arbeitskopie mit gleichmäßig 30 Bildern pro Sekunde. Hochladen über den Dateidialog ist in Phase 5 geprüft |
| 2 | Deutsche Transkription erhalten | Sprache Deutsch erkannt, 15 Sätze mit Zeitmarken je Wort, Untertiteldatei `.srt` neben dem Video |
| 3 | Synchronisierte Untertitel sehen | in der Vorschau und im fertigen Video. Gemessen an der fertigen Datei durch erneutes Abhören: im Mittel 0,00 s (geschnitten) und 0,02 s (ungeschnitten) neben der Sprache, erlaubt sind 0,25 s |
| 4 | Animierte Bauchbinde integrieren | in der Oberfläche angelegt, im fertigen Video an der geplanten Stelle gefunden. Einzelbilder aus dem fertigen Video zeigen, wie sie sich hereinschiebt und wieder verschwindet |
| 5 | Logo einblenden | Ecke in der Oberfläche gewählt, im fertigen Video dort gefunden. Ein eigenes Logo hochladen ist in Phase 5 geprüft |
| 6 | Bildausschnitt einstellen | Vergrößerung und Lage in der Oberfläche geändert. Das fertige Bild gleicht an 29 Stellen dem so berechneten Ausschnitt des Quellvideos |
| 7 | Vorschau des fertigen Videos rendern | Entwurf in halber Auflösung als Datei (73 s), dazu die Vorschau im Browser in Echtzeit |
| 8 | Finales Video als 1080 × 1920 MP4 exportieren | fertige Datei nachgemessen: MP4, H.264, AAC, 1080 × 1920, 30 Bilder pro Sekunde, jedes Bild gleich lang |

Der gewünschte Ablauf aus Abschnitt 11 des Auftrags (Video auswählen, Analyse starten, Schnittvorschlag kontrollieren, Design auswählen, exportieren) sind die fünf Schritte der Oberfläche. Für das 57-Sekunden-Video brauchten die Rechenschritte zusammen rund vier Minuten: Import 29 s, Analyse 23 s, Entwurf 73 s, fertiges Video mit Prüfung 127 s.

Abweichungen vom Plan:

1. **Ein Prüfbericht je fertigem Video** (`<projekt>-vNNN.qc.json`) statt einer einzigen `qc.json`, damit jeder Export seinen eigenen Befund behält.
2. **Entwürfe bekommen nur die Formatprüfung.** Die Qualitätsprüfung läuft für fertige Videos.
3. **Der Gleichlauf der Untertitel wird mit dem kleineren Modell `base` gehört,** nicht mit dem Modell der Transkription. Das hält die Prüfung bei 15 bis 18 s. `base` lag seit Phase 2 für die Tests auf dem Rechner, `scripts/setup.ps1` lädt es jetzt mit. Die Prüfung lädt nie selbst aus dem Netz: Fehlt das Modell, wird dieser eine Prüfpunkt mit einem Hinweis übersprungen.
4. **Neue Einstellung `export.gl`.** Das Rendern über die Grafikkarte stand nicht im Plan, es ist das Ergebnis der Messung. Mit `gl: null` rendert Chrome wie bisher in Software.

In Phase 6 gefunden und behoben:

- **Spitzenpegel über der Grenze** nach der AAC-Kodierung (siehe oben). An echtem Ton bestätigt: −1,0 bis −1,2 dBTP an den fertigen Dateien.
- **Zu viele parallele Render-Tabs.** Die Vorgabe von Remotion (6) war auf diesem Rechner langsamer als 3.
- **Ein zweiter, offener Port.** Das eingebettete Vite öffnete für seine Verbindung zur Seite den Port 24678 auf allen Netzwerkadressen, obwohl das Studio nur von diesem Rechner aus erreichbar sein soll (seit Phase 5, beim Durchlauf an einer Konsolenmeldung aufgefallen). Über diese Verbindung laufen keine Projektdaten, sie dient Vite zum Nachladen der Seite. Jetzt läuft sie über den Server des Studios auf `127.0.0.1`, und ein Test prüft, dass das Programm auf keiner anderen Adresse wartet. Ob der Port vorher von außen tatsächlich erreichbar war, hängt von der Windows-Firewall ab und wurde nicht geprüft.

Nicht geprüft und bekannte Einschränkungen nach Phase 6:

- **Der Ton ist gemessen, nicht gehört.** Lautheit, Spitzenpegel und Gleichlauf sind Messwerte. Ob Tonblenden an den Schnittstellen und die Lautheit angenehm klingen, kann nur ein Mensch beurteilen.
- **Den Durchlauf habe ich in einem ferngesteuerten Browserfenster gemacht,** nicht der Nutzer von Hand. Felder wurden dabei teils per Skript gesetzt, der Bildausschnitt über Regler und Pfeiltasten.
- **Die Analyse mit Claude wurde aus der Oberfläche nicht ausgelöst,** weil dabei der Wortlaut des Transkripts den Rechner verlässt. Geprüft ist sie mit einer Attrappe in den Servertests und in Phase 4 über die Kommandozeile.
- **Für das echte Testvideo gibt es weiterhin keinen geschnittenen Export.** Der Schnittplan des echten Projekts ist unverändert offen, Entscheiden und Freigeben bleibt Sache des Nutzers.
- **Längere Videos sind nicht gemessen.** Das längste Video war 57 s lang. Rendern dauert hier rund das 1,8-Fache der Videolänge. Wie sich Videos von mehreren Minuten bei Speicher und Dauer verhalten, ist offen.
- **Die Messreihe zur Geschwindigkeit hat je Einstellung einen Lauf,** bei den besten Einstellungen zwei. Die Unterschiede zwischen 3 und 4 Tabs liegen in der Streuung.
- **Das Rendern über die Grafikkarte ist nur auf diesem Rechner gelaufen** (Radeon RX 550). Auf anderer Hardware `gl` neu prüfen.
- **Die Schwellen der Qualitätsprüfung stammen von einem Testvideo** und von künstlichen Clips. Bei anderem Material (dunkle Aufnahmen, Musik, sehr ruhiges Bild) können sie zu streng oder zu locker sein.
- **Fünf Tests sind nicht zuerst fehlgeschlagen,** weil der Code schon da war: die beiden Tests zum Abhören mit dem Prüfmodell, der Export über die Grafikkarte, der Test, dass ein alter Prüffehler ruht, sobald ein neueres Video ihn nicht mehr hat, und der Test, dass der Server die Seite der Oberfläche ausliefert. Sie beschreiben das Verhalten, bewiesen haben sie ihre Schärfe nicht.
- Weiterhin offen aus Phase 5: das Ablegen einer Datei mit der Maus, der Knopf „Ergebnisordner öffnen“ im Browser und das selbsttätige Öffnen des Browsers beim Start.

### Nach Phase 6: Erfahrungen aus dem ersten echten Video (8. Dezember 2026)

Das erste Video, das nach der Abnahme entstanden ist, war kein Talking-Head-Video, sondern ein Zusammenschnitt aus mehreren Clips mit Musik, Geräuschen und eingefügten Bildern (`output/brueckenvideo/brueckenvideo-v001.mp4`, 37,2 s). Das Studio hat davon nur Import und Transkription übernommen. Geschnitten und montiert wurde außerhalb mit FFmpeg-Skripten, weil ein Projekt genau ein Quellvideo hat. Daraus sind drei Dinge gefolgt, alle ohne neue Abhängigkeit und ohne Änderung an den Datenformaten der Projekte.

| Was | Befund | Umsetzung |
|---|---|---|
| Zusammengesetzte Wörter mit Bindestrich | Im Transkript, in den Untertiteln und in der Untertiteldatei stand „Fluss -Brücke“ und „Fuß - und“. Ursache: faster-whisper beginnt nicht nur an Leerzeichen ein neues Wort, sondern auch an Satzzeichen (` Fluss` und `-Brücke`), und `words_from_segments` hat das führende Leerzeichen entfernt, bevor feststand, ob das Stück zum Wort davor gehört | Ein Stück ohne führendes Leerzeichen, das mit einem Satzzeichen beginnt, wird an das Wort davor gehängt (Ende vom letzten Teil, Sicherheit vom unsichersten Teil). Am echten Ton von `bruecke-3` nachgeprüft: 106 statt 110 Wörter, in der Untertiteldatei stehen „Fluss-Brücke“, „Fuß- und“, „Lkw-Brücke“ und „Fluss-Wiese“ |
| Prüfung für Videos, die nicht aus dem Studio stammen | Die Qualitätsprüfung braucht Exportbericht und Projekt. Das Brückenvideo wurde deshalb von Hand nachgemessen | `.\studio.cmd qc --file "<datei>"` prüft Format, Lautheit und Spitzenpegel sowie Schwarz- und Standbild mit denselben Messungen und Urteilen. Ohne Quellvideo ist ein ruhiger Abschnitt ein Hinweis und kein Fehler. Die vier Prüfpunkte, die wissen müssen, was das Video zeigen soll, stehen als übersprungen im Bericht. Der Bericht heißt `<name>.dateipruefung.json` und liegt unter `analysis/` |
| Skripte der Montage | Schnittliste und Entwürfe lagen unter `analysis/brueckenvideo/`, die Skripte dagegen im Notizordner der Sitzung, außerhalb des Projekts | Kopien liegen jetzt unter `analysis/brueckenvideo/skripte/`. Die Regel dazu steht in `CLAUDE.md` |

Ergebnis der Dateiprüfung am Brückenvideo: Dateiformat bestanden (MP4, H.264 und AAC, 1080 × 1920, 30 Bilder pro Sekunde, jedes Bild gleich lang), Ton bestanden (−14 LUFS bei Ziel −14, Spitze −2,2 dBTP bei Grenze −1), keine schwarzen oder eingefrorenen Abschnitte, vier Prüfpunkte übersprungen. Die Prüfung dauerte 2,4 s, die Datei ist danach unverändert (SHA-256). Der Bericht liegt unter `analysis/brueckenvideo/brueckenvideo-v001.dateipruefung.json`.

Offen und nicht begonnen:

- **Das Studio montierte zu diesem Zeitpunkt nicht.** Mehrere Clips in einem Projekt, Musik und Geräusche, eingefügte Bilder und Effekte sind eine eigene Phase mit neuen Datenformaten und einer neuen Komposition. Der Plan dazu steht seit dem 8. Dezember 2026 in [Abschnitt 13](#13-phase-7-montage-stufen-7a-bis-7c-umgesetzt-am-8-dezember-2026-7d-am-9-dezember-2026). Inzwischen sind alle vier Stufen gebaut: mehrere Clips, Musik und Geräusche, Bilder und Effekte, die Oberfläche.
- **Vorhandene Transkripte behalten den Fehler,** bis das Projekt neu transkribiert wird. Betroffen ist `bruecke-3` (vier Stellen), die übrigen Projekte haben kein solches Wort. Neu transkribieren ersetzt `transcript.json`: Textkorrekturen passen danach nicht mehr und werden archiviert, ein Schnittplan gilt als veraltet. Beides entscheidet deshalb der Nutzer, am Projekt wurde nichts geändert. Einzelne Stellen lassen sich auch im Schritt „Transkript“ von Hand korrigieren.

Nicht geprüft:

- **Die kopierten Skripte sind am neuen Ort nicht gelaufen.** Sie enthalten feste Pfade, darunter den Zwischenordner der damaligen Sitzung, den es nach einem Neustart nicht mehr geben muss. Wer das Video neu erzeugen will, passt diese Pfade vorher an.
- **Die Dateiprüfung ist an einem echten Video gelaufen** (dem Brückenvideo) und an künstlichen Clips. Die Schwellen sind die der Qualitätsprüfung.
- **Zwei der neuen Python-Tests sind nicht zuerst fehlgeschlagen,** weil sie Verhalten absichern, das die Änderung nicht berühren soll (das erste Wort eines Abschnitts wird nie angehängt, Wörter ohne Leerzeichen bleiben getrennt, wenn kein Satzzeichen vorn steht). Die Kommandozeile zu `qc --file` hat keinen eigenen Test, sie wurde am Brückenvideo von Hand geprüft.

Tests nach den Änderungen: 818 Unit- und Integrationstests (41 s), 31 Python-Tests, 46 Render-Tests (83 s), Typprüfung: alle bestanden.

---

## 13. Phase 7: Montage (Stufen 7a bis 7c umgesetzt am 8. Dezember 2026, 7d am 9. Dezember 2026)

Der Plan dieser Phase ist ein Vorschlag, den du Stufe für Stufe freigibst. Stufe 7a hast du am 8. Dezember 2026 freigegeben („und dann weiter“), die Stufen 7b und 7c am selben Tag („7b freigeben“, „7c freigeben“), Stufe 7d am 9. Dezember 2026 („7d freigeben“). Alle vier sind gebaut, Stufe 7d hast du am selben Tag abgenommen („7d abnehmen“). Was dabei entstanden ist, gemessen wurde und nicht geprüft ist, steht am Ende dieses Abschnitts unter [Stufe 7a](#stufe-7a-mehrere-clips-umgesetzt-am-8-dezember-2026), [Stufe 7b](#stufe-7b-ton-umgesetzt-am-8-dezember-2026), [Stufe 7c](#stufe-7c-bilder-effekte-zeitlupe-standbild-umgesetzt-am-8-dezember-2026) und [Stufe 7d](#stufe-7d-oberfläche-umgesetzt-und-abgenommen-am-9-dezember-2026).

### Worum es geht

Das Brückenvideo bestand aus neun Ausschnitten aus fünf Clips, drei Musikstücken, sechs Geräuschen, drei eingefügten Bildern, einer Zeitlupe, einem Standbild und mehreren Effekten. Das Studio konnte davon nur die Clips importieren und transkribieren. Alles Weitere entstand mit einem FFmpeg-Skript von rund 260 Zeilen (`analysis/brueckenvideo/skripte/montage2.cjs`), das genau dieses eine Video erzeugt.

Der Weg hat funktioniert, hatte aber vier Schwächen:

- **Jede Änderung brauchte einen neuen Entwurf.** Bis zur Endfassung waren es neun gerenderte Entwürfe, eine Vorschau ohne Rendern gab es nicht.
- **Dass kein Schnitt in einem Wort liegt, wurde von Hand geprüft.**
- **Die Qualitätsprüfung kann an so einem Video nur drei von sieben Punkten prüfen,** weil sie nicht weiß, was das Video zeigen soll.
- **Das Skript lässt sich nicht wiederverwenden.** Pfade, Zeiten und Effekte stehen fest im Code.

Phase 7 macht die Montage zu einem eigenen Projekt im Studio: mit Schnittliste, Sofort-Vorschau, Freigabe, Export und voller Qualitätsprüfung.

### Erwogene Wege

| Weg | Vorteil | Nachteil | Entscheidung |
|---|---|---|---|
| **A: Montage als eigene Projektart.** Sie verweist auf vorhandene Clip-Projekte und wird mit Remotion gerendert | Vorschau und Export zeigen dasselbe, Untertitel und Gestaltung wie bei allen anderen Videos, der abgenommene Ablauf für einzelne Videos bleibt unberührt | größter Bauaufwand | **mein Vorschlag** |
| B: Das bestehende Projekt auf mehrere Quellvideos erweitern | nur eine Projektart | greift in jedes abgenommene Datenformat ein (Projekt, Transkript, Schnittplan, Zeitleiste, alle fünf Schritte der Oberfläche). Der Schnittplan beschreibt, was wegfällt, eine Montage beschreibt, was in welcher Reihenfolge bleibt: Das passt nicht in dasselbe Format | verworfen |
| C: Das FFmpeg-Skript verallgemeinern. Das Studio baut aus einer Schnittliste den FFmpeg-Aufruf | am schnellsten gebaut (grob 3 bis 4 Stunden), der Weg ist am Brückenvideo erprobt | keine Sofort-Vorschau, ein zweiter Renderweg neben Remotion, Untertitel sehen anders aus als im übrigen Studio, Effekte lassen sich nur am fertigen Entwurf beurteilen | verworfen |
| D: Nichts bauen, weiter mit Skripten arbeiten | kein Aufwand | die vier Schwächen bleiben | sinnvoll, wenn Montagen selten bleiben |

Eine Richtigstellung zu Abschnitt 11: Dort stand, das Datenmodell führe Abschnitte schon mit Quell-Kennung, mehrere Clips kämen später ohne Umbau dazu. So ist es nicht gebaut worden. Die Zeitleiste (`buildTimeline`) und die Komposition kennen genau eine Arbeitskopie. Weg A baut deshalb eine zweite Zeitleiste und eine zweite Komposition, statt die vorhandenen umzubauen.

### So soll es arbeiten

- **Clips bleiben gewöhnliche Projekte.** Jeder Clip wird wie bisher importiert und transkribiert. Die Montage liest nur deren Arbeitskopien und Transkripte.
- **Eine Montage ist ein eigener Ordner unter `projects/`** mit der Datei `montage.json`. Das ist die Schnittliste: welche Ausschnitte aus welchen Clips in welcher Reihenfolge, dazu Ton, Bilder und Effekte. Entwürfe und Berichte liegen wie gewohnt unter `analysis/<name>/`, das fertige Video unter `output/<name>/`.
- **Die Vorschau spielt die Schnittliste sofort ab,** ohne zu rendern, mit derselben Komposition wie der Export.
- **Du gibst die Schnittliste frei,** erst dann entsteht ein fertiges Video. Entwürfe ohne Freigabe sind im Bild gekennzeichnet, wie heute die Schnittvorschau.

So sähe der Anfang einer Schnittliste aus:

```json
{
  "version": 1,
  "name": "Brückenvideo",
  "clips": [
    {"id": "1", "project": "bruecke-1", "startSec": 1.5, "endSec": 4.8, "note": "Zwei gehen aufeinander zu"},
    {"id": "4", "project": "bruecke-3", "startSec": 14.15, "endSec": 23.1, "note": "Alltag und Lösung"}
  ],
  "audio": [
    {"id": "musik-ruhig", "file": "01_musik_entspannt.mp3", "clip": "1", "offsetSec": 0, "durationSec": 3.3, "gainDb": -2, "fadeOutSec": 0.3}
  ],
  "approval": {"status": "offen"}
}
```

Zeiten eines Ausschnitts sind Sekunden in der Arbeitskopie des Clips, wie überall im Studio. Ton, Bilder und Effekte hängen dagegen an einem Clip (`offsetSec`: Sekunden nach dessen Beginn im fertigen Video). Wird davor etwas gekürzt, wandern sie mit, statt an der falschen Stelle zu landen.

### Wie die festen Regeln gelten

| Regel | In der Montage |
|---|---|
| Originalmaterial nie verändern | Gelesen werden nur die Arbeitskopien der Clips. Musik, Geräusche und Bilder kommen als Kopie nach `projects/<name>/material/`, nie ersetzend. Geschrieben wird weiterhin nur in `projects/`, `analysis/` und `output/` |
| Schnitte nur als separater Plan, den du freigibst | Die Schnittliste ist dieser Plan. Jede Änderung nimmt die Freigabe zurück, jede Fassung wird archiviert. Ich lege Fassungen als Vorschlag an, freigeben kannst nur du |
| Keine Schnitte mitten in Wörtern | Das Studio prüft jede Grenze eines Ausschnitts gegen das Transkript des Clips. Eine Grenze in einem Wort ist ein Fehler, damit lässt sich nicht exportieren |
| Keine Schnitte mitten in Sätzen, Aussagen nicht verändern | Beginnt oder endet ein Ausschnitt mitten im Satz, steht das als Hinweis in der Schnittliste, zusammen mit dem gesprochenen Text jedes Ausschnitts. Du siehst also, welche Aussage wo steht, und entscheidest mit der Freigabe |
| Keine Cloud | Nichts verlässt den Rechner. Das Studio erzeugt keine Musik und lädt nichts aus dem Netz, es nimmt nur Dateien, die du lieferst |

### Stufen

Jede Stufe endet mit einem Ergebnis, das du prüfen kannst, und wartet auf deine Freigabe für die nächste. Zum Ausprobieren arbeite ich an einer Kopie in einer eigenen Wurzel, deine Projekte lese ich nur.

| Stufe | Inhalt | Ergebnis, das du prüfen kannst | Bauzeit |
|---|---|---|---|
| 7a Mehrere Clips | Format der Schnittliste, Prüfung der Wortgrenzen, Zeitleiste über mehrere Clips, Komposition `Montage` mit Untertiteln, Bauchbinden, Texteinblendungen und Logo, Bildausschnitt je Clip, Befehle `montage new`, `show`, `check`, `approve`, Entwurf und Export mit Lautheit und Tonblenden an den Schnittstellen, Untertiteldatei, Qualitätsprüfung | Die Sprachteile des Brückenvideos als Montage in einer Kopie: lesbare Schnittliste, Vorschau im Remotion Studio, Entwurf, nach deiner Freigabe das fertige Video mit Prüfbericht | 3–4 h |
| 7b Ton | Musik und Geräusche mit Beginn, Länge, Lautstärke, Ein- und Ausblenden, Lautstärke des Originaltons je Clip, Material als Kopie ins Projekt | Derselbe Entwurf mit Musik darunter und Geräuschen an den richtigen Stellen, Lautheit gemessen | 1–2 h |
| 7c Bilder, Effekte, Zeitlupe, Standbild | Bilder mit Transparenz, die erscheinen, fallen oder durchs Bild fahren, Zeitlupe und Standbild, eine feste Liste von Effekten (langsames Heranzoomen, Zoom-Schlag, Blitz, Farbversatz, Schwarzweiß, Farbkraft, Vignette), Untertitel im Schlagzeilen-Stil (kurze Blöcke, Farbe je Stichwort) | Das Brückenvideo als Montage nachgebaut, neben der Endfassung `brueckenvideo-v001.mp4` zum Vergleichen | 3–4 h |
| 7d Oberfläche | Montagen in der Projektliste, Schnittliste im Browser zusammenstellen (Ausschnitt über die Sätze eines Clips wählen, Reihenfolge ändern, Ton und Bilder platzieren), Vorschau im Monitor, Freigabe, Export mit Fortschritt | Der ganze Ablauf im Browser, an einer Kopie | 4–6 h |

Summe: **etwa 11 bis 16 Stunden Bauzeit.** Das ist so viel wie das ganze Studio bisher (Schätzung in Abschnitt 8: 10 bis 14 Stunden). Die Zeiten sind Schätzungen, gemessen ist davon nichts.

In den Stufen 7a bis 7c steht die Schnittliste als Datei im Projekt. Ich schreibe sie nach deiner Regie, du siehst Vorschau und Entwurf an und gibst frei. So ist auch das Brückenvideo entstanden. Selbst im Browser zusammenstellen kannst du erst mit 7d.

### Was das Brückenvideo gebraucht hat

| Im Brückenvideo | Stufe |
|---|---|
| Neun Ausschnitte aus fünf Clips in freier Reihenfolge, drei Clips mehrfach benutzt | 7a |
| Untertitel aus den Transkripten der Clips | 7a im Stil des Studios, 7c im Schlagzeilen-Stil |
| Lautheit −14 LUFS, Entwürfe in halber Auflösung, nummerierte Fassungen | 7a, vorhanden |
| Drei Musikstücke, sechs Geräusche, Originalton am Anfang leiser | 7b |
| Grabstein und Lkw als bewegte Bilder, die Skizze als Karte | 7c |
| Zeitlupe 1,5-fach, Standbild über vier Sekunden | 7c |
| Heranzoomen, Zoom-Schlag, Weißblitze, Farbversatz, Schwarzweiß, kräftigere Farben | 7c |

### Was bewusst nicht dazugehört

- **Wackeln, Zoom-Pulsieren zu jedem Untertitel und rotes Blitzen bei Sprache.** Das hast du am Brückenvideo abgelehnt, es wird nicht angeboten. Mehr als drei Blitze pro Sekunde weist die Prüfung der Schnittliste als Fehler zurück.
- **Überblendungen und Wischer zwischen Clips.** Es gibt den harten Schnitt und den Blitz. Das Brückenvideo kam damit aus.
- **Vorschläge von Claude, welche Sätze in welche Reihenfolge gehören.** Die Regie bleibt bei dir.
- **Video im Video, mehrere Bildspuren, frei gezeichnete Bewegungskurven.**
- **Änderungen am Ablauf für einzelne Videos.** Die Komposition `TalkingHead`, der Schnittplan und die fünf Schritte bleiben, wie sie abgenommen sind. Alle vorhandenen Tests müssen weiter bestehen.

### Benötigt

Für 7a, 7b und 7d keine neue Abhängigkeit und keine Installation. Video und Ton spielt `@remotion/media`, das schon installiert ist.

Für 7c möglicherweise eine Schrift: Die Untertitel des Brückenvideos sind in Impact gesetzt. Impact gehört zu Windows und darf nicht ins Projekt kopiert werden, das Studio nutzt nur frei lizenzierte Schriften als Datei. Mein Vorschlag ist, zuerst die vorhandene Inter in der fettesten Stärke zu nehmen. Gefällt dir das nicht, käme die frei lizenzierte Anton dazu (eine Datei, nach deiner Freigabe).

### Technische Risiken

| Risiko | Auswirkung | Gegenmaßnahme |
|---|---|---|
| Zeitlupe und Standbild in `@remotion/media` sind hier noch nie gelaufen | Ton in der Zeitlupe klingt falsch, Standbild flackert | zu Beginn von 7c ein kleiner Versuch, bevor das Format festgelegt wird. Rückfall für das Standbild: FFmpeg entnimmt das Bild, gezeigt wird es als Bilddatei |
| Mehrere Videos in der Vorschau | Stocken am Wechsel von Clip zu Clip | nur der jeweils nächste Clip wird vorgeladen, wie heute der nächste Abschnitt |
| Clips mit verschiedener Bildgröße | schwarze Ränder oder verzerrtes Bild | Bildausschnitt je Clip, die Qualitätsprüfung vergleicht jeden Clip mit seiner eigenen Arbeitskopie |
| Die Qualitätsprüfung vergleicht Kontrollbilder mit dem Quellbild | Schwarzweiß, Farbkraft und Blitze sähen wie Fehler aus | an solchen Stellen wird nicht verglichen, und der Bericht nennt, wie viel des Videos ungeprüft blieb |
| Musik unter der Sprache | das Prüfmodell hört die Wörter schlechter, der Gleichlauf der Untertitel meldet falsche Abweichungen | am Brückenvideo messen, die Schwelle danach festlegen oder den Punkt bei lauter Musik als Hinweis führen |
| Farbversatz und Farbfilter rechnet der Browser | längere Renderzeit | messen und im Bericht nennen, wie die Zeiten in Phase 6 |
| Umfang | die Phase zieht sich | vier Stufen, jede für sich brauchbar. Nach 7a, 7b oder 7c kannst du aufhören |

### Meine Festlegungen und offene Punkte

Festlegungen, die du ändern kannst:

1. Weg A: Montage als eigene Projektart, Clips bleiben gewöhnliche Projekte.
2. Die Schnittliste ist der Schnittplan der Montage, mit Freigabe und archivierten Fassungen.
3. Eine Grenze in einem Wort ist ein Fehler, eine Grenze im Satz ein Hinweis.
4. Ton, Bilder und Effekte hängen an einem Clip, nicht an einer Zeit im ganzen Video.
5. Effekte kommen aus einer festen Liste. Wackeln und Pulsieren gibt es nicht.
6. Reihenfolge 7a, 7b, 7c, 7d. Die Oberfläche kommt zuletzt, weil sie erst dann alles bedienen kann.
7. Maßstab für die Abnahme ist das Brückenvideo, nachgebaut in einer Kopie. Gleich sein müssen Schnittstellen, Länge, Lautheit und der Ablauf von Ton, Bildern und Effekten. Bild für Bild gleich wird es nicht, weil Remotion anders zeichnet als FFmpeg.

Offen, mit meiner Annahme:

- **Wie weit soll es gehen?** Annahme: Du gibst Stufe für Stufe frei, zuerst 7a.
- **Schrift der Schlagzeilen-Untertitel.** Annahme: Inter in der fettesten Stärke, Anton nur auf deinen Wunsch.
- **Ton in der Zeitlupe.** Im Brückenvideo lief der Originalton verlangsamt und leise mit. Annahme: so bleibt es, die Lautstärke stellst du je Clip ein.
- **Lohnt es sich?** Wenn du nur selten einen Zusammenschnitt machst, ist Weg D ehrlicher als 11 bis 16 Stunden Bauzeit. Das kannst nur du beurteilen.

### Tests

Wie bisher testgetrieben: Format, Übergänge der Freigabe, Zeitleiste, Prüfung der Wortgrenzen und Umrechnung der Untertitel sind reine Funktionen in `src/shared/` mit Unit-Tests. Ganze Läufe prüfen Integrationstests an künstlichen Clips, die Komposition prüfen Render-Tests (Schnitt am richtigen Bild, Ton vorhanden, Bild an seiner Stelle). Jede Stufe schließt mit allen vier Prüfungen und mit dem, was nicht geprüft wurde.

### Stufe 7a Mehrere Clips: umgesetzt am 8. Dezember 2026

Freigegeben am 8. Dezember 2026 mit den Worten „und dann weiter“. Gebaut ist, was in der Tabelle der Stufen unter 7a steht. Bedient wird die Montage über die Kommandozeile, die Schnittliste ist eine Datei, die von Hand geschrieben wird. Die Befehle und das Format stehen in der [README](../README.md#montage-aus-mehreren-clips).

| Geplant | Umsetzung |
|---|---|
| Format der Schnittliste | `projects/<montage>/montage.json`, streng geprüft (`src/shared/montage.ts`). Ein Ordner mit dieser Datei ist eine Montage, er hat kein `project.json`. Die Projektliste überspringt ihn. Montagen und Clips teilen sich die Namen unter `projects/`, zwei mit derselben Kennung kann es nicht geben |
| Prüfung der Wortgrenzen | `checkMontage` (`src/shared/montageCheck.ts`). Jede Grenze wird auf das nächste Bild gerundet. Liegt sie danach tiefer als ein halbes Bild in einem Wort, ist das ein Fehler, mitten im Satz ein Hinweis. Fehler sind außerdem: leere Schnittliste, Clip fehlt, Arbeitskopie fehlt, Bereich außerhalb des Clips, Einblendung, die erst nach dem Ende ihres Ausschnitts beginnt. Ein Clip ohne Transkript ist ein Hinweis: Dort ist ungeprüft, ob ein Schnitt in einem Wort liegt. Doppelte Kennungen und eine Einblendung an einem Ausschnitt, den es nicht gibt, weist schon das Format zurück |
| Zeitleiste über mehrere Clips | `buildMontageTimeline` (`src/shared/montageTimeline.ts`): Ausschnitte auf ganzen Bildern, lückenlos hintereinander. Untertitel und Untertiteldatei entstehen aus den Transkripten der Clips in der Reihenfolge der Ausschnitte |
| Komposition `Montage` | `src/compositions/Montage.tsx`, neben `TalkingHead` und mit denselben Bausteinen (Untertitel, Bauchbinde, Texteinblendung, Logo, Videoebene). `TalkingHead` ist unverändert |
| Bildausschnitt je Clip | `framing` am Ausschnitt, sonst der Ausschnitt aus der `edit.json` der Montage |
| Befehle | `montage new`, `show`, `check`, `approve`, `list`. `preview`, `still`, `render` und `qc` erkennen eine Montage von selbst |
| Freigabe | Fingerabdruck (SHA-256) über Ausschnitte und Einblendungen, dazu der Stand jedes benutzten Clips (Zeitpunkt von Import und Transkription, Zahl der Wörter). Eine Änderung an der Schnittliste macht daraus „geändert“, ein neu importierter oder neu transkribierter Clip „veraltet“. Jede Freigabe wird als `schnittliste-freigabe-vNNN.json` und `.txt` abgelegt |
| Entwurf und Export | derselbe Weg wie beim einzelnen Video: Lautheit in zwei Durchgängen, Tonblenden an den Schnittstellen, Prüfung an der fertigen Datei, nummerierte Dateien, Exportbericht mit dem Block `montage` |
| Qualitätsprüfung | alle sieben Prüfpunkte. Jeder Ausschnitt wird mit der Arbeitskopie seines eigenen Clips und mit seinem eigenen Bildausschnitt verglichen, schwarze und eingefrorene Abschnitte werden je Clip erklärt |

**Abweichungen vom Entwurf**

- **Die Schnittliste hat mehr Pflichtfelder als das Beispiel im Entwurf:** `id` und `createdAt`, dazu `lowerThirds`, `textOverlays` und die vollständige Freigabe. `montage new` legt sie richtig an. Der Block `audio` aus dem Beispiel kommt erst mit 7b.
- **Die Freigabe hängt am Inhalt, nicht am Zeitpunkt der Änderung.** Wird eine Änderung von Hand wieder zurückgenommen, gilt die Freigabe wieder. So ist es an der Probe beobachtet. Freigegeben ist damit weiterhin genau der Stand, den du gesehen hast.
- **Eine Grenze im Wort verhindert Freigabe und fertiges Video, aber nicht den Entwurf.** Sonst ließe sich die Stelle nicht anhören. Der Entwurf ist im Bild gekennzeichnet und nennt den Fehler in der Ausgabe.
- **Der Kern des Exports wurde aus `renderProject` herausgelöst** (`src/services/render/renderCore.ts`), damit einzelnes Video und Montage denselben Weg gehen. Das ist ein Umbau an abgenommenem Code ohne neues Verhalten. Die 46 Render-Tests von vorher bestehen unverändert.
- **Ein Clip ohne Transkript läuft ohne Untertitel mit.** Der Export vermerkt das als Hinweis, der Prüfpunkt „Ablauf des Exports“ wird dadurch zum Hinweis.
- **Bauchbinden, Texteinblendungen und Zooms aus der `edit.json` einer Montage gelten nicht** (mit Hinweis). Einblendungen stehen in der Schnittliste, Zooms gibt es in der Montage noch nicht.

**Probe mit den echten Clips.** Die acht Sprachausschnitte des Brückenvideos als Montage, in einer Kopie in einer eigenen Wurzel (fünf Clip-Projekte mit Arbeitskopie und Transkript, dazu `config/` und `assets/`). An den echten Projekten wurde nichts geschrieben, freigegeben wurde nur in der Kopie. Die Ergebnisse liegen unter `analysis/montage-probe-7a/`.

| Schritt | Ergebnis |
|---|---|
| `montage new`, leere Schnittliste | `montage check` meldet den Fehler „enthält noch keinen Ausschnitt“ und endet mit Fehlercode 1 |
| Acht Ausschnitte und eine Bauchbinde eingetragen | 8 Ausschnitte aus 5 Clips, 32,6 s, keine Befunde. Alle 16 Grenzen liegen außerhalb von Wörtern, der kleinste Abstand zu einem Wort beträgt 0,12 s |
| `render --uncut`, `render --draft --cut-preview`, `still --uncut` | abgewiesen mit Fehlercode 2 und der Erklärung, dass eine Montage keinen Schnittplan hat |
| `render` ohne Freigabe | abgewiesen, nichts geschrieben |
| Entwurf | 540 × 960, 32,6 s, 3,3 MB. 45 s, davon Rendern 41 s (23,6 Bilder pro Sekunde). Im Bild der Balken „ENTWURF · Schnittliste nicht freigegeben“ und die Nummer des Ausschnitts, Untertitel, Bauchbinde und Logo an ihrer Stelle (an sechs entnommenen Bildern angesehen) |
| Zwei Kontrollbilder (`still --at 6 --at 24.5`) | gerendert, gekennzeichnet |
| Vorschau | Das Remotion Studio startet mit der Komposition `Montage`, 1080 × 1920, 32 s und 18 Bilder lang, und zeigt das erste Bild des ersten Ausschnitts mit Kennzeichnung |
| Freigabe (nur in der Kopie) | Stand als `schnittliste-freigabe-v001` abgelegt |
| Fertiges Video | 1080 × 1920, H.264 und AAC, 32,6 s, 41,3 MB. Export 67 s, davon Rendern 60 s (16,2 Bilder pro Sekunde). Lautheit von −10,4 auf −14,0 LUFS an der fertigen Datei, Spitze −2,9 dBTP, gleichmäßig angepasst, Ton einmal kodiert. Tonblende 8 ms an 7 Schnittstellen |
| Qualitätsprüfung | lief von selbst nach dem Export, 15 s: alle 7 Prüfungen bestanden. 68 von 75 Wörtern wiedererkannt, Untertitel im Mittel 0,01 s vor der Sprache, Bild an 38 Stellen gleich dem Quellvideo des jeweiligen Clips, gefunden: 12 von 18 Untertiteln als Stichprobe, die Bauchbinde, das Logo. `qc` noch einmal: gleiches Ergebnis |
| Arbeitskopien der fünf Clips | Prüfsummen (SHA-256) vor und nach dem Export gleich |
| Änderung von Hand nach der Freigabe | `montage list` zeigt „geändert“, `render` verweigert das fertige Video. Änderung zurückgenommen: wieder „freigegeben“ |

In den Untertiteln der Probe steht „Fluss -Brücke“ und „Fuß - und“. Das kommt aus dem vorhandenen Transkript von `bruecke-3` (siehe „Nach Phase 6“), nicht aus der Montage. Es verschwindet, sobald der Clip neu transkribiert wird.

**Tests.** 910 Unit- und Integrationstests (46 s), 31 Python-Tests, 67 Render-Tests (119 s), Typprüfung: alle bestanden. Dazugekommen sind 92 Unit- und Integrationstests und 21 Render-Tests.

**Nicht geprüft**

- **Angesehen und angehört hat das Video noch niemand.** Die Prüfung misst Zahlen. Ob die Schnitte zwischen den Clips natürlich wirken und der Ton an den Schnittstellen sauber klingt, lässt sich nur am Video beurteilen: `analysis/montage-probe-7a/bruecke-probe-v001.mp4`.
- **Die Vorschau wurde gestartet, aber nicht abgespielt.** Gesehen ist ein Bild. Ob der Wechsel von Clip zu Clip im Remotion Studio stockt (Risiko aus der Tabelle oben), ist nicht beurteilt.
- **Alle Clips der Probe und der Tests haben dieselbe Bildgröße** (1080 × 1920) und 30 Bilder pro Sekunde. Clips mit anderer Größe sind nicht gelaufen. Eine andere Bildrate meldet die Vorbereitung als Hinweis, gerendert wurde so ein Fall nicht.
- **`render`, `still` und `preview` für eine Montage haben in der Kommandozeile keinen eigenen Test.** Die Dienste dahinter sind getestet, die Befehle selbst wurden an der Probe von Hand geprüft.
- **Von den 21 Render-Tests der Montage sind 19 nicht zuerst fehlgeschlagen,** weil Export und Test zusammen entstanden sind. Sie beschreiben das Verhalten, bewiesen haben sie ihre Schärfe nicht. Die beiden Tests zur Qualitätsprüfung sind zuerst fehlgeschlagen.
- **Die Oberfläche kennt Montagen nicht.** Sie zeigt sie nicht an und kann sie nicht bearbeiten (Stufe 7d). Im Browser wurde deshalb nichts geprüft. Inzwischen gebaut, siehe [Stufe 7d](#stufe-7d-oberfläche-umgesetzt-und-abgenommen-am-9-dezember-2026).
- **Musik unter der Sprache** (Risiko für den Gleichlauf der Untertitel) gibt es erst mit 7b. Dort ist es gemessen, siehe unten.

Stufe 7b (Ton) ist inzwischen freigegeben und gebaut, siehe den nächsten Abschnitt.

### Stufe 7b Ton: umgesetzt am 8. Dezember 2026

Freigegeben am 8. Dezember 2026 mit den Worten „7b freigeben“. Gebaut ist, was in der Tabelle der Stufen unter 7b steht, ohne neue Abhängigkeit und ohne Installation. Befehl und Format stehen in der [README](../README.md#montage-aus-mehreren-clips).

| Geplant | Umsetzung |
|---|---|
| Material als Kopie ins Projekt | `montage material <montage> "<datei>" [--name <dateiname>]` kopiert eine Tondatei nach `projects/<montage>/material/` (`src/services/montage/material.ts`). Die Quelle wird nur gelesen. Liegt dort schon dieselbe Datei, bleibt alles, wie es ist. Liegt dort eine andere unter demselben Namen, wird nichts ersetzt und die Meldung nennt den Ausweg `--name`. Angenommen werden mp3, wav, m4a, flac und ogg, und nur Dateien, die sich als Ton lesen lassen. Ohne Datei zeigt der Befehl, was im Materialordner liegt |
| Musik und Geräusche mit Beginn, Länge, Lautstärke, Ein- und Ausblenden | Block `audio` in `montage.json`: `clip` und `offsetSec` (Beginn, gezählt ab dem Anfang eines Ausschnitts), `file`, `fromSec` und `durationSec` (welches Stück der Datei), `gainDb`, `fadeInSec`, `fadeOutSec`, `note`. Eine Spur darf über das Ende ihres Ausschnitts und über Schnitte hinweg laufen und endet spätestens am Ende des Videos |
| Lautstärke des Originaltons je Clip | `gainDb` am Ausschnitt. Musik und Geräusche, die zur selben Zeit laufen, bleiben davon unberührt |
| Prüfung | `checkMontage` rechnet für jede Tonspur aus, wo sie im fertigen Video liegt und wie lange sie zu hören ist. Fehler: Datei fehlt, Datei lässt sich nicht als Ton lesen, Beginn hinter dem Ende der Datei oder des Ausschnitts. Hinweise: verlangte Länge über das Ende der Datei oder des Videos hinaus, Blenden zusammen länger als die Spur. Doppelte Kennungen und eine Spur an einem Ausschnitt, den es nicht gibt, weist schon das Format zurück |
| Lesbare Schnittliste | `montage show` zeigt unter „Ton“ jede Spur mit Stelle im Video, Länge, Datei, Lautstärke, Blenden und Befunden, am Ausschnitt die geänderte Lautstärke des Originaltons |
| Freigabe | Der Fingerabdruck umfasst jetzt auch Tonspuren und Lautstärken. Dazu merkt sich die Freigabe Größe und Prüfsumme (SHA-256) jeder benutzten Tondatei: Wird eine ausgetauscht oder entfernt, heißt der Stand „veraltet“. Mit einem Fehler am Ton gibt es keine Freigabe. Eine Schnittliste ohne Tonspuren hat denselben Fingerabdruck wie vor 7b, Freigaben aus 7a gelten weiter |
| Vorschau | Die Komposition `Montage` spielt Tonspuren und Lautstärken mit (`<Audio>` aus `@remotion/media`, Lautstärke über die Zeit aus `trackVolume`). Das Tonmaterial liefert derselbe lokale Server mit Zugriffsschlüssel wie die Arbeitskopien |
| Entwurf und Export | Remotion rendert Bild und unveränderten Originalton. Danach stellt FFmpeg die Lautstärke je Ausschnitt ein und mischt die Tonspuren dazu (`src/services/render/soundMix.ts`). Im fertigen Video folgt darauf die Lautheit wie bisher, im Entwurf ein Begrenzer |
| Exportbericht | Block `montage.sound`: Lautstärke je Ausschnitt und jede Tonspur mit Datei, Beginn, Länge, Lautstärke und Blenden. Die Ausgabe von `render` nennt in einer Zeile, was gemischt wurde |
| Lautheit gemessen | wie bei jedem fertigen Video an der fertigen Datei, siehe die Probe unten |

**Abweichungen vom Entwurf**

- **FFmpeg mischt, nicht Remotion.** Der Entwurf ging davon aus, dass `@remotion/media` den Ton spielt. So spielt ihn jetzt nur die Vorschau. Im gerenderten Video mischt FFmpeg auf der unkomprimierten Tonspur, aus drei Gründen: Der Einsatz stimmt auf den Abtastwert statt auf das Bild, die Tonblenden an den Schnittstellen treffen nur den Originalton und nicht die Musik, die darüber läuft, und eine Montage ohne Tongestaltung entsteht weiter genau auf dem abgenommenen Weg von 7a. Der Preis: Vorschau und Video rechnen den Ton an zwei Stellen. Ein Render-Test rendert beide Wege und misst dieselben Pegel und Einsätze.
- **Der Entwurf wird nicht auf die Ziel-Lautheit gebracht,** wie schon in 7a. Damit eine laute Mischung trotzdem nicht verzerrt, hält ein Begrenzer die Spitzen fest. Er steht auf Vollaussteuerung und nicht bei −1 dBFS: Die Clips der Probe reichen bis an die Vollaussteuerung, mit −1 dBFS wurde auch der unveränderte Originalton 0,22 dB leiser. Mit Tongestaltung geht der Entwurf deshalb denselben Weg über die getrennte Tonspur wie das fertige Video.
- **Mehr Felder als im Beispiel:** `fromSec`, `fadeInSec` und `note` kamen dazu, die Freigabe hat das Feld `material`.
- **Eine Spur, die über das Ende des Videos reicht, endet dort.** Mit ausdrücklicher Länge gibt es dazu einen Hinweis, ohne Längenangabe nicht: Dann heißt „bis zum Ende der Datei“ eben „höchstens bis zum Ende des Videos“.
- **Eine fehlende Tondatei verhindert Freigabe und fertiges Video, aber nicht den Entwurf.** Er entsteht ohne diese Spur und nennt den Fehler, wie in 7a bei einer Grenze im Wort.
- **Nicht gebaut, weil nicht geplant:** Wiederholen einer Datei, selbsttätiges Absenken der Musik unter Sprache, Überblenden zweier Musikstücke über Ein- und Ausblenden hinaus. Das Brückenvideo kam ohne aus.

**Drei Fehler, die Tests und Probe gefunden haben**

| Befund | Ursache | Behebung |
|---|---|---|
| Eine Mono-Datei kam 3 dB zu leise an (0,177 statt 0,25) | FFmpeg verteilt Mono beim Umwandeln nach Stereo mit −3 dB je Kanal | Mono wird ausdrücklich auf beide Kanäle gelegt (`pan`), die Kanalzahl kommt aus der Messung des Materials |
| Die Lautstärke eines Ausschnitts griff einen Abtastwert zu spät (72001 statt 72000) | `aeval` kennt die Zeit nur gerundet | verglichen wird die Nummer des Abtastwerts |
| Im Entwurf der Probe waren unveränderte Abschnitte 0,2 bis 0,3 dB leiser als ohne Tongestaltung | Begrenzer bei −1 dBFS, Originalton bis 0 dBFS | Begrenzer auf Vollaussteuerung. Danach sind die Abschnitte gleich (Restunterschied −50,8 und −57,2 dB) |

Alle drei waren zuerst ein fehlschlagender Test, dann die Änderung.

**Probe mit den echten Clips.** Dieselbe Schnittliste wie in der Probe von 7a (8 Ausschnitte aus 5 Clips, 32,6 s), dazu zwei Musikstücke, drei Geräusche und zwei geänderte Lautstärken, wieder in einer Kopie in einer eigenen Wurzel. An den echten Projekten wurde nichts geschrieben, freigegeben wurde nur in der Kopie. Das Tonmaterial stammt aus dem Brückenvideo (`analysis/brueckenvideo/material-generiert/`). Ergebnisse, Schnittliste, Material und die beiden Messskripte liegen unter `analysis/montage-probe-7b/`.

| Tonspur | Wo | Einstellung |
|---|---|---|
| m1 ruhige Musik | ab dem ersten Ausschnitt, 8,0 s | −14 dB, einblenden 0,3 s, ausblenden 2,5 s |
| m2 harte Musik | 0,25 s nach Beginn der zweiten Aussage, 7,0 s | −20 dB, einblenden 0,8 s, ausblenden 1,5 s |
| g1 Warnton | am Beginn des Einwurfs, 2,4 s | −14 dB, ausblenden 0,4 s |
| g2 Hupe | 0,4 s nach Beginn der Reaktion, 2,5 s | −12 dB |
| g3 Schlussgeräusch | 2,3 s nach Beginn des letzten Ausschnitts | −10 dB, ausblenden 0,3 s, reicht über das Ende und endet nach 1,2 s |
| Originalton | Einwurf (c05) −4 dB, Schluss (c07) +3 dB | |

| Schritt | Ergebnis |
|---|---|
| `montage material`, fünf Dateien | abgelegt, eine davon mit `--name` unter anderem Namen (`05_trash-sound_a.mp3` als `schluss.mp3`). `montage material` ohne Datei listet sie mit Länge |
| `montage show`, `montage check` | 5 Tonspuren mit ihrer Stelle im Video, keine Befunde |
| Entwurf | 540 × 960, 32,6 s, 3,3 MB. 45 s, davon Rendern 40 s (24,5 Bilder pro Sekunde), Mischen und Zusammenführen 1,4 s |
| Entwurf gegen den Entwurf von 7a gemessen (`skripte/vergleich.py`, Ergebnis in `messung-ton.txt`) | gleiche Länge auf den Abtastwert. Abschnitte ohne Tongestaltung unverändert (c03: −13,2 dB vorher und nachher). Unter dem stillen Einstieg liegt die Musik (−39,4 wird −31,3 dB). Im Einwurf liegen Originalton mit −4 dB und Warnton zusammen bei −27,9 dB (vorher −27,3 dB). Der Schluss ist lauter: −14,5 wird −12,6 dB, also +1,9 statt +3 dB, weil dieser Originalton schon voll ausgesteuert ist und der Begrenzer die Spitzen hält |
| Einsatz der drei Geräusche (`skripte/einsatz.py`) | 0,0 ms, 1,0 ms und 1,5 ms vor der berechneten Stelle. Gesucht wird die erste Stelle über −32 dB in einem Fenster von 2 ms, die Abweichungen liegen innerhalb dieses Fensters. Auf den Abtastwert genau prüfen es die Integrationstests an Dateien mit festen Werten |
| Vorschau | Das Remotion Studio startet, in der Zeitleiste steht „Tonspur: m1“ mit `<Audio>` und der Datei. Beim Springen an 21 s werden auch die Dateien von m2 und g1 vom lokalen Server geladen. Keine Fehlermeldung in der Konsole |
| Freigabe (nur in der Kopie) | Stand als `schnittliste-freigabe-v001` abgelegt, mit Größe und Prüfsumme der fünf Tondateien |
| Fertiges Video | 1080 × 1920, H.264 und AAC, 32,6 s, 41,3 MB. Export 75 s, davon Rendern 65 s (15,1 Bilder pro Sekunde), Tonblenden, Mischen, Lautheit und Zusammenführen 4,1 s. Lautheit von −10,2 auf −13,9 LUFS an der fertigen Datei, Spitze −1,1 dBTP, Ton einmal kodiert. Die Mischung lag vor der Lautheit bei +3,1 dBTP (der Ausschnitt mit +3 dB), `loudnorm` hat deshalb gleitend statt gleichmäßig angepasst (`dynamic`) |
| Qualitätsprüfung | lief von selbst nach dem Export, 16 s: alle 7 Prüfungen bestanden. Ton −13,9 LUFS bei Ziel −14, Spitze −1,1 dBTP bei Grenze −1. Bild an 38 Stellen gleich dem Quellvideo, 12 von 18 Untertiteln als Stichprobe, die Bauchbinde, das Logo |
| Gleichlauf der Untertitel unter Musik (Risiko aus der Tabelle oben) | 65 von 75 Wörtern wiedererkannt statt 68 ohne Musik, Untertitel im Mittel 0,01 s nach der Sprache (ohne Musik 0,01 s davor), erlaubt sind 0,25 s. Die Schwelle bleibt, wie sie ist |

**Tests.** 990 Unit- und Integrationstests (50 s), 31 Python-Tests, 82 Render-Tests (149 s), Typprüfung: alle bestanden. Dazugekommen sind 80 Unit- und Integrationstests und 15 Render-Tests. In einem früheren Lauf von `npm test` ist ein Test einmal gescheitert, der mit dem Ton nichts zu tun hat (`approveMontageProject > gilt nicht mehr, wenn ein Clip neu transkribiert wurde`): `ffprobe` ließ sich nicht starten (Code 3221225794). Die Datei allein und zwei weitere ganze Läufe bestanden. Die Ursache ist nicht gefunden, am Code wurde dafür nichts geändert.

**Nicht geprüft**

- **Angehört hat die Mischung noch niemand.** Gemessen sind Pegel, Einsätze und Lautheit. Ob die Musik unter der Sprache angenehm leise ist, ob Blenden und Geräusche passen und ob das fertige Video durch das gleitende Anpassen der Lautheit hörbar pumpt, lässt sich nur am Video beurteilen: `analysis/montage-probe-7b/bruecke-probe-ton-entwurf-v002.mp4` und `bruecke-probe-ton-v001.mp4`.
- **Die Vorschau wurde gestartet und angesprungen, aber nicht abgespielt und nicht angehört.** Dass die Komposition mit den Angaben der Vorschau die richtigen Pegel liefert, misst ein Render-Test, auch mit +6 dB. Wie der Ton im Browser klingt und ob er am Wechsel von Clip zu Clip stockt, ist nicht beurteilt.
- **Lautere Musik unter der Sprache.** Gemessen ist der Gleichlauf mit Musik bei −14 und −20 dB. Wo das Prüfmodell die Sprache nicht mehr versteht, ist nicht bestimmt.
- **m4a, flac und ogg sind zugelassen, aber nie gelaufen.** Tests und Probe benutzen mp3 (Stereo, und Mono mit 44,1 kHz) und wav.
- **Die Probe ist nicht das Brückenvideo.** Sie hat zwei statt drei Musikstücke und drei statt sechs Geräusche an Stellen, die ich gewählt habe, um jede Einstellung einmal zu benutzen. Der Nachbau des Brückenvideos ist der Maßstab von 7c.
- **`render`, `still` und `preview` für eine Montage haben weiterhin keinen eigenen Test in der Kommandozeile.** `montage material` hat fünf.
- **Wie viele der neuen Tests zuerst fehlgeschlagen sind, ist nicht für jeden festgehalten.** Sicher ist es für die Tests zu den drei Fehlern oben. Die Render-Tests zum Ton sind wie in 7a zusammen mit dem Export entstanden.
- **Die Oberfläche kennt Montagen weiterhin nicht** (Stufe 7d). Inzwischen gebaut, siehe [Stufe 7d](#stufe-7d-oberfläche-umgesetzt-und-abgenommen-am-9-dezember-2026).

### Stufe 7c Bilder, Effekte, Zeitlupe, Standbild: umgesetzt am 8. Dezember 2026

Freigegeben am 8. Dezember 2026 mit den Worten „7c freigeben“. Gebaut ist, was in der Tabelle der Stufen unter 7c steht, ohne neue Abhängigkeit und ohne Installation: kein zusätzliches Paket, keine neue Schrift. Befehle und Format stehen in der [README](../README.md#montage-aus-mehreren-clips).

**Der Versuch vor dem Format** (Risiko aus der Tabelle oben: Zeitlupe und Standbild waren hier noch nie gelaufen). Ein künstlicher Clip mit wanderndem Balken und steigendem Ton, über Remotion auf dem Weg des Exports gerendert (240 Bilder, 1080 × 1920). Komposition, Aufruf und Ergebnis liegen unter `analysis/montage-probe-7c/versuch/`.

| Frage | Ergebnis |
|---|---|
| Zeitlupe (zwei Drittel des Tempos) | Jedes Bild zeigt das Bild der Arbeitskopie, das dort hingehört: abwechselnd ein und zwei Bilder lang, kein Flackern, kein Zurückspringen. Mit und ohne Erhalt der Tonhöhe dasselbe Bild |
| Ton der Zeitlupe | läuft verlangsamt mit. Mit `preservePitch` bleibt die Tonhöhe (500 Hz an der Messstelle), ohne sinkt sie auf 333 Hz |
| Standbild | 60 gleiche Bilder, ohne Ton. Der Rückfall aus dem Plan (FFmpeg entnimmt das Bild, gezeigt wird eine Bilddatei) war nicht nötig |
| Farbversatz als SVG-Filter, 12 px | Rot steht 12 px weiter links, Blau 12 px weiter rechts |
| Blitz | liegt auf genau den Bildern, für die er eingetragen ist |
| Renderzeit mit Filtern | 19,7 Bilder pro Sekunde über die Grafikkarte, 13,8 in Software. Keine Meldung des Browsers |

Danach erst wurde das Format festgelegt.

| Geplant | Umsetzung |
|---|---|
| Zeitlupe | `speed` (0,25 bis 1) am Ausschnitt. `buildMontageTimeline` rechnet die gedehnte Länge, die Wörter der Untertitel werden mitgedehnt. Der Originalton läuft verlangsamt in gleicher Tonhöhe mit, die Lautstärke stellt `gainDb` ein |
| Standbild | ein Eintrag unter `clips` mit `freezeAtSec` und `durationSec` (höchstens 60 s) statt `startSec` und `endSec`, ohne Ton |
| Bilder mit Transparenz, die erscheinen, fallen oder durchs Bild fahren | Block `images`: `clip` und `offsetSec`, `durationSec`, `file` (png, webp, jpg oder jpeg im Materialordner), `width`, `centerX`, `centerY`, `motion` (`keine`, `erscheinen`, `fallen`, `von-links`, `von-rechts`) mit `motionSec`, `borderPx` (weißer Rand), `withZoom` (macht Zoomfahrt und Zoom-Schlag mit), `note`. `montage material` nimmt jetzt auch Bilder an und zeigt ihre Größe |
| Feste Liste von Effekten | Block `effects` mit sieben Arten: `zoomfahrt`, `zoom-schlag`, `blitz` (weiß), `farbversatz`, `schwarzweiss`, `farbkraft`, `vignette`. Jeder hängt an einem Ausschnitt (`clip`, `offsetSec`, `durationSec`) und endet spätestens mit ihm. Mehrere wirken zusammen. Gerechnet wird in `src/shared/montageEffects.ts` (`clipLook`), gezeichnet in `src/components/MontageClipLayer.tsx` |
| Höchstens drei Blitze pro Sekunde | `checkMontage` zählt über das ganze Video und weist mehr als drei in einer Sekunde als Fehler zurück (`MAX_FLASHES_PER_SECOND`) |
| Untertitel im Schlagzeilen-Stil | Block `captions` mit `style: "schlagzeile"`: kurze Blöcke in einer Zeile (`maxWords`, `maxChars`), Farbe je Block aus einer Folge (`colors`, auf Wunsch je Ausschnitt mit `clipColors`), eigene Farbe für Stichwörter (`keywords`). Schrift, Größe und Lage kommen weiter aus der Gestaltung |
| Prüfung | Fehler mit den Codes `effekt` und `bild`: Effekt oder Bild beginnt hinter dem Ende seines Ausschnitts, Bilddatei fehlt oder lässt sich nicht lesen, zu viele Blitze. Hinweis, wenn eine verlangte Länge über das Ende des Ausschnitts reicht |
| Lesbare Schnittliste | `montage show` nennt Zeitlupe und Standbild am Ausschnitt und zeigt unter „Effekte“ und „Bilder“ jeden Eintrag mit Stelle im Video, Länge und Einstellung |
| Freigabe | Der Fingerabdruck umfasst jetzt auch Zeitlupe, Standbild, Effekte, Bilder und den Stil der Untertitel, die Freigabe merkt sich Größe und Prüfsumme auch jeder Bilddatei. Eine Schnittliste ohne diese Angaben hat denselben Fingerabdruck wie vorher, Freigaben aus 7a und 7b gelten weiter |
| Exportbericht | `montage.effects` und `montage.images` (wo im fertigen Video, wie lange), `montage.captions`, am Ausschnitt `speed` und `still` |
| Qualitätsprüfung: an Stellen mit Effekt nicht vergleichen und nennen, wie viel ungeprüft blieb | Zeitlupe und Standbild werden mit dem Bild der Arbeitskopie verglichen, das dort wirklich steht. Ein Standbild der Schnittliste gilt nicht als eingefrorenes Bild. Flächen unter einem Bild werden ausgespart. Wo ein Effekt das Bild verändert, wird nicht verglichen, der Prüfpunkt nennt den Anteil. Liegen auf allem Effekte, sind „Bildausschnitt“ und „Einblendungen“ übersprungen statt bestanden |
| Renderzeit messen | siehe Nachbau unten: Das fertige Video rendert mit 45 Effekten und 3 Bildern so schnell wie in 7b ohne (15,6 bis 16,8 Bilder pro Sekunde gegen 15,1 bis 16,2), der Entwurf langsamer (20,3 bis 20,6 gegen 23,6 bis 24,5) |

**Abweichungen vom Entwurf**

- **Es gibt keine farbige Tönung.** Die Endfassung des Brückenvideos hat an drei Stellen nach einem Blitz noch eine rote Tönung von drei bis vier Bildern. Die Liste der Effekte kennt nur den weißen Blitz, wie im Plan unter „Was bewusst nicht dazugehört“. Im Nachbau fehlen diese drei Tönungen.
- **Effekte liegen auf ganzen Bildern.** Beginn und Ende werden auf das nächste Bild gerundet, ein Effekt ist mindestens ein Bild lang. Ein Blitz von 0,07 s sind zwei Bilder, 0,1 s sind drei.
- **Die Stärke der Vignette ist der Anteil des Lichts, der in den Ecken fehlt,** der Verlauf folgt cos⁴ wie beim FFmpeg-Filter `vignette` (dessen Vorgabe entspricht 0,57, gegen FFmpeg auf drei Tausendstel nachgemessen). Die Vignette bleibt am Rahmen, wenn das Bild vergrößert wird, und trifft nur das Video, nicht die Bilder darüber.
- **Der Farbversatz trifft Video und Bilder zusammen,** Schwarzweiß, Farbkraft und Vignette nur das Video. In der Endfassung lag der Lkw über dem Farbversatz, im Nachbau hat er die farbigen Ränder mit.
- **Den Ton der Zeitlupe verlangsamt Remotion, nicht FFmpeg.** Er kommt fertig in der gerenderten Tonspur an, FFmpeg stellt danach wie in 7b nur die Lautstärke ein und mischt.
- **Ein Schlagzeilen-Block endet mit seinem Ausschnitt** und bleibt nicht über den Schnitt stehen.
- **Die Schrift der Schlagzeilen ist Inter im fettesten Schnitt,** nicht die schmale Schrift der Endfassung. Dieselben Wörter sind dadurch breiter. Ob ein Block in die Zeile passt, wird aus den Buchstaben geschätzt (Tabelle an Inter 900 gemessen, `analysis/montage-probe-7c/schriftbreite.json`).
- **Mehr Felder als in der Skizze:** `withZoom`, `borderPx` und `motionSec` am Bild, `originX`, `originY` und `ease` an der Zoomfahrt, `clipColors` und Stichwörter nur für bestimmte Ausschnitte bei den Untertiteln.
- **Nicht gebaut, weil nicht geplant:** gedrehte Bilder, Bildfolgen, Bewegungen außer den fünf genannten, Zeitlupe unter einem Viertel des Tempos, Zeitraffer.

**Fehler, die Tests und Nachbau gefunden haben**

| Befund | Ursache | Behebung |
|---|---|---|
| Derselbe Blitz stand je nach Beginn auf zwei oder auf drei Bildern | Beginn und Ende wurden als Zeit verglichen, nicht als Bild | `placeEffect` rundet beide auf das nächste Bild |
| Die Vignette war viel zu schwach: An den Schnittstellen gemessen lag das Standbild bei 97 statt 62 (Endfassung), der dunkle Ausschnitt bei 83 statt 46 | einfacher Verlauf, der erst ab 45 % dunkler wurde | Verlauf nach cos⁴, Stärke als fehlendes Licht in der Ecke (`vignetteBackground`). Danach 70 und 54 |
| Die Zeitlupe blieb im Mittel 15 von 255 Stufen heller als die Endfassung | die Vignette wurde mit dem Bild vergrößert, bei 1,65-facher Vergrößerung lagen ihre dunklen Ecken außerhalb des Bildes | die Vignette liegt am Rahmen, außerhalb der Vergrößerung. Danach 8 Stufen |
| Danach war der fallende Grabstein am oberen Rand abgedunkelt | die Vignette lag nun über den Bildern, die den Zoom mitmachen | zwei Ebenen mit derselben Vergrößerung, die Vignette dazwischen |
| Ob ein Schlagzeilen-Block in die Zeile passt, entschied die Zahl der Zeichen. „WAS WOLLEN WIR“ ist bei gleicher Länge um die Hälfte breiter als „IST DIE LILIE!“ | pauschale Breite je Zeichen | `textWidthEm` rechnet mit gemessenen Breiten je Buchstabe, die Zeile ist um die Kontur schmaler |
| In der lesbaren Schnittliste stand eine Pixelangabe mit Punkt statt Komma | Zahl ohne Formatierung ausgegeben | eigene Formatierung für Pixelwerte |
| Scheiterte in der Qualitätsprüfung das Lesen eines Kontrollbildes, meldete Windows beim Aufräumen `EBUSY` | die übrigen FFmpeg-Aufrufe liefen noch | erst laufen alle Aufrufe zu Ende, dann wird der Fehler gemeldet |

Für die beiden Korrekturen an der Lage der Vignette ist belegt, dass der Render-Test zuerst fehlschlug (Ecke nicht dunkel, Bild 32 Stufen zu dunkel) und danach bestand.

**Der Nachbau des Brückenvideos.** Maßstab der Stufe ist die Endfassung `output/brueckenvideo/brueckenvideo-v001.mp4`, die mit einem FFmpeg-Skript entstanden ist. Nachgebaut ist sie als Montage `bruecke-nachbau` in einer Kopie der fünf Clip-Projekte in einer eigenen Wurzel. An den echten Projekten wurde nichts geschrieben, freigegeben wurde nur in der Kopie. Ton und Bilder sind das Material des Brückenvideos und kamen über `montage material` hinein (neun mp3, zwei png, ein webp). Die Schnittliste hat 9 Ausschnitte aus 5 Clips, darunter eine Zeitlupe und ein Standbild, 45 Effekte (12 Blitze, 10 Zoomfahrten, 9 × Farbkraft, 8 × Farbversatz, 3 Vignetten, 2 Zoom-Schläge, 1 × Schwarzweiß), 3 Bilder, 9 Tonspuren und Schlagzeilen-Untertitel. Schnittliste, Skripte, alle sieben Fassungen und die Messung liegen unter `analysis/montage-probe-7c/`.

Zum Ansehen: `bruecke-nachbau-v007.mp4` neben der Endfassung. Dazu `vergleich/nachbau-v007-1.jpg` bis `-3.jpg` (36 Bildpaare, links Endfassung, rechts Nachbau) und `messung-vergleich.txt` (Skript `skripte/vergleich.py`).

| Maßstab | Ergebnis |
|---|---|
| Format | beide 1080 × 1920, 30 Bilder pro Sekunde, H.264 und AAC |
| Länge | 1117 Bilder gegen 1116. In der Endfassung ist der letzte Ausschnitt ein Bild kürzer |
| Schnittstellen | 8 von 8 auf denselben Bildern (99, 157, 277, 545, 763, 839, 929, 1012). Innerhalb aller 9 Ausschnitte läuft das Bild ohne Versatz |
| Lautheit | beide −13,9 LUFS über die ganze Datei. Der Export hat von −11,1 auf −14,1 LUFS gebracht, Spitze −1,1 dBTP |
| Weiße Blitze | alle 12 auf denselben Bildern und gleich lang |
| Farbversatz | endet in beiden Videos an denselben 8 Bildern (156, 181, 550, 768, 803, 844, 934, 1017). In der Zeitlupe erkennt die Messung ihn in der Endfassung nur stückweise, weil dort die rote Tönung und der Lkw darüber liegen |
| Bilder | Lkw, Grabstein und Skizze stehen auf den Vergleichsbildern an derselben Stelle. Die Skizze blendet in der Endfassung später ein: Bei 34,1 s ist sie dort noch halb durchsichtig, im Nachbau schon ganz da |
| Mischung im Entwurf (ohne Lautheit, nur Begrenzer) | in allen 11 Abschnitten 2,6 bis 2,9 dB über der Endfassung: Das Verhältnis von Musik, Geräuschen und Sprache stimmt auf 0,3 dB |
| Mischung im fertigen Video | Musik am Anfang +5,3 dB, danach +1,6, +0,9, +1,0 und +0,2 dB, die Sprache ab dem fünften Ausschnitt −0,8 bis −1,2 dB. Siehe „Zwei Schwächen“ unten |
| Einsatz der Tonspuren | Hüllkurven der Abschnitte 0 bis 20 ms gegeneinander versetzt, Gleichlauf über das ganze Video 0,89 (1 wäre derselbe Verlauf) |
| Helligkeit je Ausschnitt | der Nachbau ist 3 bis 8 von 255 Stufen heller (+3,5, +7,9, +5,0, +3,3, +3,2, +4,2, +7,5, +4,1, +5,8) |
| Qualitätsprüfung | lief von selbst nach dem Export, 6,5 bis 8 s: Dateiformat, Ton (−14,1 LUFS, −1,1 dBTP), Schwarzbild und Standbild, Untertitel (70 von 72 Wörtern wiedererkannt, im Mittel 0,01 s nach der Sprache) und Ablauf bestanden. „Bildausschnitt“ und „Einblendungen“ übersprungen, weil auf 100 % des Videos Effekte liegen (jeder Ausschnitt hat eine Zoomfahrt) |
| Dauer | Entwurf (540 × 960) 61 s, davon Rendern 54 bis 55 s (20,3 bis 20,6 Bilder pro Sekunde), 4,6 MB. Fertiges Video 75 bis 81 s, davon Rendern 66 bis 72 s (15,6 bis 16,8 Bilder pro Sekunde, fünf ungestörte Läufe), Tonblenden, Mischen, Lautheit und Zusammenführen 4,1 s, 46 MB |

Bild für Bild gleich ist es nicht, wie im Plan angekündigt. Was man sieht: die drei fehlenden roten Tönungen, die breitere Schrift, die farbigen Ränder am Lkw. Die höhere Helligkeit hat mehrere Ursachen, von denen eine gemessen ist: FFmpeg rechnet seine Vignette auf Werten mit Schwarzwert 16 und drückt damit zusätzlich die Schatten (ein mittleres Grau auf halber Diagonale wird 76 statt 84). Das macht das Studio nicht nach. Dazu kommen die fehlenden Tönungen und vermutlich, dass der Browser den Kontrast anders rechnet als der FFmpeg-Filter `eq`. Das ist nicht gemessen.

**Zwei Schwächen des Exports, die der Nachbau gezeigt hat.** Beide stecken im Weg, der seit Phase 6 und Stufe 7b abgenommen ist. Deshalb sind sie hier zuerst nur beschrieben worden. Beide sind inzwischen mit deiner Freigabe behoben: die erste im [Nachtrag zur Lautheit](#nachtrag-zu-stufe-7c-lautheit-der-mischung-umgesetzt-am-8-dezember-2026), die zweite im [Nachtrag zum Netzwerkfehler](#nachtrag-zu-stufe-7c-netzwerkfehler-beim-rendern-umgesetzt-am-9-dezember-2026). Die Zahlen in der Tabelle oben und in den beiden Punkten beschreiben den Stand davor.

- **Die Lautheit verschiebt die Mischung.** Der Entwurf gibt die Mischung wieder, wie sie eingestellt ist. Im fertigen Video passt `loudnorm` gleitend an, weil die Spitzen der Mischung für ein gleichmäßiges Absenken zu hoch liegen (`normalization: "dynamic"`). Leise Stellen werden dabei lauter und laute leiser: die Musik am Anfang 5,3 dB lauter als in der Endfassung, die Sprache am Ende 1,1 dB leiser, der Lautheitsbereich 4,4 statt 5,9 LU. Entwurf und fertiges Video klingen dadurch verschieden. Ein Begrenzer vor der Lautheit würde die Spitzen halten und das gleichmäßige Absenken erlauben. Das wäre eine Änderung an der abgenommenen Tonkette und braucht deine Entscheidung.
- **Ein Netzwerkfehler beim Rendern wechselt still den Weg.** Im fünften Lauf, während nebenher FFmpeg für eine Messung lief, meldete der Browser `net::ERR_NO_BUFFER_SPACE` und „Request will not be retried because a CORS error was suspected“. Der Lauf brach nicht ab und wurde nicht wiederholt. Nach dem Quelltext von `@remotion/media` zeichnet die Bibliothek ein Video, dessen Abruf scheitert, danach über `<OffthreadVideo>`. Gemessen gegen den ungestörten sechsten Lauf: Der betroffene Clip war gut eine von 255 Stufen dunkler, der Ton ab dieser Stelle nicht mehr bitgleich (43 dB unter dem Ton, keine Aussetzer, Pegel je Sekunde gleich), drei Wörter weniger wiedererkannt, Rendern 89 statt 68 s. Fünf Läufe ohne diese Meldung waren im Ton bitgleich (v002, v003, v004, v006, v007). Der Export galt, die Qualitätsprüfung nannte die Meldungen als Hinweis unter „Ablauf des Exports“. Sichtbar ist der Unterschied kaum, aber das Video ist nicht mehr dasselbe. Abhilfe wäre, bei einem solchen Fehler abzubrechen und den Lauf zu wiederholen. Auch das betrifft den abgenommenen Weg, auch für einzelne Videos.

**Tests.** 1133 Unit- und Integrationstests (57 s), 31 Python-Tests, 109 Render-Tests (220 s), Typprüfung: alle bestanden. Dazugekommen sind 143 Unit- und Integrationstests und 27 Render-Tests. Im ersten Lauf von `npm test` scheiterte eine Datei (`tests/integration/montageMaterial.test.ts`) an einer Zeitüberschreitung beim Vorbereiten (10 s), 16 Tests liefen deshalb nicht: Zu dieser Zeit lastete ein anderes Programm den Rechner aus (nicht aus dem Studio), der Lauf brauchte 127 s. Der zweite ganze Lauf bestand in 57 s. Dieselbe Last hat den siebten Lauf des Nachbaus gebremst (Rendern 148 statt 68 s, Ergebnis im Ton bitgleich mit dem sechsten).

**Nicht geprüft**

- **Angesehen und angehört hat den Nachbau noch niemand.** Gemessen sind Schnitte, Blitze, Farbversatz, Helligkeit, Pegel und Lautheit, angesehen habe ich 36 Bildpaare. Ob Zoomfahrten, Zoom-Schläge und das Fallen des Grabsteins in der Bewegung so wirken wie in der Endfassung, zeigt nur das Video.
- **Die Vorschau im Remotion Studio wurde mit Effekten und Bildern nicht abgespielt.** Dass die Komposition mit den Angaben der Vorschau den Ton von Zeitlupe und Standbild richtig spielt, misst ein Render-Test.
- **Die Qualitätsprüfung sagt beim Nachbau nichts über das Bild.** Mit Effekten auf dem ganzen Video sind „Bildausschnitt“ und „Einblendungen“ übersprungen. Dass der Vergleich außerhalb der Effekte arbeitet, zeigt nur der Render-Test an künstlichen Clips.
- **jpg und jpeg sind als Bilder zugelassen, aber nie gelaufen.** Tests und Nachbau benutzen png und webp.
- **Zeitlupe ist bei halbem und bei zwei Dritteln des Tempos gerendert,** langsamer nicht.
- **Ein Bild beginnt an seiner Zeit, nicht an einem gerundeten Bild** (anders als ein Effekt). Ob das an einer Grenze zwischen zwei Bildern einen Unterschied von einem Bild macht, ist nicht untersucht.
- **Die Breite der Schlagzeilen ist nur für Inter gemessen.** Mit einer anderen Schrift ist die Schätzung nur ein Anhalt.
- **`render`, `still` und `preview` für eine Montage haben weiterhin keinen eigenen Test in der Kommandozeile.**
- **Die Oberfläche kennt Montagen weiterhin nicht** (Stufe 7d). Inzwischen gebaut, siehe [Stufe 7d](#stufe-7d-oberfläche-umgesetzt-und-abgenommen-am-9-dezember-2026).

### Nachtrag zu Stufe 7c: Lautheit der Mischung, umgesetzt am 8. Dezember 2026

Freigegeben am 8. Dezember 2026 mit den Worten „Lautheit angleichen“, als Entscheidung zur ersten der zwei Schwächen oben. Geändert ist nur der Ton einer Montage mit Tongestaltung (Musik, Geräusche oder geänderte Lautstärke). Ein einzelnes Video und eine Montage ohne Tongestaltung gehen den abgenommenen Weg unverändert. Keine neue Abhängigkeit.

**Ursache, nachgemessen.** `loudnorm` macht nur dann alle Stellen um denselben Betrag lauter oder leiser, wenn die Spitze danach unter der Grenze bleibt. Die Mischung des Nachbaus hat −11,09 LUFS und eine Spitze von +2,97 dBTP: 2,91 dB leiser läge die Spitze bei +0,06 statt höchstens −1 dBTP. Also regelte FFmpeg gleitend. Das Skript der Endfassung hatte an dieser Stelle einen Begrenzer (`alimiter=limit=0.9` vor `loudnorm`), das Studio nicht. Die Regel und ihre Fallen sind an künstlichen Mischungen nachgemessen (Skripte unter `analysis/montage-probe-7c/skripte/lautheit/`, Ausgabe in `messung-lautheit.txt`):

| Versuch | Ergebnis |
|---|---|
| Drei Abschnitte Rauschen (laut, mittel, leise), Spitze nach dem Anpassen bei −0,91 dBTP | gleitend: Die Abschnitte ändern sich um −3,1, −2,0 und −0,7 dB, sind also 2,4 dB gegeneinander verschoben |
| Dieselbe Mischung, vorher gleichmäßig angepasst und begrenzt | gleichmäßig: alle drei Abschnitte −1,97 dB, Lautheit −14,00 LUFS, Spitze −1,19 dBTP |
| Leise Mischung, die 18 dB lauter werden muss | ohne Vorstufe 2,4 dB verschoben, mit Vorstufe +18,00, +18,03 und +18,03 dB |
| Lautheitsspanne über der zulässigen (12 statt 11 LU) | gleitend, mit und ohne Begrenzer. Das kann die Vorstufe nicht beheben |
| Ton, der überall gleich laut ist (Spanne 0) | gleitend, obwohl die Spitze 12 dB unter der Grenze bliebe: `loudnorm` hält die Spanne 0 für nicht gemessen |
| Begrenzer ohne festgelegte Abtastrate | Der Messlauf meldet die Spitze an der Grenze (−1,00 dBTP), die fertige Datei hat −0,91. Mit festgelegten 48 kHz meldet auch der Messlauf −0,91: Messen und Anwenden liefen mit verschiedener Abtastrate |
| Begrenzer mit 48 kHz | lässt eine Spitze von −0,91 dBTP stehen, egal ob seine Grenze bei −1,0 oder −1,3 dBFS liegt: Sie liegt zwischen zwei Abtastwerten |
| Begrenzer mit 192 kHz | Spitze 0,05 dB über der Grenze, Lautheit 0,06 LU darunter, Länge und Lage auf den Abtastwert gleich |
| Spitze rechnerisch genau an der Grenze (−14,07 LUFS, −1,07 dBTP) | gleitend: An der Grenze entscheidet die Rundung |

**Umsetzung**

| Teil | Umsetzung |
|---|---|
| Regel | `linearBlockedBy` (`src/services/render/peakHold.ts`) sagt aus den Messwerten, ob `loudnorm` gleichmäßig anpassen kann, und wenn nicht, woran es liegt: an den Spitzen, an der Lautheitsspanne oder an fehlenden Messwerten |
| Vorstufe | `holdPeaks`: erst gleichmäßig auf die Ziellautheit, dann ein Begrenzer 0,3 dB unter dem zulässigen Spitzenpegel, der mit vierfacher Abtastrate rechnet. Danach wird gemessen. Reicht es nicht, kommt zur Anpassung dazu, was der Begrenzer an Lautheit genommen hat, und es wird noch einmal gemessen (höchstens fünf Läufe, 0,05 dB Sicherheitsabstand zur Grenze). Die Mischung wird nur gelesen |
| Im Export | `renderComposition` ruft die Vorstufe nur für eine Mischung auf, in jedem Kodierdurchgang mit dessen Spitzengrenze. `loudnorm` bekommt die Messwerte hinter der Vorstufe und gleicht nur noch den Rest aus |
| Bericht | `loudness.peakHold`: Anpassung, Grenze, um wie viel die höchste Spitze zurückgenommen wurde, Zahl der Messläufe. `inputLufs` und `inputTruePeakDb` bleiben die Werte der Mischung. Die Ausgabe von `render` nennt die Stufe in einem Satz |
| Wenn es nicht gleichmäßig geht | Hinweis im Exportbericht mit dem Grund (Lautheitsspanne über `export.loudness.rangeLu`, Spitzen nicht zu halten, keine Spanne messbar). Die Qualitätsprüfung zeigt ihn unter „Ablauf des Exports“ |

**Ergebnis am Nachbau.** Achter Lauf `bruecke-nachbau-v008.mp4`, Messung in `messung-vergleich-v008.txt` (der siebte Lauf steht zum Vergleich weiter in `messung-vergleich.txt`). Unterschied zur Endfassung je Tonabschnitt in dB:

| Abschnitt | vorher (v007) | jetzt (v008) |
|---|---|---|
| Musik zur Anfahrt (1a) | +5,3 | −0,2 |
| Zeitlupe: Metal, Motor, Hupe, Reifen (1b) | +1,6 | +0,4 |
| Aufprall und Stille davor (Anfang 3) | +0,9 | +0,5 |
| Getragene Musik zum Grabstein (3) | +1,0 | −0,2 |
| Sprache (4) | +0,2 | 0,0 |
| Sprache (5) | −0,8 | −0,1 |
| 3, 2, 1 (6, vor dem Geräusch) | −1,2 | −0,3 |
| Geräusch zum Zoom-Schlag (6) | −1,2 | −0,4 |
| Sprache mit Warnton (7) | −0,9 | 0,0 |
| Sprache (8) | −1,1 | −0,1 |
| Sprache mit Skizze (9) | −1,0 | 0,0 |

Die Lautheit wurde gleichmäßig angepasst (`normalization: "linear"`): von −11,09 auf −14,00 LUFS, Spitze der fertigen Datei −1,33 dBTP, ein Messlauf, ein Kodierdurchgang. Der Begrenzer setzte bei −1,3 dBFS an und nahm die höchste Spitze um 1,36 dB zurück. Lautheitsbereich 6,0 LU (Endfassung 5,9, vorher 4,4), Gleichlauf der Hüllkurven 0,93 (vorher 0,89). Die Tonstufe dauerte 4,7 statt 4,1 s, das Rendern 72 s ohne Meldung des Browsers. Qualitätsprüfung wie vorher: 5 bestanden, 2 übersprungen, die Untertitel im Mittel 0,01 s nach der Sprache. Die Vorstufe verschiebt den Ton also nicht.

Die lautesten Stellen (Zeitlupe, Aufprall) sind 0,4 und 0,5 dB lauter als in der Endfassung, die übrigen bis 0,4 dB leiser. Das Skript der Endfassung begrenzte stärker: schon bei −0,9 dBFS der Mischung, das Studio erst bei umgerechnet +1,6 dBFS, also nur so weit, wie die Grenze es verlangt. Ob das den ganzen Unterschied erklärt, ist nicht gemessen.

**Tests.** 1159 Unit- und Integrationstests (52 s), 31 Python-Tests, 112 Render-Tests (239 s), Typprüfung: alle bestanden, nacheinander in einem Lauf. Dazugekommen sind 26 Unit- und Integrationstests und 3 Render-Tests. Die Unit-Tests prüfen die Regel an den gemessenen Fällen, den Filter, die erste Einstellung und das Nachregeln des Begrenzers und die Hinweise. Die Integrationstests laufen mit echtem FFmpeg an Rauschen in drei Abschnitten: ohne Vorstufe gleitend und mehr als 1,5 dB verschoben, mit Vorstufe gleichmäßig und höchstens 0,1 dB, Ziellautheit und Spitzenpegel eingehalten, Länge gleich, ein zweiter Messlauf bei einem Knall, nichts zu tun bei niedrigen Spitzen und bei zu großer Spanne, die Datei nur gelesen. Der Render-Test exportiert eine Montage mit Rauschen und einem Knall weit über der Vollaussteuerung (Mischung −9,78 LUFS, Spitze +5,81 dBTP): Der Ton des Clips ist vorn und hinten gleich laut (Verhältnis 1,006). Vor dem Einbau schlug dieser Test fehl wie im Versuch vorhergesagt (0,890, gleitend angepasst, kein Eintrag im Bericht).

Die fertige Datei dieses Render-Tests hat −14,25 statt −14,00 LUFS und brauchte einen zweiten Kodierdurchgang. Das liegt an der AAC-Kodierung mit den 128 kbit/s der Tests und nicht an der Vorstufe: Dieselbe Mischung gleitend angepasst verliert genauso viel (−14,28 LUFS). Mit den 256 kbit/s des Studios sind es −14,07 LUFS und kein Anstieg der Spitze.

**Was bleibt, und was nicht geprüft ist**

- **Angehört hat das Ergebnis noch niemand.** Gemessen sind Pegel je Abschnitt, Lautheit und Spitze. Ob man den Begrenzer an den Spitzen hört, zeigt nur das Video.
- **Bei einer Lautheitsspanne über 11 LU wird weiter gleitend angepasst,** mit Hinweis im Bericht. Das ist nur an künstlichem Ton gemessen, keine echte Montage lag so.
- **Ein Ton, der überall gleich laut ist, wird ebenfalls gleitend angepasst.** Bei gleichbleibender Lautstärke ändert das nichts Hörbares (im Versuch 0,01 dB zwischen den Abschnitten), der Hinweis steht trotzdem im Bericht.
- **Einzelne Videos werden weiter gleitend angepasst, wenn ihre Spitzen zu hoch liegen.** Das ist der abgenommene Weg und nicht angefasst.
- **Muss eine Mischung weit lauter werden, nimmt der Begrenzer entsprechend mehr zurück** (im Render-Test 4,3 dB an einem Knall). Wie das bei Sprache klingt, ist nicht geprüft. Der Bericht nennt den Wert.
- **Der Entwurf bekommt weiter keine Lautheit** und ist insgesamt lauter oder leiser als das fertige Video (am Nachbau 2,6 bis 2,9 dB).

### Nachtrag zu Stufe 7c: Netzwerkfehler beim Rendern, umgesetzt am 9. Dezember 2026

Freigegeben in der Nacht zum 9. Dezember 2026 mit den Worten „Ja, abfangen“, als Entscheidung zur zweiten der zwei Schwächen oben. Die Änderung betrifft jeden Export und jedes Kontrollbild, einzelnes Video und Montage. Ein ungestörter Lauf bleibt, wie er war. Keine neue Abhängigkeit.

**Ursache, nachgestellt.** Ein Zwischenserver vor dem Medienserver bricht genau einen Abruf des Videos ab (Skript `analysis/montage-probe-7c/skripte/netzfehler/stoerung.cts`, Ausgabe in `messung-netzfehler.txt`). Was dabei herauskam, mit den Einstellungen der Tests:

| Störung | Vor der Änderung |
|---|---|
| keine, zwei Läufe | Bild und Ton auf das Bit gleich, keine Meldung |
| Ein Abruf scheitert ganz ohne Antwort (kleiner Clip: der erste, großer Clip: der zweite) | Der Lauf endet ohne Fehler und ohne Wiederholung. Das Video wurde über `<OffthreadVideo>` gezeichnet: Bild 0,99 und 0,86 Helligkeitsstufen dunkler, Ton ein anderer. Im Bericht stehen nur zwei Meldungen des Browsers |
| Ein Abruf auf Vorrat scheitert ohne Antwort (großer Clip, der dritte) | keine Folge: Mediabunny holt dasselbe Stück später noch einmal. Bild und Ton wie ungestört |
| Eine Antwort bricht mittendrin ab | keine Folge: Mediabunny setzt selbst fort („Attempting to resume“). Bild und Ton wie ungestört |

Der Grund steht im Quelltext von Mediabunny 1.66.0: Scheitert ein Abruf mit „Failed to fetch“ und hat die Quelle eine andere Adresse als die Seite, wird er nicht wiederholt, weil ein CORS-Fehler vermutet wird. Der Medienserver des Studios hat immer eine andere Adresse als die Renderseite. `@remotion/media` 4.0.549 reicht die Einstellung dafür nicht durch und zeichnet das Video nach einem solchen Fehler auf dem anderen Weg weiter. Das ist genau, was der fünfte Lauf des Nachbaus gezeigt hatte.

**Umsetzung**

| Teil | Umsetzung |
|---|---|
| Erkennen | `isMediaFetchFailure` (`src/shared/mediaErrors.ts`) erkennt den gescheiterten Abruf an der Meldung des Browsers („Failed to fetch“) und an der Meldung, die `@remotion/media` daraus macht |
| Abbrechen | `VideoLayer` gibt jedem `<Video>` beim Rendern `onError={onMediaErrorWhileRendering}`: Ein gescheiterter Abruf bricht das Rendern ab. Jeden anderen Fehler entscheidet die Bibliothek wie bisher. In der Vorschau ändert sich nichts |
| Wiederholen | `retryTransient` (`src/services/render/retry.ts`) hält diesen Fehler für vorübergehend und rendert von vorn, insgesamt bis zu dreimal. Das gab es schon für Fehler beim Laden der Renderseite. Jede Wiederholung steht als Hinweis im Exportbericht, die Qualitätsprüfung zeigt sie unter „Ablauf des Exports“ |
| Aufgeben | Nach dem dritten Versuch endet der Export mit einer Meldung, die sagt, woran es lag und was zu tun ist („… Bitte noch einmal rendern und währenddessen nichts Rechenintensives laufen lassen.“). Es entsteht kein Video |

**Ergebnis.** Mit der Änderung, am großen Clip: Der gestörte Lauf wird wiederholt und liefert Bild und Ton auf das Bit wie der ungestörte (16,7 statt 15,2 s, der Abbruch kam beim ersten Bild). Die beiden Störungen ohne Folge bleiben ohne Folge. Die Prüfsummen des ungestörten Laufs sind vor und nach der Änderung dieselben.

Am Nachbau des Brückenvideos, ungestört, mit den Einstellungen des Studios: Der Ton des neunten und zehnten Laufs ist auf das Bit der des achten, Rendern 70,8 und 77,7 s (achter Lauf 72,3 s), Qualitätsprüfung wie vorher, kein Hinweis. Im Bild unterscheiden sich der achte und der neunte Lauf in 96 von 1116 Bildern minimal (mittlerer quadratischer Fehler höchstens 2,31). Das kommt nicht von der Änderung: Der neunte und der zehnte Lauf, beide mit demselben Stand, unterscheiden sich genauso (126 Bilder, höchstens 2,28, an anderen Stellen). Woran das liegt, ist nicht untersucht.

Die Vorschau der Oberfläche ist an der Kopie geprüft: Das Video eines Clip-Projekts wird gezeichnet, die Konsole des Browsers bleibt leer.

**Tests.** 1169 Unit- und Integrationstests (62 s), 31 Python-Tests, 118 Render-Tests (280 s), Typprüfung: alle bestanden, nacheinander in einem Lauf. Dazugekommen sind 10 Unit-Tests und 6 Render-Tests. Die Unit-Tests prüfen, woran der gescheiterte Abruf erkannt wird und was kein solcher Fehler ist, dass der Export ihn wiederholt und im Hinweis beim Namen nennt, und die Meldung nach dem letzten Versuch. Die Render-Tests (`tests/render/networkFault.test.ts`) stellen den Zwischenserver vor das Video eines Testprojekts: Ein ungestörter Lauf bleibt ohne Hinweis. Scheitert der erste Abruf, wird noch einmal gerendert, der Hinweis steht da, das Bild ist so hell wie ungestört und der Ton auf jeden Abtastwert derselbe. Scheitert jeder Abruf, bricht der Export mit der Meldung ab und schreibt kein Video. Ein Kontrollbild mit gestörtem Abruf hat dieselben Bildpunkte wie das ungestörte.

Vor dem Einbau schlugen diese Render-Tests fehl, wie der Versuch es gezeigt hatte: keine Wiederholung, Bild 1,0 Stufen dunkler, 84 546 Abtastwerte des Tons anders, beim Kontrollbild andere Bildpunkte. Der erste Entwurf des Tests für das Kontrollbild bestand auch ohne die Änderung, weil er nur die Helligkeit verglich und die dort bloß um 0,009 Stufen abweicht. Deshalb vergleicht er jetzt die Bildpunkte.

**Was bleibt, und was nicht geprüft ist**

- **Der echte Fehler ist nicht noch einmal aufgetreten.** `net::ERR_NO_BUFFER_SPACE` lässt sich nicht gezielt auslösen. Nachgestellt ist eine getrennte Verbindung (`net::ERR_EMPTY_RESPONSE`). Für die Seite ist beides derselbe Fehler („Failed to fetch“), und die beiden Meldungen im Bericht sind dieselben wie im fünften Lauf des Nachbaus.
- **Eine Montage ist mit gestörtem Abruf nicht eigens gerendert.** Sie zeichnet ihre Clips mit derselben Komponente wie ein einzelnes Video.
- **Eine Wiederholung kostet Zeit:** den abgebrochenen Versuch und einen ganzen neuen. Wie lange das bei einem langen Video dauert, hängt davon ab, wann der Abruf scheitert, und ist nicht gemessen.
- **Scheitert der Abruf dreimal hintereinander, gibt es kein Video.** Vorher wäre eines entstanden, mit dem leicht anderen Bild und Ton. Das ist Absicht.
- **Die Meldungen des Browsers bleiben im Bericht,** auch wenn sie ohne Folge waren (Abruf auf Vorrat, Antwort mittendrin abgebrochen). Ob neu gerendert wurde, sagt nur der Hinweis „wurde … wiederholt“.
- **Tonspuren in der Vorschau des Remotion Studios** (`<Audio>`) sind nicht angefasst. Im Export mischt FFmpeg sie, der Browser ruft sie dort nicht ab.
- **Die Vorschau im Remotion Studio** ist mit der Änderung nicht geöffnet worden.

### Stufe 7d Oberfläche: umgesetzt und abgenommen am 9. Dezember 2026

Freigegeben am 9. Dezember 2026 mit den Worten „7d freigeben“, abgenommen am selben Tag mit den Worten „7d abnehmen“. Gebaut ist, was in der Tabelle der Stufen unter 7d steht, ohne neue Abhängigkeit und ohne Installation. Bedienung und Regeln stehen in der [README](../README.md#montagen-in-der-oberfläche).

Die Komposition `TalkingHead`, der Schnittplan und die fünf Schritte für ein einzelnes Video arbeiten wie vorher. Am Code dafür ist angefasst, was beide teilen: Auf der Startseite steht unter den Projekten die Liste der Montagen, Kopf und Adresse der Seite kennen jetzt beides, und den Baustein, der im Export ein gerendertes Video mit seinem Prüfbericht zeigt, benutzt die Montage mit. Alle vorhandenen Tests bestehen unverändert.

**Festlegungen, die du ändern kannst**

1. Die Schnittliste bleibt die Datei `montage.json`. Die Oberfläche ist ein zweiter Weg, sie zu schreiben, kein eigener Speicher. Kommandozeile und Oberfläche sehen immer dasselbe.
2. Die Vorschau rechnet im Browser aus dem Arbeitsstand, mit denselben Funktionen wie Entwurf und Export. Eine Änderung ist sofort zu sehen, noch bevor sie gespeichert ist, und der Server muss nicht nach jedem Handgriff gefragt werden.
3. Eine Montage hat drei Schritte: Schnittliste, Ton und Bilder, Export.
4. Im Browser lassen sich Ausschnitte, Tonspuren und Bilder bearbeiten, also das, was die Tabelle der Stufen nennt. Bauchbinden, Texteinblendungen, Effekte, der Schlagzeilen-Stil, der Bildausschnitt je Ausschnitt und ein neues Standbild bleiben in der Datei. Die Oberfläche zeigt sie in der Vorschau, nennt sie unter der Schnittliste und speichert sie unverändert mit.
5. Wie im Plan: keine Vorschläge von Claude, welche Sätze in welche Reihenfolge gehören.

| Geplant | Umsetzung |
|---|---|
| Montagen in der Projektliste | Startseite: unter den Projekten die Liste der Montagen mit der Zahl der Ausschnitte und der fertigen Videos, darunter „Neue Montage“ (Name, „Montage anlegen“). Eine Schnittliste, die sich nicht lesen lässt, steht mit dem Grund in der Liste und lässt sich nicht öffnen. Die Adresse `#/<montage>/<schritt>` führt wie bei einem Projekt wieder an dieselbe Stelle, Zurück und Vor im Browser wechseln zwischen Projekt und Montage |
| Ausschnitt über die Sätze eines Clips wählen | „Ausschnitt hinzufügen“: Clip wählen, ersten und letzten Satz anklicken, anhören, anfügen. `sentenceRange` legt die Grenzen in die Pausen davor und danach: 0,1 s Luft vor dem ersten Wort, 0,2 s nach dem letzten, aber höchstens bis zur Mitte der Pause, damit kein Wort des Nachbarsatzes angeschnitten wird. Sätze, die schon in der Schnittliste stehen, sind markiert. Zeiten lassen sich danach von Hand ändern. Liegt eine Grenze dann in einem Wort, steht der Fehler beim Ausschnitt, und es gibt keine Freigabe |
| Reihenfolge ändern | „Nach vorn“ und „Nach hinten“ je Ausschnitt. Dazu: Ansehen (springt in der Vorschau hin und spielt ab), Lautstärke des Originaltons, Tempo (100, 75, 50, 25 %), Notiz, Entfernen. Hängt an einem Ausschnitt etwas (Tonspur, Bild, Effekt, Einblendung), nennt die Rückfrage, was mit ihm entfernt wird |
| Ton und Bilder platzieren | Schritt „Ton und Bilder“: hochladen (Dateidialog oder Ablegen), Ton anhören, Datei an dem Ausschnitt einsetzen, der gerade in der Vorschau läuft. Je Tonspur Ausschnitt, Beginn, Stück der Datei, Länge, Lautstärke, Blenden, Notiz. Je Bild Ausschnitt, Beginn, Länge, Breite, Lage, Bewegung, Rand, ob es Zooms mitmacht, Notiz. Wo eine Spur im fertigen Video liegt, steht dabei. Hochgeladenes legt `importMaterial` ab wie `montage material`: Dieselbe Datei bleibt, eine andere mit demselben Namen bekommt eine Nummer |
| Vorschau im Monitor | `MontageMonitor.tsx` spielt die Komposition `Montage` mit dem Remotion Player: Ausschnitte, Untertitel, Einblendungen, Effekte, Bilder, Musik und Geräusche. Die Leiste darunter zeigt die Ausschnitte, der laufende ist in der Liste hervorgehoben. Ohne gültige Freigabe steht im Bild derselbe Vermerk wie im Entwurf. Lässt sich ein Stand nicht zeigen, bleibt das letzte gültige Bild stehen, mit einem Hinweis |
| Freigabe | Knopf „Schnittliste freigeben“, gesperrt, solange die Prüfung einen Fehler meldet. Der Server gibt den Stand frei, dessen Prüfsumme die Seite mitschickt, und legt ihn wie `montage approve` in `analysis/<montage>/` ab. Jede Änderung am Inhalt zeigt sofort „geändert“. Stellt man den freigegebenen Inhalt wieder her, gilt die Freigabe wieder |
| Export mit Fortschritt | Schritt „Export“: Entwurf (auch ohne Freigabe) und fertiges Video (nur mit Freigabe) als Auftrag mit den Stufen Vorbereiten, Rendern, Ton anpassen, Qualität prüfen. Danach die Dateien zum Abspielen, der Prüfbericht mit allen Befunden, „Prüfung wiederholen“, Ordner öffnen |

Dazugekommen ist, was der Durchlauf als nötig gezeigt hat:

- **Nichts wird überschrieben, was die Oberfläche nicht kennt.** Jedes Speichern nennt die Prüfsumme des Stands, auf dem die Änderung beruht. Steht in der Datei inzwischen etwas anderes (von Hand geändert, zweites Fenster), schreibt der Server nichts (Antwort 409). Unter der Vorschau stehen der Grund und ein Knopf, der die eigene Änderung verwirft und die Datei neu lädt. Solange eine Änderung nicht gespeichert ist, wird nichts freigegeben und nichts gerendert.
- **Der Stand vor der ersten Änderung wird aufgehoben.** Bevor die Oberfläche eine Schnittliste ersetzt, die sie in diesem Lauf nicht selbst geschrieben hat, geht `montage.json` als `schnittliste-vor-aenderung-vNNN.json` nach `analysis/<montage>/`. Das betrifft vor allem Schnittlisten, die von Hand oder von mir geschrieben sind: Ohne das wäre der Stand nach einem Klick auf „Entfernen“ nur noch in einer früheren Freigabe zu finden gewesen, oder gar nicht.
- **Die Messwerte der Dateien werden behalten.** Der Server misst für jeden Stand einer Montage alle Arbeitskopien und alle Dateien des Materials. Am Nachbau des Brückenvideos startete das ffprobe 29-mal und dauerte 1,9 s, nach jeder Änderung. `cachedProbe` merkt sich eine Messung, solange Größe und Änderungszeit der Datei gleich bleiben. Die Prüfsummen des Materials, an denen die Freigabe hängt, werden weiter jedes Mal neu gebildet.

**Der Durchlauf im Browser.** An einer Kopie in einer eigenen Wurzel (die fünf Clips des Brückenvideos, dazu der Nachbau aus Stufe 7c), Server auf eigenem Port, Playwright in einem sichtbaren Fenster. Deine Projekte hat die Oberfläche dabei nicht geöffnet. Durchgespielt und in Ordnung:

- Startseite mit Projekten und Montagen, Montage anlegen.
- Sätze wählen (Bereich über zwei Klicks, Grenzen in den Pausen: 1,23 bis 3,79 s), zweiter Ausschnitt aus einem anderen Clip, Reihenfolge ändern, „Ansehen“ springt hin und spielt in Echtzeit, der laufende Ausschnitt ist hervorgehoben.
- Ein Anfang bei 1,50 s mitten im Wort „Was“: Fehler am Ausschnitt, am Schritt und in der Leiste, Freigabe gesperrt. Zeitfelder übernehmen beim Verlassen des Feldes.
- Material hochladen (neue Datei, dieselbe noch einmal: „lag schon im Material, nichts ersetzt“), Musik und Bild einsetzen, Felder ändern, die gespeicherte `montage.json` auf der Platte nachgesehen.
- Entfernen mit Rückfrage, Freigabe in der Kopie, „geändert“ sofort nach einer Änderung und wieder „freigegeben“, wenn der Inhalt wieder derselbe ist.
- Entwurf und fertiges Video mit Fortschritt und Prüfbericht.
- `montage.json` von Hand geändert, während die Seite offen war: 409, nichts überschrieben, „Nicht gespeichert: …“, der Knopf lädt den Stand der Datei.
- Nach einem Neustart des Programms legte die erste Änderung in der Oberfläche den Stand davor als `schnittliste-vor-aenderung-v001.json` ab. Den Fall, dass die Datei gerade von Hand geändert wurde, prüft der Test.
- Eine beschädigte `montage.json`: in der Liste mit Grund, nicht zu öffnen. Eine Adresse zu einer Montage, die es nicht gibt, zeigt eine Meldung und lässt offen, was offen war.
- Wechsel zwischen Projekt und Montage über Verweise und über Zurück und Vor, neu laden an der Adresse einer Montage, die fünf Schritte eines einzelnen Videos unverändert.
- Der Nachbau des Brückenvideos öffnet vollständig (9 Ausschnitte, 9 Tonspuren, 3 Bilder, „45 Effekte, Untertitel im Schlagzeilen-Stil“ nur zum Lesen) und spielt. Zeitlupe mit 50 % macht aus 2,7 s Ausschnitt 5,5 s.

Belege liegen unter `analysis/montage-probe-7d/`: fünf Bildschirmfotos (`bilder/`), die Schnittliste der Probe als Datei und zum Lesen, das fertige Video, Exportbericht und Prüfbericht.

| Gemessen | Ergebnis |
|---|---|
| Nachbau des Brückenvideos öffnen (9 Ausschnitte aus 5 Clips, 12 Dateien Material) | 1,17 s beim ersten Abruf, danach 0,08 und 0,07 s. Vor dem Gedächtnis für die Messwerte 1,9 s bei jedem Abruf |
| Probe aus der Oberfläche (2 Ausschnitte aus 2 Clips, 5,3 s, eine Musik mit −14 dB und 1 s Ausblenden, ein Bild), Entwurf | fertig nach 13 s |
| Dieselbe Probe, fertiges Video | fertig nach 24 s: Export 15,3 s (Vorbereiten 0,3 s, Bündeln 2,7 s, Rendern 11,4 s mit 14,0 Bildern pro Sekunde, Ton 0,8 s), danach Qualitätsprüfung 8,8 s. 1080 × 1920, 30 Bilder pro Sekunde, 6,3 MB |
| Ton der Probe | Mischung −10,0 LUFS mit Spitze +0,4 dBTP, gleichmäßig angepasst, an der fertigen Datei −14,0 LUFS und −3,1 dBTP |
| Qualitätsprüfung der Probe | alle 7 Prüfpunkte bestanden: Untertitel 15 von 15 Wörtern mit 0,00 s Abstand, Bildausschnitt an 17 Stellen, 4 Untertitel und das Logo im Bild gefunden. 2 weitere Messstellen liegen in einem Effekt oder unter einem Bild und ließen sich nicht prüfen |

Je ein Lauf.

**Was beim Durchspielen auffiel und behoben ist**

- Die Rückfrage beim Entfernen nannte die interne Kennung („Am Ausschnitt c02 …“). Jetzt: „An diesem Ausschnitt …“.
- Der Hinweis auf Befunde sprach bei einem einzigen Fehler in der Mehrzahl.
- Nach dem Wechsel zu einer anderen Montage stand die Vorschau an der alten Stelle. Sie beginnt jetzt vorn.
- Die Satzauswahl ging verloren, wenn im Hintergrund gespeichert wurde, etwa kurz nach dem Umstellen eines Ausschnitts. Sie bleibt jetzt stehen, bis ein anderer Clip gewählt wird.
- An jeder Zeile stand ein roter Knopf „Entfernen“. Jetzt ist es ein ruhiger Textknopf, rot gefüllt ist nur noch die Bestätigung.
- Lautstärken standen mit Bindestrich statt Minuszeichen da.

**Tests.** 1229 Unit- und Integrationstests (60 s), 31 Python-Tests, 118 Render-Tests (245 s), Typprüfung: alle bestanden, nacheinander in einem Lauf (315 s). Dazugekommen sind 60 Unit- und Integrationstests: 25 für die Routen der Montage an zwei künstlichen Clips mit echtem FFmpeg (`tests/integration/serverMontage.test.ts`, der Renderer ist dort eine Attrappe), 19 für das Bearbeiten der Schnittliste (`tests/unit/uiMontageEditing.test.ts`), 11 für Schritte, Adresse und Texte zum Stand (`tests/unit/uiMontageSteps.test.ts`), 4 für die Messung mit Gedächtnis und einer dafür, dass der Dienst sie benutzt. Render-Tests sind keine dazugekommen: Entwurf und Export gehen den Weg, der seit 7a bis 7c gemessen ist, und die Vorschau spielt die Komposition mit denselben Angaben, deren Ton ein vorhandener Render-Test misst.

Der Test zur Sicherung des vorigen Stands schlug vor dem Einbau fehl (nichts aufgehoben). Der Test „hebt nichts auf, wenn sich am Inhalt nichts ändert“ bestand von Anfang an, weil er etwas verbietet: Ohne die Bedingung, die er schützt, schlägt er fehl, das ist nachgeprüft.

**Nicht geprüft**

- **Die Ansichten selbst haben keine automatischen Tests,** wie in Phase 5. Getestet sind die Routen und die Rechenlogik, die Ansichten sind einmal im Browser durchgespielt.
- **Angehört hat die Vorschau niemand.** Geprüft ist, dass die Tondateien abgerufen werden und die Vorschau in Echtzeit läuft. Dass Musik und Geräusche in der Vorschau so klingen wie im Video, misst nur der vorhandene Render-Test an Sinustönen.
- **Hochladen durch Ablegen einer Datei** ist gebaut, aber nicht durchgespielt. Geprüft ist der Weg über den Dateidialog.
- **Die Warnung beim Schließen des Fensters** mit einer ungespeicherten Änderung ist nicht ausgelöst worden.
- **„Eigene Länge festlegen“** bei Tonspur und Bild ist nicht durchgespielt, die übrigen Felder schon.
- **Zwei Fenster zugleich** sind nicht geöffnet worden. Nachgestellt ist derselbe Fall mit einer Änderung der Datei von Hand.
- **Ein anderer Browser als das Chromium von Playwright** ist nicht geprüft. Der eingebaute Browser der Claude-App lief verdeckt und gedrosselt und taugte nicht zur Prüfung.
- **Das schmale Fenster** ist an einem Bildschirmfoto der Schnittliste bei 820 px Breite angesehen, die beiden anderen Schritte nicht.
- **Eine lange Montage.** Der Nachbau (37 s, 9 Ausschnitte, 45 Effekte) öffnet und spielt. Wie sich die Oberfläche bei sehr vielen Ausschnitten oder mehreren Minuten verhält, ist nicht gemessen.
- **Ein Fehler mitten im Rendern** aus der Oberfläche ist nicht nachgestellt. Im Test ist der Renderer eine Attrappe, im Durchlauf liefen beide Läufe durch.
- **jpg und jpeg** sind als Material weiterhin nie gelaufen, hochgeladen wurden mp3 und webp.
- **Die Vorschau im Remotion Studio (`preview`)** ist mit dieser Stufe nicht geöffnet worden. An ihr ist nichts geändert.

**Was die Oberfläche nicht kann**

- **Bauchbinden, Texteinblendungen, Effekte, Schlagzeilen-Untertitel, Bildausschnitt je Ausschnitt, ein neues Standbild, die Bewegungsdauer eines Bildes** und die Gestaltung der Montage (`edit.json`): weiter nur in der Datei.
- **Material entfernen, eine Montage umbenennen oder löschen.** Nichts davon gibt es in der Oberfläche. Entfernen lässt sich ein Eintrag der Schnittliste, die Datei bleibt im Materialordner.
- **Rückgängig.** Es gibt keinen Schritt zurück. Aufgehoben sind der Stand vor der ersten Änderung und jeder freigegebene Stand.
- **Umordnen durch Ziehen.** Die Reihenfolge ändern zwei Knöpfe.
- **Einen laufenden Auftrag abbrechen,** wie bei einem einzelnen Video.

Stufe 7d ist abgenommen. Damit sind alle vier Stufen von Phase 7 gebaut, weitere sind nicht geplant. Was oben unter „Nicht geprüft“ steht, bleibt ungeprüft.

Offen: Ob das Brückenvideo und seine Arbeitsdaten gelöscht werden sollen, ist nicht entschieden. Gelöscht ist nichts.

## 14. Nachtrag: Start per Doppelklick und Bedienungsanleitung (9. Dezember 2026)

Nach der Abnahme von Stufe 7d hast du um „ein Skript, Bedienungsanleitung oder ein einfaches Handling“ gebeten, damit sich das Studio „wie eine einfache Anwendung starten“ lässt, „ohne zig Befehle in die Kommandozeile zu schreiben“. Das ist keine neue Phase: keine Installation, keine neue Abhängigkeit, kein neues Datenformat.

### Was es schon gab und was fehlte

`start.bat` gibt es seit Phase 5: Ein Doppelklick startet Server und Oberfläche und öffnet den Browser. Es fehlten drei Dinge:

- **Ein Weg dorthin, ohne den Projektordner zu öffnen.**
- **Eine Anleitung, die ohne Kommandozeile auskommt.** README und dieser Plan beschreiben das Studio für jemanden, der es baut oder von der Kommandozeile bedient.
- **Ein zweiter Start machte ein zweites Studio auf.** War Port 5177 belegt, nahm das zweite einen freien Port und arbeitete auf denselben Daten, mit eigener Auftragsverwaltung. Die Regel „immer nur ein Auftrag“ galt dann je Studio und nicht mehr für die Daten.

### Was dazugekommen ist

| Teil | Umsetzung |
|---|---|
| Verknüpfung | `scripts\verknuepfung.ps1` legt `VideoStudio.lnk` an, ohne Angabe auf dem Desktop, mit `-Ordner` an anderer Stelle. Ziel ist `start.bat`, Arbeitsordner der Projektordner, das Symbol kommt aus Windows (`imageres.dll`, Nummer 178: Filmstreifen mit Wiedergabe-Dreieck). Eine vorhandene Verknüpfung bleibt, wie sie ist. Sonst ändert das Skript nichts am Rechner. Ausgeführt wird es vom Nutzer, nicht von der Einrichtung |
| Zweiter Start | `startOrJoinStudio` (`src/server/start.ts`) fragt vor dem Start den verlangten Port nach `/api/status` (`findRunningStudio`, höchstens 3 Sekunden). Antwortet dort ein VideoStudio mit demselben Datenordner, wird nichts gestartet: Die Kommandozeile öffnet dessen Oberfläche im Browser, meldet „Das VideoStudio läuft schon“ und endet mit Code 0. Derselbe Ordner wird auch in anderer Schreibweise erkannt (Groß- und Kleinschreibung, Kurznamen wie `BENUTZ~1`). Ein Studio mit anderem Datenordner und ein fremdes Programm gelten nicht als dasselbe, dann bleibt alles wie bisher |
| `start.bat` | Sagt im Fenster, dass dieses Fenster das Programm ist, dass es offen bleiben soll und dass man es zum Beenden schließt. Läuft das Studio schon, schließt sich das Fenster von selbst |
| Bedienungsanleitung | `docs/BEDIENUNGSANLEITUNG.md`: einmal einrichten, starten, beenden, die Oberfläche auf einen Blick, ein Video in fünf Schritten, eine Montage in drei, wo was liegt, was hilft, wenn etwas nicht klappt. Knöpfe, Schritte und Meldungen heißen dort wie in der Oberfläche. Sie enthält nichts über diesen Rechner und nichts über einzelne Videos |
| README und CLAUDE.md | Schnellstart mit Verknüpfung und Beenden, der zweite Start unter „Oberfläche“ und bei `ui`, Verweis auf die Anleitung. In CLAUDE.md die neue Regel, dass die Anleitung der Oberfläche folgt, und drei Stolpersteine (BOM der Skripte, Zeilenenden und Zeichensatz von `start.bat`, Nachstellen des Fensterschließens) |

Erwogen und nicht gebaut: das Studio als eigenes Programmfenster ohne Browser (Electron oder ähnliches wäre eine große neue Abhängigkeit), ein Autostart mit Windows und ein Dienst im Hintergrund (beides Änderungen am System, und das Studio soll nur laufen, wenn es gebraucht wird), und ein Start mit verkleinertem Fenster (eine Fehlermeldung beim Start bliebe dann ungesehen).

### Geprüft

- **Tests:** zehn neue in `tests/integration/serverStart.test.ts`, alle zuerst fehlgeschlagen. Sie starten echte Studios auf freien Ports: das laufende Studio mit demselben Datenordner wird gefunden, auch bei ausgeschriebenem und groß geschriebenem Ordnernamen, ein Studio mit anderem Datenordner nicht, ein leerer Port nicht, ein fremdes Programm nicht (vier Arten von Antworten), ein Programm, das nicht antwortet, hält den Start nicht auf, statt eines zweiten Studios wird die Oberfläche des laufenden geöffnet (mit einer Attrappe statt des Browsers) oder bei abgeschaltetem Browser nichts, auf einem freien Port startet ein eigenes Studio, und ein fest verlangter Port, den ein anderes Studio belegt, ist ein Fehler wie bisher.
- **Von Hand an einer Kopie** (eigene Datenwurzel, Port 4327, ohne Browser): Start über `start.bat` in einem eigenen Fenster, bereit nach 3,0 s und beim zweiten Mal nach 2,4 s. Ein zweiter Start mit ausgeschriebenem statt gekürztem Ordnernamen meldete „Das VideoStudio läuft schon“ und endete nach 1,7 s mit Code 0, am Port wartete weiter ein Prozess. Das Schließen des Fensters, in einem klassischen Konsolenfenster mit derselben Nachricht nachgestellt, die ein Klick auf das Kreuz schickt: Konsole, Befehlszeile und beide node-Prozesse waren sofort beendet, der Port frei.
- **Die Verknüpfung:** mit Windows PowerShell 5.1 in einen Probeordner mit Umlaut und Leerzeichen angelegt und zurückgelesen (Ziel `start.bat`, Arbeitsordner der Projektordner, Symbol wie angegeben). Ein zweiter Lauf ließ die Datei unverändert (Prüfsumme gleich), ein fehlender Ordner gab eine Meldung und Code 1.
- **Alle vier Prüfungen:** `npm test` 82 Dateien, 1239 Tests bestanden (57 s), `npm run test:py` 31 bestanden, `npm run test:render` 7 Dateien, 118 Tests bestanden (250 s), `npm run typecheck` ohne Befund. Zusammen 317 s.

### Nicht geprüft

- **Die Verknüpfung auf dem echten Desktop.** Angelegt habe ich sie dort nicht, das macht der Nutzer mit einer Zeile. Den Doppelklick darauf habe ich also nicht ausprobiert, und das Symbol habe ich auf einer Übersicht der Windows-Symbole ausgesucht, nicht an der Verknüpfung gesehen.
- **Das Öffnen des Browsers beim zweiten Start.** Im Test steht dafür eine Attrappe, von Hand lief es nur ohne Browser. Der Aufruf ist derselbe wie beim ersten Start.
- **Das Schließen eines Fensters in Windows Terminal.** Nachgestellt ist nur das klassische Konsolenfenster.
- **Zwei Starts in denselben ersten Sekunden.** Nach dem Code findet der zweite dann noch kein laufendes Studio, nimmt einen freien Port, und es laufen zwei. Nachgestellt ist das nicht.
- **Die Bedienungsanleitung im Browser.** Sie ist gegen die Beschriftungen im Code geschrieben (Knöpfe, Schritte, Meldungen), nicht Schritt für Schritt nachgespielt. Die Abläufe selbst sind in Phase 5 und Stufe 7d im Browser geprüft.
- **Die Einrichtung auf einem frischen Rechner,** wie bisher.

## 15. Phase 8: Erklärfilm (Plan freigegeben am 13. Dezember 2026, Stufen 8a und 8b umgesetzt)

**Ziel:** animierte Erklärclips im Querformat 1920 × 1080 mit 30 fps in einer eigenen Gestaltung. Das Studio übernimmt dabei weiter, was es schon kann: Untertitel, Lautheit, Export und Qualitätsprüfung. `TalkingHead`, `Montage` und die Oberfläche bleiben unverändert.

**Datenfluss:** Sprechertext → Ton je Szene als eigene Datei (Kopie ins Projekt) → Transkription mit Wort-Zeitmarken → `szenen.json` (Szenen-Kennung, Bausteine, Einsätze relativ zum Ton) → Komposition → Export mit Lautheit, eingeblendeten Untertiteln, Untertiteldatei und Prüfung.

| Stufe | Inhalt | Prüfbares Ergebnis |
|---|---|---|
| 8a Format und Gestaltung | Format je Komposition, `config/design-erklaerfilm.json`, Schriften | Kontrollbild der Gestaltungsprobe |
| 8b Bausteine | Blatt, Label, Linie (durchgezogen und gestrichelt, mit Zeichenbewegung), Achse, Pfad mit Stationen, Formen, Punkt, Marker, Treppe, Radar | Bausteinseite im Remotion Studio, Render-Test je Baustein |
| 8c Ton und Untertitel | Ton je Szene, Szenenlänge aus dem Ton plus Bildpause, Untertitel im unteren Sechstel, SRT | Entwurf eines Clips mit Ton und Untertiteln |
| 8d Probe | `szenen.json` für einen ganzen Clip, Qualitätsprüfung ohne Vergleich mit einem Quellvideo | fertiger Clip mit Prüfbericht |

Entschieden am 13. Dezember 2026: Ton je Szene als eigene Datei; Untertitel fest eingeblendet und zusätzlich als Datei.

### Stufe 8a Format und Gestaltung: umgesetzt am 13. Dezember 2026

- `EXPLAINER_FORMAT` und `EXPLAINER_COMPOSITION_ID` in `src/shared/format.ts`. Die Pixelangaben von `config/design.json` beziehen sich weiter auf 1080 × 1920.
- `config/design-erklaerfilm.json` mit Schema `src/shared/explainerDesign.ts` (streng, unbekannte Felder sind Fehler, `radius` nur 0) und `loadExplainerDesign` in `src/services/explainerDesign.ts`.
- Schriften Zilla Slab Bold, Space Mono Regular und Bold unter `assets/fonts/` mit Lizenz (SIL OFL); Inter kommt aus den vorhandenen Dateien.
- Komposition `Erklaerfilm` mit Gestaltungsprobe: Papiergrund, weißes Blatt mit 2-px-Linie und hartem Schatten, Titel, Label in Versalien, Fließtext, eine grüne Stelle, gestrichelte Oberkante der Untertitelzone. `Root.tsx` erkennt die Angaben am Feld `scenes` und meldet ohne Angaben alle drei Kompositionen an.
- Tests: `tests/unit/explainerDesign.test.ts` (11 Fälle) und `tests/render/erklaerfilm.test.ts` (Format, Länge, Farben an Bildpunkten gemessen).

Geprüft in einer Linux-Umgebung: Typprüfung ohne Fehler; die neuen Unit- und Render-Tests bestehen. Die übrigen Unit- und Integrationstests laufen wie vor der Änderung; zehn Integrationstests scheitern dort unabhängig von dieser Stufe, weil sie die Windows-Einrichtung dieses Rechners erwarten (Python-Umgebung, Transkriptionsmodelle). `npm run test:py` und die übrigen Render-Tests liefen nicht. **Nicht geprüft:** Lauf auf dem Windows-Rechner.

Abgenommen am 13. Dezember 2026. Entschieden bei der Abnahme: Linien und Konturen 3 px, nur feine Teile wie Skalen 2 px (`ruleFine`); der harte Schatten bleibt vorerst bei 6 px.

### Stufe 8b Bausteine: umgesetzt am 13. Dezember 2026

Vorgaben aus der Qualitätsprüfung der ersten Serie (13. Dezember 2026): eigene Bewegungsregel für Video (Hauskurve, harte Zustandswechsel, Kamerafahrten und Gleiten erlaubt, kein Federn, kein Pulsieren), Rollenformen Kreis, Quadrat und Dreieck, Linien 3 px.

- Bewegung als reine Funktionen in `src/shared/explainerMotion.ts`: Bézierkurve wie in CSS, Weganteil einer Bewegung in Bildern, Zeichenbewegung durchgezogener und gestrichelter Linien (das Strichmuster steht still, es wandert nicht mit), Kamera mit Blickpunkt und Zoom im logarithmischen Maßstab. Das Schema der Gestaltung weist Kurven ab, die federn oder ausholen.
- Geometrie in `src/shared/explainerGeometry.ts`: Radar (erste Achse oben, im Uhrzeigersinn, Stufen 0 bis 4), Treppe, Stationen, Teilstriche, Rollenformen gleicher Breite.
- Komponenten in `src/components/erklaerfilm/`: Blatt, Label, Kapitelzahl, Marker, Linie (gestrichelt, ab einem Zeitpunkt hart durchgezogen), Punkt (immer mit schwarzer Kontur, kann gleiten), Rolle, Achse, Pfad (Stationen als Querstriche, gegangene Strecke durchgezogen), Treppe, Radar (Vergleichsstand gestrichelt), nummerierte Zeile, Kamera.
- Bausteinseite `ErklaerfilmBausteine` (6 s): alle Bausteine treten nacheinander auf, am Ende fährt die Kamera auf das Radar.
- Befund beim Bauen: Eine CSS-Vergrößerung macht SVG-Linien dicker, auch mit `vector-effect: non-scaling-stroke` (gemessen 3,2 statt 2 px bei Zoom 1,6). Die Zeichenflächen heben den Zoom deshalb auf und vergrößern ihren Inhalt als SVG-Transformation; danach 2 px.
- Tests: `tests/unit/explainerMotion.test.ts` (17 Fälle), `tests/unit/explainerGeometry.test.ts` (10), `tests/unit/explainerDesign.test.ts` (12), `tests/render/erklaerfilmBausteine.test.ts` (9, an Bildpunkten gemessen). Der Test der Kamera schlug vor der Korrektur fehl und besteht danach.

Geprüft in einer Linux-Umgebung: Typprüfung ohne Fehler, alle neuen Tests bestehen, die übrigen Unit- und Integrationstests wie vorher (dieselben zehn umgebungsabhängigen Fehlschläge). **Nicht geprüft:** Lauf auf dem Windows-Rechner, `npm run test:py`, die übrigen Render-Tests.

Noch nicht gebaut, weil erst die Szenen von 8c und 8d zeigen, ob sie nötig sind: Organisationsgrafik, Steckbrief, Ablaufkette, Einzelstücke (Schichten, Ringe als offene Kette, Leitplanken). Bei der Kamera vergrößern HTML-Bausteine (Blatt, Label) ihre Kanten mit; für Fahrten über Blätter ist das zu prüfen.

### Nachtrag zu Stufe 8b: Erscheinen ohne Deckkraft, umgesetzt am 17. Dezember 2026

Vorgabe aus dem Erscheinungsbild für Videos (VIDEO.md des CI, Abschnitt 6, entschieden am 17. Dezember 2026): Text und Grafik erscheinen auf der Hauskurve in 500 ms, eins nach dem anderen, ohne Deckkraft. Eine Zeile steigt aus ihrer Zeile, Blätter und Schrittzahlen öffnen sich von oben nach unten, Marker wachsen, Linien werden gezogen. Eine Bewegung dauert 400 bis 600 ms. Bisher blendeten Blatt, Label, Kapitelzahl, Zeile, Punkt und Rolle über Deckkraft ein, in 320 ms.

- `motion.inSec` ist 0,5 s, das Schema lässt 0,4 bis 0,6 s zu.
- Reine Funktionen in `src/shared/explainerMotion.ts`: `riseTransform` (Verschiebung einer Zeile in ihrem Rahmen) und `openClip` (Öffnen von oben als `clip-path`, beim Blatt einschließlich des harten Schattens). `entrance` ist entfallen.
- Label und Zeile steigen aus ihrer Zeile (`Steigt` in `src/components/erklaerfilm/Erscheinen.tsx`), Blatt und Kapitelzahl öffnen sich von oben. Punkt und Rolle: Die Kontur wird gezogen, die Fläche steht hart, sobald die Kontur geschlossen ist; der Punkt wächst nicht mehr von 90 auf 100 %. Die Bezeichnung einer Rolle steigt aus ihrer Zeile (SVG-Ausschnitt).
- Befund beim Prüfen: Der erste Teilstrich einer Achse und die erste Station eines Pfades standen schon vor dem Beginn ihrer Linie im Bild. Sie erscheinen jetzt, wenn die Linie beginnt.
- Bausteinseite: alle Auftritte mit der Dauer der Gestaltung (vorher 0,5 bis 1 s je Baustein).
- Der harte Schatten bleibt bei 6 px und das Label bei 28 px, wie bei der Abnahme von 8a entschieden.
- Tests: `tests/unit/explainerMotion.test.ts` (22 Fälle), `tests/unit/explainerDesign.test.ts` (13), `tests/render/erklaerfilmBausteine.test.ts` (13). Die vier neuen Render-Tests (Label halb gestiegen ist schon ganz schwarz, Blatt halb offen oben weiß und unten Papier, Punkt beim Erscheinen nie halb durchsichtig, erster Teilstrich erst mit seiner Linie) und die neuen Unit-Tests schlugen vor der Änderung fehl.

Geprüft in einer Linux-Umgebung: Typprüfung ohne Fehler; Render-Tests 137 von 137; Python-Tests 31 von 31 (Umgebung aus `requirements.lock.txt`); Unit- und Integrationstests 1292 bestanden, 10 gescheitert, dieselben 10 wie auf dem Stand davor (Python-Umgebung unter `python/.venv`, `netstat` und FFmpeg 7 fehlen dort). **Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: gezeichnete Szenen und Klänge in der Szenenliste, umgesetzt am 17. Dezember 2026

Entschieden am 17. Dezember 2026 nach einem Prototyp: Der gemeinsame Abspieler für Erklärfilme wohnt im Studio als Erweiterung von `studio erklaer`. Klänge werden beim Rendern direkt aus der Bibliothek gelesen, nie kopiert. Eine Serie beschreibt ihren Film weiter in der Szenenliste; eine neue Spalte nennt die gezeichnete Szene, Zeilen ohne sie bleiben Tafeln.

- Spalte `szenendatei` in der Szenenliste. Die Szenendatei (`explainerSceneFileSchema`, `parseSceneFile` in `src/shared/explainer.ts`) enthält je Bild ein vollständiges SVG in 1920 × 1080 bei 30 fps und die Klänge der Szene (Bild, Kennung, Tondatei relativ zur Szenendatei, `levelDb` relativ zur Stimme). Sie entsteht außerhalb des Studios und muss im Ordner der Szenenliste liegen (`sceneFilePath`).
- `buildExplainerProps` nimmt die Länge einer gezeichneten Szene aus ihren Bildern, die geplante Dauer gilt dann nicht. Die Untertitel werden wie bisher aus dem Sprechertext über die Länge der Szene verteilt.
- Komposition: Eine gezeichnete Szene zeigt Bild für Bild das SVG ihrer Szenendatei, darüber den Untertitel; Tafel und Fortschritt entfallen dort. Die Bilder kommen über den Medienserver, der dafür einzelne Dateien freigeben kann (`fileUrl`); in den Props steht nur die Adresse, weil eine Szene 3 bis 4 MB hat.
- Klänge: `placeExplainerSounds` legt sie auf ihre Bilder im Film. `explainerSoundTracks` rechnet den Pegel: Ziellautheit plus `levelDb` minus Lautheit der Datei, gemessen mit 1 s angehängter Stille wie beim Mastern der Bibliothek. Gemischt wird mit `mixSound` ohne Originalton und mit dem Begrenzer des Entwurfs. Fehlt eine Tondatei, endet der Lauf vor dem Rendern.
- Ohne Stimme wird die Lautheit gemessen, aber nicht eingestellt: Auf −14 LUFS gebracht würden Klänge allein um rund 7 dB zu laut. Die Lautheit kommt mit der Stimme.
- Jede Vorschau geht jetzt durch `verifyExport`. Neben `…props.json` liegt `…bericht.json` mit Szenen, Klängen (Datei, Größe, Prüfsumme, Stelle, Pegel, Lautheit der Datei) und gemessener Lautheit.
- Tests: `tests/unit/explainer.test.ts` (9 neue Fälle), `tests/integration/mediaServer.test.ts` (2 neue), `tests/render/explainer.test.ts` (3 neue: Bilder der Szenendatei statt Tafel, Klang auf seinem Bild mit Pegel auf 0,5 dB und Prüfsumme im Bericht, Abbruch bei fehlendem Klang ohne Video).

Probe: Szenenliste mit zwei Tafeln und den drei Probeszenen der Hausfigur (Sequenz, Weg, Zeigen) aus dem CI, 38,8 s, gerendert in 64 s (3 Tabs). Weg und Zeigen weichen von den Bildern des Prototyps im Mittel um 0,9 und 1,0 von 255 Stufen ab (andere Kodierung); in der Sequenz kommen die anders verteilten Untertitel dazu. Die Videoprüfung des CI meldet einen Fehler, die Lautheit (−21,3 LUFS, keine Stimme), und 13 Hinweise aus den Szenen und der Tafel (Bewegungen länger als 600 ms, Inhalt im Rand, der wandernde Marker des Fortschritts als Fahrt). Beide Klänge setzen in Sprechpausen ein.

Geprüft in einer Linux-Umgebung: Typprüfung ohne Fehler; Render-Tests 141 von 141; Python-Tests 31 von 31 (System-Python mit pytest, die Tests brauchen kein Whisper); Unit- und Integrationstests 1305 bestanden, 10 gescheitert, dieselben 10 wie auf dem Stand davor (1294 bestanden, 10 gescheitert: Python-Umgebung unter `python/.venv`, `netstat` und FFmpeg 7 fehlen dort). **Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Stimme und Wortzeiten, umgesetzt am 17. Dezember 2026

Nach einem Prototyp mit einer echten Aufnahme festgelegt: Je Szene gibt es eine Aufnahme, ihre Wortzeiten liegen daneben. Der Text der Untertitel stammt aus dem Sprechertext, aus der Aufnahme kommen nur die Zeiten. Eine Aufnahme wird in der Mitte einer Satzpause geteilt; eine Pause wird für einen Klang gedehnt, nie gekürzt. Teilen und Dehnen geschieht außerhalb des Studios beim Erzeugen der Szenendatei, das Studio spielt die Stücke an ihren Bildern.

- Szenendatei: `voice` (Stücke: Aufnahme relativ zur Szenendatei, `fromSec`, `toSec`, `frame`) und `words` (`text`, `startSec`, `endSec` ab Beginn der Szene), nur zusammen. Abgewiesen werden Stücke ohne Länge, über das Ende der Szene hinaus oder überlagert, Wörter hinter dem Ende der Szene, rückwärts oder außer der Reihe.
- Untertitel aus den Wortzeiten (`captionsFromWords`): je Satz neu, höchstens zwei Zeilen, ein zu langer Satz wird möglichst hinter einem Komma, Doppelpunkt, Semikolon oder Gedankenstrich geteilt. Ein Untertitel erscheint mit seinem ersten Wort und steht bis zum nächsten, wenn die Pause höchstens 1 s dauert, sonst bis 0,5 s nach dem letzten Wort. Szenen ohne Stimme behalten die Schätzung aus dem Sprechertext.
- Ton: `placeExplainerVoice` und `explainerVoiceTracks` legen die Stücke auf ihre Bilder und bringen jede Aufnahme auf die Ziellautheit, mit 10 ms Blende an jeder Schnittstelle. Die Aufnahmen werden direkt gelesen, nie kopiert; fehlt eine, endet der Lauf vor dem Rendern.
- Gemessen wird so, wie gemischt wird (`asMixedMeasureFilter`): Eine Mono-Datei liegt auf beiden Kanälen und ist dort 3,01 dB lauter als allein gemessen. Das betraf auch die Klänge des vorigen Nachtrags, die als Mono-Datei 3 dB zu laut lagen.
- Lautheit: Mit Stimme und ohne `--draft` wird die Mischung in Gleitkomma gemischt und wie beim Export einer Montage eingestellt (Vorstufe gegen Spitzen, zwei Durchgänge, Nachmessen und gegebenenfalls Neukodieren). Der zweite Durchgang liegt dafür in `finishWithLoudness` (`loudnessPass.ts`), der Export ruft dieselbe Funktion. Mit `--draft` und ohne Stimme wird nur gemessen.
- Bericht: `voice` mit Datei, Größe, Prüfsumme, Stück, Stelle, Lautheit der Datei und Anpassung; `loudness.applied` mit den Angaben des Exportberichts; `warnings`.
- Tests: `tests/unit/explainer.test.ts` (15 neue Fälle), `tests/render/explainer.test.ts` (2 neue: Stimme mit gedehnter Pause und Klang darin, Untertitel aus Wortzeiten, Mono-Messung 3,01 dB, Verhältnis Klang zu Stimme auf 0,5 dB, Lautheit −14 LUFS linear, Aufnahme unverändert; Abbruch bei fehlender Aufnahme ohne Video). 14 der 15 neuen Unit-Tests schlugen vor der Änderung fehl, der fünfzehnte hält fest, dass Szenendateien ohne Stimme gültig bleiben; die beiden Render-Tests sind nach dem Code entstanden.

Geprüft in einer Linux-Umgebung: Typprüfung ohne Fehler; Render-Tests 143 von 143; Python-Tests 31 von 31 (System-Python mit pytest); Unit- und Integrationstests 1320 bestanden, 10 gescheitert, dieselben 10 wie auf dem Stand davor (Python-Umgebung unter `python/.venv`, `netstat` und FFmpeg 7 fehlen dort). **Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Wortzeiten ohne Zeitmarken, umgesetzt am 17. Dezember 2026

Festgelegt: Liegen zu einer Aufnahme Zeitmarken der Vertonung vor, gelten sie. Sonst misst das Studio die Wortzeiten mit Whisper. Die Pausen messen die Werkzeuge, die die Szenendatei erzeugen, in jedem Fall am Ton nach.

- `studio wortzeiten <aufnahme> [--name "<name>"]` (`measureWordTimes` in `src/services/transcribe/wordTimes.ts`):
  - transkribiert eine Aufnahme ohne Projekt mit dem Modell aus `whisper`
  - schreibt `analysis/wortzeiten/<name>.woerter.json`, ein erneuter Lauf ersetzt die Datei
  - die Aufnahme wird nur gelesen, der Ton für Whisper liegt im Temp-Ordner und wird danach gelöscht
  - eine Datei ohne Tonspur, eine fehlende Aufnahme und eine fehlende Python-Umgebung enden mit einer Meldung, die sagt, was zu tun ist
  - ohne erkannte Wörter wird nichts geschrieben
- Format (`wordTimesFileSchema` in `src/shared/wordTimes.ts`):
  - die Form der Zeitmarken von ElevenLabs (`words: [{text, type, start, end}]`, Sekunden auf Millisekunden), damit Werkzeuge außerhalb des Studios beide Quellen gleich lesen
  - dazu Modell, Sprache, Zeitpunkt sowie Dateiname, Größe und Prüfsumme der Aufnahme
  - der Text ist das Erkannte, ohne führende Leerzeichen
- Gemessen an einer echten Vertonung (14 Aufnahmen, 548 Wörter, 50 Sätze):
  - Whisper setzt den Wortanfang nach einer Pause im Mittel 287 ms zu früh und schließt Pausen oft ganz.
  - Werden die Pausen aus dem Ton genommen (Stille ab 150 ms) und nur ihrer Wortgrenze zugeordnet, sind 109 von 110 Pausen auf 5 ms dieselben wie mit den Zeitmarken der Vertonung. Ebenso alle Satzpausen in Bildern.
  - Wortanfänge im Satz liegen mit Whisper meist 1 bis 3 Bilder früher.
  - Der Lauf an einer Aufnahme von 16 s mit `large-v3-turbo` fand 47 Wörter. Die Aufnahme war danach auf das Bit unverändert.
- Tests:
  - `tests/unit/wordTimes.test.ts` (7 Fälle) schlug vor dem Code fehl, weil das Modul fehlte.
  - `tests/integration/wordTimes.test.ts` (5 Fälle) ist vor dem Code geschrieben, aber erst danach gelaufen. Ein echter Lauf mit dem Modell `base` an einem Sinuston prüft, dass ohne Sprache nichts geschrieben wird. Dazu die Meldungen und das Speichern mit Prüfsumme, bei unveränderter Aufnahme.

Geprüft in einer Linux-Umgebung, diesmal mit einer Python-Umgebung unter `python/.venv` (faster-whisper 1.2.1, PyAV 18.1.1):

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 143 von 143 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1339 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests liegen an der Umgebung: Zwei brauchen FFmpeg 7, dort ist 6.1 installiert (`-/af`, `-/filter_complex`), einer braucht `netstat`. Die Tests zu Transkription, Abhören und Untertitel-Parität, die vorher an der fehlenden Python-Umgebung scheiterten, bestehen jetzt.

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Kapitelkarte, umgesetzt am 17. Dezember 2026

Nach einem Prototyp mit zwei Szenen mit Stimme festgelegt: Ein neuer Teil beginnt mit einer Kapitelkarte aus Schrittzahl und Zwischentitel (VIDEO.md des CI, Abschnitt 6). Beide stehen links an der Satzkante in einer Zeile, mittig über den Untertiteln. Die Karte steht 63 Bilder (2,1 s): Die Zahl öffnet sich in 15 Bildern von oben, der Titel steigt in 15 Bildern aus seiner Zeile, dann stehen 33 Bilder wie am Ende jeder Szene. Zwischen zwei Teilen sind es so 3,8 s ohne Stimme. Mit 45 Bildern meldete die Prüfung fertiger Videos zu wenig Ruhe vor dem Schnitt.

- Szenenliste: Die Spalte `kapitel` (`1 · Planen`, auch `2 Bauen` oder `3: Prüfen`) setzt eine Karte vor ihre Szene. Die Spalte `kapitel_klang` nennt einen Klang relativ zur Szenenliste. Ein Klang ohne Karte und eine Karte ohne Schrittzahl oder Zwischentitel sind Fehler mit Szenennummer.
- `buildExplainerProps` legt die Karte als eigenes Stück mit `chapterCard` und Kennung `K<zahl>` vor die Szene (`CHAPTER_CARD_FRAMES`). Auf der Karte stehen kein Untertitel und keine Fortschrittsleiste, davor und danach wird hart geschnitten.
- Klang: `placeExplainerSounds` legt ihn auf das erste Bild der Karte, `CHAPTER_SOUND_LEVEL_DB` (12 dB) unter der Stimme. Er wird wie die Klänge der Szenendateien direkt gelesen und nie kopiert, fehlt er, endet der Lauf vor dem Rendern mit einem Hinweis auf die Spalte.
- Bericht und Kommandozeile zählen Szenen ohne Karten und nennen die Karten getrennt (`chapterCards`).
- Tests:
  - `tests/unit/explainer.test.ts`: 6 neue Fälle (Länge und Pegel, Lesen der Spalte, Fehler, Lage der Karte und der Szene danach, Karte am Anfang des Films, Lage des Klangs). Alle 6 schlugen vor dem Code fehl.
  - `tests/render/explainer.test.ts`: 2 neue Fälle (Kontrollbilder am Anfang und am Ende der Karte; Klang der Karte im Film, im Bericht, Bibliothek unverändert, Abbruch bei fehlendem Klang). Beide schlugen vor dem Code fehl.

Geprüft in einer Linux-Umgebung (Python-Umgebung wie im vorigen Nachtrag):

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 145 von 145 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1345 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie im vorigen Nachtrag und liegen an der Umgebung (FFmpeg 6.1 statt 7, `netstat` fehlt).

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Rahmenkarten, umgesetzt am 17. Dezember 2026

Nach einem Prototyp mit zwei Probefilmen (still und gesprochen) entschieden: Alle Filme haben denselben Rahmen aus Titel, Leitfrage, Zusammenfassung und Abspann, die Mitte bestimmt jede Serie selbst. Titel und Abspann bleiben still, mit Signet und Outro; gesprochene Rahmenkarten gibt es nicht.

- Szenenliste: Die Spalte `karte` (`titel`, `leitfrage`, `zusammenfassung`, `abspann`) macht eine Zeile zu einer Rahmenkarte statt einer Tafel. Die Zeilen stehen in `inhalt`, getrennt mit `|`, ein Wort zwischen Sternchen trägt den Marker (höchstens eines je Karte). `karte_klang` (nur Titel und Abspann) und `karte_bild` (nur Abspann, Pflicht: die Wortmarke) stehen relativ zur Szenenliste. Eine Karte mit Szenendatei, zu viele oder zu wenige Zeilen, ein offenes Sternchen, ein Klang an Leitfrage oder Zusammenfassung und ein Bild an einer anderen Karte sind Fehler mit Szenennummer.
- Takt: Jede Zeile ist eine Bewegung von 15 Bildern, dazwischen stehen 9 Bilder, zuletzt wächst der Marker, danach stehen 33 Bilder. Ohne die Pause las die Prüfung fertiger Videos die Zeilen einer Karte als eine einzige Bewegung von bis zu 76 Bildern. Ist die geplante Dauer kürzer, nennt die Meldung die nötige Länge.
- Aussehen nach VIDEO.md, Abschnitt 5 und 6: Titel mit Bezeichnung (Space Mono 24 px) und Titelzeile (Zilla Slab 128 px) an der linken Satzkante, Leitfrage Zilla Slab 96 px, Zusammenfassung als Blatt, das sich von oben öffnet und so breit ist wie seine Punkte (Inter 32 px, Zahlquadrate weiß auf Schwarz), Abspann mit Wortmarke (öffnet sich von oben), Claim „Gute digitale Dienste.“ (Zilla Slab 64 px) und Zeilen als Bezeichnungen. Kein Untertitel, kein Fortschritt.
- Klang: `placeExplainerSounds` legt ihn auf das erste Bild der Karte, `FRAME_SOUND_LEVEL_DB` (8 dB) unter der Stimme, gelesen wie alle Klänge direkt aus der Bibliothek.
- Wortmarke: `renderExplainer` prüft sie vor dem Rendern, bildet ihre Prüfsumme, gibt sie über den Medienserver frei (`.svg` als `image/svg+xml`, sonst zeichnet der Browser sie nicht) und nennt sie unter `images` im Bericht. Kopiert wird sie nicht.
- Fehler gefunden und behoben: FFmpeg prüft eine 16-Bit-WAV-Datei auf S/PDIF-Daten. Die Entwurfsmischung eines Films, der mit dem Klang des Titels beginnt (im Test ein Sinuston ab dem ersten Abtastwert), las FFmpeg 6.1 als MPEG-Ton mit 32 kHz und kodierte nur 3,6 von 9 s. `mixSound` schreibt den Entwurf deshalb wie das fertige Video in Gleitkomma. Das betrifft auch den Entwurf einer Montage mit Tongestaltung.
- Tests:
  - `tests/unit/explainer.test.ts`: 6 neue Fälle (Lesen der Spalten, Fehler, Bewegungen und Mindestlänge, Props mit Adresse der Wortmarke, zu kurze Karte, Lage des Klangs). Alle 6 schlugen vor dem Code fehl.
  - `tests/render/explainer.test.ts`: 4 neue Fälle (Kontrollbilder von Titel, Zusammenfassung und Abspann; Film mit Signet und Wortmarke, Bericht, Dateien unverändert, Abbruch bei fehlender Wortmarke). Alle 4 schlugen vor dem Code fehl.
  - `tests/integration/mediaServer.test.ts`: SVG-Datei mit Bildtyp. `tests/integration/soundMix.test.ts`: Entwurf, der mit einem Sinuston beginnt, bleibt Ton in voller Länge. Beide schlugen vor dem Code fehl.

Geprüft in einer Linux-Umgebung (Python-Umgebung wie im vorigen Nachtrag):

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 149 von 149 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1353 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie im vorigen Nachtrag und liegen an der Umgebung (FFmpeg 6.1 statt 7, `netstat` fehlt).

Probefilm mit Titel, Leitfrage, zwei gezeichneten Szenen mit Stimme, Kapitelkarte, Zusammenfassung und Abspann mit der Wortmarke aus dem CI: 54,1 s, −13,9 LUFS, Spitze −1,1 dBTP, Prüfung fertiger Videos des CI ohne Fehler und ohne Hinweis.

**Nicht geprüft:** Lauf auf dem Windows-Rechner. Gesprochene Leitfrage und Zusammenfassung (Zeilen steigen mit ihrem Stichwort) sind noch nicht gebaut.

### Nachtrag zu Phase 8: Einblendungen, umgesetzt am 17. Dezember 2026

Am ersten Film einer Serie zeigte sich: Gezeichnete Szenen kannten nur Bühne, Figuren und Dinge, die Filme der Serien brauchen dazu Karten und Stichworte. Entschieden: Sie kommen als Einblendungen über die gezeichnete Szene. Die Szenenbeschreibung nennt Art, Text, Ort oder Ding und Stichwort, das Werkzeug des CI setzt sie im Takt wie jede Bewegung, das Studio zeichnet sie.

- Szenendatei: Das Feld `overlays` nennt je Einblendung Kennung, Art (`bezeichnung`, `karte`, `zeile`, `schritt`, `linie`), Bild, Ort und Anker (`oben-links`, `oben-mitte`, `unten-mitte`) und ihre Texte. Jede Art braucht ihr Feld, höchstens ein Marker je Einblendung, das Bild liegt in der Szene, jede Kennung einmal; sonst bricht der Lauf mit dem Namen der Szenendatei ab.
- Aussehen nach VIDEO.md, Abschnitte 5 und 6: Bezeichnung in Space Mono 24 px auf weißem Feld mit Kante, Karte als Blatt mit Kante und hartem Schatten (Bezeichnung, Titel in Zilla Slab 64 px, Zeilen in Inter 32 px), Zeile in Zilla Slab 64 px, wahlweise mit Schrittzahl, Schritt mit Schrittzahl 96 px und Bezeichnung darunter, Linie 2 px, wahlweise gestrichelt.
- Bewegung: Ab ihrem Bild erscheint eine Einblendung in 15 Bildern auf der Hauskurve. Bezeichnung und Zeile steigen aus ihrer Zeile, Karte und Schrittzahl öffnen sich von oben, die Linie wird gezogen. Der Marker wächst 9 Bilder danach in einer zweiten Bewegung, wie auf den Rahmenkarten.
- Tests:
  - `tests/unit/explainer.test.ts`: 5 neue Fälle (fünf Arten, Pflichtfelder, zwei Marker, Bild hinter dem Ende, doppelte Kennung, fremde Arten und Felder, Beginn des Markers). Alle 5 schlugen vor dem Code fehl.
  - `tests/render/explainer.test.ts`: 1 neuer Fall mit Kontrollbildern (Karte vor ihrem Bild nicht da, dann oben offen, Marker wächst und ist die eine grüne Stelle, Linie wird von links gezogen, Bezeichnung oben links und über einem Ding, Schritt mittig über seinem Ort). Er bestand schon mit dem Wegwerf-Prototyp, aus dem der Code entstand.

Geprüft in einer Linux-Umgebung (Python-Umgebung wie im vorigen Nachtrag):

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 150 von 150 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1358 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie im vorigen Nachtrag und liegen an der Umgebung (FFmpeg 6.1 statt 7, `netstat` fehlt).

Probefilm mit Titel, Leitfrage, vier gezeichneten Szenen mit Stimme und Einblendungen (eine mit Bühne, drei ohne), Zusammenfassung und Abspann: 1:30, −14,0 LUFS, Spitze −1,1 dBTP, Prüfung fertiger Videos des CI ohne Fehler und ohne Hinweis.

**Nicht geprüft:** Lauf auf dem Windows-Rechner. Eine Bezeichnung an einem Ding folgt keiner Kamerafahrt; das CI lässt nach ihr keine Fahrt zu.

### Nachtrag zu Phase 8: Tabelle und Balkenbild, umgesetzt am 17. Dezember 2026

Die Filme der Serien zeigen Tabellen, die Spalte für Spalte beim Wort entstehen, und Balken. Entschieden: Beides sind Einblendungen. Die Tabelle hat Linien wie im Design-System, die Balken stehen waagerecht auf einem Blatt. Das Werkzeug des CI rechnet Spaltenbreiten, Balkenlängen und das Bild jedes Teils aus gemessenen Zeichenbreiten, das Studio zeichnet nur.

- Szenendatei: `kind: "tabelle"` mit `table` (Kopf, Zeilen, Lücken, Spaltenbreiten, Bilder für Kopf und Felder), `kind: "balken"` mit `bars` (Bezeichnung, Wert, wie er im Bild steht, Länge, Bild) und auf Wunsch `markedBar`. Ein Marker nennt sein Bild als `markerFrame`. Das Schema weist ab: Felder, die nicht zu den Spalten passen, mehrzeilige Felder, ein Prüfzeichen mit Text, zwei Marker, Lücken außerhalb der Tabelle, Teile vor ihrem Blatt, einen Marker vor seinem Teil, Marker ohne Bild und umgekehrt, Tabelle oder Balken an einer anderen Art, Texte anderer Arten an Tabelle oder Balken und Teile nach dem Ende der Szene.
- Aussehen nach VIDEO.md, Abschnitt 5: Blatt mit Kante und hartem Schatten; Tabelle mit Kopf in Space Mono 24 px, Linie 3 px unter dem Kopf, Haarlinien 2 px zwischen den Zeilen, keine senkrechten Linien, Felder in Inter 32 px, Prüfzeichen in Tinte, Lücke gestrichelt; Balken weiß mit Kante, Bezeichnung darüber, Wert rechts.
- Bewegung nach VIDEO.md, Abschnitt 6: Das Blatt öffnet sich von oben. Ein Teil mit eigenem Bild steigt in seiner Zelle, ein Balken wächst von links, sein Wert steht hart, wenn der Balken steht. Der Platz jedes Balkens steht von Anfang an fest, damit das Blatt beim Wachsen seine Breite behält.
- Tests:
  - `tests/unit/explainer.test.ts`: 8 neue Fälle. Alle 8 schlugen vor dem Code fehl.
  - `tests/render/explainer.test.ts`: 1 neuer Fall mit Kontrollbildern (Blatt öffnet von oben, Kopflinie und Haarlinie, keine senkrechte Linie, Spalte fehlt vor ihrem Bild und steigt dann, Prüfzeichen mittig, Lücke gestrichelt, Marker im Feld als einzige grüne Stelle, Balken wächst von links, Wert erst, wenn der Balken steht, Balken weiß, Marker am Wert, Blatt behält seine Breite). Bilder mit `ERKLAERFILM_STILLS=<ordner>` behalten.

Geprüft in einer Linux-Umgebung (Python-Umgebung wie im vorigen Nachtrag):

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 151 von 151 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1366 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie im vorigen Nachtrag und liegen an der Umgebung (FFmpeg 6.1 statt 7, `netstat` fehlt).

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Gestapelter Balken und Liniendiagramm, umgesetzt am 17. Dezember 2026

Die Serien zeigen Kosten als gestapelten Balken, aus dem ein Abschnitt herausgenommen wird, Stunden, die sich zwischen Angeboten verschieben, und Messverläufe als Linie. Entschieden: Beides sind Einblendungen wie Tabelle und Balkenbild. Die Bezeichnungen der Abschnitte hängen als Treppe unter dem Balken, das Liniendiagramm hat Achsen links und unten und zeigt nur den Wert, der zählt, und ein Wechsel der Werte ist ein eigener Schritt. Das Werkzeug des CI rechnet alle Breiten, Zeilen, Lagen und Bilder, das Studio zeichnet nur.

- Szenendatei: `kind: "stapelbalken"` mit `stack` (Abschnitte mit Breite und Zeile je Stand, auf Wunsch Werte, gestrichelt, Bild; Bilder der Wechsel; Breite und Höhe des Blatts) und auf Wunsch `markedSection`, `kind: "liniendiagramm"` mit `chart` (Achsenfeld, Linien mit Punkten, Lage der Bezeichnung am Ende und Schritten bis zu einem Punkt, Einheit, Zeitpunkte, Breite und Höhe des Blatts) und auf Wunsch `markedPoint`. Ein Marker nennt sein Bild als `markerFrame`. Das Schema weist unter anderem ab: Stände, die nicht zu den Wechseln passen, eine Zeile ohne Breite, Abschnitte vor dem Blatt oder vor einem Abschnitt links davon, einen Wechsel, bevor alle stehen, einen herausgenommenen Abschnitt, der zurückkommt, den Marker an einem Abschnitt, der herausgenommen wird, mehr als drei Linien, Linien mit verschieden vielen Punkten, Schritte zurück oder nicht bis ans Ende, den Wert, bevor die Linie seinen Punkt erreicht, und Marker oder Zeilenumbrüche in Bezeichnungen.
- Aussehen nach VIDEO.md, Abschnitt 5: Blatt mit Kante und hartem Schatten. Abschnitte sind weiß mit Kante, ein offener gestrichelt. Die Bezeichnungen hängen in Space Mono 24 px an Leitlinien. Das Liniendiagramm hat Achsen in 2 px, Linien in 3 px mit spitzen Ecken und keine Skala mit Zahlen. Der Wert, der zählt, steht in Inter 32 px über einem Quadrat in Tinte.
- Bewegung nach VIDEO.md, Abschnitt 6: Das Blatt öffnet sich von oben. Abschnitte wachsen von links, ihre Leitlinie wird gezogen und ihre Bezeichnung steigt. Ein Wechsel gleitet in 15 Bildern auf der Hauskurve, Breiten und Zeilen zugleich; die Bezeichnung eines herausgenommenen Abschnitts geht hart. Eine Linie wird Schritt für Schritt gezogen, der Wert steht hart, wenn die Linie seinen Punkt erreicht, der Marker wächst danach.
- Tests:
  - `tests/unit/explainer.test.ts`: 8 neue Fälle. Alle 8 schlugen vor dem Code fehl.
  - `tests/render/explainer.test.ts`: 2 neue Fälle mit Kontrollbildern.
    - Gestapelter Balken: Blatt leer nach dem Öffnen, Abschnitte von links, Leitlinie am Beginn, Abschnitte weiß, Marker an der Bezeichnung als einzige grüne Stelle, Bezeichnung rückt nach dem Wechsel eine Zeile höher, gestrichelter Abschnitt, Bezeichnung geht hart mit dem Wechsel, Abschnitt danach fort, Blatt behält Breite und Höhe.
    - Liniendiagramm: Achsen links und unten, Einheit, Zeitpunkt, keine Skala und keine Hilfslinien, Linie erst mit ihrem Schritt und nur bis zu ihrem Punkt, Wert hart mit Quadrat, Marker am Wert als einzige grüne Stelle, Bezeichnungen am Ende erst mit dem letzten Schritt.

Geprüft in einer Linux-Umgebung (Python-Umgebung wie im vorigen Nachtrag):

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 153 von 153 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1374 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie im vorigen Nachtrag und liegen an der Umgebung (FFmpeg 6.1 statt 7, `netstat` fehlt).

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Kanten und Kodierer im Erklärfilm, umgesetzt am 17. Dezember 2026

Ein Probefilm mit gestapeltem Balken (31 s, drei Szenen ohne Stimme) ging durch die Prüfung fertiger Videos des CI. Sie maß Bewegungen von 15 Bildern als 21 bis 38 Bilder und meldete am Ende zweier Szenen zu wenig Stand. Zwei Ursachen im Studio:

- Die Kanten der Abschnitte (3 px) lagen um ganze Koordinaten, also auf halben Bildpunkten. Daneben stand eine Zeile Zwischenton, an der der Kodierer nachbesserte, wenn der Abschnitt längst stand. Jetzt sind die Abschnitte um einen halben Bildpunkt versetzt (`CRISP`) und die Kanten liegen auf ganzen Bildpunkten.
- x264 bessert mit B-Bildern und Makroblock-Baum Kanten in den Bildern nach einer Bewegung nach. Das überbrückte die Pause von 9 Bildern zur nächsten Bewegung. Der Erklärfilm wird jetzt ohne beides kodiert (`EXPLAINER_X264`). Gemessen mit einer verlustfreien Fassung des Films als Quelle, geänderte Bildpunkte in halber Auflösung in den Bildern nach dem Ende einer Bewegung:

| Einstellung | nach dem Wechsel | nach einem Abschnitt | Größe |
|---|---|---|---|
| Vorgabe | 31, 43, 42, dann 24 und 24 | 32 und 32 nach 1 Bild Pause | 271 kB |
| ohne B-Bilder | 12, 8 | 1, 16 | 269 kB |
| ohne B-Bilder und Makroblock-Baum | 5 | 8 | 283 kB |
| `tune animation` | 20, 36, 16, 16 mit Pausen | 58, 56, 56 | 283 kB |

Die Prüfung zählt ein Bild ab 8 geänderten Bildpunkten als bewegt.

- Tests:
  - `tests/render/explainer.test.ts`: Kanten des gestapelten Balkens ohne Zwischenton, drei Zeilen und drei Spalten Tinte; die Einstellungen des Kodierers stehen in der fertigen Datei (`bframes=0`, `mbtree=0`). Beide schlugen vor dem Code fehl.
  - `tests/unit/explainer.test.ts`: `withExplainerEncoder` ergänzt die Einstellungen nur beim Kodieren mit x264, nicht beim Kopieren in den Container.

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 153 von 153 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1376 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie im vorigen Nachtrag und liegen an der Umgebung.

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Untertitel als Datei und Web-Fassung, umgesetzt am 17. Dezember 2026

Die Erklärfilme erscheinen auf einer Webseite, die Untertitel selbst einblendet, auf der englischen Seite englische. Eingebrannte deutsche Untertitel stünden darunter. Entschieden vom Nutzer am 17. Dezember 2026: Der Erklärfilm bekommt eine Fassung ohne Untertitel im Bild, die Untertitel liegen als SRT daneben.

- `explainerSrtCues` (`src/shared/explainer.ts`) macht aus den Untertitelstücken aller Szenen SRT-Einträge: dieselben Stücke und Zeilenumbrüche wie im Bild (`captionLines`), Zeiten in Sekunden ab Beginn des Films. Kapitel- und Rahmenkarten tragen nichts bei.
- `renderExplainer` schreibt neben jeden Film `<name>-vorschau-vNNN.srt` über `finalizeFile`, ohne Untertitel keine Datei. Der Bericht nennt unter `captions`, ob die Untertitel im Bild stehen, die Datei und die Zahl der Einträge.
- `captionsInPicture: false` in den Props, auf der Kommandozeile `--ohne-untertitel`: Die Komposition gibt jeder Szene leere `captions`, die Untertitel stehen nur in der Datei. Fehlt das Feld, bleibt alles wie bisher.
- Tests: `tests/unit/explainer.test.ts` (2 Fälle zu `explainerSrtCues`), `tests/render/explainer.test.ts` (Freizone ohne Untertitel leer; SRT neben dem Film mit Inhalt und Nummer, Web-Fassung mit derselben Datei, Angaben und Bericht). Der Render-Test der Freizone schlug ohne die Änderung an der Komposition fehl (4262 dunkle Bildpunkte).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 154 von 154 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 4 gescheitert, alle übrigen bestanden |

Die vier gescheiterten Tests scheitern auf `main` genauso und liegen an der Umgebung: zwei brauchen FFmpeg 7 (`-/af`, die Umgebung hat 6.1), dazu die Umgebungsprüfung und die Prüfung der Netzwerkadressen der Oberfläche.

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Gesprochene Rahmenkarten, umgesetzt am 17. Dezember 2026

Nach einem Prototyp mit zwei Probefilmen (mit und ohne Untertitel) können Leitfrage und Zusammenfassung gesprochen werden. Titel und Abspann bleiben still. Entschieden am 17. Dezember 2026: Untertitel stehen wie in jeder Szene (im Bild und in der SRT-Datei), und der Sprechertext beginnt mit der Frage oder dem ersten Punkt (die Prüfung dafür liegt in build-kamera des CI).

- Szenenliste: Eine Zeile mit `karte` `leitfrage` oder `zusammenfassung` darf eine `szenendatei` nennen. Titel und Abspann mit Szenendatei sind ein Fehler.
- Szenendatei: Das Feld `card` (`explainerSpokenCardSchema`) nennt Art, Zeilen und das Bild, ab dem jede Bewegung beginnt (`lineFrames`, `sheetFrame`, `markerFrame`). build-kamera des CI rechnet sie aus den Wortzeiten. `spokenCardIssues` prüft die Zeilen wie bei einer stillen Karte, je Zeile ein Bild, Zeilen von oben nach unten, das Blatt nur bei der Zusammenfassung, den Marker nur mit einem Wort zwischen Sternchen und frühestens 24 Bilder nach seiner Zeile, zwischen zwei Bewegungen mindestens 24 Bilder, danach 33 Bilder Stand; dazu Stimme Pflicht, keine Einblendungen.
- Film: `placeSpokenCard` verlangt dieselbe Art und dieselben Zeilen in Liste und Szenendatei, nimmt Länge und Stimme aus der Szenendatei und die Untertitel aus den Wortzeiten. `cardFrames` hält den Beginn der Bewegungen in der Folge von `frameCardMovements`, `FrameCard` nimmt sie statt des festen Takts und zeichnet den Untertitel darüber. Eine Szenendatei mit Karte an einer Zeile ohne `karte` ist ein Fehler. Gezählt wird eine gesprochene Karte als Rahmenkarte, nicht als gezeichnete Szene.
- Tests:
  - Nach dem Abgleich mit dem Nachtrag zur Untertiteldatei: Die Untertitel einer gesprochenen Karte stehen auch in der SRT-Datei (`explainerSrtCues`, im Unit-Fall zu den Props geprüft).
  - `tests/unit/explainer.test.ts`: 9 neue Fälle (Szenendatei mit Karte, Fehler zu Zeilen, Blatt und Marker, Takt, Länge, Stimme und Einblendungen, Lesen der Szenenliste, Props mit Bildern der Bewegungen und Untertiteln, Zusammenfassung, Abgleich von Liste und Szenendatei); ein vorhandener Fall bekam die neue Meldung für Titel und Abspann. Alle 9 schlugen vor dem Code fehl.
  - `tests/render/explainer.test.ts`: 2 neue Fälle (Kontrollbilder einer gesprochenen Leitfrage: Zeilen auf ihren Bildern, Marker, Untertitel, kein Fortschritt; Film aus der Szenenliste mit Stimme und Takt aus der Szenendatei). Der erste schlug mit festem Takt fehl.

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 156 von 156 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1386 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie im vorigen Nachtrag und liegen an der Umgebung.

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Pause auf der Kapitelkarte, umgesetzt am 17. Dezember 2026

Im ersten ganzen Probefilm (Clip 1 einer Serie, 4:21, fünf Kapitelkarten) meldete die Prüfung fertiger Videos des CI an zwei Kapitelkarten, dass der Zwischentitel steigt, bevor die Schrittzahl steht, und einmal eine Bewegung von 20 Bildern. Der Titel stieg ein Bild, nachdem die Zahl stand; das Nachbessern des Kodierers an der Zahl reichte in den Titel hinein. Auf den Rahmenkarten stehen deshalb schon 9 Bilder zwischen zwei Bewegungen.

- `CHAPTER_TITLE_FRAME` (15 + `FRAME_CARD_PAUSE_FRAMES`): ab diesem Bild steigt der Zwischentitel. `CHAPTER_CARD_FRAMES` wird 72 Bilder (2,4 s) statt 63.
- Tests: `tests/unit/explainer.test.ts` prüft beide Längen, `tests/render/explainer.test.ts` ein Kontrollbild in der Pause (Zahl ganz, kein Titel). Mit dem alten Takt scheitert dieser Fall (3400 dunkle Bildpunkte, wo der Titel noch fehlen muss).

- Entschieden am 17. 12. 2026 zwischen drei Wegen: Pause auf der Karte (gewählt), Karte lassen, Prüfung anpassen. Das CI nennt die Länge in `VIDEO.json` (`ablauf.kapitelkarteBilder` 72).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 156 von 156 |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1386 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie im vorigen Nachtrag und liegen an der Umgebung (FFmpeg 6 ohne `-/af`, kein `netstat`).

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Untertitel nie im Bild, umgesetzt am 18. Dezember 2026

Entschieden vom Nutzer am 18. Dezember 2026: Untertitel stehen in keinem Erklärfilm im Bild, nur als Datei daneben (VIDEO.md des CI, Abschnitt 2). Die Web-Fassung vom 17. Dezember ist damit die einzige Fassung.

- Die Komposition `Erklaerfilm` gibt jeder Szene leere `captions`, wenn `captionsInPicture` nicht `true` ist. Fehlt das Feld, stehen die Untertitel nur in der SRT-Datei.
- `renderExplainer` rendert ohne Untertitel im Bild, `captionsInPicture: true` (Kommandozeile `--mit-untertitel`) zeichnet sie nur für eine Prüffassung zusätzlich ein; die Prüfung fertiger Videos des CI meldet das als Fehler. `--ohne-untertitel` ist die Vorgabe und bleibt erlaubt. Der Bericht nennt unter `captions.inPicture` den Stand.
- Talking-Head und Montage bleiben unverändert.
- Tests: `tests/render/explainer.test.ts` (Freizone leer bei Tafel, gezeichneter Szene und gesprochener Leitfrage, Untertitel bleiben in den Angaben; Untertitel im Bild nur mit `captionsInPicture: true`; Bericht und Angaben der Prüffassung). Vier Fälle schlugen vor der Änderung an Komposition und Dienst fehl (bis zu 4873 dunkle Bildpunkte in der Freizone).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 157 bestanden |
| Python-Tests | 31 bestanden |
| Unit- und Integrationstests | 1392 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie in den vorigen Nachträgen und liegen an der Umgebung (FFmpeg 6 ohne `-/af`, kein `netstat`).

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Übergänge mit Zweck, umgesetzt am 18. Dezember 2026

Entschieden im CI (VIDEO.md, Abschnitt 6, G-67): Statt des harten Schnitts zu einer anderen Bühne darf ein Übergang aus dem Zeichentrick stehen, sparsam (höchstens 3 je Film, 1 je Teil) und jeder nur für seinen festen Zweck: Zoom durch das Motiv, Übersicht, Blende eckig und rund, Vorhang, Wischen, Schieben. Gezeichnet wird er im Studio, weil er zwei Szenen verbindet.

- Szenenliste: Spalte `uebergang` an der neuen Szene, für Zoom und Blenden dazu `uebergang_aus` und `uebergang_in` (Ziel im letzten Bild der Szene davor und im ersten der neuen, `969,456`). Unbekannte Art, fehlendes oder überzähliges Ziel und ein Ziel ohne Übergang sind Fehler mit Szenennummer.
- `transitionIssues` (`src/shared/explainerTransition.ts`): nur zwischen zwei gezeichneten Szenen, nicht an der ersten Szene, nicht an einer Kapitelkarte, höchstens 3 je Film und 1 je Teil. `buildExplainerProps` bricht mit dem Befund ab.
- Der Übergang ist ein eigenes Stück `U<szene>` (24 bis 69 Bilder), ohne Stimme, Untertitel und Fortschritt; `transitionState` rechnet jedes Bild, `TransitionPiece` zeichnet. Kamerabewegungen schneiden an der Zone der Untertitel ab: Am ersten Probefilm las die Prüfung fertiger Videos die vergrößerte Bühne sonst als Untertitel im Bild.
- Drei Probefilme mit allen sieben Übergängen aus Szenen von build-kamera: `pruefe-video.py` meldet nur die Lautheit (Proben ohne Stimme), Hinweise auf Schwarz (Tinte über 8 %) während Blende und Vorhang sind gewollt.

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 159 von 159, nach dem Zusammenführen mit „Untertitel nie im Bild“ die 41 des Erklärfilms erneut |
| Python-Tests | 31 von 31 |
| Unit- und Integrationstests | 1399 bestanden, 1 übersprungen, 12 gescheitert |

Die zwölf gescheiterten Tests in acht Dateien scheitern ebenso auf `main` in dieser Umgebung (Windows-Python, FFmpeg 6 ohne `-/af`, kein Prüfmodell, kein `netstat`).

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: WebVTT neben dem Erklärfilm, umgesetzt am 18. Dezember 2026

Die Webseite blendet die Untertitel aus WebVTT-Dateien ein (`untertitel.de.vtt` im Web-Paket). Bisher entstand nur SRT.

- `toWebVtt` (`src/shared/srt.ts`) schreibt dieselben Einträge wie `toSrt` als WebVTT: Kopf `WEBVTT`, Zeitmarken mit Punkt (`formatVttTimestamp`), ohne Nummern, `&`, `<` und `>` maskiert (ein Pfeil im Text wäre sonst eine neue Zeitzeile). Ohne Einträge nur der Kopf.
- `renderExplainer` legt `<name>-vorschau-vNNN.vtt` neben SRT und Film, über `finalizeFile`, ohne Untertitel keine Datei. Ergebnis `webVtt`, Bericht `captions.vtt`, die Kommandozeile nennt die Datei.
- Tests: `tests/unit/srt.test.ts` (4 Fälle, schlugen vor dem Code fehl), `tests/render/explainer.test.ts` (Datei mit Nummer und Inhalt, Bericht).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 159 bestanden (nach dem Zusammenführen mit den Übergängen) |
| Python-Tests | 31 bestanden |
| Unit- und Integrationstests | 1412 bestanden, 1 übersprungen, 3 gescheitert |

Die drei gescheiterten Tests sind dieselben wie in den vorigen Nachträgen und liegen an der Umgebung (FFmpeg 6 ohne `-/af`, kein `netstat`).

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Gestaltungsdatei mit den Maßen des Films, umgesetzt am 24. Dezember 2026

`config/design-erklaerfilm.json` nannte Schatten 6 px und ein Sechstel als Freizone (900), der Film zeichnet seit dem 16. Dezember mit Schatten 12 px und dem unteren Fünftel (216 px, 864). Gestaltungsprobe und Bausteinseite zeigten deshalb ein anderes Bild als der Film.

- `form.shadowOffset` 12, `captions.zoneShare` 0,2. Linien waren schon gleich (`rule` 3 wie die Kante, `ruleFine` 2 wie die Linie des Films).
- Die Komposition `Erklaerfilm` ist unverändert und liest die Datei weiter nicht: Tafeln, Karten und Einblendungen behalten ihre festen Maße. Geändert hat sich nur das Bild von Probe und Bausteinseite.
- Tests: `tests/unit/explainerDesign.test.ts` (Schatten 12 px, Freizone 864, schlugen vor der Änderung fehl), `tests/render/erklaerfilmBausteine.test.ts` (Schatten 12 px weit, danach Papier). `tests/render/explainer.test.ts` legt den Ordner aus `ERKLAERFILM_STILLS` an, bevor es Bilder dorthin kopiert (drei Tests scheiterten sonst, wenn der Ordner fehlte).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 160 bestanden |
| Python-Tests | 31 bestanden |
| Unit- und Integrationstests | 1406 bestanden, 1 übersprungen, 12 gescheitert |

Die zwölf gescheiterten Tests sind dieselben wie auf dem Stand davor und liegen an der Umgebung (FFmpeg 6 ohne `-/af`, kein `netstat`, keine Python-Umgebung mit Whisper unter `python/.venv`).

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Blatt aus Formen, umgesetzt am 24. Dezember 2026

Das CI hat sieben neue Einblendungen bekommen (Zeitstrahl, Matrix, Gegenüberstellung, Prüfliste, Treppe, Netz, Bildschirmfenster, entschieden am 24. Dezember an einem Musterbogen). Entschieden: Das Studio lernt dafür keine sieben Arten, sondern eine, die nur zeichnet. `scripts/formen.py` des CI rechnet je Einblendung Blätter und Gruppen aus Linie, Feld und Text mit ihrem Bild, das Studio kennt die Arten nicht. Eine weitere Form des CI braucht so keine Änderung am Studio.

- Art `formen` mit dem Feld `shapes` (`explainerShapesSchema` in `src/shared/explainer.ts`): `name` (Art des CI, zum Nachlesen), `width`, `height`, `sheets` (Lage und Bild, ab dem sich jedes Blatt öffnet), `groups` (`sheet`, `enter`, `frame`, `from`, `box`, `items`). Formen: `linie` (Punkte, 2 oder 3 px, gestrichelt, eckiges Ende), `feld` (Außenmaße, Kante 0, 2 oder 3 px innen, Füllung weiß, Tinte oder Grün), `text` (Kasten, Bezeichnung oder Text, Satz, weiß auf Tinte). Lagen in Bildpunkten ab der linken oberen Ecke des ersten Blatts.
- Eine Gruppe steht mit ihrem Blatt, steigt aus ihrem Kasten, ihre Felder wachsen von links oder von unten, ihre Linien werden gezogen oder sie steht hart. Nie über Deckkraft.
- Prüfung im Schema (`shapeIssues`): erstes Blatt mit der Einblendung, jede Gruppe auf einem Blatt, das es gibt, und nicht vor ihm, jede Bewegung mit dem, was sie braucht, Stichworte in einer Zeile, höchstens eine grüne Stelle (Marker im Text oder grünes Feld ab `markerFrame`), Marker erst, wenn sein Teil mit Pause steht.
- Gezeichnet in `Overlay` (`src/compositions/Erklaerfilm.tsx`). Gerade Linien und Felder liegen auf ganzen Bildpunkten (`crispPolyline`), eine Linie wird bis zu einem Anteil ihrer Länge gezogen, auch gestrichelt (`partialPolyline`, beide in `src/shared/explainerGeometry.ts`).
- Tests: `tests/unit/explainer.test.ts` (7 Fälle mit Zeitstrahl und Prüfliste, wie build-kamera des CI sie rechnet), `tests/unit/explainerGeometry.test.ts` (3 Fälle), `tests/render/explainer.test.ts` (Blatt öffnet sich, Achse wird von Station zu Station gezogen, Stichworte steigen, Haken wird gezogen, das Kästchen ist die eine grüne Stelle, die Einblendung geht wieder).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 161 bestanden |
| Python-Tests | 31 bestanden |
| Unit- und Integrationstests | 1417 bestanden, 1 übersprungen, 12 gescheitert |

Die zwölf gescheiterten Tests sind dieselben wie auf dem Stand davor und liegen an der Umgebung (FFmpeg 6 ohne `-/af`, kein `netstat`, keine Python-Umgebung mit Whisper unter `python/.venv`).

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Begriffs-, Zitat- und Zahlkarte, umgesetzt am 24. Dezember 2026

Das CI hat drei Karten bekommen, die eine Szene ohne Bühne füllen (`begriffskarte`, `zitatkarte`, `zahlkarte`, entschieden am 24. Dezember an einem Musterbogen). Sie kommen wie die sieben Blätter aus Formen als Art `formen` an; das Studio lernt keine neue Art, sondern zwei Dinge, die die Karten brauchen.

- Schrift `titel` an einem Text (`explainerShapeTextSchema`): Zilla Slab 700 mit Zeilenhöhe 1, Größe bis 240 px (Begriff 128 px, Zitat 80 px, Zahl 240 px).
- Blatt ohne Fläche (`plain: true` an einem Eintrag von `sheets`): keine Fläche, keine Kante, kein Schatten, es öffnet sich nicht. Begriffs- und Zahlkarte stehen so auf dem Papier, jede Gruppe kommt in ihrer eigenen Bewegung. `shapeIssues` weist dort eine Gruppe ab, die mit dem Blatt steht. Mit `leaveFrame` schließt sich auch ein solches Blatt.
- Tests: `tests/unit/explainer.test.ts` (4 Fälle mit den drei Karten, wie build-kamera des CI sie rechnet), `tests/render/explainer.test.ts` (Bezeichnung steigt, Begriff steigt, während seine Linie gezogen wird, keine weiße Fläche bei Begriff und Zahl, Blatt des Zitats mit Kante und Schatten, je Karte eine grüne Stelle, die Karte geht wieder).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 162 bestanden |
| Python-Tests | 31 bestanden |
| Unit- und Integrationstests | 1421 bestanden, 1 übersprungen, 12 gescheitert |

Die zwölf gescheiterten Tests sind dieselben wie auf dem Stand davor und liegen an der Umgebung.

**Nicht geprüft:** Lauf auf dem Windows-Rechner.

### Nachtrag zu Phase 8: Rückblende als Übergang, umgesetzt am 24. Dezember 2026

Die Serien erzählen öfter, wie es früher war. Entschieden am 24. Dezember an einem Musterbogen: Die Rückblende ist ein Übergang ohne Schwarz. Das Frühere schiebt sich als Blatt über das Bild und wird am Ende wieder weggezogen.

- Zwei Arten in der Spalte `uebergang` (`src/shared/explainerTransition.ts`): `blatt-zurueck` an der ersten Szene der Rückblende, `blatt-vor` an der ersten Szene danach, je 30 Bilder auf der Hauskurve, ohne Ziel.
- `transitionState` gibt im Zustand `flach` ein `leaf` aus (Szene und linke Kante des Blatts). `TransitionPiece` zeichnet das Blatt auf ganzen Bildpunkten mit Papier, Szene, Kante 3 px und hartem Schatten 12 px an der rechten Seite.
- `transitionIssues`: Jede Rückblende endet in ihrem Teil mit `blatt-vor`; beide zusammen zählen als ein Übergang. `blatt-vor` ohne Rückblende davor und eine Rückblende in der Rückblende sind Fehler.
- Tests: `tests/unit/explainerTransition.test.ts` (2 neue Fälle), `tests/render/explainer.test.ts` (Streifen aus Kante und Schatten an der gerechneten Stelle über die ganze Höhe, das Frühere links davon, das Heute rechts, am Ende deckt das Blatt das Bild und wird wieder weggezogen).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 163 bestanden |
| Python-Tests | 31 bestanden |
| Unit- und Integrationstests | 1423 bestanden, 1 übersprungen, 12 gescheitert |

Die zwölf gescheiterten Tests sind dieselben wie auf dem Stand davor und liegen an der Umgebung.

**Nicht geprüft:** Lauf auf dem Windows-Rechner; die Prüfung fertiger Videos des CI an einem Film mit Rückblende.

### Nachtrag zu Phase 8: Einblendungen im Übergang, umgesetzt am 25. Dezember 2026

Ein Musterfilm mit Rückblende und geteiltem Bild ging zum ersten Mal durch die Prüfung fertiger Videos des CI. Befund am Film: Einblendungen, die am Ende einer Szene noch standen, verschwanden im ersten Bild des folgenden Übergangs hart (eine Zahlkarte vor `blatt-zurueck`, die Bezeichnung „Ein Jahr zuvor“ vor `blatt-vor`). Das galt für alle Übergänge.

- `TransitionPiece` (`src/compositions/Erklaerfilm.tsx`) zeichnet die Einblendungen der Szene davor im Stand ihres letzten Bildes weiter: unter Blende, Vorhang, Wischen und dem Blatt der Rückblende; in einer Kamerabewegung (Zoom, Übersicht, Schieben) mit dem Bild der alten Szene, abgeschnitten an der Zone der Untertitel; bei `blatt-vor` auf dem Blatt, das weggezogen wird.
- Beim Wischen liegt Papier unter der neuen Szene, damit die Einblendungen der alten nicht durchscheinen.
- Tests: `tests/render/explainer.test.ts` (2 neue Fälle: Schritte stehen im ersten Bild der Rückblende, werden vom Blatt gedeckt und gehen mit ihm; beim Schieben fährt der Schritt mit dem Bild).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Render-Tests | 165 bestanden |
| Python-Tests | 31 bestanden |
| Unit- und Integrationstests | 1423 bestanden, 1 übersprungen, 12 gescheitert |

Die zwölf gescheiterten Tests sind dieselben wie auf dem Stand davor und liegen an der Umgebung.

Der Musterfilm (66 s, Rückblende, geteiltes Bild, Begriffs- und Zahlkarte, Prüfliste) besteht danach die Prüfung fertiger Videos des CI ohne Fehler und ohne Hinweis.

**Nicht geprüft:** Lauf auf dem Windows-Rechner; Einblendungen unter den Übergängen Zoom, Übersicht, Blende, Vorhang und Wischen an einem ganzen Film (gemessen sind Rückblende und Schieben).

### Nachtrag zu Phase 8: Leseform der Untertitel und Transkript, umgesetzt am 26. Dezember 2026

Der Sprechertext schreibt Zahlen aus, damit die Stimme sie richtig spricht. Im Untertitel stand deshalb „zweiten Februar zweitausendfünfundzwanzig“.

- `readingWords` (`src/shared/readingForm.ts`) schreibt Jahre und den Tag vor einem Monat als Ziffern, nur in den Untertiteln. Andere Zahlen bleiben Wörter, Zeiten und Aufnahme bleiben, wie sie sind.
- `renderExplainer` legt `<name>-vorschau-vNNN.transkript.json` neben SRT und WebVTT (`explainerTranscript`): Kapitel, Absätze und ganze Sätze mit Anfangszeit für das Transkript auf der Webseite.
- Tests: `tests/unit/readingForm.test.ts` (4), `tests/unit/explainer.test.ts` (3 neue Fälle), `tests/render/explainer.test.ts` (Datei neben dem Film).

Geprüft in einer Linux-Umgebung:

| Prüfung | Ergebnis |
|---|---|
| Typprüfung | ohne Fehler |
| Unit- und Integrationstests | 1450 bestanden, 1 übersprungen, 12 gescheitert |
| Render-Tests von `renderExplainer` | 10 bestanden |

Die zwölf gescheiterten Tests sind dieselben wie auf dem Stand davor und liegen an der Umgebung.

**Nicht geprüft:** Lauf auf dem Windows-Rechner; die übrigen Render-Tests und die Python-Tests (von der Änderung nicht berührt).
