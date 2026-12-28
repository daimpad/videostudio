# VideoStudio

Lokales Video-Studio für Talking-Head-Videos und Montagen aus mehreren Clips (1080 × 1920, 30 fps). Überblick und Befehle für Menschen: [README.md](README.md). Bedienung ohne Kommandozeile: [docs/BEDIENUNGSANLEITUNG.md](docs/BEDIENUNGSANLEITUNG.md). Plan, Phasen und Stand: [docs/UMSETZUNGSPLAN.md](docs/UMSETZUNGSPLAN.md).

Antworten, Dokumentation, Meldungen für den Nutzer und Testnamen sind auf Deutsch.

## Feste Regeln des Nutzers

- **Originalmaterial nie verändern oder überschreiben.** Der Ordner mit dem Rohmaterial (`rohmaterial/`, auf einem Rechner kann er anders heißen) und jede Importquelle werden nur gelesen. Geschrieben wird ausschließlich in `projects/`, `analysis/`, `output/`. Dazu kommt nur, was der Nutzer in der Oberfläche ausdrücklich auslöst: ein hochgeladenes Video als Kopie nach `input/`, ein hochgeladenes Logo nach `assets/logos/` (beides nie ersetzend), im Editor der Bibliothek eine Änderung an einer Szene in den Ordner der Erklärfilme (Szenenbeschreibung, Szenenliste, Ablauf, Liste der Vorschaubilder; jede steht vorher im Verlauf und lässt sich zurücknehmen), im Bereich „Erscheinungsbild“ „Profil speichern“ dorthin nach `animationssystem/profile/` (ein vorhandenes Profil nur nach „Vorhandenes ersetzen“, die alte Fassung bleibt liegen), „Neuesten Stand holen“ (nur `--ff-only`, nie über eigene Änderungen hinweg), „Änderungen sichern“ (legt einen Commit an und überträgt ihn in einen eigenen Zweig, ändert keine Datei) und „Als Vorgabe für alle Videos speichern“ nach `config/design.json` (der vorige Stand geht vorher nach `analysis/gestaltung/`).
- **Schnitte nur als separater Schnittplan.** Jede Schnittentscheidung muss der Nutzer prüfen und freigeben können. Keine Schnitte mitten in Wörtern oder Sätzen, Aussagen nicht verändern.
- **Freigabe abwarten** vor größeren Installationen, Systemänderungen und vor jeder neuen Phase. Nach jeder Phase ein prüfbares Ergebnis zeigen.
- **Keine erfundenen Testergebnisse.** Nur berichten, was tatsächlich gelaufen ist, Fehlschläge mit Ausgabe nennen.
- Keine unnötigen Abhängigkeiten, keine Cloud-Dienste für Verarbeitung und Rendering.
- Alle Zwischenergebnisse nachvollziehbar speichern, Installationsschritte in `scripts/setup.ps1` und README festhalten.

## Befehle

