# VideoStudio

Lokale Produktionsumgebung für Talking-Head-Videos im Hochformat (1080 × 1920, 30 fps, MP4 mit H.264 und AAC).
Alles läuft auf diesem Rechner: FFmpeg bereitet das Material auf, faster-whisper transkribiert, Remotion rendert.

**Stand:** Alle sechs Phasen sind umgesetzt. Der ganze Weg vom Rohvideo zum fertigen MP4 läuft im Browser: Video auswählen, analysieren lassen, Schnittvorschläge prüfen und freigeben, Gestaltung einstellen, exportieren. Jedes fertige Video wird danach geprüft (Format, Ton, Bild, Untertitel, Einblendungen). Dieselben Schritte gibt es weiterhin als Kommandozeile.
Seit Phase 7 setzt das Studio auch Ausschnitte aus mehreren Clips zu einem Video zusammen (Stufe 7a), legt Musik und Geräusche darunter (Stufe 7b) und kennt Zeitlupe, Standbild, Bilder über dem Video, eine feste Liste von Effekten und Untertitel im Schlagzeilen-Stil (Stufe 7c). Seit Stufe 7d geht das auch im Browser: Montage anlegen, Ausschnitte über die Sätze der Clips wählen und ordnen, Ton und Bilder einsetzen, ansehen, freigeben, exportieren. Siehe [Montage aus mehreren Clips](#montage-aus-mehreren-clips) und [Montagen in der Oberfläche](#montagen-in-der-oberfläche).
Was gebaut, gemessen und abgenommen wurde und was nicht geprüft ist, steht in [docs/UMSETZUNGSPLAN.md](docs/UMSETZUNGSPLAN.md), Abschnitte 12 bis 14.

Wer mit dem Studio nur arbeiten will, braucht die [Bedienungsanleitung](docs/BEDIENUNGSANLEITUNG.md): starten, ein Video in fünf Schritten, eine Montage in drei, beenden, und was hilft, wenn etwas nicht klappt.

## Schnellstart

Doppelklick auf `start.bat` im Projektordner oder auf die Verknüpfung „VideoStudio“ auf dem Desktop. Die Verknüpfung entsteht einmal mit:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\verknuepfung.ps1
```

Dasselbe in PowerShell:

```powershell
.\studio.cmd ui
```

Der Browser öffnet die Oberfläche unter `http://127.0.0.1:5177`. Das Fenster mit dem Programm bleibt offen, solange das Studio läuft. Beendet wird es, indem man dieses Fenster schließt (oder mit Strg+C). Läuft das Studio schon, öffnet ein zweiter Start nur die Oberfläche und startet kein zweites. Was die Oberfläche kann, steht unter [Oberfläche](#oberfläche). Auf einem neuen Rechner kommt vorher einmal die [Einrichtung](#einrichtung).

## Grundregeln

- **Originale werden nie verändert.** Der Import liest die Quelldatei nur und legt eine Arbeitskopie im Projektordner an. Vor und nach dem Import wird die Prüfsumme (SHA-256) der Quelle verglichen. Ein Video, das im Browser ausgewählt wird, kommt als Kopie nach `input/`. Die Datei, von der es stammt, bleibt, wo sie ist.
- Alle Zwischenergebnisse liegen nachvollziehbar unter `projects/<projekt>/` und `analysis/<projekt>/`.
- **Geschnitten wird nur nach Freigabe.** Kürzungen stehen als Vorschläge in einem separaten Schnittplan. Jeder Vorschlag wird einzeln entschieden, der Plan als Ganzes freigegeben. Die Arbeitskopie bleibt dabei unverändert, der Schnitt entsteht erst beim Rendern. Siehe [Schnittplan](#schnittplan).
- Keine Cloud-Dienste für Import, Transkription und Rendering. Die einzige Ausnahme ist freiwillig: `cut propose --claude` schickt den Text des Transkripts an Claude, kein Bild und keinen Ton.

## Voraussetzungen

Diese Programme müssen installiert und im `PATH` sein. Auf diesem Rechner sind sie bereits vorhanden.

| Programm | Getestete Version | Installation, falls es fehlt |
|---|---|---|
| Node.js | 24.19.0 (npm 11.17.0) | `winget install OpenJS.NodeJS.LTS` |
| uv | 0.12.5 | `winget install astral-sh.uv` |
| FFmpeg mit ffprobe | 8.1.1 (Full Build) | `winget install Gyan.FFmpeg` |
| Git | 2.54.0 | `winget install Git.Git` |
| Claude Code (freiwillig) | 2.1.319 | nur für `cut propose --claude` nötig, siehe [Schnittplan](#schnittplan) |

Python selbst muss nicht installiert sein, uv stellt Python 3.12 bereit. Fehlt Claude Code, meldet `check-env` das als `[fehlt]`, alles andere läuft trotzdem.

## Einrichtung

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

Das Skript ändert nur den Projektordner und kann beliebig oft laufen. Es führt diese Schritte aus:

| Schritt | Befehl | Ergebnis |
|---|---|---|
| 1 | `npm install` | Node-Pakete in `node_modules` (ca. 1,1 GB) |
| 2 | `uv venv --python 3.12 python\.venv` | eigene Python-Umgebung im Projekt |
| 3 | `uv pip install -r requirements.lock.txt` | faster-whisper und pytest (ca. 270 MB) |
| 4 | `npx remotion browser ensure` | Headless-Chrome für das Rendering |
| 5 | `python -m studio_py.transcribe --download-only` | Whisper-Modell `large-v3-turbo` (ca. 1,6 GB) und das kleine Prüfmodell `base` für die Qualitätsprüfung (ca. 140 MB) |
| Prüfung | `.\studio.cmd check-env` | zeigt für jedes Werkzeug `[ok]` oder einen Hinweis |

Die Whisper-Modelle liegen außerhalb des Projekts im Hugging-Face-Cache des Benutzers (`%USERPROFILE%\.cache\huggingface`). Das sind die einzigen Downloads, die nicht im Projektordner landen.

Die Verknüpfung auf dem Desktop gehört nicht zur Einrichtung. `scripts\verknuepfung.ps1` legt sie auf Wunsch an: eine Datei `VideoStudio.lnk`, die auf `start.bat` zeigt, sonst nichts (keine Installation, kein Autostart, kein Eintrag in der Registrierung). Eine vorhandene Verknüpfung mit diesem Namen bleibt, wie sie ist. Mit `-Ordner "<ordner>"` entsteht sie an anderer Stelle.

## Oberfläche

`start.bat` oder `.\studio.cmd ui [--port <nr>] [--no-open]` startet Server und Oberfläche in einem Programm. Oben steht der Ablauf in fünf Schritten mit dem Stand jedes Schritts, daneben der Hinweis, was als Nächstes ansteht. Rechts läuft die Vorschau mit. Sie benutzt dieselben Bausteine wie der Export, zeigt also das Bild, das später gerendert wird, und folgt jeder Änderung sofort.

| Schritt | Was dort geht |
|---|---|
| 1. Video | Datei aus `input/` wählen, über den Dateidialog oder per Ablegen hochladen, oder einen Pfad angeben. Vor dem Import: Vorschau, technische Daten, Projektname. Darunter die Liste der vorhandenen Projekte |
| 2. Transkript | „Analysieren“ startet Spracherkennung und Schnittvorschläge in einem Lauf, auf Wunsch mit Claude. Danach: erkannte Sprache, Sätze mit Zeitmarken (Klick spielt den Satz ab), einzelne Sätze korrigieren |
| 3. Schnitt | Das Transkript mit allen Vorschlägen an Ort und Stelle. Je Vorschlag: Entfernen, Behalten, Ansehen, Zeiten ändern. Eigenen Schnitt aufnehmen, Plan freigeben |
| 4. Gestaltung | Bildausschnitt (Rahmen über dem ganzen Quellbild verschieben und vergrößern, mit Anzeige des abgeschnittenen Anteils), Zooms, Untertitelstil, Schrift, Farben, Logo, Bauchbinden, Texteinblendungen |
| 5. Export | Ausgabeformat, mit oder ohne Schnitt, Entwurf rendern (auch als gekennzeichnete Schnittvorschau, solange der Plan nicht freigegeben ist), fertiges Video exportieren, Fortschritt, fertige Dateien abspielen, Ergebnis der [Qualitätsprüfung](#qualitätsprüfung) je Video mit allen Befunden, Prüfung wiederholen, Ergebnisordner öffnen |

Was man dazu wissen sollte:

- **Für die Schnitte gelten dieselben Regeln wie auf der Kommandozeile.** Die Oberfläche ruft dieselben Dienste auf: Grenzen mitten im Wort werden abgelehnt, jede Änderung nimmt die Freigabe zurück, exportiert wird nur mit freigegebenem Plan. Findet die Analyse nichts zu kürzen, verlangt die Oberfläche keine Freigabe.
- **Die Vorschau hat drei Ansichten:** „Ungeschnitten“, „Geplante Schnitte“ (alles, was nicht abgelehnt ist, auch ohne Freigabe, nur in der Vorschau) und „Freigegeben“. Die Leiste darunter zeigt, wo geschnitten wird.
- **Die Gestaltung eines Videos wird von selbst gespeichert** (`projects/<projekt>/edit.json`), eine halbe Sekunde nach der letzten Änderung. Was vom Standard abweicht, ist als „eigener Wert“ gekennzeichnet und lässt sich zurücksetzen.
- **„Als Vorgabe für alle Videos speichern“** schreibt die Gestaltung nach `config/design.json`, nach einer Rückfrage. Der bisherige Stand wird vorher als `analysis/gestaltung/design-v001.json` abgelegt, fortlaufend nummeriert.
- **Ein hochgeladenes Logo** landet in `assets/logos/`. Vorhandene Dateien werden nie ersetzt, ein vergebener Name bekommt eine Nummer.
- **Textkorrekturen ändern nur die Schreibweise.** Das Ergebnis der Spracherkennung bleibt daneben gespeichert (`transcript.roh.json`), die Korrekturen stehen in einer eigenen Datei. Ändert eine Korrektur die Zahl der Wörter, passt ein vorhandener Schnittplan nicht mehr und muss neu berechnet werden. Die Oberfläche warnt davor.
- **Ideen von Claude für Texteinblendungen** erscheinen unter Gestaltung → Texte. Eingeblendet wird ein Text erst, wenn er dort übernommen wurde, und danach lässt er sich wie jeder andere bearbeiten.
- **Es läuft immer nur ein Auftrag** (Import, Analyse, Rendern). Der Fortschritt steht in der Leiste am unteren Rand. Ein laufender Auftrag lässt sich nicht abbrechen, außer durch Beenden des Programms.
- **Die Adresse merkt sich Projekt und Schritt** (`#/<projekt>/<schritt>`). Zurück und Vor im Browser funktionieren, ein Lesezeichen führt wieder an dieselbe Stelle.
- **Ein zweiter Start macht kein zweites Studio auf.** Läuft auf dem Port schon ein Studio mit demselben Datenordner, startet `start.bat` oder `studio ui` nichts, öffnet dessen Oberfläche im Browser und endet. Ein Studio mit einem anderen Datenordner (`VIDEOSTUDIO_ROOT`) gilt nicht als dasselbe und bekommt wie bisher einen freien Port. Starten zwei Aufrufe in denselben ersten Sekunden, bevor das erste Studio antwortet, laufen danach zwei.
- **Erreichbar ist die Oberfläche nur von diesem Rechner** (`127.0.0.1`). Das Programm wartet auf keiner anderen Netzwerkadresse auf Verbindungen, ein Test prüft das. Anfragen mit fremder Host-Angabe und schreibende Anfragen von fremden Webseiten weist der Server ab.

### Bibliothek der Erklärfilme

Die Oberfläche hat einen zweiten Bereich: alle Serien, Folgen und Szenen der Erklärfilme mit Suche, Bild je Szene, Player, Anmerkungen am Bild und Abnahme je Szene. Im Editor lassen sich Motiv, Texte im Bild, Kamera, Tageszeit, Mienen, Pausen, Musik, Tafeln und Vorschaubild ändern, mit Vorschau, Rückgängig und Regelprüfung. „Film rendern“ baut den Film einer Folge in einem Lauf: Szenen, Hintergrundmusik, Bild und Ton, Prüfung. Der Bereich „Erscheinungsbild“ zeigt den CI-Editor: Farben, Schriften, Karten und Wortmarke einer anderen Organisation einstellen, speichern und eine Probe oder eine Folge damit rendern. In den Ordner der Erklärfilme schreiben nur der Editor und „Profil speichern“. Gibt es den Ordner (neben dem Studio als `erklaervideos` oder über `VIDEOSTUDIO_ERKLAERFILME`), beginnt das Studio dort. Zum Zeichnen der Szenenbilder braucht der Rechner Python mit den Paketen der Zeichenbibliothek, fehlende nennt die Oberfläche. Bedienung: [Bedienungsanleitung](docs/BEDIENUNGSANLEITUNG.md), Aufbau: [docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md), Abschnitt Bibliothek.

### Montagen in der Oberfläche

Auf der Startseite steht unter den Projekten die Liste der Montagen, darunter „Neue Montage“. Eine Montage hat drei Schritte statt fünf. Die Vorschau rechts spielt die ganze Montage: Ausschnitte in ihrer Reihenfolge, Untertitel, Einblendungen, Effekte, Bilder, Musik und Geräusche. Die Leiste darunter zeigt die Ausschnitte, ein Klick springt hin.

| Schritt | Was dort geht |
|---|---|
| 1. Schnittliste | „Ausschnitt hinzufügen“: Clip wählen, den ersten und den letzten Satz anklicken, die Auswahl anhören, anfügen. Die Grenzen legt das Studio in die Pausen davor und danach, nie in ein Wort. Je Ausschnitt: Ansehen, nach vorn, nach hinten, Zeiten, Lautstärke des Originaltons, Tempo (Zeitlupe), Notiz, Entfernen. Was die Prüfung findet, steht beim betroffenen Ausschnitt. Schnittliste freigeben |
| 2. Ton und Bilder | Musik, Geräusche und Bilder hochladen (Dateidialog oder Ablegen), Ton anhören, eine Datei an dem Ausschnitt einsetzen, der gerade in der Vorschau läuft. Je Tonspur: Ausschnitt, Beginn, Stück der Datei, Länge, Lautstärke, Ein- und Ausblenden, Notiz. Je Bild: Ausschnitt, Beginn, Länge, Breite, Lage, Bewegung, Rand, ob es Zooms mitmacht, Notiz |
| 3. Export | Entwurf rendern (auch ohne Freigabe, dann im Bild gekennzeichnet), fertiges Video exportieren (nur mit Freigabe), Fortschritt, fertige Dateien abspielen, Ergebnis der [Qualitätsprüfung](#qualitätsprüfung) mit allen Befunden, Prüfung wiederholen, Ordner öffnen |

Was man dazu wissen sollte:

- **Die Schnittliste bleibt die Datei `projects/<montage>/montage.json`.** Die Oberfläche speichert sie von selbst, eine halbe Sekunde nach der letzten Änderung. Oberfläche und Kommandozeile arbeiten an derselben Datei und rufen dieselben Dienste auf.
- **Es gelten dieselben Regeln wie auf der Kommandozeile.** Eine Grenze mitten im Wort ist ein Fehler: keine Freigabe, kein fertiges Video, ein gekennzeichneter Entwurf zum Anhören geht. Jede Änderung am Inhalt nimmt die Freigabe zurück. Freigegeben wird nur über den Knopf „Schnittliste freigeben“ (oder `montage approve`), und zwar genau der Stand, der zu sehen war.
- **Die Oberfläche überschreibt nichts, was sie nicht kennt.** Wurde `montage.json` inzwischen von Hand oder in einem zweiten Fenster geändert, wird nicht gespeichert: Unter der Vorschau stehen der Grund und ein Knopf, der die eigene Änderung verwirft und die Datei neu lädt. Solange das so ist, wird nichts freigegeben und nichts gerendert.
- **Der Stand vor der ersten Änderung wird aufgehoben.** Bevor die Oberfläche eine Schnittliste ersetzt, die sie nicht selbst geschrieben hat (von Hand geschrieben oder von vor dem Start des Programms), legt sie die Datei als `analysis/<montage>/schnittliste-vor-aenderung-v001.json` ab, fortlaufend nummeriert. Was sie danach selbst schreibt, ersetzt sie ohne weitere Kopie.
- **Nicht alles lässt sich im Browser ändern.** Bauchbinden, Texteinblendungen, Effekte, der Schlagzeilen-Stil der Untertitel, der Bildausschnitt je Ausschnitt und ein neues Standbild stehen weiter von Hand in `montage.json`, die Gestaltung der Montage in ihrer `edit.json`. Die Oberfläche zeigt all das in der Vorschau, nennt es unter der Schnittliste und speichert es unverändert mit. Bei einem vorhandenen Standbild lassen sich Zeitpunkt und Länge ändern.
- **Wer einen Ausschnitt entfernt, entfernt auch, was an ihm hängt** (Tonspuren, Bilder, Effekte, Einblendungen). Die Oberfläche nennt vorher, was das ist, und fragt nach.
- **Material wird nie ersetzt.** Dieselbe Datei noch einmal hochgeladen bleibt, wie sie ist, eine andere mit demselben Namen bekommt eine Nummer. Entfernen lässt sich Material in der Oberfläche nicht.
- **Die Vorschau zeigt den Arbeitsstand,** auch bevor er gespeichert ist. Solange die Schnittliste nicht freigegeben ist, steht im Bild derselbe Vermerk wie in einem Entwurf. Den Ton mischt in der Vorschau der Browser, im Video FFmpeg: Das Verhältnis der Tonspuren stimmt, wie laut das Video wird, zeigt erst der Export.
- **Eine Schnittliste, die sich nicht lesen lässt,** steht in der Liste mit dem Grund daneben und lässt sich erst öffnen, wenn die Datei wieder stimmt.
- **Die Clips selbst entstehen wie bisher** in den fünf Schritten für ein einzelnes Video (Video wählen, analysieren). Die Montage liest nur deren Arbeitskopien und Transkripte.

## Kommandozeile

Alle Befehle laufen im Projektordner.

```powershell
.\studio.cmd check-env
```

```powershell
.\studio.cmd import "rohmaterial\video brücke\7.mp4" --name "Testvideo Brücke 7"
```

```powershell
.\studio.cmd transcribe testvideo-bruecke-7
```

```powershell
.\studio.cmd list
```

```powershell
.\studio.cmd cut propose testvideo-bruecke-7
```

```powershell
.\studio.cmd cut show testvideo-bruecke-7
```

```powershell
.\studio.cmd render testvideo-bruecke-7 --draft --cut-preview
```

```powershell
.\studio.cmd cut remove testvideo-bruecke-7 s04 s05
```

```powershell
.\studio.cmd cut approve testvideo-bruecke-7
```

```powershell
.\studio.cmd preview testvideo-bruecke-7
```

```powershell
.\studio.cmd still testvideo-bruecke-7 --at 4 --at 25.5
```

```powershell
.\studio.cmd render testvideo-bruecke-7 --draft
```

```powershell
.\studio.cmd render testvideo-bruecke-7
```

```powershell
.\studio.cmd qc testvideo-bruecke-7
```

| Befehl | Wirkung |
|---|---|
| `ui [--port <nr>] [--no-open]` | startet die [Oberfläche](#oberfläche). Ohne Angabe Port 5177, ist der belegt, ein freier. `--no-open` öffnet keinen Browser. Läuft auf dem Port schon ein Studio mit demselben Datenordner, wird keines gestartet und nur dessen Oberfläche geöffnet |
| `check-env` | prüft Node, FFmpeg, ffprobe, Python-Umgebung und Whisper-Modell, dazu freiwillig das Prüfmodell der Qualitätsprüfung und Claude Code |
| `import <video> [--name "…"]` | legt ein Projekt an, analysiert die Quelle, erzeugt die Arbeitskopie und die Tonspur für die Transkription |
| `transcribe <projekt>` | transkribiert das Projekt, schreibt `transcript.json` und `transcript.srt` |
| `list` | zeigt alle Projekte mit Transkriptionsstatus |
| `cut propose <projekt> [--claude]` | schlägt Kürzungen vor und speichert sie als Schnittplan. Mit `--claude` kommt die Analyse von Claude dazu |
| `cut show <projekt>` | zeigt den Schnittplan: Vorschläge, Entscheidungen, Länge vorher und nachher, Transkript mit Markierungen |
| `cut remove <projekt> <nr> …` | merkt Vorschläge zum Entfernen vor (`--all`: alle noch offenen) |
| `cut keep <projekt> <nr> …` | lehnt Vorschläge ab, die Passage bleibt im Video (`--all`: alle noch offenen) |
| `cut set <projekt> <nr> [--start <sek>] [--end <sek>]` | ändert Anfang oder Ende eines Vorschlags |
| `cut add <projekt> --start <sek> --end <sek> [--reason "…"]` | nimmt einen eigenen Schnitt auf |
| `cut approve <projekt>` | gibt den Schnittplan frei. Erst danach wird geschnitten gerendert |
| `preview <projekt> [--no-open] [--port N]` | öffnet das Projekt im Remotion Studio: dasselbe Bild wie beim Export, mit Zeitleiste zum Durchsehen. Ende mit Strg+C. Nach Änderungen an `edit.json`, `design.json` oder am Schnittplan neu starten |
| `still <projekt> --at <sek> [--at <sek> …]` | rendert einzelne Bilder des fertigen Videos als PNG in voller Auflösung, zur schnellen Kontrolle von Bildausschnitt und Gestaltung |
| `render <projekt> --draft` | schneller Entwurf in halber Auflösung (540 × 960) nach `projects/<projekt>/renders/` |
| `render <projekt>` | fertiges Video nach `output/<projekt>/`, siehe [Was der Export macht](#was-der-export-macht). Am Ende läuft die [Qualitätsprüfung](#qualitätsprüfung) |
| `qc <projekt> [--export <nr>]` | prüft ein fertiges Video noch einmal und schreibt seinen Prüfbericht neu. Ohne Angabe das neueste. Das Video selbst wird nur gelesen |
| `qc --file <video>` | prüft ein Video, das nicht aus dem Studio stammt: Format, Lautheit, Schwarz- und Standbild, siehe [Dateiprüfung](#dateiprüfung). Die Datei wird nur gelesen |
| `montage new "<name>"` | legt eine [Montage](#montage-aus-mehreren-clips) mit leerer Schnittliste an |
| `montage material <montage> "<datei>" [--name <dateiname>]` | legt Musik, ein Geräusch oder ein Bild als Kopie in die Montage (`projects/<montage>/material/`, Ton als mp3, wav, m4a, flac oder ogg, Bilder als png, webp, jpg oder jpeg). Die Quelle wird nur gelesen, eine vorhandene Datei nie ersetzt. Ohne Datei: zeigt, was im Materialordner liegt |
| `montage show <montage>` | zeigt die Schnittliste: Ausschnitte mit Zeiten und gesprochenem Text, Einblendungen, Tonspuren mit ihrer Stelle im Video, Befunde der Prüfung, Stand der Freigabe |
| `montage check <montage>` | prüft nur: Grenzen in Wörtern, fehlende Clips, Bereiche außerhalb des Clips, fehlendes oder unlesbares Tonmaterial. Fehlercode 1, wenn ein Fehler dabei ist |
| `montage approve <montage>` | gibt die Schnittliste frei. Erst danach entsteht ein fertiges Video |
| `montage list` | zeigt alle Montagen mit dem Stand ihrer Freigabe |
| `erklaer <szenenliste.tsv> --zeitplan [--name "<name>"] [--profil <profil.json>]` | schreibt nur den Zeitplan eines Erklärfilms nach `analysis/<name>/`, ohne zu rendern: Szenen, gesprochene Wörter, Stimme und Klänge mit ihren Zeiten. Für ihn wird die Hintergrundmusik gesetzt |
| `erklaer <szenenliste.tsv> [--name "<name>"] [--draft] [--mit-untertitel] [--musik <datei>] [--profil <profil.json>]` | Vorschau eines [Erklärfilms](#erklärfilm-aus-der-szenenliste) im Querformat nach `output/<name>/`: Tafeln, gezeichnete Szenen, deren Stimme und Klänge, daneben die Untertitel als SRT und WebVTT (nie im Bild) |
| `wortzeiten <aufnahme> [--name "<name>"]` | misst die Wortzeiten einer Aufnahme mit Whisper, wenn keine Zeitmarken der Vertonung vorliegen, und schreibt sie nach `analysis/wortzeiten/<name>.woerter.json`: Form der Zeitmarken von ElevenLabs (`{"words": [{"text", "type", "start", "end"}]}`), dazu Größe und Prüfsumme der Aufnahme. Die Aufnahme wird nur gelesen |
| `npm run studio` | öffnet das Remotion Studio ohne Projekt: Gestaltungsvorschau mit Beispieltext, ohne Video |

`render`, `still` und `preview` kennen zwei Angaben zum Schnitt: `--cut-preview` zeigt die geplanten Schnitte als gekennzeichnete Vorschau, `--uncut` rendert ohne Schnitte. Was ohne Angabe gilt, steht unter [Schnittplan](#schnittplan).

`preview`, `still`, `render` und `qc` nehmen statt eines Projekts auch eine Montage. Die beiden Angaben zum Schnitt gibt es dort nicht, weil eine Montage keinen Schnittplan hat.

`studio.cmd` gibt es, weil PowerShell bei `npm run import -- …` die Trennzeichen `--` verschluckt und Optionen dann nicht ankommen.

### Erklärfilm aus der Szenenliste

`erklaer` liest eine Szenenliste (TSV) mit den Spalten `szene`, `abschnitt`, `dauer_geplant_s`, `bild`, `animation`, `inhalt`, auf Wunsch `datei_vertonung` (Sprechertext als Textdatei), `szenendatei`, `kapitel`, `kapitel_klang`, `karte`, `karte_klang`, `karte_bild`, `karte_film`, `uebergang`, `uebergang_aus` und `uebergang_in`. Eine Zeile ohne Szenendatei wird eine Tafel mit Inhalt, Bild- und Animationsbeschreibung, so lang wie geplant. Nennt eine Zeile eine Szenendatei, spielt der Film statt der Tafel deren Bilder, so lang, wie die Szene Bilder hat. Text- und Szenendateien müssen im Ordner der Szenenliste liegen.

Neben jedem Film liegen eine SRT-Datei und eine WebVTT-Datei für die Webseite mit derselben Nummer (`<name>-vorschau-vNNN.srt`, `…-vNNN.vtt`): die Untertitel in Stücken von höchstens zwei Zeilen, die Zeiten ab Beginn des Films. Jahre und Tage stehen darin als Ziffern („2. Februar 2025“), auch wenn der Sprechertext sie ausschreibt. Dazu kommt das Transkript zum Lesen (`…-vNNN.transkript.json`): ganze Sätze mit Anfangszeit, nach Kapiteln geordnet, je Szene ein Absatz. Nennt die Spalte `im_bild` der Szenenliste in einem Satz, was zu sehen ist, steht das dort als `picture`; im Film erscheint es nicht. Untertitel stehen nie im Bild, nur in dieser Datei; der Abspieler oder die Webseite blendet sie ein (VIDEO.md des CI, Abschnitt 2, entschieden am 18. Dezember 2026). `--ohne-untertitel` ist deshalb die Vorgabe und bleibt erlaubt. Nur zum Durchsehen zeichnet `--mit-untertitel` dieselben Untertitel zusätzlich ins Bild; die Prüfung fertiger Videos des CI meldet eine solche Fassung als Fehler. Der Bericht nennt unter `captions`, ob die Untertitel im Bild stehen, die SRT-Datei und die Zahl der Einträge.

Ein neuer Teil beginnt mit einer Kapitelkarte aus Schrittzahl und Zwischentitel. Sie steht in der Spalte `kapitel` an der ersten Szene des Teils, etwa `1 · Planen` (auch `1 Planen` oder `1: Planen`), und kommt vor diese Szene. Die Schrittzahl öffnet sich von oben, nach 9 Bildern Stand wie auf den Rahmenkarten steigt der Zwischentitel aus seiner Zeile, dann steht die Karte 1,1 s wie das Ende jeder Szene: zusammen 72 Bilder (2,4 s), ohne Untertitel und ohne Fortschritt. Die Spalte `kapitel_klang` nennt auf Wunsch einen Klang zur Schrittzahl, als Tondatei relativ zur Szenenliste; er liegt 12 dB unter der Stimme und wird wie die Klänge der Szenendateien direkt gelesen, nie kopiert.

Statt des harten Schnitts zwischen zwei gezeichneten Szenen kann ein Übergang mit Zweck stehen (VIDEO.md des CI, Abschnitt 6): Die Spalte `uebergang` an der neuen Szene nennt `zoom-durch` (hinein in ein Ding), `uebersicht` (zwei Orte in Beziehung), `blende-eckig` (ein Gedanke endet auf seinem Ergebnis), `blende-rund` (dasselbe auf einer Figur oder einem Wesen), `vorhang` (Zeitsprung), `wischen` (Vergleich), `schieben` (Station zu Station) oder für eine Rückblende `blatt-zurueck` (das Frühere schiebt sich als Blatt mit Kante und Schatten von links über das Bild) und an der Szene nach der Rückblende `blatt-vor` (das Blatt wird wieder weggezogen). Zoom und Blenden brauchen ihr Ziel als Punkt im Bild, `uebergang_aus` im letzten Bild der Szene davor und `uebergang_in` im ersten Bild der neuen, etwa `969,456`. Der Übergang steht als eigenes Stück zwischen den Szenen (Kennung `U` und Szenennummer, 24 bis 69 Bilder), ohne Stimme, Untertitel und Fortschritt; Blenden, Vorhang, Wischen und Schieben decken mit Schwarz ab. Eine Rückblende endet in ihrem Teil mit `blatt-vor`, beide zusammen zählen als ein Übergang und kommen ohne Schwarz aus. Höchstens drei Übergänge je Film und einer je Teil, nie an der ersten Szene, an einer Kapitelkarte, einer Tafel oder einer Rahmenkarte; sonst endet der Lauf mit einer Meldung.

Den Rahmen eines Films bilden Rahmenkarten: Titel, Leitfrage, Zusammenfassung und Abspann. Eine Zeile mit `titel`, `leitfrage`, `zusammenfassung` oder `abspann` in der Spalte `karte` wird statt einer Tafel diese Karte, still und ohne Szenendatei. Ihre Zeilen stehen in `inhalt`, getrennt mit `|`: Der Titel hat eine Bezeichnung und ein bis zwei Titelzeilen (`Brücken bauen · Teil 1 von 3 | *Planen*.`), die Leitfrage ein bis drei Zeilen, die Zusammenfassung ein bis vier Punkte, der Abspann bis zu drei Zeilen unter Wortmarke und Claim. Ein Wort zwischen Sternchen trägt den grünen Marker, höchstens eines je Karte. Jede Zeile kommt mit einer eigenen Bewegung von 15 Bildern, eins nach dem anderen mit 9 Bildern Pause, zuletzt wächst der Marker; danach steht die Karte 33 Bilder. Ist `dauer_geplant_s` dafür zu kurz, nennt die Meldung die nötige Länge. Die Zusammenfassung öffnet sich als Blatt von oben und nummeriert ihre Punkte, der Abspann öffnet die Wortmarke aus `karte_bild` (Bilddatei relativ zur Szenenliste, etwa die SVG-Datei aus dem CI) und setzt den Claim „Gute digitale Dienste.“ darunter. `karte_klang` nennt für Titel und Abspann auf Wunsch einen Klang (Signet, Outro), 8 dB unter der Stimme, am ersten Bild der Karte; Leitfrage und Zusammenfassung bleiben still. Klang und Wortmarke werden direkt gelesen, nie kopiert, der Bericht nennt die Wortmarke mit Größe und Prüfsumme. Untertitel und Fortschritt gibt es auf den stillen Rahmenkarten nicht.

Vor dem Titel kann ein Intro stehen, ganz am Ende ein Outro: fertige Filme, für alle Serien dieselben (Einspieler). Die Zeile hat `intro` oder `outro` in der Spalte `karte` und nennt die Videodatei in `karte_film`, relativ zur Szenenliste; alle übrigen Spalten außer Kennung, Abschnitt und Dauer bleiben leer. Das Intro steht in der ersten Zeile, das Outro in der letzten. Vor einem Outro zeigt der Abspann still nur seine Zeilen, `karte_bild` und `karte_klang` bleiben leer. Der Film muss 1920 × 1080 bei 30 fps mit Tonspur haben, seine Länge kommt aus der Datei, nicht aus `dauer_geplant_s`. Der Ton liegt so laut wie die Stimme. Nach dem Intro bleibt der Titel still, `karte_klang` ist dort ein Fehler. Die Datei wird direkt gelesen, nie kopiert, der Bericht nennt sie unter `clips` mit Größe, Prüfsumme und Stelle im Film.

Mit `--profil <profil.json>` erscheint der Film im CI einer anderen Organisation: Farben, Schriften, Schatten und Ecken der Karten, Wortmarke und Claim kommen aus dieser Datei, die Pfade darin gelten ab ihrem Ordner. Die gezeichneten Szenen müssen mit demselben Stand des Profils gerechnet sein, sonst bricht der Lauf ab und nennt die Szene. Ohne `--profil` bleibt alles, wie es war.

Hintergrundmusik läuft auf Wunsch unter dem ganzen Film. Das Studio erzeugt keine Musik, es mischt eine fertige dazu. Der Weg hat drei Schritte: `erklaer <szenenliste.tsv> --zeitplan` schreibt den Zeitplan des Films, ein Werkzeug außerhalb des Studios setzt dafür eine Tondatei in der Länge des Films, `erklaer <szenenliste.tsv> --musik <datei>` mischt sie unter Stimme und Klänge. Neben der Tondatei liegt `<datei>.json` mit `fingerprint` (die Prüfsumme aus dem Zeitplan) und `voiceLufs` (die Lautheit der Stimme, zu der die Pegel der Musik passen). Haben sich seitdem Zeiten oder die Spalte `musik` der Szenenliste geändert, bricht der Lauf vor dem Rendern ab. Die Spalte `musik` trägt Anweisungen für das Werkzeug; das Studio gibt sie im Zeitplan unverändert weiter.

Leitfrage und Zusammenfassung können auch gesprochen werden. Dann nennt ihre Zeile zusätzlich eine `szenendatei`, die build-kamera des CI aus einer Szene ohne Bühne mit `karte` erzeugt. Sie bringt die Stimme, die Wortzeiten und das Bild, ab dem jede Bewegung beginnt: Jede Zeile steigt mit ihrem Stichwort, der Marker wächst nach seiner Zeile, das Blatt der Zusammenfassung öffnet sich mit dem Schnitt. Die Länge kommt aus der Szenendatei, nicht aus `dauer_geplant_s`. Art und Zeilen müssen in Szenenliste und Szenendatei gleich sein. Untertitel stehen wie in jeder Szene mit Stimme, im Bild und in der SRT-Datei; einen Fortschritt gibt es nicht. Titel und Abspann bleiben still.

Eine Szenendatei (`*.szene.json`) entsteht außerhalb des Studios aus einer Szenenbeschreibung mit Bühne, Figuren, Dingen und Kamera. Sie enthält je Bild ein vollständiges SVG (1920 × 1080, 30 fps) und die Klänge der Szene: Bild, Kennung, Tondatei relativ zur Szenendatei und Pegel relativ zur Stimme (`levelDb`, zum Beispiel −12). Das Studio liest die Tondateien beim Rendern direkt dort, wo sie liegen, und kopiert sie nicht. Fehlt eine, bricht der Lauf vor dem Rendern ab. Jeder Klang wird gemessen (Lautheit mit 1 s angehängter Stille) und so gemischt, wie er unter einer Stimme mit der Ziellautheit (`export.loudness.targetLufs`) läge. Solange der Film keine Stimme hat, wird die Lautheit nur gemessen, nicht eingestellt.

Hat eine gezeichnete Szene eine Stimme, nennt ihre Szenendatei die Stücke der Aufnahme (`voice`: Datei relativ zur Szenendatei, `fromSec`, `toSec` und das Bild, auf dem das Stück einsetzt) und die gesprochenen Wörter mit ihren Zeiten in der Szene (`words`: `text`, `startSec`, `endSec`). Die Aufnahme wird in der Mitte von Satzpausen geteilt, damit eine Pause für einen Klang länger werden kann; die Stücke dürfen sich nicht überlagern und nicht über das Ende der Szene reichen. Das Studio liest die Aufnahmen beim Rendern direkt dort, wo sie liegen, und bringt jede Aufnahme auf die Ziellautheit. Gemessen wird so, wie gemischt wird: Eine Mono-Datei liegt auf beiden Kanälen und ist dort 3 dB lauter als allein gemessen; das gilt jetzt auch für die Klänge. Die Untertitel einer solchen Szene kommen aus den Wortzeiten: Jeder Satz beginnt einen neuen, ein langer Satz wird höchstens zwei Zeilen lang und möglichst hinter einem Komma geteilt, ein Untertitel erscheint mit seinem ersten Wort und bleibt bis zum nächsten stehen, wenn die Pause bis dahin höchstens 1 s dauert, sonst bis 0,5 s nach seinem letzten Wort. Mit Stimme wird die Lautheit eingestellt wie beim Export einer Montage (Begrenzer vor der Lautheit, zwei Durchgänge, Nachmessen an der fertigen Datei), mit `--draft` nur gemessen. Der Bericht nennt jedes Stück mit Datei, Größe, Prüfsumme, Stelle und Anpassung.

Neben dem Video liegen unter `analysis/<name>/` die Angaben (`…props.json`) und der Bericht (`…bericht.json`) mit Szenen, Klängen (Datei, Größe, Prüfsumme, Stelle, Pegel) und gemessener Lautheit. Er hält auch den Stand fest, aus dem der Film entstanden ist: Prüfsummen von Szenenliste, Sprechertexten und Szenendateien, den Stand der CI-Bibliothek je Szene, die Commits der beteiligten Repositorys (mit dem Vermerk, ob etwas nicht eingetragen war) und die Fassungen von Remotion und FFmpeg. Stammen die Szenen aus verschiedenen Ständen der Bibliothek, steht das als Hinweis da.

Neben einem fertigen Film mit Ton (nicht neben einem Entwurf) liegen in `output/<name>/` außerdem seine Tonspuren getrennt und verlustfrei: `….stimme.flac`, `….klaenge.flac` und `….musik.flac`, je mit 48 kHz und 24 Bit und so lang wie der Film. Eine Spur ohne Inhalt entfällt. Damit lässt sich später eine Sprache oder die Musik ersetzen, ohne das Bild neu zu rendern. Die Spuren sind die Mischung vor der Lautheit; mussten sie leiser werden, damit nichts übersteuert, dann alle um denselben Betrag (`stems.gainDb` im Bericht).

Das Video wird wie jeder Export an der fertigen Datei geprüft (Format, Bildrate, Länge, Tonspur).

### Was der Import macht

Handyvideos haben meist eine variable Bildrate und eine Dreh-Markierung. Beides führt ohne Aufbereitung dazu, dass Bild, Ton und Untertitel auseinanderlaufen. Der Import erzeugt deshalb eine Arbeitskopie:

- konstante 30 Bilder pro Sekunde
- Drehung fest ins Bild gerechnet
- Bild und Ton beginnen exakt bei 0
- H.264 (CRF 16), AAC 48 kHz Stereo, ein Keyframe pro Sekunde

Danach prüft der Import die Arbeitskopie (Auflösung, Bildrate, Drehung, Tonspur) und bricht mit einer verständlichen Meldung ab, wenn etwas nicht stimmt. Ein halb fertiges Projekt bleibt nicht liegen.

### Gestaltung und Bildausschnitt

Zwei Dateien bestimmen, wie ein Video aussieht. Beide sind reine Textdateien und werden beim Start jedes Befehls geprüft. Unbekannte Felder und ungültige Werte führen zu einer Fehlermeldung mit der genauen Stelle, statt stillschweigend ignoriert zu werden.

**[config/design.json](config/design.json)** gilt für alle Videos: Schriften, Farben, Schutzränder, Aussehen von Untertiteln, Bauchbinde und Logo. Alle Pixelwerte beziehen sich auf 1080 × 1920.

| Bereich | Bedeutung |
|---|---|
| `fonts` | Schriftdateien aus `assets/fonts/` |
| `colors` | `text`, `accent` (hervorgehobenes Wort, Balken der Bauchbinde), `accentText`, `panel`, `panelText`, `outline` |
| `safeArea` | Ränder oben, unten, links, rechts, in denen Plattformen eigene Bedienelemente einblenden. Texte und Logo bleiben innerhalb |
| `captions` | Schrift, Größe, Zeilenlänge und Zeilenzahl, senkrechte Lage (`positionY`), Kontur, Schatten, Hervorhebung (`color`, `box`, `none`), Einblendung (`pop`, `fade`, `none`) |
| `lowerThird` | Schriftgrößen, Ecke, Einblendung (`slide`, `wipe`, `fade`, `none`), Dauer des Ein- und Ausblendens, Balkenbreite, Innenabstände |
| `textOverlay` | Aussehen frei gesetzter Texte: Schrift, Größe, senkrechte Lage, größte Breite, Fläche dahinter (`panel`, `accent`, `none`), Einblendung (`pop`, `fade`, `slide`, `none`). Fehlt der Bereich, gelten eingebaute Vorgaben |
| `logo` | Datei aus `assets/logos/` (oder `null`), Ecke, Breite, Deckkraft, Einblendung |
| `zoom` | Übergangszeit eines Zooms, wenn der Zoom selbst keine nennt |

**`projects/<projekt>/edit.json`** gilt für ein einzelnes Video. Fehlt die Datei, gelten die Vorgaben: volles Bild, Untertitel und Logo an, keine Bauchbinde. Zeiten sind Sekunden im Video.

```json
{
  "version": 1,
  "designOverrides": {},
  "framing": {
    "scale": 1, "focusX": 0.5, "focusY": 0.5,
    "zooms": [
      {"id": "zoom-1", "startSec": 24.2, "endSec": 26.9, "scale": 1.25, "focusX": 0.43, "focusY": 0.5}
    ]
  },
  "captions": {"enabled": true},
  "lowerThirds": [
    {"id": "name", "title": "Vorname Nachname", "subtitle": "Funktion · Organisation", "startSec": 2.2, "durationSec": 5}
  ],
  "textOverlays": [
    {"id": "text-1", "text": "Kurzer Text zum Gesagten", "startSec": 12.4, "durationSec": 3}
  ],
  "logo": {"enabled": true}
}
```

| Feld | Bedeutung |
|---|---|
| `framing.scale` | Vergrößerung des ganzen Videos. 1 = das Bild füllt das Format gerade aus, 1.2 = 20 Prozent näher. Werte unter 1 sind nicht erlaubt, weil sonst schwarze Ränder entstünden |
| `framing.focusX`, `focusY` | Punkt des Quellbildes, der in die Bildmitte rückt: 0 = links bzw. oben, 0.5 = Mitte, 1 = rechts bzw. unten. Am Bildrand wird automatisch begrenzt |
| `framing.zooms` | zeitlich begrenzte Zooms mit eigenem Ausschnitt. `easeSec` (optional) ist die Dauer des Hinein- und Herausfahrens, 0 = harter Wechsel |
| `captions.enabled` | Untertitel an oder aus |
| `lowerThirds` | Bauchbinden mit Titel, Untertitel, Beginn und Dauer |
| `textOverlays` | Texteinblendungen: freier Text (höchstens 120 Zeichen) mit Beginn und Dauer. Ältere Dateien ohne das Feld bleiben gültig |
| `logo.enabled` | Logo an oder aus |
| `designOverrides` | Abweichungen von `design.json` nur für dieses Video, im selben Aufbau, zum Beispiel `{"captions": {"positionY": 0.7}}` |

Am bequemsten stellt man das alles in der [Oberfläche](#oberfläche) unter „Gestaltung“ ein, mit der Vorschau daneben. Ohne Oberfläche: `edit.json` ändern, mit `still` ein paar Bilder ansehen oder mit `preview` durchsehen, dann mit `render --draft` einen Entwurf und erst zum Schluss das fertige Video rendern.

Alle Zeiten in `edit.json` meinen das ungeschnittene Video (die Arbeitskopie). Wird geschnitten, rechnet das Programm sie um. Liegt eine Bauchbinde, eine Texteinblendung oder ein Zoom ganz in einem entfernten Abschnitt, entfällt sie mit einem Hinweis in der Ausgabe.

### Schnittplan

Kürzungen entstehen in vier Schritten. Geschnitten wird dabei nichts: Der Plan ist eine Liste von Vorschlägen, die Arbeitskopie bleibt unverändert, und erst der Export wendet einen freigegebenen Plan an.

| Schritt | Befehl | Ergebnis |
|---|---|---|
| 1. Vorschlagen | `cut propose <projekt>`, auf Wunsch mit `--claude` | `projects/<projekt>/cutplan.json` und die lesbare Fassung `analysis/<projekt>/schnittplan.txt` |
| 2. Ansehen | `cut show <projekt>` und `render <projekt> --draft --cut-preview` | Liste aller Vorschläge und ein Entwurfsvideo, das die geplanten Schnitte zeigt |
| 3. Entscheiden | `cut remove`, `cut keep`, `cut set`, `cut add` | jeder Vorschlag steht auf „entfernt“ oder „behalten“ |
| 4. Freigeben | `cut approve <projekt>` | der Plan ist freigegeben, `render <projekt>` schneidet |

**Woher die Vorschläge kommen**

- **Lokale Regeln** laufen immer und ohne Internet. Sie kürzen Sprechpausen, aber nur dort, wo der Ton gemessen still ist (FFmpeg, Schwelle und Mindestlänge in `config/studio.json`). Lachen, Klatschen oder Handlung ohne Worte bleiben also stehen. Dazu erkennen sie Wiederholungen und erste Anläufe eines Satzes, abgebrochene Sätze und Füllwörter am Satzrand. Die gemessenen stillen Stellen stehen in `analysis/<projekt>/stille.json`.
- **Claude** kommt nur mit `--claude` dazu und beurteilt den Inhalt: unnötige Passagen, die stärksten Aussagen, den dramaturgischen Aufbau und Ideen für Texteinblendungen. Die Ideen für Einblendungen sind reine Vorschläge im Plan, eingeblendet wird davon nichts von selbst.

**Was dabei den Rechner verlässt:** nur mit `--claude`, und dann ausschließlich der Text der Sätze mit ihren Nummern. Kein Bild, kein Ton, keine Dateinamen. Der Aufruf nutzt die vorhandene Anmeldung von Claude Code, läuft in einem leeren Ordner und ohne Werkzeuge, ohne MCP-Server und ohne gespeicherte Sitzung. Passt die Antwort nicht ins verlangte Format, gibt es genau einen zweiten Versuch. Scheitert auch der, bleibt es bei den lokalen Regeln, und der Grund steht im Plan.

**Sicherungen**

- Claude nennt nur Satznummern. Die Zeiten berechnet das Programm und legt jeden Schnitt in die Pause vor und nach den Sätzen, mit Abstand zu den Wörtern, die stehen bleiben.
- Vorgeschlagen werden nur stille Pausen, ganze Sätze und Füllwörter am Satzrand. Nichts wird umgestellt oder umformuliert.
- `cut set` und `cut add` lehnen Grenzen ab, die mitten in einem Wort liegen.
- Jede Änderung am Plan nimmt eine erteilte Freigabe zurück. Freigegeben ist immer genau der Stand, der zuletzt geprüft wurde. Er wird zusätzlich als `analysis/<projekt>/schnittplan-freigabe-v001.json` und `.txt` abgelegt.
- Freigeben geht erst, wenn kein Vorschlag mehr offen ist.
- Wird neu transkribiert, passt der Plan nicht mehr zum Transkript. Ändern und Rendern mit Schnitten wird dann abgelehnt, `cut propose` legt den alten Plan als `schnittplan-veraltet-v001.*` beiseite und beginnt neu.
- Ein erneutes `cut propose` ohne geänderte Grundlage lässt Nummern, Entscheidungen und eigene Schnitte stehen.

**Was `render`, `still` und `preview` mit dem Plan machen**

| Angabe | Wirkung |
|---|---|
| keine | Der freigegebene Plan wird angewendet. Gibt es keinen Plan oder will er nichts entfernen, bleibt das Video ungeschnitten. Stehen im Plan offene oder zum Entfernen vorgemerkte Vorschläge, und er ist nicht freigegeben, bricht `render` ab (auch als Entwurf) und nennt die Möglichkeiten. `still` und `preview` zeigen dann das ungeschnittene Video mit einem Hinweis |
| `--cut-preview` | Zeigt alle Vorschläge, die nicht abgelehnt sind, auch ohne Freigabe. Beim Rendern nur als Entwurf (`render --draft --cut-preview`). Das Bild trägt durchgehend den Balken „SCHNITTVORSCHAU · nicht freigegeben“, nach jedem Schnitt steht kurz, welcher Vorschlag wie viele Sekunden entfernt hat. Die Datei heißt `<projekt>-schnittvorschau-v001.mp4` und liegt bei den Entwürfen, nie unter `output/` |
| `--uncut` | Rendert ohne Schnitte, auch wenn ein Plan freigegeben ist |

**Was beim Schneiden passiert**

- Schnitte liegen auf ganzen Bildern. Anfang und Ende eines Schnitts werden nach innen gerundet, es fällt also nie mehr weg als geplant.
- Untertitel, Bauchbinden und Zooms werden auf die neue Zeit umgerechnet. Die mitgelieferte Untertiteldatei (`.srt`) passt zum geschnittenen Video.
- Im fertigen Video wird der Ton an jeder Schnittstelle für wenige Millisekunden aus- und eingeblendet (`cutting.fadeMs`, Vorgabe 8 ms je Seite), damit es nicht knackt. Entwürfe haben diese Blende nicht.
- Der Exportbericht nennt unter `cuts`, welche Vorschläge angewendet wurden, wie viel entfernt wurde und wo die Schnittstellen im fertigen Video liegen.

Eigene Schnitte: `cut add <projekt> --start 3.4 --end 9.8 --reason "Leerlauf"` nimmt einen Bereich auf, den keine Regel vorschlägt. Sekunden dürfen mit Punkt oder Komma geschrieben werden, Vorschlagsnummern als `s04`, `S4` oder `4`.

### Montage aus mehreren Clips

Eine Montage setzt Ausschnitte aus mehreren Clips in freier Reihenfolge zu einem Video zusammen. Die Clips bleiben gewöhnliche Projekte: Jeder wird wie bisher importiert und transkribiert, die Montage liest nur deren Arbeitskopien und Transkripte. Derselbe Clip darf mehrfach vorkommen.

Gebaut sind alle vier Stufen: 7a (mehrere Clips), 7b (Ton), 7c (Bilder, Effekte, Zeitlupe, Standbild, Schlagzeilen-Untertitel) und 7d (Oberfläche). Eine Montage lässt sich im Browser zusammenstellen ([Montagen in der Oberfläche](#montagen-in-der-oberfläche)) oder über die Kommandozeile. In beiden Fällen ist die Schnittliste die Datei `montage.json`. Die Tabelle zeigt den Weg über die Kommandozeile, auf dem die Datei von Hand geschrieben wird. Bauchbinden, Texteinblendungen, Effekte, Schlagzeilen-Untertitel, den Bildausschnitt je Ausschnitt und ein neues Standbild gibt es nur auf diesem Weg.

| Schritt | Befehl | Ergebnis |
|---|---|---|
| 1. Anlegen | `montage new "<name>"` | `projects/<montage>/montage.json` mit leerer Schnittliste |
| 2. Zusammenstellen | `montage.json` im Editor bearbeiten | je Ausschnitt ein Eintrag unter `clips` |
| 3. Ton und Bilder dazulegen (wenn gewünscht) | `montage material <montage> "<datei>"`, dann die Tonspur oder das Bild in `montage.json` eintragen | Kopie der Datei unter `projects/<montage>/material/`, je Musik oder Geräusch ein Eintrag unter `audio`, je Bild einer unter `images` |
| 4. Ansehen | `montage show <montage>`, `preview <montage>`, `render <montage> --draft` | lesbare Schnittliste (auch als `analysis/<montage>/schnittliste.txt`), Vorschau im Remotion Studio, Entwurfsvideo |
| 5. Freigeben | `montage approve <montage>` | die Schnittliste ist freigegeben |
| 6. Exportieren | `render <montage>` | fertiges Video nach `output/<montage>/`, mit Untertiteldatei und Qualitätsprüfung |

So sieht eine Schnittliste aus:

```json
{
  "version": 1,
  "id": "mein-video",
  "name": "Mein Video",
  "createdAt": "2026-12-08T18:07:42.418Z",
  "clips": [
    {"id": "c01", "project": "bruecke-1", "startSec": 1.5, "endSec": 4.8, "note": "Einstieg", "gainDb": -4},
    {"id": "c02", "project": "bruecke-3", "startSec": 14.15, "endSec": 23.1, "note": "Erste Aussage",
     "framing": {"scale": 1.3, "focusX": 0.5, "focusY": 0.4}},
    {"id": "c03", "project": "bruecke-1", "startSec": 4.8, "endSec": 6.1, "speed": 0.5, "note": "Zeitlupe"},
    {"id": "c04", "project": "bruecke-1", "freezeAtSec": 6.2, "durationSec": 4, "note": "Standbild"}
  ],
  "lowerThirds": [
    {"id": "b1", "clip": "c02", "offsetSec": 0.5, "durationSec": 4, "title": "Name", "subtitle": "Funktion"}
  ],
  "textOverlays": [
    {"id": "t1", "clip": "c01", "offsetSec": 0, "durationSec": 2, "text": "Ein Satz im Bild"}
  ],
  "audio": [
    {"id": "m1", "clip": "c01", "offsetSec": 0, "file": "musik.mp3", "durationSec": 8, "gainDb": -14,
     "fadeInSec": 0.3, "fadeOutSec": 2.5, "note": "Ruhige Musik unter dem Einstieg"},
    {"id": "g1", "clip": "c02", "offsetSec": 0.4, "file": "hupe.mp3", "gainDb": -12}
  ],
  "effects": [
    {"id": "e1", "clip": "c01", "kind": "zoomfahrt", "toScale": 1.16},
    {"id": "e2", "clip": "c04", "kind": "schwarzweiss"},
    {"id": "e3", "clip": "c04", "kind": "blitz", "offsetSec": 0.5}
  ],
  "images": [
    {"id": "b1", "clip": "c04", "file": "grabstein.png", "width": 520, "centerX": 700, "centerY": 960,
     "motion": "fallen", "withZoom": true, "note": "fällt ins Standbild"}
  ],
  "captions": {"style": "schlagzeile", "maxWords": 3, "maxChars": 16, "colors": ["#FFE600", "#FFFFFF", "#00E5FF"],
               "keywords": [{"words": ["Lkw", "Stau"], "color": "#FF2D2D"}]},
  "approval": {"status": "offen", "approvedAt": null, "fingerprint": null, "basis": [], "material": []}
}
```

- **Zeiten eines Ausschnitts** (`startSec`, `endSec`) sind Sekunden in der Arbeitskopie des Clips, wie überall im Studio. Sie stehen im Transkript des Clips (`projects/<clip>/transcript.json`). Welche Clips es gibt, zeigt `list`.
- **Einblendungen hängen an einem Ausschnitt.** `offsetSec` zählt ab dessen Beginn im fertigen Video. Wird davor gekürzt oder umgestellt, wandern sie mit.
- **Der Bildausschnitt** lässt sich je Ausschnitt angeben (`framing`: Vergrößerung und der Punkt des Quellbildes, der in die Bildmitte rückt). Ohne Angabe gilt der Ausschnitt aus der `edit.json` der Montage.
- **Das Aussehen** kommt aus `config/design.json`. Abweichungen für diese eine Montage, Untertitel und Logo an oder aus stehen in `projects/<montage>/edit.json`, wie bei einem einzelnen Video. Bauchbinden, Texteinblendungen und Zooms aus dieser Datei gelten für eine Montage nicht, sie stehen in der Schnittliste.
- **Untertitel** entstehen aus den Transkripten der Clips. Ein Clip ohne Transkript läuft ohne Untertitel mit, das steht als Hinweis in der Ausgabe.

**Musik, Geräusche und Lautstärke des Originaltons**

- **Tonmaterial liegt als Kopie in der Montage.** `montage material <montage> "<datei>"` kopiert eine Tondatei nach `projects/<montage>/material/` und zeigt danach einen Eintrag zum Übernehmen in die Schnittliste. Die Quelle wird nur gelesen. Liegt im Materialordner schon eine andere Datei mit demselben Namen, wird nichts ersetzt: Dann mit `--name` unter einem anderen Namen ablegen. Die Schnittliste nennt nur den Dateinamen.
- **Eine Tonspur hängt an einem Ausschnitt** (`clip`, `offsetSec`), wie eine Einblendung. Sie darf über das Ende ihres Ausschnitts und über Schnitte hinweg laufen. Am Ende des Videos endet sie in jedem Fall.
- **`fromSec` und `durationSec`** wählen das Stück der Datei: ab welcher Stelle und wie lange. Ohne `durationSec` spielt die Spur bis zum Ende der Datei. Wiederholt wird nichts.
- **`gainDb`** ist die Lautstärke in dB: 0 lässt den Ton, wie er ist, −6 halbiert den Pegel, +6 verdoppelt ihn (erlaubt sind −60 bis +24). Musik unter Sprache lag in der Probe bei −14 bis −20 dB.
- **`fadeInSec` und `fadeOutSec`** blenden die Spur an ihrem Anfang ein und an ihrem Ende aus.
- **`gainDb` an einem Ausschnitt** stellt dessen Originalton lauter oder leiser. Musik und Geräusche, die zur selben Zeit laufen, bleiben davon unberührt.
- **Die lesbare Schnittliste** (`montage show`) zeigt jede Tonspur mit ihrer Stelle im fertigen Video, ihrer Länge, Lautstärke und ihren Blenden, dazu die Befunde: Eine fehlende oder unlesbare Datei und ein Beginn hinter dem Ende des Ausschnitts oder der Datei sind Fehler. Eine verlangte Länge über das Ende der Datei oder des Videos hinaus und Blenden, die zusammen länger sind als die Spur, sind Hinweise, gespielt wird dann das, was geht.
- **Die Vorschau spielt den Ton mit,** gemischt wird im Browser. Im Entwurf und im fertigen Video mischt FFmpeg auf den Abtastwert genau, siehe unten.

**Zeitlupe und Standbild**

- **`speed` an einem Ausschnitt** spielt ihn langsamer: 0,5 ist das halbe Tempo, das Stück dauert dann doppelt so lang. Erlaubt sind 0,25 bis 1, schneller als normal geht nicht. Der Originalton läuft verlangsamt mit und behält seine Tonhöhe. Wie laut, bestimmt `gainDb` am Ausschnitt. Untertitel und alles, was am Ausschnitt hängt, rechnen mit der gedehnten Zeit.
- **Ein Standbild** ist ein eigener Eintrag unter `clips`: `freezeAtSec` nennt die Stelle der Arbeitskopie, deren Bild `durationSec` lang stehen bleibt (höchstens 60 s). Ton hat es keinen, die Felder `startSec`, `endSec`, `speed` und `gainDb` kennt es nicht. Musik oder ein Geräusch darf an einem Standbild hängen.
- **Kennungen** (`id`) von Ausschnitten, Effekten und Bildern bestehen aus Buchstaben ohne Umlaute, Ziffern, Bindestrich und Unterstrich, höchstens 24 Zeichen.

**Effekte**

Effekte stehen unter `effects`, hängen an einem Ausschnitt (`clip`, `offsetSec` ab dessen Beginn, ohne Angabe 0) und enden spätestens mit ihm. Die Liste ist fest:

| `kind` | Was es macht | Felder und Vorgaben |
|---|---|---|
| `zoomfahrt` | fährt gleichmäßig heran oder weg und bleibt am Ende stehen | `toScale` (Pflicht), `fromScale` 1, `durationSec` bis zum Ende des Ausschnitts, `ease` `linear` oder `beschleunigt`, `originX` und `originY` 0,5 (der Punkt im Bild, der an seiner Stelle bleibt) |
| `zoom-schlag` | springt näher und fällt zurück | `strength` 0,14, `durationSec` 0,4, `originX`, `originY` |
| `blitz` | kurzer weißer Blitz über dem ganzen Bild | `durationSec` 0,07 (höchstens 0,5), `opacity` 0,85 |
| `farbversatz` | Rot und Blau rücken auseinander | `shiftPx` 12 (höchstens 40), `durationSec` 0,16 |
| `schwarzweiss` | nimmt die Farbe heraus | `durationSec` bis zum Ende des Ausschnitts |
| `farbkraft` | Sättigung, Kontrast und Helligkeit als Faktor | `saturation`, `contrast`, `brightness`, jeweils 1 = unverändert, `durationSec` bis zum Ende des Ausschnitts |
| `vignette` | dunkelt zum Rand hin ab wie ein Objektiv | `strength` 0,5: der Anteil des Lichts, der in den Ecken fehlt (1 = schwarz). Der FFmpeg-Filter `vignette` entspricht in seiner Vorgabe der Stärke 0,57, `vignette=PI/3.5` der Stärke 0,85 |

- **Mehrere Effekte wirken zusammen.** Zoomfahrt und Zoom-Schlag multiplizieren sich, Farbkraft auch. Die Vignette bleibt am Rahmen, auch wenn das Bild vergrößert ist. Untertitel, Bauchbinden, Texteinblendungen und das Logo liegen über den Effekten und bleiben, wie sie sind.
- **Effekte liegen auf ganzen Bildern.** Beginn und Ende werden auf das nächste Bild gerundet, wie bei Schnitten: Ein Blitz von 0,07 s steht bei 30 Bildern pro Sekunde auf zwei Bildern. Die lesbare Schnittliste nennt die Dauer, die gespielt wird.
- **Was es nicht gibt:** Wackeln, Zoom-Pulsieren zu jedem Untertitel, farbiges Blitzen, Überblendungen und Wischer zwischen Clips. Zwischen zwei Ausschnitten gibt es den harten Schnitt und den Blitz.

**Bilder über dem Video**

- **Bilder liegen wie Tonmaterial als Kopie in der Montage.** `montage material <montage> "<datei>"` nimmt PNG, WebP und JPEG an (Transparenz bleibt erhalten) und zeigt danach einen Eintrag zum Übernehmen unter `images`.
- **`width`** ist die Breite im fertigen Bild (1080 × 1920), die Höhe folgt aus der Datei. **`centerX` und `centerY`** sind die Bildmitte am Ende der Bewegung, ohne Angabe die Mitte des Videos. Die Lage darf außerhalb des Rahmens liegen.
- **`motion`**: `keine`, `erscheinen` (springt auf), `fallen` (von oben), `von-links`, `von-rechts` (fährt von der Seite herein). `motionSec` ist die Dauer der Bewegung, ohne Angabe 0,3 s beim Erscheinen, 0,5 s beim Fallen und 0,75 s beim Hereinfahren.
- **`borderPx`** legt einen weißen Rand um das Bild, **`durationSec`** begrenzt, wie lange es steht. Ohne Angabe bleibt es bis zum Ende seines Ausschnitts.
- **`withZoom`** macht das Bild zum Teil des Videobildes: Es macht Zoomfahrt und Zoom-Schlag seines Ausschnitts mit. Ohne das Feld liegt es fest über dem gezoomten Video. Farbversatz und Blitz treffen in beiden Fällen Video und Bilder zusammen, Schwarzweiß, Farbkraft und Vignette nur das Video.

**Untertitel im Schlagzeilen-Stil**

- **`captions` mit `"style": "schlagzeile"`** macht aus dem Gesprochenen kurze Blöcke in einer Zeile: höchstens `maxWords` Wörter (Vorgabe 3) und `maxChars` Zeichen (Vorgabe 16). Nach einem Satzzeichen, an jedem Satzende und nach einer langen Sprechpause beginnt ein neuer Block. Ohne `captions` bleiben die Untertitel, wie sie in der Gestaltung eingestellt sind.
- **Farben:** Die Blöcke eines Ausschnitts bekommen die Farben aus `colors` der Reihe nach. `clipColors` gibt einzelnen Ausschnitten eine eigene Folge. Enthält ein Block ein Stichwort aus `keywords`, bekommt der ganze Block dessen Farbe (Groß- und Kleinschreibung zählt nicht, mit `clips` nur in den genannten Ausschnitten, die erste passende Regel gilt).
- **Schrift, Größe, Lage und Kontur** kommen weiter aus der Gestaltung, für diese eine Montage also aus `designOverrides` in `projects/<montage>/edit.json`, zum Beispiel `{"captions": {"fontWeight": 900, "fontSize": 102, "uppercase": true, "positionY": 0.66, "outlineWidth": 12}}`. Benutzt wird die vorhandene Schrift Inter in ihrem fettesten Schnitt, installiert wird nichts.
- **Ein Block, der nicht in die Zeile passt, wird kleiner** statt über den Rand zu laufen. Das Studio schätzt die Breite aus den Buchstaben, nicht aus ihrer Zahl. Die Schätzung ist an Inter gemessen. Bei einer anderen Schrift ist sie nur ein Anhalt: Läuft dort ein Block über oder bleibt er unnötig klein, hilft eine andere Schriftgröße oder ein anderes `maxChars`.
- **Ein Block endet mit seinem Ausschnitt.** Er bleibt nicht über einen Schnitt hinweg stehen.

**Sicherungen**

- **Eine Grenze mitten in einem Wort ist ein Fehler.** Das Studio vergleicht Anfang und Ende jedes Ausschnitts mit dem Transkript des Clips. Grenzen liegen auf ganzen Bildern, erlaubt ist deshalb ein halbes Bild Spielraum. Mit einem Fehler gibt es keine Freigabe und kein fertiges Video. Ein gekennzeichneter Entwurf zum Anhören der Stelle geht trotzdem.
- **Eine Grenze mitten in einem Satz ist ein Hinweis.** Die lesbare Schnittliste zeigt zu jedem Ausschnitt den gesprochenen Text. Ob die Aussage so stehen kann, entscheidest du mit der Freigabe.
- **Ohne Freigabe entsteht kein fertiges Video.** Entwurf, Kontrollbild und Vorschau zeigen den jetzigen Stand und tragen im Bild den Balken „ENTWURF · Schnittliste nicht freigegeben“ und die Nummer des Ausschnitts.
- **Die Freigabe gilt für genau einen Stand.** Jede Änderung an Ausschnitten, Einblendungen, Tonspuren, Effekten, Bildern, am Stil der Untertitel oder an der Lautstärke eines Originaltons nimmt sie zurück, ebenso ein neu importierter oder neu transkribierter Clip und eine ausgetauschte oder entfernte Ton- oder Bilddatei (die Freigabe merkt sich Größe und Prüfsumme jeder benutzten Datei). Jeder freigegebene Stand wird als `analysis/<montage>/schnittliste-freigabe-v001.json` und `.txt` abgelegt.
- **Die Arbeitskopien der Clips und das Material (Ton und Bilder) werden nur gelesen.** Die Komposition spielt die Ausschnitte nacheinander ab, geschnitten wird nichts.
- **Fehlt eine Tondatei, gibt es keine Freigabe und kein fertiges Video.** Ein gekennzeichneter Entwurf entsteht ohne diese Spur und nennt den Fehler in der Ausgabe. Dasselbe gilt für eine Bilddatei.
- **Mehr als drei Blitze in einer Sekunde sind ein Fehler.** Jeder Blitz, der der vierte innerhalb einer Sekunde wäre, verhindert Freigabe und fertiges Video.
- **Ein Effekt oder Bild, das erst nach dem Ende seines Ausschnitts beginnt, ist ein Fehler.** Soll es länger dauern als der Ausschnitt, endet es mit ihm, das ist ein Hinweis.

**Was der Export einer Montage anders macht**

- An jeder Schnittstelle zwischen zwei Ausschnitten wird der Ton im fertigen Video für wenige Millisekunden aus- und eingeblendet (`cutting.fadeMs`), wie bei einem Schnitt im einzelnen Video. Die Blende gilt nur dem Originalton: Musik, die über einen Schnitt läuft, wird nicht unterbrochen.
- **Musik und Geräusche mischt FFmpeg, nicht Remotion.** Remotion rendert Bild und Originalton wie bei einer Montage ohne Ton. Danach stellt FFmpeg die Lautstärke des Originaltons je Ausschnitt ein und mischt die Tonspuren auf den Abtastwert genau dazu. Erst über das Ergebnis läuft die Lautheit (Ziel und Spitzenpegel aus `export.loudness`). Eine Montage ohne Tonspuren und ohne geänderte Lautstärke entsteht genau auf dem Weg von vorher.
- **Die Lautheit macht alle Stellen der Mischung um denselben Betrag lauter oder leiser.** So bleibt das Verhältnis von Musik, Geräuschen und Sprache, wie du es eingestellt hast. Damit das geht, hält vorher ein Begrenzer die Spitzen, die nach dem Anpassen über dem zulässigen Spitzenpegel lägen. Alles darunter bleibt unberührt. Die Ausgabe von `render` nennt, um wie viel er die höchste Spitze zurückgenommen hat (am Nachbau des Brückenvideos 1,4 dB), der Exportbericht steht unter `loudness.peakHold`. Ohne diese Stufe passt FFmpeg eine Mischung mit hohen Spitzen gleitend an: Leise Stellen werden lauter, laute leiser.
- **Der Entwurf wird nicht auf die Ziel-Lautheit gebracht.** Damit laute Stellen der Mischung trotzdem nicht verzerren, hält ein Begrenzer Spitzen an der Vollaussteuerung. Wie laut das fertige Video wird, zeigt erst der Export.
- Der Exportbericht nennt unter `montage` die Ausschnitte mit ihren Bildnummern, die Schnittstellen im fertigen Video und den Fingerabdruck der freigegebenen Schnittliste, mit Tongestaltung außerdem unter `montage.sound` die Lautstärke je Ausschnitt und jede Tonspur mit Datei, Beginn, Länge, Lautstärke und Blenden.
- Mit Effekten, Bildern oder Schlagzeilen-Untertiteln nennt der Exportbericht außerdem unter `montage.effects` und `montage.images`, wo jeder Effekt und jedes Bild im fertigen Video liegt und wie lange, unter `montage.captions` den Stil der Untertitel und am Ausschnitt Zeitlupe (`speed`) und Standbild (`still`).
- Die Qualitätsprüfung vergleicht jeden Ausschnitt mit der Arbeitskopie seines eigenen Clips und mit seinem eigenen Bildausschnitt, in der Zeitlupe und im Standbild mit dem Bild, das dort wirklich steht. Die Untertiteldatei passt zur Reihenfolge der Ausschnitte.
- **Wo ein Effekt das Bild verändert, vergleicht die Qualitätsprüfung nicht mit dem Quellvideo,** denn dort sieht das Video mit Absicht anders aus. Der Prüfpunkt „Bildausschnitt“ nennt, auf wie viel des Videos Effekte liegen. Unter einem Bild der Schnittliste wird die Fläche ausgespart, ein Standbild der Schnittliste gilt nicht als eingefrorenes Bild. Liegen auf dem ganzen Video Effekte (schon eine Zoomfahrt über jeden Ausschnitt reicht), sind „Bildausschnitt“ und „Einblendungen“ übersprungen: Dateiformat, Ton, Schwarzbild und Gleichlauf der Untertitel werden weiter geprüft, ob das Bild stimmt, zeigt dann nur das Ansehen.

### Was der Export macht

1. Remotion rendert Bild und Ton aus Arbeitskopie, Transkript, `design.json`, `edit.json` und dem freigegebenen Schnittplan. Die Arbeitskopie wird dabei nur gelesen: Bei einem Schnitt spielt die Komposition die behaltenen Abschnitte nacheinander ab.
2. Gibt es Schnitte, blendet FFmpeg den Ton an jeder Schnittstelle kurz aus und ein. Alles außerhalb dieser wenigen Millisekunden bleibt unverändert.
3. FFmpeg misst die Lautheit und bringt den Ton in zwei Durchgängen auf −14 LUFS mit höchstens −1 dBTP Spitzenpegel (EBU R 128). Das Bild wird dabei unverändert übernommen, der Ton als AAC kodiert.
4. Lautheit und Spitzenpegel werden an der fertigen Datei nachgemessen. Die AAC-Kodierung kann Spitzen um wenige Zehntel dB anheben. Liegt die Spitze danach über der Grenze, wird nur der Ton mit etwas mehr Abstand neu kodiert, höchstens dreimal. Das Bild wird jedes Mal nur kopiert.
5. Die fertige Datei wird mit ffprobe nachgemessen: Container, Codec, Bildgröße, Pixelformat, exakt gleich lange Bilder, Länge (bei Schnitten die gekürzte Länge), Tonformat. Abweichungen stehen in der Ausgabe als `ABWEICHUNG` und im Bericht, der Befehl endet dann mit Fehlercode 1.
6. Jeder Export bekommt eine neue Nummer. Vorhandene Dateien werden nie überschrieben.
7. Beim fertigen Video folgt die [Qualitätsprüfung](#qualitätsprüfung). Entwürfe und Schnittvorschauen durchlaufen nur die Formatprüfung aus Schritt 5.

Zur Lautheit: Liegen die Spitzen des Originaltons so hoch, dass gleichmäßiges Anheben die Grenze von −1 dBTP überschreiten würde, regelt FFmpeg von selbst dynamisch und begrenzt die Spitzen. Die Ausgabe nennt, welche Art angewendet wurde, und die an der fertigen Datei gemessenen Werte. Das gilt für einzelne Videos. Die Mischung einer Montage mit Musik und Geräuschen wird immer gleichmäßig angepasst, siehe [Montage aus mehreren Clips](#montage-aus-mehreren-clips).

### Qualitätsprüfung

Nach jedem Export eines fertigen Videos misst das Studio an der fertigen Datei nach, ob sie das ist, was geplant war. Das Ergebnis steht in der Ausgabe des Befehls, in der Oberfläche beim Video und als Bericht in `analysis/<projekt>/<projekt>-v001.qc.json`. Die Prüfung liest nur: Video, Arbeitskopie und Exportbericht bleiben unverändert.

| Prüfung | Was gemessen wird | Fehler, wenn |
|---|---|---|
| Dateiformat | ffprobe an der fertigen Datei: MP4, H.264, yuv420p, 1080 × 1920, exakt gleich lange Bilder, Länge auf ein Bild genau (bei Schnitten die gekürzte Länge), AAC mit 48 kHz | etwas davon abweicht |
| Ton | Lautheit und Spitzenpegel der fertigen Datei nach EBU R 128 | die Tonspur fehlt oder stumm ist oder die Spitze über der Grenze liegt (Messtoleranz 0,05 dB). Hinweis, wenn die Lautheit mehr als 1 LU vom Ziel abweicht |
| Schwarzbild und Standbild | schwarze Abschnitte ab 0,5 s, eingefrorene ab 1,5 s | ein solcher Abschnitt im Quellvideo an derselben Stelle nicht genauso vorkommt |
| Untertitel | Das fertige Video wird mit dem kleinen Modell `base` noch einmal transkribiert. Die Wortanfänge werden mit den eingeblendeten Untertiteln verglichen, für das ganze Video und für jeden Abschnitt zwischen zwei Schnitten | die Untertitel mehr als 0,25 s vor oder nach der Sprache erscheinen. Hinweis, wenn weniger als 30 % der Wörter wiedererkannt werden |
| Bildausschnitt | Kontrollbilder werden mit dem Bild verglichen, das Quellvideo und Bildausschnitt erwarten lassen: 8 gleichmäßig verteilte und die Bilder der Einblendungen. Dazu der Anteil des abgeschnittenen Quellbildes | ein Rand schwarz ist, obwohl das Quellvideo dort ein Bild hat, oder das Bild außerhalb der Einblendungen vom Quellvideo abweicht |
| Einblendungen | An jedem geplanten Zeitpunkt wird die Fläche der Einblendung mit dem Quellbild verglichen: Untertitel als Stichprobe (höchstens 12), jede Bauchbinde, jede Texteinblendung, das Logo | eine geplante Einblendung nicht im Bild steht. Beim Logo nur Hinweis, ein sehr blasses Logo lässt sich nicht immer nachweisen |
| Ablauf des Exports | Prüfergebnis und Hinweise aus dem Exportbericht | die Prüfung beim Export fehlgeschlagen ist. Hinweis bei Meldungen wie wiederholten Netzwerkfehlern |

- Das Gesamtergebnis ist „in Ordnung“, „Hinweis“ oder „Fehler“. Bei einem Fehler endet `render` und `qc` mit Fehlercode 1, die Oberfläche zeigt ihn am Schritt „Export“ und beim Video. Die Datei bleibt trotzdem liegen: Die Prüfung meldet, sie löscht nichts.
- Lässt sich ein Prüfpunkt nicht ausführen, zählt er als Fehler, die übrigen laufen weiter. Ungeprüft ist nicht bestanden.
- `studio qc <projekt>` und „Erneut prüfen“ in der Oberfläche wiederholen die Prüfung an einem vorhandenen Video und ersetzen dessen Prüfbericht. Das geht auch für Videos, die vor der Qualitätsprüfung entstanden sind („Jetzt prüfen“).
- Für den Vergleich der Untertitel lädt die Prüfung nichts aus dem Netz nach. Fehlt das Prüfmodell, wird nur dieser eine Punkt übersprungen. `scripts\setup.ps1` lädt es herunter (ca. 140 MB), `check-env` zeigt, ob es da ist.
- Die Prüfung misst Zahlen. Ob der Ton angenehm klingt und ein Schnitt natürlich wirkt, lässt sich nur durch Ansehen und Anhören beurteilen.

### Dateiprüfung

Ein Zusammenschnitt, der mehr braucht, als die [Montage](#montage-aus-mehreren-clips) kann (Überblendungen, Video im Video, mehrere Bildspuren, frei gezeichnete Bewegungen), entsteht weiterhin außerhalb des Studios, zum Beispiel mit einem FFmpeg-Skript. Auch so ein Video lässt sich an denselben Vorgaben messen:

```powershell
.\studio.cmd qc --file "output\brueckenvideo\brueckenvideo-v001.mp4"
```

- **Geprüft werden** das Dateiformat (wie oben, ohne erwartete Länge), Lautheit und Spitzenpegel gegen `export.loudness` aus `config/studio.json` und schwarze oder eingefrorene Abschnitte.
- **Ein schwarzer oder eingefrorener Abschnitt ist hier ein Hinweis, kein Fehler.** Ohne Quellvideo steht nicht fest, ob ein Standbild gewollt ist.
- **Untertitel, Bildausschnitt, Einblendungen und Ablauf stehen als übersprungen im Bericht.** Dafür müsste feststehen, was das Video zeigen soll, und das weiß das Studio nur bei eigenen Exporten.
- Der Bericht heißt `<name>.dateipruefung.json`. Zu einem Video aus `output/<name>/` liegt er unter `analysis/<name>/`, zu jeder anderen Datei unter `analysis/dateipruefung/`. Ein erneuter Lauf ersetzt ihn. Neben die geprüfte Datei wird nichts geschrieben.
- Bei einem Fehler endet der Befehl mit Fehlercode 1. Am Brückenvideo (37,2 s) dauert die Prüfung gut 2 Sekunden.

### Dateien eines Projekts

```
projects/<projekt>/
  project.json          Quelle mit Prüfsumme, technische Daten, Warnungen, Status der Schritte
  edit.json             Bildausschnitt, Zooms, Bauchbinden, Texteinblendungen, Untertitel und Logo an/aus (optional)
  cutplan.json          Schnittplan: Vorschläge mit Zeiten, Grund, Herkunft und Entscheidung, Claude-Analyse, Freigabe (optional)
  media/working.mp4     Arbeitskopie
  media/audio_16k.wav   Tonspur für die Transkription (16 kHz, mono)
  transcript.json       das wirksame Transkript: Wörter mit Zeitstempeln, Sätze, Erkennungssicherheit, Laufzeiten,
                        einschließlich der Textkorrekturen
  transcript.roh.json   Ergebnis der Spracherkennung ohne Korrekturen, entsteht mit der ersten Korrektur
  transcript.korrekturen.json   nur die Textkorrekturen
  transcript.srt        Untertitel zum ungeschnittenen Video (höchstens 2 Zeilen mit je 42 Zeichen)
  renders/              Entwürfe (<projekt>-entwurf-v001.mp4), Schnittvorschauen (<projekt>-schnittvorschau-v001.mp4),
                        Kontrollbilder (<projekt>-bild-4.00s-v001.png)
                        und vorschau-props.json (Arbeitsdatei der Vorschau, wird bei jedem Start neu geschrieben)
output/<projekt>/
  <projekt>-v001.mp4    fertiges Video, fortlaufend nummeriert
  <projekt>-v001.srt    Untertiteldatei zum Hochladen, mit derselben Nummer und passend zum Schnitt
analysis/<projekt>/
  probe.json                    Rohausgabe von ffprobe zur Quelldatei
  stille.json                   gemessene stille Stellen im Ton, Grundlage der Pausenvorschläge
  schnittplan.txt               der aktuelle Schnittplan zum Lesen, wird bei jeder Änderung neu geschrieben
  schnittplan-freigabe-v001.*   der Stand jeder Freigabe als JSON und Text, fortlaufend nummeriert
  schnittplan-veraltet-v001.*   beiseitegelegter Plan zu einem älteren Transkript
  textkorrekturen-veraltet-v001.json   beiseitegelegte Textkorrekturen zu einem älteren Transkript
  <projekt>-v001.export.json    Bericht zum Export: Einstellungen, Dauer der Schritte, Lautheit vorher, nachher und
                                an der fertigen Datei, angewendete Schnitte, Prüfergebnis, Hinweise
  <projekt>-v001.props.json     genau die Angaben, mit denen gerendert wurde
  <projekt>-v001.qc.json        Bericht der Qualitätsprüfung: Gesamtergebnis, je Prüfpunkt Befund und Messwerte.
                                Wird beim erneuten Prüfen ersetzt
projects/<montage>/
  montage.json          Schnittliste einer Montage: Ausschnitte, Einblendungen, Tonspuren, Freigabe. Ein Ordner mit dieser Datei
                        ist eine Montage, er hat kein project.json und keine eigene Arbeitskopie
  material/             Musik, Geräusche und Bilder als Kopie (mp3, wav, m4a, flac, ogg, png, webp, jpg, jpeg), abgelegt mit
                        montage material oder in der Oberfläche hochgeladen. Eine vorhandene Datei wird nie ersetzt
  edit.json             Abweichungen von der Gestaltung, Untertitel und Logo an/aus, Bildausschnitt für alle Ausschnitte (optional)
  renders/              Entwürfe, Kontrollbilder und vorschau-props.json, benannt wie bei einem Projekt
output/<montage>/
  <montage>-v001.mp4    fertiges Video, dazu <montage>-v001.srt
analysis/<montage>/
  schnittliste.txt               die aktuelle Schnittliste zum Lesen, wird bei jedem Ansehen neu geschrieben
  schnittliste-freigabe-v001.*   der Stand jeder Freigabe als JSON und Text, fortlaufend nummeriert
  schnittliste-vor-aenderung-v001.json   montage.json, wie sie war, bevor die Oberfläche einen Stand ersetzt hat,
                                 den sie nicht selbst geschrieben hat, fortlaufend nummeriert
  <montage>-v001.export.json, .props.json, .qc.json   wie bei einem Projekt, im Exportbericht steht der Block montage,
                                 mit Tongestaltung darin der Block sound
analysis/bibliothek/
  ordner.json           wo die Erklärfilme liegen, falls von Hand eingetragen
  anmerkungen.json      Anmerkungen und Abnahmen zu den Szenen
  bilder/<folge>/       ein Bild je Szene, dazu stand.json: zu welchem Stand der Szene es gehört
  verlauf/<folge>.json  die letzten 100 Änderungen einer Folge mit dem Text davor, für „Rückgängig“
  regeln/<folge>.json   Ergebnis der Regelprüfung je Szene und Stand
  vorschau/             die letzten 20 gezeichneten Bilder des Editors
analysis/gestaltung/
  design-v001.json      Stand von config/design.json vor jedem „Als Vorgabe für alle Videos speichern“
input/
  <name>.mp4            Kopien der Videos, die über den Browser hochgeladen wurden
```

## Einstellungen

Zentrale Datei: [config/studio.json](config/studio.json).

| Bereich | Bedeutung |
|---|---|
| `tools` | Pfade zu `ffmpeg` und `ffprobe` |
| `normalize` | Bildrate, Qualität (CRF), Geschwindigkeit, Ton-Bitrate und Keyframe-Abstand der Arbeitskopie |
| `whisper` | Modell, Sprache, Rechenart, Anzahl CPU-Threads, Pausenerkennung, `initialPrompt` und `hotwords` für Eigennamen |
| `export` | Qualität (`crf`, kleiner = besser), Geschwindigkeit (`preset`), Ton-Bitrate, Anzahl paralleler Browser-Tabs (`concurrency`, `null` = automatisch, höchstens die Zahl der CPU-Threads), womit der Render-Browser das Bild zusammensetzt (`gl`: `"angle"` = Grafikkarte, `null` = Chrome entscheidet und rechnet in Software), Ziel der Lautheit (`loudness`) und die Einstellungen für Entwürfe (`draft`). `concurrency` und `gl` sind auf diesen Rechner abgestimmt, siehe [Messwerte](#messwerte-auf-diesem-rechner) |
| `qc` | Qualitätsprüfung nach dem Export: an oder aus (`enabled`), erlaubte Abweichung der Lautheit in LU (`loudnessToleranceLu`), Zahl der gleichmäßig verteilten Kontrollbilder (`controlFrames`), wie viele Untertitel im Bild geprüft werden (`maxCaptionPages`) und der Gleichlauf der Untertitel (`sync`: an oder aus, Prüfmodell, erlaubter Abstand in Sekunden) |
| `cutting` | Schnittplan: ab welchem Pegel und welcher Länge Ton als still gilt (`silenceThresholdDb`, `silenceMinSec`), wie viel Pause nach einer Kürzung stehen bleibt (`keepPauseSec`), ab welcher Länge sich ein Schnitt lohnt (`minCutSec`), Länge der Tonblende je Seite (`fadeMs`, 0 = keine) und der Aufruf von Claude Code (`claude.command`, `claude.model`, `claude.timeoutSec`) |

Das Aussehen der Videos steht getrennt davon in [config/design.json](config/design.json), siehe [Gestaltung und Bildausschnitt](#gestaltung-und-bildausschnitt).

### Eigenes Logo und eigene Schrift

- Logo: Datei (SVG oder PNG mit transparentem Hintergrund) nach `assets/logos/` legen und den Dateinamen in `design.json` unter `logo.file` eintragen. Mitgeliefert ist nur ein neutraler Platzhalter.
- Schrift: Datei (WOFF2, TTF oder OTF) nach `assets/fonts/` legen und in `design.json` unter `fonts` eintragen, dann den Familiennamen bei `captions.fontFamily` oder `lowerThird.fontFamily` verwenden. Mitgeliefert ist Inter (SIL Open Font License, siehe `assets/fonts/Inter-LICENSE.txt`).
- Fehlt eine eingetragene Datei, bricht der Export vor dem Rendern mit einer Meldung ab, die die fehlende Datei nennt.

## Tests

```powershell
npm test
```

```powershell
npm run test:py
```

```powershell
npm run test:render
```

```powershell
npm run typecheck
```

| Befehl | Inhalt | Dauer |
|---|---|---|
| `npm test` | 1239 Unit- und Integrationstests: FFmpeg-Aufrufe, Import mit einem künstlich gedrehten Testclip in Pfaden mit Leerzeichen und Umlauten, echte Transkription mit dem kleinen Modell `base`, Umgebungsprüfung, Gestaltungs- und Projektdaten, Untertitel-Seiten, Bildausschnitt und Zoom, Lautheit, Exportprüfung, Nummerierung der Ausgaben. Zum Schnitt: Schnittplan und Freigabe, lokale Regeln (nie mitten im Wort), Stille-Messung, Zeitumrechnung, Prüfung der Claude-Antwort mit einer Attrappe statt des echten Dienstes, alle `cut`-Befehle, Tonblenden auf das Sample genau, gleiche Untertiteldatei aus Python und TypeScript. Zur Oberfläche: der Server mit allen Routen an einem echten Testprojekt (Import, Analyse, Entscheiden, Freigeben, Rendern mit Attrappe, Hochladen, Schutz vor fremden Anfragen), Textkorrekturen, Texteinblendungen und die Rechenlogik der Oberfläche (Ablauf und nächster Schritt, Adresse, Vorschau-Ansichten, Bearbeiten von Gestaltung und Transkript). Der Server mit der echten Oberfläche: Er wartet nur auf `127.0.0.1` auf Verbindungen und beendet sich auch, solange eine Seite verbunden ist. Zur Qualitätsprüfung: die Urteile aller Prüfpunkte als reine Funktionen, Bildvergleich gegen das Quellbild, Lage der Einblendungen, Schwarz- und Standbild an künstlichen Clips, Wortvergleich für den Gleichlauf der Untertitel, ein echter Lauf mit dem Prüfmodell ohne Netz, ein ganzer Prüflauf an einem künstlichen Export, die Korrektur des Spitzenpegels. Zur Dateiprüfung: wohin der Bericht gehört, und ganze Läufe an künstlichen Clips (falsche Größe, zu leise, Spitze über der Grenze, schwarzer Abschnitt, ohne Ton, außerhalb der Projektwurzel). Zur Montage: Format und Freigabe der Schnittliste, Fingerabdruck, Prüfung der Wortgrenzen auf ein halbes Bild genau, Zeitleiste über mehrere Clips, Untertitel in der Reihenfolge der Ausschnitte, lesbare Schnittliste, der Dienst an künstlichen Clips (anlegen, laden, prüfen, freigeben, archivieren, Änderung von Hand und neues Transkript nehmen die Freigabe zurück) und alle `montage`-Befehle. Zum Ton der Montage: Format der Tonspuren, ihre Lage und Länge im fertigen Video, Befunde zu fehlendem oder unlesbarem Material, Lautstärke über die Zeit für die Vorschau, der FFmpeg-Aufruf zum Mischen und das Mischen selbst an Dateien mit festen Werten (Einsatz auf den Abtastwert genau, Stück der Datei, Blenden, Lautstärke je Ausschnitt, Mono in voller Lautstärke, kein Abschneiden, Begrenzer im Entwurf), Tonmaterial ablegen ohne zu ersetzen, Freigabe mit dem Stand des Materials. Zu Bild und Effekten der Montage: Format von Zeitlupe, Standbild, Effekten, Bildern und Schlagzeilen-Untertiteln, die gedehnte Zeitleiste und welches Bild der Arbeitskopie wo steht, Lage von Effekten und Bildern im Ausschnitt (Effekte auf ganzen Bildern), das Aussehen eines Ausschnitts zu jedem Zeitpunkt (Zoom, Farbe, Vignette, Farbversatz, Blitz), der Verlauf der Vignette, höchstens drei Blitze pro Sekunde, Blöcke, Farben und Breite der Schlagzeilen, Bilder im Materialordner, lesbare Schnittliste, und in der Qualitätsprüfung der Vergleich bei Zeitlupe und Standbild, ausgesparte Flächen unter Bildern und Stellen mit Effekt. Zur Lautheit der Mischung: die Regel, nach der FFmpeg gleichmäßig oder gleitend anpasst, Einstellung und Nachregeln des Begrenzers, und mit echtem FFmpeg an Rauschen: alle Abschnitte ändern sich um denselben Betrag, Ziellautheit und Spitzenpegel stimmen, ein zweiter Messlauf, wenn der Begrenzer Lautheit nimmt, nichts zu tun bei niedrigen Spitzen und bei zu großer Lautheitsspanne, unveränderte Mischung. Zum Netzwerkfehler beim Rendern: woran der gescheiterte Abruf des Videos erkannt wird, Wiederholung mit Hinweis, Meldung nach dem letzten Versuch. Zur Oberfläche der Montage: die Schnittstelle des Servers an zwei künstlichen Clips (anlegen und auflisten, eine unlesbare Schnittliste, Schnittliste speichern mit derselben Prüfung wie der Dienst, Kennung, Name und Freigabe kommen nie von der Seite, nichts überschreiben, was inzwischen von Hand geändert wurde, den Stand aufheben, den die Oberfläche nicht selbst geschrieben hat, Freigabe nur für den gezeigten Stand und nie mit einem Fehler der Prüfung, Material hochladen ohne zu ersetzen, Entwurf und fertiges Video als Auftrag, mit einer Attrappe statt des Renderers, Dateien nur aus der eigenen Montage) und die Rechenlogik (Ausschnitt aus Sätzen mit Grenzen in den Pausen, Reihenfolge, Entfernen mit allem, was am Ausschnitt hängt, Tonspur und Bild einsetzen, Stand der drei Schritte, Adresse, eine Messung mit Gedächtnis). Zum Start: Ein zweiter Start findet das laufende Studio mit demselben Datenordner (auch wenn der Ordner anders geschrieben ist) und öffnet nur dessen Oberfläche, ein Studio mit anderem Datenordner und ein fremdes Programm auf dem Port gelten nicht als dasselbe | rund 1 Minute |
| `npm run test:py` | 31 Tests: Satzbildung, Untertitel, Transkript-Aufbau, zusammengesetzte Wörter mit Bindestrich | unter 1 Sekunde |
| `npm run test:render` | 118 Tests mit echtem Rendering: Die Komposition wird gebündelt, einzelne Bilder werden gerendert und an Bildpunkten geprüft (Video füllt das Format, hervorgehobenes Wort, Bauchbinde, Texteinblendung, Logo, Zoom). Dazu der ganze Export an einem künstlichen Clip: Format, exakt gleich lange Bilder, Lautheit, Bericht, Nummerierung ohne Überschreiben, Entwurf, Abbruch bei fehlender Logodatei, unveränderte Arbeitskopie. Zum Schnitt an einem Clip mit farbigen Abschnitten: Abbruch ohne Freigabe, gekennzeichnete Schnittvorschau, bildgenauer Schnitt, umgerechnete Untertiteldatei, Tonblende an der Schnittstelle, `--uncut`. Zur Qualitätsprüfung: Spitzenpegel an der fertigen Datei, Prüfbericht neben dem Exportbericht, Export über die Grafikkarte mit derselben Prüfung. Zur Montage an zwei künstlichen Clips: kein fertiges Video ohne Freigabe, gekennzeichneter Entwurf, Kontrollbilder, bildgenaue Reihenfolge der Ausschnitte, Bildausschnitt je Ausschnitt, Bauchbinde am Ausschnitt, Untertiteldatei, Tonblenden an den Schnittstellen, Exportbericht, Qualitätsprüfung je Clip, unveränderte Arbeitskopien. Zum Ton der Montage an Clips mit Sinustönen: Lautstärke des Originaltons je Ausschnitt, Musik und Geräusch an ihrer Stelle mit Lautstärke und Blenden, eine Mono-Datei in voller Lautstärke, dieselbe Mischung in der Komposition der Vorschau, Entwurf trotz fehlender Tondatei, Lautheit des fertigen Videos, Tonblende nur am Originalton, kein fertiges Video nach ausgetauschtem Material, unverändertes Material. Zu Bild und Effekten der Montage an künstlichen Clips: Zeitlupe in halbem Tempo mit Ton in gleicher Tonhöhe, Standbild ohne Ton, jeder der sieben Effekte an Bildpunkten gemessen, die Vignette am Rahmen und unter den Bildern, Bilder mit durchsichtigen Stellen, mit Zoom, mit Rand und von der Seite hereinfahrend, Schlagzeilen-Untertitel mit Farbe je Block und Stichwort, Wörter in der Zeitlupe, Exportbericht, derselbe Ton in der Komposition der Vorschau, das fertige Video mit Qualitätsprüfung (Standbild der Schnittliste kein Fehler, Vergleich nur außerhalb der Effekte), unveränderte Clips und unverändertes Bildmaterial. Zur Lautheit der Mischung: das fertige Video einer Mischung mit Rauschen und einem Knall weit über der Vollaussteuerung, der Ton des Clips vorn und hinten gleich laut, gleichmäßig angepasst, der Begrenzer im Exportbericht. Zum Netzwerkfehler beim Rendern: Ein Zwischenserver bricht einen Abruf des Videos ab, der Export rendert noch einmal und liefert dasselbe Bild und denselben Ton wie ungestört, bricht nach drei gescheiterten Versuchen mit einer Meldung ab, ein Kontrollbild hat dieselben Bildpunkte wie ungestört | knapp 5 Minuten |
| `npm run typecheck` | TypeScript-Prüfung | wenige Sekunden |

Die Ansichten der Oberfläche selbst (React) haben keine automatischen Tests. Sie wurden im Browser durchgespielt: in Phase 5 an einer Kopie des Testprojekts, in Phase 6 der ganze Ablauf mit dem echten Video in einer frischen Datenwurzel, in Stufe 7d der ganze Ablauf einer Montage an einer Kopie der Clips, siehe [docs/UMSETZUNGSPLAN.md](docs/UMSETZUNGSPLAN.md), Abschnitte 12 und 13.

## Aufbau

```
config/studio.json     zentrale Einstellungen für Verarbeitung und Export
config/design.json     zentrales Gestaltungssystem: Schriften, Farben, Untertitel, Bauchbinde, Logo
src/shared/            Datenmodelle (zod) und Berechnungen, gemeinsam für Oberfläche, Verarbeitung und Rendering,
                       darunter Schnittplan, Schnittregeln, Zeitumrechnung nach Schnitten und Untertiteldatei,
                       für die Montage Schnittliste, Prüfung der Wortgrenzen und Zeitleiste über mehrere Clips (montage*.ts)
src/services/          Verarbeitung: FFmpeg, Projekte, Transkription, Schnittplan, Export, Montage (montage/),
                       Qualitätsprüfung (qc/), Umgebungsprüfung, Kommandozeile
src/server/            lokaler Server für die Oberfläche: Schnittstelle, Aufträge mit Fortschritt, Hochladen,
                       die Routen der Montage (montageRoutes.ts)
src/ui/                Oberfläche im Browser (React): fünf Schritte für ein Video, drei für eine Montage,
                       Vorschau mit dem Remotion Player
src/components/        Bausteine des Videos: Untertitel, Bauchbinde, Texteinblendung, Logo, Videoebene,
                       Ausschnitt einer Montage mit Effekten und Bildern
src/compositions/      Remotion-Kompositionen TalkingHead (ein Video) und Montage (mehrere Clips)
python/studio_py/      Transkription mit faster-whisper, Satzbildung, Untertitel
tests/                 unit, integration, render, python
scripts/setup.ps1      Einrichtung
scripts/verknuepfung.ps1  legt auf Wunsch die Verknüpfung „VideoStudio“ auf dem Desktop an
start.bat              startet die Oberfläche per Doppelklick
studio.cmd             Kommandozeile
docs/                  Bedienungsanleitung und Umsetzungsplan
input/                 Ablage für eigene Rohvideos, auch für Videos, die im Browser hochgeladen werden
projects/, analysis/   Arbeitsdaten je Projekt
output/                fertige Exporte
assets/fonts, logos    Schriften und Logos für die Gestaltung (graphics und music sind für später vorgesehen)
rohmaterial/           vorhandenes Rohmaterial, wird nur gelesen
```

Videos, Arbeitsdaten und das Rohmaterial sind von Git ausgenommen. Versioniert wird nur der Programmstand.

## Messwerte auf diesem Rechner

Ryzen 5 5600, 64 GB RAM, Radeon RX 550, keine NVIDIA-Grafikkarte, deshalb Transkription auf der CPU. Testvideo: 57 Sekunden, Hochkant-Handyvideo. Gerendert mit den abgestimmten Einstellungen (`concurrency: 3`, `gl: "angle"`, siehe unten).

| Schritt | Dauer |
|---|---|
| Import mit Arbeitskopie | 25 s auf der Kommandozeile, 29 s aus der Oberfläche |
| Whisper-Modell laden | 4 s |
| Transkription | 17 bis 18 s, also gut 3-fache Echtzeit |
| „Analysieren“ in der Oberfläche (Spracherkennung und Schnittvorschläge) | 23 s |
| Schnittplan (`cut propose`, nur lokale Regeln) | 2,8 s einschließlich Stille-Messung |
| Vorschau im Browser (1080 × 1920) | läuft in Echtzeit: 6,0 s Video in 6,0 s |
| Kontrollbild (`still`, ein Bild) | 7 s für den ganzen Aufruf einschließlich Programmstart |
| Entwurf (540 × 960), 53 s nach Schnitt | 73 s, davon Rendern 70 s (22,9 Bilder pro Sekunde), Datei 7 MB |
| Fertiges Video (1080 × 1920), 57 s ungeschnitten | 116 s, davon Rendern 104 s (16,4 Bilder pro Sekunde), Ton 8 s, Datei 92 MB |
| Fertiges Video (1080 × 1920), 53 s nach Schnitt, 2 Schnittstellen | 109 s, davon Rendern 98 s (16,3 Bilder pro Sekunde), Tonblenden, Lautheit und Zusammenführen 8 s, Datei 73 MB |
| Qualitätsprüfung des fertigen Videos | 15 bis 18 s |
| Montage, Entwurf (540 × 960), 32,6 s aus 8 Ausschnitten und 5 Clips | 45 s, davon Rendern 41 s (23,6 Bilder pro Sekunde), Datei 3,3 MB |
| Montage, fertiges Video (1080 × 1920), 32,6 s, 7 Schnittstellen | 67 s, davon Rendern 60 s (16,2 Bilder pro Sekunde), Datei 41 MB. Qualitätsprüfung 15 s |
| Dieselbe Montage mit 5 Tonspuren und 2 geänderten Lautstärken, Entwurf | 45 s, davon Rendern 40 s (24,5 Bilder pro Sekunde), Mischen und Zusammenführen 1,4 s, Datei 3,3 MB |
| Dieselbe Montage mit Ton, fertiges Video | 75 s, davon Rendern 65 s (15,1 Bilder pro Sekunde), Tonblenden, Mischen, Lautheit und Zusammenführen 4,1 s (ohne Tonspuren 3,3 s), Datei 41 MB. Qualitätsprüfung 16 s |
| Nachbau des Brückenvideos als Montage, Entwurf (540 × 960): 37,2 s, 9 Ausschnitte aus 5 Clips mit Zeitlupe und Standbild, 45 Effekte, 3 Bilder, 9 Tonspuren | 61 s, davon Rendern 54 bis 55 s (20,3 bis 20,6 Bilder pro Sekunde), Datei 4,6 MB |
| Derselbe Nachbau, fertiges Video (1080 × 1920) | 75 bis 81 s, davon Rendern 66 bis 72 s (15,6 bis 16,8 Bilder pro Sekunde, fünf Läufe), Tonblenden, Mischen, Lautheit und Zusammenführen 4,1 s (seit dem Begrenzer vor der Lautheit 4,7 s, ein Lauf), Datei 46 MB. Qualitätsprüfung 6,5 bis 8 s, weil sie bei Effekten auf dem ganzen Video das Bild nicht vergleicht |
| Montage in der Oberfläche öffnen: Nachbau des Brückenvideos, 9 Ausschnitte aus 5 Clips, 12 Dateien Material | 1,2 s beim ersten Mal, danach 0,07 bis 0,08 s. Ohne das Gedächtnis für die Messwerte der Dateien waren es jedes Mal 1,9 s |
| Kleine Montage aus der Oberfläche: 2 Ausschnitte, 5,3 s, eine Musik, ein Bild | Entwurf fertig nach 13 s, fertiges Video nach 24 s: Export 15,3 s (davon Rendern 11,4 s), danach Qualitätsprüfung 8,8 s, Datei 6,3 MB |

Das Rendern dauert also rund das 1,8-Fache der Videolänge, mit und ohne Schnitt. Vor der Abstimmung war es das 2,4-Fache: Das ungeschnittene Video brauchte 134 bis 142 s (Rendern 128 bis 135 s). Der Ton braucht 8 s statt früher 3 s, weil er an der fertigen Datei nachgemessen und bei diesem Video ein zweites Mal kodiert wird.

Die Zeiten stammen aus den Exportberichten. Die Zeilen zur Montage stammen aus den Proben der Stufen 7a, 7b und 7c mit den echten Clips in einer eigenen Datenwurzel (`analysis/montage-probe-7a/`, `analysis/montage-probe-7b/`, `analysis/montage-probe-7c/`), die beiden Zeilen zur Oberfläche der Montage aus dem Durchlauf von Stufe 7d an einer Kopie (`analysis/montage-probe-7d/`, je ein Lauf). Das Mischen kostet also rund eine Sekunde. Effekte und Bilder kosten im fertigen Video nichts Messbares, im Entwurf rund ein Sechstel der Geschwindigkeit. Ein Lauf, während dessen auf dem Rechner noch etwas anderes rechnete, brauchte für dasselbe Video 148 statt 68 s Renderzeit: Die Zeiten gelten für einen Rechner, der sonst nichts tut. Dass das fertige Video mit Ton 5 s länger gerendert hat als ohne, liegt nicht am Ton: Remotion rendert in beiden Fällen dasselbe Bild mit demselben Originalton. Je Fall gab es einen Lauf, Unterschiede dieser Größe zeigen auch zwei Läufe mit denselben Einstellungen (siehe die Tabelle unten). Das ungeschnittene Video ist `testvideo-bruecke-7-v003` im echten Projekt. Der Export mit Schnitt, der Entwurf und die Zeiten aus der Oberfläche stammen aus dem Abnahme-Durchlauf in einer eigenen Datenwurzel, weil die Freigabe des echten Schnittplans beim Nutzer liegt. Import auf der Kommandozeile, Modell laden, Transkription, Schnittplan und die Vorschau im Browser sind in früheren Phasen gemessen und hängen nicht von den Render-Einstellungen ab.

### Abstimmung der Rendergeschwindigkeit

Gemessen in Phase 6 am geschnittenen Testvideo (39,7 s, 1191 Bilder, 1080 × 1920) in einer Wegwerf-Kopie. Die Zahlen sind die reine Renderdauer in Sekunden, je Einstellung ein Lauf, bei zwei Werten zwei Läufe.

| Parallele Tabs (`concurrency`) | Software (`gl: null`) | Grafikkarte (`gl: "angle"`) |
|---|---|---|
| 2 | 93 | 81 |
| 3 | 88 und 92 | 74 und 73 |
| 4 | 93 | 70 und 75 |
| 5 | 93 | 80 |
| 6 (bisher, Vorgabe von Remotion) | 105 | 90 |
| 8 | 119 | 95 |
| 10 | 122 | nicht gemessen |

- Mehr Tabs machen das Rendern auf diesem Rechner langsamer, nicht schneller. Am besten sind 3 bis 4.
- Über die Grafikkarte (Radeon RX 550) geht es bei jeder Tab-Zahl schneller als in Software. Das Bild ist gleichwertig: Die Qualitätsprüfung besteht, der Vergleich mit dem in Software gerenderten Video ergibt SSIM 0,990 (zwei Software-Läufe untereinander: 0,998).
- Eingestellt sind deshalb `concurrency: 3` und `gl: "angle"`: 73 bis 74 s statt 105 s, also rund 30 % weniger. Der Entwurf desselben Videos braucht 56 s statt 70 s. Am ungeschnittenen Testvideo (56,9 s) ist der Gewinn kleiner: 104 s statt 128 bis 135 s, also rund 20 % weniger.
- Die Werte gelten für diesen Rechner. Auf einem anderen Rechner `gl` auf `null` setzen, falls das Rendern über die Grafikkarte Fehler zeigt, und `concurrency` mit zwei, drei Probeläufen neu bestimmen. Die Renderdauer steht in jedem Exportbericht unter `timing`.

## Bekannte Besonderheiten

- **PyAV bleibt auf Version 18.** faster-whisper 1.2.1 ruft eine Option auf, die PyAV 19 entfernt hat. Die Transkription bricht mit PyAV 19 sofort ab. Die Begründung steht in [requirements.txt](requirements.txt).
- **Python-Pakete sind festgeschrieben.** [requirements.lock.txt](requirements.lock.txt) enthält den getesteten Stand aller Pakete. Nach einer Änderung an `requirements.txt` muss die Datei neu erzeugt werden: `uv pip freeze --python python\.venv\Scripts\python.exe` und die Ausgabe als `requirements.lock.txt` speichern.
- **Remotion-Pakete haben alle dieselbe Version** (4.0.549). Beim Aktualisieren immer alle gemeinsam anheben.
- **Der Ton wird getrennt vom Bild gerendert.** Verlangt man von Remotion unkomprimierten Ton in der Videodatei, legt es sein Zwischenvideo als Matroska an. Matroska rundet Zeitstempel auf Millisekunden, die Bilder wären dann abwechselnd 33 und 34 ms lang. Der Export lässt Remotion deshalb das Bild als MP4 und den Ton als eigene WAV-Datei schreiben und führt beides mit FFmpeg zusammen. Die Prüfung nach dem Export misst die Bildabstände an jeder fertigen Datei nach.
- **Kurze Netzwerkfehler des Render-Browsers werden wiederholt.** Beim Entwickeln trat einmal `net::ERR_NO_BUFFER_SPACE` beim Laden der Komposition auf und ließ sich in sechs weiteren Läufen nicht wiederholen. Solche vorübergehenden Fehler werden bis zu dreimal neu versucht. Jede Wiederholung steht als Hinweis im Exportbericht.
- **Scheitert der Abruf des Videos mitten im Rendern, beginnt das Rendern von vorn.** Unter Last meldet der Rechner vereinzelt `net::ERR_NO_BUFFER_SPACE`. Traf das einen Abruf des Videos, zeichnete die Bibliothek dieses Video bisher still auf einem anderen Weg weiter: Das Bild war eine von 255 Helligkeitsstufen dunkler, der Ton nicht mehr derselbe, und der Lauf meldete keinen Fehler. Jetzt bricht das Rendern an dieser Stelle ab und beginnt noch einmal, insgesamt bis zu dreimal. Das Ergebnis ist dann dasselbe wie ohne Störung, der Export dauert um den abgebrochenen Versuch länger. Jede Wiederholung steht als Hinweis im Exportbericht und in der Qualitätsprüfung unter „Ablauf des Exports“. Scheitert auch der dritte Versuch, endet der Export mit einer Fehlermeldung, und es entsteht kein Video. Dasselbe gilt für Kontrollbilder. Während eines Exports sollte der Rechner trotzdem nichts anderes Schweres tun.
- **Zwei Exporte desselben Stands sind im Ton gleich, im Bild nicht auf jeden Bildpunkt.** Am Nachbau des Brückenvideos war der Ton dreier Läufe auf das Bit derselbe. Im Bild unterschieden sich zwei Läufe in 96 bis 126 von 1116 Bildern, kaum messbar und an wechselnden Stellen. Sichtbar ist das nicht, woran es liegt, ist nicht untersucht.
- **Pausen werden nur gekürzt, wo der Ton still ist.** Bei Aufnahmen mit durchgehendem Hintergrundgeräusch oder Musik findet die Messung wenig Stille und schlägt entsprechend wenig vor. Dann die Schwelle `cutting.silenceThresholdDb` anheben (zum Beispiel von −30 auf −25) und `cut propose` wiederholen, oder Bereiche mit `cut add` von Hand aufnehmen. Welche Stellen als still gelten, steht in `analysis/<projekt>/stille.json`.
- **Die Schnittvorschau ist die einzige Ausnahme von der Regel „ohne Freigabe nichts Geschnittenes“.** Sie entsteht nur auf ausdrücklichen Wunsch, nur als Entwurf in halber Auflösung, ist im Bild durchgehend gekennzeichnet und landet nie unter `output/`.
- **Claude Code muss unter Windows als `.exe` erreichbar sein.** `cutting.claude.command` in `config/studio.json` nennt das Programm, notfalls mit vollem Pfad. Programme werden ohne Shell gestartet, eine `.cmd`-Datei funktioniert deshalb nicht.
- **Die Untertiteldatei entsteht an zwei Stellen.** Für das ungeschnittene Video schreibt sie die Transkription (Python), für ein geschnittenes Video der Export (TypeScript) aus den umgerechneten Zeiten. Ein Test vergleicht beide Wege an denselben Daten.
- **Sehr viele Schnitte und lange Erklärfilme brauchen FFmpeg 7 oder neuer.** Der Filter für die Tonblenden wird ab einer gewissen Länge aus einer Datei gelesen (`-/af`), das kennt FFmpeg erst seit Version 7. Dasselbe gilt für die Tonmischung eines Erklärfilms mit vielen Aufnahmen (`-/filter_complex`): Mit FFmpeg 6 bricht der Lauf erst nach dem Rendern des Bildes ab.
- **Die Vorschau im Remotion Studio (`preview`) ist seit der Oberfläche nur noch ein Zusatz.** Sie zeigt den Stand von `edit.json`, `design.json` und Schnittplan beim Start, die Vorschau der Oberfläche folgt dagegen jeder Änderung sofort. Das Remotion Studio meldet beim Start „Version mismatch“ wegen eines fremden `node_modules` im Benutzerordner, das ist ohne Folgen für das Projekt. Solange es läuft, ist es auch aus dem lokalen Netz erreichbar (Remotion-Standard). Die Oberfläche und das Projektvideo liefern eigene Server, die nur auf diesem Rechner erreichbar sind.
- **Die Oberfläche kennt ein Ausgabeformat:** Hochkant 9:16, 1080 × 1920, 30 Bilder pro Sekunde, MP4. Die Auswahl im Export ist dafür vorbereitet, weitere Formate sind nicht eingerichtet.
- **Die Oberfläche wird beim Abruf übersetzt, ohne Build-Schritt.** Der erste Aufruf nach dem Start kann deshalb einen Moment dauern. Wer am Code der Oberfläche arbeitet: Die Seite lädt Änderungen nicht von selbst nach, also neu laden. Änderungen am Server oder an `src/shared/` brauchen einen Neustart.
- **Zwei Fenster auf demselben Projekt gleichen sich nicht ab.** Jedes Fenster zeigt den Stand, den es zuletzt geladen hat. Neu laden holt den aktuellen Stand. Bei einer Montage weist der Server die Änderung aus dem Fenster mit dem älteren Stand ab, statt die Schnittliste zu überschreiben.
- **Die AAC-Kodierung hebt Spitzen im Ton leicht an.** Der Filter stellt den Spitzenpegel vor der Kodierung ein, danach lag er beim Testvideo bei −0,8 bis −0,9 dBTP statt bei −1,0. Der Export misst deshalb an der fertigen Datei nach und kodiert den Ton bei Bedarf mit mehr Abstand neu. Im Exportbericht stehen beide Werte: `outputTruePeakDb` vor der Kodierung, `fileTruePeakDb` an der Datei. Fertige Videos, die vor dieser Korrektur entstanden sind, meldet die Qualitätsprüfung mit dem Fehler „Spitzenpegel über der Grenze“.
- **Die Qualitätsprüfung der Untertitel hört mit einem kleineren Modell.** `base` versteht weniger als das Modell der Transkription. Verglichen werden deshalb nur die Wörter, die beide gleich erkannt haben. Gemessen wurden je nach Video 80 bis 94 % der Wörter (74 und 80 von 92, 62 und 66 von 70). Für den Zeitvergleich reicht das, über die Richtigkeit des Textes sagt die Prüfung nichts.
- **Untertitel werden im Bild als Stichprobe geprüft,** Bauchbinden, Texteinblendungen und Logo vollständig. Wie viele Untertitel geprüft werden, steht unter `qc.maxCaptionPages`.
- **Zusammengesetzte Wörter mit Bindestrich bleiben ein Wort.** Die Spracherkennung liefert „Fluss-Brücke“ als zwei Stücke („Fluss“ und „-Brücke“). Bis zum 8. Dezember 2026 standen deshalb „Fluss -Brücke“ und „Fuß - und Radwegbrücke“ in Untertiteln und Untertiteldatei. Seitdem fügt die Transkription solche Stücke wieder zusammen. Transkripte von davor behalten den Fehler, bis das Projekt neu transkribiert wird (`.\studio.cmd transcribe <projekt>`). Textkorrekturen und ein Schnittplan gehören zum alten Transkript: Die Korrekturen gelten danach nicht mehr, der Schnittplan gilt als veraltet und muss neu vorgeschlagen werden. Wo das nicht lohnt, lässt sich die Stelle auch in der Oberfläche im Schritt „Transkript“ von Hand korrigieren.
- **Die Montage kann eine feste Menge von Dingen.** Ausschnitte aus mehreren Clips, Zeitlupe, Standbild, Untertitel (auch im Schlagzeilen-Stil), Bauchbinden, Texteinblendungen, Logo, Musik, Geräusche, die Lautstärke des Originaltons je Ausschnitt, Bilder über dem Video und die feste Liste der Effekte gehen, siehe [Montage aus mehreren Clips](#montage-aus-mehreren-clips). Mit Absicht nicht dabei sind Überblendungen, Video im Video, mehrere Bildspuren, frei gezeichnete Bewegungen, Wackeln, Pulsieren und farbiges Blitzen. Das erste Video dieser Art (das Brückenvideo) entstand vor der Montage mit einem FFmpeg-Skript außerhalb des Studios und ist inzwischen als Montage nachgebaut (`analysis/montage-probe-7c/`). Was die Montage nicht kann, entsteht weiter mit einem Skript: Schnittliste, Skripte und Entwürfe gehören dann nach `analysis/<name>/`, das fertige Video nach `output/<name>/`, und die [Dateiprüfung](#dateiprüfung) misst das Ergebnis nach.
- **Bei sehr großem Abstand zwischen leisen und lauten Stellen verschiebt die Lautheit die Mischung einer Montage weiterhin.** Liegen zwischen den leisen und den lauten Stellen der Mischung mehr als `export.loudness.rangeLu` (11 LU), passt FFmpeg gleitend an, daran ändert der Begrenzer nichts: Leise Stellen werden lauter, laute leiser. Exportbericht und Qualitätsprüfung nennen das dann als Hinweis. In allen anderen Fällen wird gleichmäßig angepasst. Am Nachbau des Brückenvideos liegen die elf Tonabschnitte damit höchstens 0,5 dB neben dem Vorbild, vorher war die Musik am Anfang 5,3 dB lauter und die Sprache am Ende 1,1 dB leiser.
- **Der Entwurf einer Montage ist lauter oder leiser als das fertige Video.** Er wird nicht auf die Ziel-Lautheit gebracht, ein Begrenzer hält dort nur die Spitzen an der Vollaussteuerung. Am Nachbau lag der Entwurf in allen Abschnitten 2,6 bis 2,9 dB über dem Vorbild. Das Verhältnis der Tonspuren zueinander stimmt, wie laut das Video wird, zeigt erst der Export.
- **Der Farbversatz trifft Video und Bilder zusammen.** Ein Bild, das während eines Farbversatzes über dem Video liegt, bekommt die farbigen Ränder mit.
- **Die Schlagzeilen-Untertitel benutzen die Schrift des Studios** (Inter, fettester Schnitt). Eine eigene Schlagzeilen-Schrift ist nicht installiert.
- **Die Oberfläche bearbeitet nicht die ganze Schnittliste.** Ausschnitte, Tonspuren und Bilder lassen sich im Browser ändern. Bauchbinden, Texteinblendungen, Effekte, Schlagzeilen-Untertitel, der Bildausschnitt je Ausschnitt und ein neues Standbild werden weiter von Hand in `montage.json` geschrieben, die Bewegungsdauer eines Bildes (`motionSec`) ebenso. Ein Tippfehler dort führt zu einer Meldung, die Stelle und Grund nennt, nicht zu einem halben Video. Zeiten stehen im Transkript des Clips, `montage show` zeigt danach, was in jedem Ausschnitt gesprochen wird.
- **Ein Originalton, der schon voll ausgesteuert ist, wird durch `gainDb` über 0 nicht im selben Maß lauter.** Die Clips der Probe reichen bis an die Vollaussteuerung. Mit +3 dB an einem Ausschnitt lag die Mischung darüber (Spitze +3,1 dBTP vor der Lautheit). Im fertigen Video regelt die Lautheit das herunter und wechselt dafür von gleichmäßigem auf gleitendes Anpassen (`normalization: "dynamic"` im Exportbericht), im Entwurf hält der Begrenzer die Spitzen fest: Gemessen kamen dort +1,9 dB statt +3 dB an. Leiser stellen geht ohne diese Einschränkung.
- **Musik unter der Sprache kostet die Prüfung der Untertitel ein paar Wörter.** Das Prüfmodell erkannte in der Probe unter Musik von −14 bis −20 dB 65 statt 68 von 75 Wörtern, der Gleichlauf blieb bei 0,01 s (erlaubt sind 0,25 s). Die Schwelle ist deshalb unverändert. Mit deutlich lauterer Musik ist das nicht gemessen.
- **Der Ton der Vorschau entsteht im Browser, der des Videos mit FFmpeg.** Beide rechnen mit denselben Zeiten, Lautstärken und Blenden. Ein Render-Test rendert die Angaben der Vorschau und misst dieselben Pegel und Einsätze wie im Video. Angehört wurde die Vorschau im Browser nicht, auch nicht die der Oberfläche: Geprüft ist dort, dass die Tondateien abgerufen werden und die Vorschau in Echtzeit läuft.

## Lizenz

Das VideoStudio steht unter der MIT-Lizenz, siehe [LICENSE](LICENSE). Das gilt für den Code und die Dokumentation in diesem Repository.

Nicht unter diese Lizenz fällt, was das Studio benutzt:

- **Remotion** hat eine eigene Lizenz: für Einzelpersonen und kleine Unternehmen kostenlos, größere Unternehmen brauchen eine Firmenlizenz. Die Bedingungen stehen unter <https://remotion.dev/license>. Wer das Studio einsetzt, prüft das für sich.
- **Inter,** die mitgelieferte Schrift, steht unter der SIL Open Font License, siehe `assets/fonts/Inter-LICENSE.txt`.
- **FFmpeg, die Python-Pakete und die übrigen npm-Pakete** gehören nicht zum Repository und bringen ihre eigenen Lizenzen mit.

Videos, Projekte, Analysen und Exporte gehören nicht zum Repository, sie bleiben auf dem eigenen Rechner (`.gitignore`).