| Zweck | Befehl |
|---|---|
| Oberfläche starten | `.\studio.cmd ui [--port <nr>] [--no-open]` oder `start.bat` |
| Umgebung prüfen | `.\studio.cmd check-env` |
| Video importieren | `.\studio.cmd import "<pfad>" --name "<name>"` |
| Transkribieren | `.\studio.cmd transcribe <projekt>` |
| Projekte auflisten | `.\studio.cmd list` |
| Schnitte vorschlagen | `.\studio.cmd cut propose <projekt> [--claude]` |
| Schnittplan ansehen | `.\studio.cmd cut show <projekt>` |
| Vorschläge entscheiden | `.\studio.cmd cut remove <projekt> <nr> …` und `cut keep <projekt> <nr> …` (`--all`: alle offenen) |
| Vorschlag ändern, eigenen Schnitt aufnehmen | `.\studio.cmd cut set <projekt> <nr> --start <sek> --end <sek>` und `cut add <projekt> --start <sek> --end <sek>` |
| Schnittplan freigeben | `.\studio.cmd cut approve <projekt>` |
| Vorschau im Remotion Studio | `.\studio.cmd preview <projekt>` |
| Kontrollbilder rendern | `.\studio.cmd still <projekt> --at <sek>` |
| Entwurf rendern (halbe Auflösung) | `.\studio.cmd render <projekt> --draft` |
| Geplante Schnitte als gekennzeichneten Entwurf ansehen | `.\studio.cmd render <projekt> --draft --cut-preview` |
| Fertiges Video exportieren | `.\studio.cmd render <projekt>` (mit `--uncut` ohne Schnitte) |
| Fertiges Video erneut prüfen | `.\studio.cmd qc <projekt> [--export <nr>]` |
| Video prüfen, das nicht aus dem Studio stammt | `.\studio.cmd qc --file "<datei>"` |
| Montage aus mehreren Clips anlegen | `.\studio.cmd montage new "<name>"` |
| Schnittliste einer Montage ansehen und prüfen | `.\studio.cmd montage show <montage>` und `montage check <montage>` |
| Musik, Geräusch oder Bild als Kopie in eine Montage legen, Material auflisten | `.\studio.cmd montage material <montage> ["<datei>" [--name <dateiname>]]` |
| Schnittliste freigeben | `.\studio.cmd montage approve <montage>` |
| Montagen auflisten | `.\studio.cmd montage list` |
| Erklärfilm als Vorschau aus der Szenenliste (Intro und Outro, Tafeln, gezeichnete Szenen, Kapitelkarten, Klänge, Untertitel nur als SRT und WebVTT daneben, ohne `--draft` auch Stimme, Klänge und Musik als getrennte FLAC-Dateien; `--mit-untertitel` nur für eine Prüffassung) | `.\studio.cmd erklaer "<szenenliste.tsv>" [--name "<name>"] [--draft] [--mit-untertitel]` |
| Erklärfilm oder Zeitplan im Erscheinungsbild einer anderen Organisation | `.\studio.cmd erklaer "<szenenliste.tsv>" --profil "<profil.json>"` |
| Zeitplan eines Erklärfilms ohne Rendern, danach Film mit dafür gesetzter Hintergrundmusik | `.\studio.cmd erklaer "<szenenliste.tsv>" --zeitplan` und `erklaer "<szenenliste.tsv>" --musik "<datei>"` |
| Wortzeiten einer Aufnahme ohne Projekt messen (Whisper, Form der Zeitmarken von ElevenLabs) | `.\studio.cmd wortzeiten "<aufnahme>" [--name "<name>"]` |
| Montage ansehen, rendern, prüfen | `preview`, `still`, `render [--draft]` und `qc` nehmen statt eines Projekts auch eine Montage (dort ohne `--cut-preview` und `--uncut`) |
| Unit- und Integrationstests | `npm test` |
| Python-Tests | `npm run test:py` |
| Render-Tests (langsam) | `npm run test:render` |
| Typprüfung | `npm run typecheck` |
| Remotion Studio | `npm run studio` |
| Einrichtung wiederholen | `powershell -ExecutionPolicy Bypass -File scripts\setup.ps1` |
| Verknüpfung „VideoStudio“ anlegen (Desktop oder `-Ordner "<ordner>"`) | `powershell -ExecutionPolicy Bypass -File scripts\verknuepfung.ps1` |

Vor dem Abschluss einer Änderung laufen alle vier Prüfungen: `npm test`, `npm run test:py`, `npm run test:render`, `npm run typecheck`.

## Architektur

Oberfläche, Verarbeitung und Rendering bleiben getrennt. Einzelheiten stehen in [docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md): Vor einer Änderung den Abschnitt des Bereichs lesen, an dem gearbeitet wird, und ihn nach der Änderung nachtragen.

- `src/shared/`: zod-Schemata (die einzige Definition der Datenformate) und reine Funktionen für alles, was sich rechnen lässt. Komponenten und Ansichten zeichnen nur.
- `src/services/`: Verarbeitung in Node/TypeScript (FFmpeg, Projekte, Schnittplan, Montage, Export, Qualitätsprüfung, Kommandozeile).
- `python/studio_py/`: ausschließlich Transkription und Textanalyse, von Node als Prozess gestartet.
- `src/compositions/`, `src/components/`: Rendering mit Remotion. Drei Kompositionen: `TalkingHead` (1080 × 1920), `Montage` (mehrere Clips), `Erklaerfilm` (1920 × 1080, liest Szenenlisten und Szenendateien, die außerhalb des Studios entstehen).
- `src/server/`: lokaler Server der Oberfläche (nur `127.0.0.1`), jede Route ruft den Dienst aus `src/services/` auf. `src/ui/`: Oberfläche (React).

| Arbeit an | Abschnitt in docs/ARCHITEKTUR.md |
|---|---|
| Datenformate, Server, Oberfläche, `TalkingHead`, Gestaltung | Grundaufbau |
| Bibliothek der Erklärfilme (Szenenbilder, Anmerkungen, Abnahme, Editor der Szenen, Film einer Folge, Erscheinungsbild) | Bibliothek |
| Export, Lautheit, Qualitätsprüfung, `qc --file` | Export und Qualitätsprüfung |
| Schnittplan, Zeitleiste, Tonblenden | Schnitt |
| Montage (Schnittliste, Ton, Bild, Effekte, Oberfläche) | Montage |
| Erklärfilm (Szenenliste, Karten, Einblendungen, Übergänge, Stimme, Untertitel) | Erklärfilm |

## Konventionen

- Testgetrieben arbeiten: erst der fehlschlagende Test, dann der Code.
- Das Repository ist öffentlich (MIT-Lizenz, `LICENSE`). In versionierte Dateien gehören keine Namen von Personen, Orten, Parteien oder Organisationen aus dem Material oder aus dem Umfeld des Nutzers, keine Benutzernamen und keine Pfade aus einem Benutzerordner, auch nicht in Tests, Beispielen und Commit-Nachrichten. Beispiele sind erfunden („Erika Beispiel“, „Fluss-Brücke“, der Ordner `rohmaterial/`). Ein Messwert in einem Test stammt aus einer echten Messung: Wechselt der Beispieltext, kommt der Wert dazu aus der Messdatei oder wird neu gemessen. Videos, Projekte, Analysen und Exporte bleiben über `.gitignore` draußen.
- Externe Programme über `run()` aus `src/services/exec.ts` starten, immer mit Argumentliste und ohne Shell. Pfade enthalten Leerzeichen und Umlaute.
- Ausgabedateien erst als `.partial` schreiben und dann umbenennen. JSON über `writeJsonAtomic`.
- Exporte, Entwürfe und Kontrollbilder sind fortlaufend nummeriert (`nextVersionIn`, `versionedName`) und entstehen über `finalizeFile`, das nie eine vorhandene Datei ersetzt.
- Jeder Export wird an der fertigen Datei geprüft (`verifyExport`). Neue Anforderungen an das Ausgabeformat gehören dort hinein, nicht nur in die Render-Einstellungen.
- Die Qualitätsprüfung läuft nur für fertige Videos, Entwürfe bekommen nur `verifyExport`. Sie schreibt ausschließlich ihren Bericht nach `analysis/<projekt>/` (ein erneuter Lauf ersetzt ihn) und liest alles andere nur. Ein neuer Prüfpunkt braucht eine Kennung in `QC_CHECK_IDS`, eine reine Urteilsfunktion in `checks.ts` mit Unit-Test und einen Messschritt in `runQc`. Schwellen stehen als benannte Konstanten bei der Messung, mit dem Wert, der am echten Material gemessen wurde.
- Pixelwerte der Gestaltung beziehen sich auf 1080 × 1920. Schemata sind streng (`strictObject`): unbekannte Felder sind Fehler.
- Projektwurzel ist `process.env.VIDEOSTUDIO_ROOT ?? process.cwd()`. Kein `import.meta`, kein `"type": "module"` in `package.json`, Importe ohne Dateiendung.
- Projektkennungen sind Slugs (`slugify`), Pfade entstehen nur über `projectPaths()`.
- Zeiten in den Datenformaten sind Sekunden als Zahl, bezogen auf die Arbeitskopie. Das gilt auch für den Schnittplan und für `edit.json` bei geschnittenen Videos. Nur der Exportbericht nennt unter `cuts.cutPointsSec` Zeiten im fertigen Video.
- Der echte Schnittplan eines Projekts gehört dem Nutzer: Vorschläge anlegen ist in Ordnung, entscheiden und freigeben nicht. Zum Ausprobieren eine Kopie des Projekts in einer eigenen Wurzel (`VIDEOSTUDIO_ROOT`) benutzen. Dasselbe gilt in der Oberfläche auch für `edit.json`, `config/design.json`, `assets/logos/` und für `montage.json` und den Materialordner einer Montage und für den Ordner der Erklärfilme, in den der Editor der Bibliothek schreibt: Die Oberfläche speichert Gestaltung und Schnittliste von selbst, schon ein verschobener Regler oder ein umgestellter Ausschnitt ändert das echte Projekt. Abläufe im Browser deshalb nur an einer Kopie durchspielen (Server mit `VIDEOSTUDIO_ROOT` auf die Kopie und eigenem Port starten).
- Die Oberfläche trennt Rechnen und Zeichnen wie die Komposition: Was sich rechnen lässt (Stand der Schritte, Adresse, Vorschau-Ansichten, Bearbeiten von Gestaltung und Transkript, Formatierung), liegt als reine Funktion in `src/ui/*.ts` und ist in `tests/unit/ui*.test.ts` getestet. Die React-Ansichten haben keine automatischen Tests (kein jsdom, keine Testing Library im Projekt) und werden im Browser geprüft.
- Die Bedienungsanleitung (`docs/BEDIENUNGSANLEITUNG.md`) nennt Knöpfe, Schritte und Meldungen so, wie sie in der Oberfläche heißen, und kommt ohne Kommandozeile aus (außer der einmaligen Einrichtung). Ändert sich eine Beschriftung, ein Schritt oder der Weg zum Starten und Beenden, gehört die Änderung auch dorthin. Sie enthält nichts über diesen Rechner und nichts über einzelne Videos.
- Texte der Oberfläche sprechen den Nutzer in ganzen Sätzen an und nennen bei Fehlern, was zu tun ist. Anzahlen mit `counted()` (`src/ui/format.ts`), damit nicht „1 Sätze“ dasteht. Erfolgsmeldungen (`studio.say('ok', …)`) verschwinden nach 6 Sekunden, Fehler und Hinweise bleiben, bis sie geschlossen werden.
- Neue Routen des Servers geben nach einer Änderung das ganze `ProjectBundle` zurück (`BundleResponse`), die Oberfläche übernimmt es über `studio.apply`. Bei einer Montage ist es das ganze `MontageBundle` (`MontageResponse`, `studio.applyMontage`). Lang laufende Arbeit gehört in einen Auftrag (`studio.runJob`), nicht in eine wartende Anfrage.
- Die Untertiteldatei gibt es in Python (`python/studio_py/srt.py`, ungeschnitten) und in TypeScript (`src/shared/srt.ts`, geschnitten). Änderungen an einer Seite gehören auch in die andere, `tests/integration/srtParity.test.ts` vergleicht beide.
- Claude bekommt bei `cut propose --claude` nur Satztext mit Satznummern. Nichts hinzufügen, was darüber hinausgeht (keine Pfade, keine Projektnamen, keine Zeiten).
- Eine Montage kann seit Stufe 7a: Ausschnitte aus mehreren Clips in freier Reihenfolge, Untertitel aus deren Transkripten, Bauchbinden, Texteinblendungen, Logo, Bildausschnitt je Ausschnitt. Seit Stufe 7b außerdem: Musik und Geräusche (Beginn an einem Ausschnitt, Stück der Datei, Lautstärke, Ein- und Ausblenden) und die Lautstärke des Originaltons je Ausschnitt. Seit Stufe 7c außerdem: Zeitlupe, Standbild, Bilder über dem Video (erscheinen, fallen, von der Seite hereinfahren), die Effekte Zoomfahrt, Zoom-Schlag, Blitz, Farbversatz, Schwarzweiß, Farbkraft und Vignette und Untertitel im Schlagzeilen-Stil. Seit Stufe 7d in der Oberfläche: Montage anlegen, Ausschnitte über die Sätze eines Clips wählen und ordnen, Ton und Bilder hochladen und einsetzen, Vorschau, Freigabe, Entwurf und Export. Ein Video, das damit auskommt, entsteht im Studio und nicht mit einem Skript: Clips importieren und transkribieren, `montage new`, Ausschnitte von Hand in `montage.json` eintragen (Zeiten aus dem Transkript des Clips), Ton und Bilder mit `montage material` hineinkopieren und unter `audio` und `images` eintragen, `montage show` und `montage check`, Entwurf zeigen, Freigabe abwarten, exportieren. Das Brückenvideo ist so nachgebaut: Schnittliste, Skripte und Messung liegen als Beispiel unter `analysis/montage-probe-7c/`.
- Material (Ton und Bilder) kommt nur über `montage material` oder das Hochladen in der Oberfläche (beides `importMaterial`) in eine Montage, nie durch Kopieren von Hand über eine vorhandene Datei: Die Freigabe hängt an Größe und Prüfsumme jeder Datei. Das Studio erzeugt keine Musik und keine Bilder und lädt nichts aus dem Netz.
- Die Liste der Effekte ist fest und bleibt es, bis der Nutzer etwas anderes sagt: kein Wackeln, kein Zoom-Pulsieren zu jedem Untertitel, kein farbiges Blitzen (der Blitz ist weiß), keine Überblendungen und Wischer. Ein neuer Effekt braucht einen Eintrag in `montageEffectSchema`, seine Wirkung in `clipLook` mit Unit-Test, das Zeichnen in `MontageClipLayer.tsx` mit Render-Test und eine Zeile in `montageReview.ts`. Die Qualitätsprüfung rechnet mit derselben `clipLook`, sie braucht dafür nichts Eigenes.
- Vorschau und Video rechnen den Ton an zwei Stellen: `trackVolume` und `<Audio>` in der Komposition, `soundMixGraph` für FFmpeg. Was am Ton dazukommt, gehört in beide. `tests/render/montageSound.test.ts` rendert beide Wege und misst Pegel und Einsätze an Sinustönen (`toneLevel` in `tests/render/helpers.ts`), `tests/integration/soundMix.test.ts` prüft das Mischen auf den Abtastwert genau.
- `montage.json` wird von Hand geschrieben, auch von Claude nach der Regie des Nutzers, oder vom Nutzer in der Oberfläche zusammengestellt. Was Claude schreibt, ist ein Vorschlag wie beim Schnittplan: Freigeben (`montage approve` oder der Knopf in der Oberfläche) kann nur der Nutzer, an einer echten Montage also nie selbst freigeben. Der Dienst schreibt die Datei beim Anlegen, bei der Freigabe und wenn die Oberfläche ihren Inhalt speichert (`saveMontageContent`). Zum Ausprobieren eine Kopie der Clip-Projekte in einer eigenen Wurzel benutzen (`projects/<clip>/project.json`, `transcript.json`, `media/working.mp4`, dazu `config/` und `assets/`).
- Die Oberfläche bearbeitet von der Schnittliste nur Ausschnitte (Sätze, Reihenfolge, Zeiten, Notiz, Lautstärke, Tempo, bei einem vorhandenen Standbild Zeitpunkt und Länge), Tonspuren und Bilder. Bauchbinden, Texteinblendungen, Effekte, der Stil der Untertitel, der Bildausschnitt je Ausschnitt, ein neues Standbild und `motionSec` eines Bildes stehen weiter von Hand in der Datei, die Gestaltung in der `edit.json` der Montage. Die Oberfläche zeigt das in der Vorschau, nennt es unter der Schnittliste (`otherContent`) und speichert es unverändert mit (`contentOf`). Kommt etwas davon in die Oberfläche, gehört die Änderung als reine Funktion mit Unit-Test nach `src/ui/montageEditing.ts`. Vorschläge von Claude, welche Sätze in welche Reihenfolge gehören, gibt es mit Absicht nicht: Die Regie bleibt beim Nutzer.
- Die Freigabe einer Montage kommt nie von der Seite: Eine Route, die die Schnittliste schreibt, nimmt nur `MontageContent` an und nennt den Stand, auf dem sie beruht (`base`). Eine neue schreibende Route der Montage hält das genauso und bekommt ihren Test in `tests/integration/serverMontage.test.ts`.
- Was eine Montage mit Absicht nicht kann: Überblendungen, Video im Video, mehrere Bildspuren, frei gezeichnete Bewegungen und farbige Tönungen. Braucht ein Zusammenschnitt etwas davon, entsteht er weiter außerhalb des Studios mit einem FFmpeg-Skript, am Code wird dafür nichts geändert. Auch dann gelten die festen Regeln: Clips über das Studio importieren und transkribieren und nur die Arbeitskopien lesen, Sprachschnitte nur zwischen Wörtern, jede Fassung der Schnittliste vom Nutzer bestätigen lassen. Schnittliste, Skripte, Material und Entwürfe liegen unter `analysis/<name>/` (Skripte in `skripte/`, nicht im Notizordner der Sitzung und nicht im Scratchpad, sonst lässt sich das Video später nicht wieder erzeugen), das fertige Video unter `output/<name>/`. Am Ende `studio qc --file` laufen lassen und das Ergebnis berichten.

## Stolpersteine

Gemessene Fallen stehen in [docs/STOLPERSTEINE.md](docs/STOLPERSTEINE.md), nach Bereich geordnet (Abhängigkeiten und Versionen, Transkription, Windows und Skripte, Rendern mit Remotion, Ton und FFmpeg, Montage, Oberfläche und Prüfen im Browser). Vor einer Änderung den Abschnitt des Bereichs lesen. Immer gilt:

- Versionen bleiben: PyAV 18.x, TypeScript 5.9.x, alle `remotion`- und `@remotion/*`-Pakete in exakt derselben Version. Neue Pakete im Projekt installieren und in `package.json` eintragen.
- In PowerShell `studio.cmd` statt `npm run x -- --flag` benutzen, aus Git Bash `npx tsx src/services/cli.ts …`.
- Code mit `\n` oder `\\` in Zeichenketten nicht über Bash-Heredocs erzeugen, sondern mit dem Edit- oder Write-Werkzeug.
- `scripts/*.ps1` behalten ihr UTF-8-BOM, `start.bat` und `studio.cmd` bleiben reines ASCII, `start.bat` mit CRLF.
- Jeder Aufruf von Remotion, der einen Browser startet, bekommt `chromiumOptions: browserOptions(config)`.
- Maßgeblich für Lautheit und Spitzenpegel ist die Messung an der fertigen Datei, nicht der Wert, den `loudnorm` meldet.
- Während eines Exports läuft nichts Rechenintensives nebenher.
- Nach einer Prüfung im Browser oder mit `preview` und `ui`: offene Prozesse und Ports nachsehen, `.playwright-mcp/` löschen.
