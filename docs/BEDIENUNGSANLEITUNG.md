# VideoStudio: Bedienungsanleitung

Diese Anleitung reicht, um mit dem VideoStudio Videos zu machen, ohne Befehle zu tippen: starten, ein Video in fünf Schritten fertigstellen, mehrere Clips zu einer Montage zusammensetzen, Erklärfilme ansehen und anmerken, beenden. Alles Weitere (Kommandozeile, Dateiformate, Einstellungen, Messwerte) steht in der [README](../README.md).

Das Studio läuft vollständig auf dem eigenen Rechner. Es braucht kein Konto und keine Internetverbindung, und es ist nur von diesem Rechner aus erreichbar.

## 1. Einmal einrichten

Das ist nur auf einem neuen Rechner nötig oder nachdem der Projektordner frisch geholt wurde.

1. Die Programme installieren, die unter [Voraussetzungen](../README.md#voraussetzungen) stehen (Node.js, uv, FFmpeg).
2. Den Projektordner im Explorer öffnen, in die Adresszeile klicken, `powershell` eintippen und die Eingabetaste drücken. Es öffnet sich ein Fenster, das schon im richtigen Ordner steht.
3. Dort diese Zeile einfügen und bestätigen. Sie lädt rund 3 GB herunter und kann beliebig oft laufen:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
   ```

4. Wer das Studio vom Desktop aus starten will, legt mit dieser Zeile die Verknüpfung „VideoStudio“ an:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\verknuepfung.ps1
   ```

   Sie ändert sonst nichts am Rechner: keine Installation, kein Autostart. Wieder los wird man sie, indem man die Verknüpfung löscht. Wird der Projektordner später verschoben, die alte Verknüpfung löschen und die Zeile noch einmal ausführen.

Danach braucht es die Kommandozeile nicht mehr.

## 2. Starten

Doppelklick auf „VideoStudio“ auf dem Desktop. Ohne Verknüpfung geht dasselbe mit einem Doppelklick auf `start.bat` im Projektordner.

Es öffnen sich zwei Dinge:

- **Ein schwarzes Fenster mit dem Titel „VideoStudio“.** Das ist das Programm. Es bleibt offen, solange du arbeitest, und darf in die Taskleiste verkleinert werden.
- **Ein Tab im Browser** mit der Oberfläche, nach wenigen Sekunden. Die Adresse ist `http://127.0.0.1:5177`.

Was man dazu wissen sollte:

- **Ein zweiter Doppelklick startet kein zweites Studio.** Läuft es schon, öffnet sich nur die Oberfläche in einem neuen Tab, und das zweite schwarze Fenster schließt sich von selbst. So findest du auch zurück, wenn der Tab versehentlich zu ist.
- **Die Adresse merkt sich, wo du bist** (Projekt und Schritt). Zurück und Vor im Browser funktionieren, ein Lesezeichen führt wieder an dieselbe Stelle, solange das Studio läuft.
- **Steht in der Adresse eine andere Zahl als 5177,** war der Platz von einem anderen Programm belegt, und das Studio hat einen freien genommen. Es arbeitet ganz normal.

## 3. Beenden

1. Warten, bis kein Auftrag mehr läuft. Ein laufender Auftrag (Aufnehmen, Analyse, Rendern, Prüfen) steht mit seinem Fortschritt in der Leiste am unteren Rand.
2. Das schwarze Fenster schließen. Damit ist das Studio beendet.

Den Tab im Browser kannst du jederzeit schließen, das beendet nichts. Verloren geht beim Beenden nichts: Schnittentscheidungen speichert die Oberfläche sofort, Gestaltung und Schnittliste von selbst eine halbe Sekunde nach der letzten Änderung. Nur ein Auftrag, der beim Schließen noch läuft, bricht ab und muss beim nächsten Mal neu gestartet werden. Fertige Videos sind davon nicht betroffen.

## 4. Die Oberfläche auf einen Blick

- **Zwei Bereiche:** „Bibliothek“ zeigt die Erklärfilme (Abschnitt 7), dazu gehören „Anmerkungen“ und „Erscheinungsbild“, „Videos und Montagen“ alles Übrige. Gibt es auf dem Rechner einen Ordner mit Erklärfilmen, beginnt das Studio in der Bibliothek. Der Wechsel zwischen beiden verwirft nichts.
- **Startseite der Videos und Montagen:** die Projekte (je ein Video) und die Montagen (Zusammenschnitte aus mehreren Clips), dazu „Neues Video aufnehmen“ und „Neue Montage“.
- **Oben der Ablauf:** die Schritte mit ihrem Stand, daneben in einem Satz, was als Nächstes ansteht, und ein Knopf, der dorthin führt.
- **Rechts die Vorschau:** Sie zeigt das Bild, das später gerendert wird, und folgt jeder Änderung sofort. Damit sie flüssig läuft, muss der Tab im Vordergrund sein.
- **Unten die Leiste:** der laufende Auftrag mit Fortschritt. Es läuft immer nur ein Auftrag. Wer währenddessen einen zweiten startet, bekommt die Meldung „Es läuft bereits ein Auftrag“ und wartet, bis der erste fertig ist. In der Bibliothek lassen sich Bilder und Filme mit „Abbrechen“ beenden, alle anderen Aufträge nur durch Beenden des Programms.
- **Meldungen:** Erfolgsmeldungen verschwinden nach sechs Sekunden. Fehler und Hinweise bleiben stehen, bis du sie schließt, und nennen, was zu tun ist.

## 5. Ein Video in fünf Schritten

| Schritt | Was du tust | Was dabei entsteht |
|---|---|---|
| 1. Video | „Datei auswählen“ oder die Datei ins Fenster ziehen, auf Wunsch einen Namen vergeben, „Video aufnehmen“ | Ein Projekt mit einer Arbeitskopie. Das Original bleibt, wo es ist, und wird nie verändert |
| 2. Transkript | „Analyse starten“. Danach die Sätze durchlesen, einen falsch erkannten mit „Bearbeiten“ und „Korrektur speichern“ richtigstellen | Der gesprochene Text mit Zeitmarken und Vorschläge, was sich kürzen ließe |
| 3. Schnitt | Jeden Vorschlag ansehen und entscheiden: „Entfernen“ oder „Behalten“. Zum Schluss „Schnittplan freigeben“ | Ein freigegebener Schnittplan. Geschnitten wird erst beim Export, die Arbeitskopie bleibt ganz |
| 4. Gestaltung | Bildausschnitt, Untertitel, Farben, Logo, Bauchbinden und Texte einstellen | Das Aussehen dieses Videos. Jede Änderung ist sofort in der Vorschau zu sehen |
| 5. Export | „Vorschau rendern“ für einen schnellen Entwurf, „Finales Video exportieren“ für das fertige Video | Das fertige MP4 (1080 × 1920, 30 Bilder pro Sekunde) mit dem Ergebnis der Prüfung |

Auf dem Rechner, auf dem das Studio entstanden ist, dauert die Analyse eines Videos von knapp einer Minute 23 Sekunden, der Export des fertigen Videos knapp zwei Minuten und die Prüfung danach eine Viertelminute. Die Tabelle dazu steht in der README unter [Messwerte](../README.md#messwerte-auf-diesem-rechner).

Zu den einzelnen Schritten:

- **Schritt 2, Claude:** Das Häkchen „Zusätzlich Claude fragen“ ist freiwillig. Damit geht der Wortlaut der Sätze mit ihren Satznummern an Claude Code, sonst nichts: kein Bild, kein Ton, keine Namen, keine Zeiten. Ohne das Häkchen verlässt nichts den Rechner. Fehlt Claude Code, sagt die Oberfläche das, und die Vorschläge kommen aus den lokalen Regeln.
- **Schritt 2, Korrekturen:** Eine Korrektur ändert nur die Schreibweise, zum Beispiel einen Namen in den Untertiteln. Ändert sie die Zahl der Wörter, passt ein vorhandener Schnittplan nicht mehr, die Oberfläche warnt davor.
- **Schritt 3, ansehen:** „Ansehen“ spielt die Stelle ab. Die Vorschau hat drei Ansichten: „Ungeschnitten“, „Geplante Schnitte“ (alles, was nicht abgelehnt ist) und „Freigegeben“. Mit „Zeiten ändern“ verschiebst du Anfang und Ende eines Vorschlags, mit „Schnitt aufnehmen“ kommt ein eigener dazu. Eine Grenze mitten in einem Wort nimmt das Studio nicht an.
- **Schritt 3, Freigabe:** Jede Änderung am Plan nimmt die Freigabe zurück. Ohne Freigabe exportiert das Studio nichts Geschnittenes, nur das ganze Video. Schlägt die Analyse nichts vor, braucht es keine Freigabe.
- **Schritt 4, Vorgabe:** Was du einstellst, gilt für dieses Video. „Als Vorgabe für alle Videos speichern“ macht es nach einer Rückfrage zum Standard. Der Stand davor wird aufgehoben. Ein eigenes Logo kommt mit „Logo hinzufügen“ dazu.
- **Schritt 5, Ergebnis:** Unter „Fertige Videos“ lässt sich jedes Video abspielen, daneben steht, was die Prüfung gefunden hat (Format, Ton, Bild, Untertitel, Einblendungen). „Ergebnisordner öffnen“ zeigt die Datei im Explorer. Jeder Export bekommt eine neue Nummer, ein vorhandenes Video wird nie ersetzt.

## 6. Eine Montage in drei Schritten

Eine Montage setzt Ausschnitte aus mehreren Clips zu einem Video zusammen. Die Clips müssen vorher als Projekte da sein: aufgenommen und analysiert (Schritte 1 und 2 oben). Die Montage liest sie nur.

Auf der Startseite unter „Neue Montage“ einen Namen eintragen und „Montage anlegen“ wählen.

| Schritt | Was du tust |
|---|---|
| 1. Schnittliste | Unter „Ausschnitt hinzufügen“ einen Clip wählen, den ersten und den letzten Satz anklicken, mit „Auswahl anhören“ prüfen und mit „Als Ausschnitt anfügen“ übernehmen. Ausschnitte ansehen, nach vorn oder hinten schieben, Zeiten, Lautstärke und Tempo ändern, entfernen. Zum Schluss „Schnittliste freigeben“ |
| 2. Ton und Bilder | Musik, Geräusche und Bilder hochladen (auswählen oder ins Fenster ziehen), anhören und an dem Ausschnitt einsetzen, der gerade in der Vorschau läuft. Danach Beginn, Länge, Lautstärke, Ein- und Ausblenden oder Lage und Größe einstellen |
| 3. Export | „Entwurf rendern“ zum Ansehen, „Fertiges Video exportieren“ für das Ergebnis |

Was man dazu wissen sollte:

- **Die Grenzen eines Ausschnitts** legt das Studio in die Pausen vor dem ersten und nach dem letzten gewählten Satz, nie in ein Wort. Was die Prüfung an einem Ausschnitt findet, steht direkt bei ihm.
- **Freigabe:** Einen Entwurf gibt es auch ohne Freigabe, er ist dann im Bild gekennzeichnet. Das fertige Video gibt es nur mit freigegebener Schnittliste. Jede Änderung nimmt die Freigabe zurück.
- **Entfernen:** Wer einen Ausschnitt entfernt, entfernt auch Tonspuren und Bilder, die an ihm hängen. Die Oberfläche nennt vorher, was das ist, und fragt nach.
- **Material bleibt:** Eine hochgeladene Datei wird nie ersetzt und lässt sich in der Oberfläche nicht löschen. Musik und Bilder bringst du selbst mit, das Studio erzeugt keine und lädt nichts aus dem Netz.
- **Nicht alles geht im Browser.** Bauchbinden, Texteinblendungen, Effekte, ein neues Standbild, der Bildausschnitt je Ausschnitt und der Schlagzeilen-Stil der Untertitel stehen von Hand in der Datei der Schnittliste. Die Oberfläche zeigt sie in der Vorschau und lässt sie unverändert. Wie das geht, steht in der README unter [Montage aus mehreren Clips](../README.md#montage-aus-mehreren-clips).
- **Lautstärke:** Die Vorschau zeigt das Verhältnis der Tonspuren zueinander. Wie laut das Video insgesamt wird, zeigt erst der Export.

## 7. Die Bibliothek der Erklärfilme

Die Bibliothek zeigt alle Serien, Folgen und Szenen aus dem Ordner der Erklärfilme, dazu die fertigen Filme. In diesem Ordner ändert sie nur, was du unter „Ändern“ selbst änderst. Findet das Studio ihn nicht von selbst, fragt es einmal nach dem Pfad („Ordner übernehmen“).

- **Finden:** Das Suchfeld durchsucht Titel, Serie und gesprochenen Text. „Folgen“ und „Szenen“ wechseln zwischen ganzen Folgen und einzelnen Szenen, „Mit Anmerkungen“ zeigt nur, was offen ist, „Geplante zeigen“ auch Folgen ohne Szenen. „Weiterarbeiten“ führt zur zuletzt geöffneten Szene.
- **Bilder:** Solange es zu einer Szene kein Bild gibt, steht dort ihr Text. „Bilder dieser Folge berechnen“ zeichnet eine Folge, „Alle Bilder berechnen“ alle. Das geschieht auf dem eigenen Rechner und braucht je Folge ungefähr eine halbe bis eine Minute. Währenddessen kannst du weiterblättern. „Abbrechen“ unten beendet das Zeichnen, fertige Bilder bleiben, und der nächste Lauf macht dort weiter. Ändert sich eine Szene, zählt ihr Bild wieder als fehlend.
- **Ansehen:** Gibt es einen fertigen Film, spielt „Film abspielen“ ihn ab der gewählten Szene, auch mit der Leertaste. Die Pfeiltasten gehen zur vorigen und nächsten Szene, links neben dem Bild stehen alle Szenen der Folge. „Film“ und „Szenenbild“ wechseln die Ansicht.
- **Eine Szene bewegt ansehen:** „Szene abspielen“ zeigt die gewählte Szene mit Bewegung, Stimme und Klängen, auch ohne gerenderten Film. Der Rechner zeichnet sie dafür einmal ganz. Das dauert einige Sekunden, bei einer langen Szene mit mehreren Personen eine halbe Minute; beim nächsten Mal ist sie gleich da. Übergänge, Kapitelkarten und Hintergrundmusik gehören zum ganzen Film und fehlen hier. Gibt es zu einer Szene noch keine Sprachaufnahme, läuft sie ohne Stimme, und unter dem Bild steht ein Hinweis. „Szene schließen“ führt zum Bild zurück.
- **Ändern:** Der Reiter „Ändern“ zeigt rechts, was sich an der Szene ändern lässt. Jede Änderung ist sofort gespeichert und das Bild wird neu gezeichnet. „Rückgängig“ nimmt die letzte zurück, auch mehrmals. „Vorher“ zeigt das zuletzt berechnete Szenenbild.
  - **Text im Bild:** Eine Karte lässt sich im Bild ziehen oder mit den Pfeiltasten verschieben. Ihren Text änderst du rechts. Bei „Erscheint“ und „Verschwindet“ klickst du im gesprochenen Text unter dem Bild auf das Wort.
  - **Motiv:** „Anderes Motiv wählen“ zeigt die Motive als kleine Bilder. Suchen lässt sich nach Name, Nummer oder Bedeutung, „Gruppe“ grenzt die Auswahl ein, „Weitere zeigen“ setzt sie fort. Angeboten wird nur, was zur Szene passt.
  - **Bild:** Kamera, Tageszeit und Wetter und die Mienen der Personen.
  - **Ton und Pausen:** Musik leiser oder schweigend, Pausen zwischen den Sätzen, Klang und Geräusch zum Motiv. Klang, Geräusch und Pausen sind mit „Szene abspielen“ zu hören, die Musik erst im gerenderten Film.
  - **Tafeln:** Auf der Titeltafel stehen neben dem Text auch Motiv und Ausschnitt des Vorschaubilds.
  - Den gesprochenen Text ändert der Editor nicht, er gehört zur Aufnahme.
- **Regeln prüfen:** Prüft alle geänderten Szenen der Folge nach den Regeln der Zeichenbibliothek. Das dauert bis zu einer Minute. Ein Klick auf eine genannte Szene führt dorthin.
- **Anmerken:** Der Reiter „Anmerken“ nimmt Hinweise auf, die der Editor nicht umsetzen kann. Ein Klick ins Bild merkt sich die Stelle, der Text kommt rechts dazu, „Anmerkung speichern“ hält beides fest. Ohne Klick gilt die Anmerkung der ganzen Szene.
- **Abnehmen:** „Szene passt“ hält den Stand der Szene fest und geht zur nächsten. Ändert sich die Szene später, verfällt die Abnahme.
- **Film rendern:** Der Knopf oben rechts öffnet das Feld zum Rendern. „Vor dem Rendern“ nennt, was noch fehlt, etwa Szenen ohne Aufnahme oder ohne Abnahme. Das hindert dich nicht, nur eine nicht gezeichnete Szene tut es. „Entwurf“ hat die halbe Auflösung und ist zum Ansehen da, „Fertiger Film“ die volle, mit Untertiteldateien, getrennten Tonspuren und Prüfung. „Rendern starten“ zeichnet die Szenen, setzt die Hintergrundmusik und rendert. Unten steht, wie weit es ist, „Abbrechen“ beendet es, ohne etwas Halbes zu hinterlassen. Solange es läuft, sollte der Rechner nichts anderes Schweres tun, und das Fenster des Studios muss offen bleiben.
  - Danach zeigt „Film ansehen“ den neuen Film. Bei einem fertigen Film stehen darunter die Befunde der Prüfung, ein Klick auf die Zeit führt zur Stelle. Jede Fassung bleibt im Ordner `output` erhalten, die Bibliothek zeigt die neueste.
- **Weitergeben:** Unter „Anmerkungen“ stehen alle zusammen. „Für die Bearbeitung kopieren“ legt die offenen als Text in die Zwischenablage, „Als Datei speichern“ lädt sie als Datei herunter. Mit „Erledigt“ verschwindet eine Anmerkung aus der Liste, „Erledigte zeigen“ holt sie zurück.
- **Änderungen sichern:** In der Übersicht steht, ob Änderungen nur auf diesem Rechner liegen. „Änderungen sichern“ legt sie auf GitHub in einem eigenen Zweig ab, dazu gehören Szenen, Tafeln, Vorschaubilder und gespeicherte Erscheinungsbilder. Andere geänderte Dateien bleiben unberührt. In den gemeinsamen Stand kommen die Änderungen dadurch noch nicht.
- **Neuesten Stand holen:** Holt, was sich bei den Erklärfilmen, der Zeichenbibliothek und am Programm getan hat. Eigene Änderungen bleiben erhalten. Ist dieselbe Datei hier und auf GitHub verschieden geändert, nennt die Meldung sie, und es ändert sich nichts. Ist das Programm neuer geworden, bittet eine Meldung um den Neustart.

### Das Erscheinungsbild einer anderen Organisation

Der Bereich „Erscheinungsbild“ öffnet den CI-Editor. Er stellt ein, wie ein Erklärfilm für eine andere Organisation aussieht: Farben, Schriften, Karten, Wortmarke und Claim. Figuren und Zeichnungen bleiben dieselben und nehmen die neuen Farben an.

- **Beginnen:** „Beginnen mit“ bietet eine Vorlage oder ein Profil, das schon auf diesem Rechner liegt. „Profil hochladen“ nimmt eine ZIP-Datei oder die einzelnen Dateien.
- **Einstellen:** Die Standbilder ändern sich sofort mit. „Prüfung“ nennt, was noch nicht geht, etwa zu wenig Kontrast.
- **Speichern:** „Profil speichern“ legt es im Ordner der Erklärfilme ab. Liegt unter derselben Kennung schon ein anderes, wird es erst ersetzt, wenn du „Vorhandenes ersetzen“ drückst. Oben steht, ob der gezeigte Stand gespeichert ist. Ungespeichertes bleibt in diesem Browser erhalten, auch wenn du den Bereich wechselst. Öffnest du ein anderes Profil, holt „Zurückholen“ in der Meldung deine Änderungen wieder.
- **Frühere Fassungen:** Was beim Speichern ersetzt wird, bleibt erhalten, je Profil die letzten zwanzig. „Frühere Fassungen“ öffnet eine davon. Gespeichert wird sie erst mit „Profil speichern“.
- **Rendern:** Unter „Film“ wählst du die Probe von 47 Sekunden oder eine Folge, unter „Fassung“ Entwurf oder fertigen Film. „Speichern und rendern“ startet den Lauf, Fortschritt und „Abbrechen“ stehen unten. Der Film erscheint danach auf derselben Seite und liegt im Ordner `output`. An der Folge selbst ändert sich nichts, und in der Bibliothek bleibt ihr eigener Film stehen.

Zum Zeichnen braucht der Rechner Python und den Ordner der Zeichenbibliothek neben dem Ordner der Erklärfilme. Fehlt etwas, nennt die Oberfläche die Befehle, die es einrichten.

## 8. Wo liegt was

Alle Daten liegen im Projektordner. Im Git-Repository steht nur das Programm: Videos, Projekte und Ergebnisse gibt es nur auf diesem Rechner. Wer sie sichern will, sichert diese Ordner selbst. Für Änderungen an Erklärfilmen gibt es in der Bibliothek „Änderungen sichern“.

| Ordner | Inhalt |
|---|---|
| `output/<name>/` | die fertigen Videos, fortlaufend nummeriert (`<name>-v001.mp4`) |
| `projects/<name>/` | ein Projekt oder eine Montage: Arbeitskopie, Transkript, Schnittplan oder Schnittliste, Gestaltung, Entwürfe unter `renders/`, bei einer Montage Ton und Bilder unter `material/` |
| `analysis/<name>/` | Berichte zu Export und Prüfung, aufgehobene frühere Stände |
| `input/` | Kopien der Videos, die im Browser hochgeladen wurden |
| `analysis/bibliothek/` | Szenenbilder, Anmerkungen und Abnahmen der Bibliothek |
| `config/design.json` | die Gestaltung, die für alle Videos gilt |
| `assets/logos/` | hochgeladene Logos |

## 9. Wenn etwas nicht klappt

| Was du siehst | Was los ist | Was hilft |
|---|---|---|
| Das schwarze Fenster meldet „Die Einrichtung fehlt noch“ | Die Pakete sind nicht installiert | Die Einrichtung aus Abschnitt 1 ausführen |
| Das schwarze Fenster zeigt einen Fehler und wartet auf eine Taste | Das Studio konnte nicht starten | Die Meldung lesen, sie nennt den Grund. Was auf dem Rechner fehlt, zeigt `.\studio.cmd check-env` |
| Der Browser öffnet sich nicht | Windows konnte ihn nicht starten | Die Adresse aus dem schwarzen Fenster von Hand in den Browser eintragen |
| Die Seite ist nicht erreichbar | Das schwarze Fenster ist geschlossen | Das Studio neu starten |
| „Es läuft bereits ein Auftrag“ | Es läuft immer nur einer | Warten, bis die Leiste unten fertig meldet |
| Der Export liefert das ganze Video statt des geschnittenen | Der Schnittplan ist nicht freigegeben oder passt nicht mehr zum Transkript | Im Schritt Schnitt entscheiden und freigeben, oder die Schnitte neu vorschlagen lassen |
| Bei einer Montage ist „Fertiges Video exportieren“ gesperrt | Die Schnittliste ist nicht freigegeben, oder die Prüfung hat einen Fehler gefunden. Der Grund steht darüber | Im Schritt Schnittliste den Befund beim Ausschnitt lesen, beheben, freigeben |
| Unter der Vorschau einer Montage steht, dass nicht gespeichert wird | Die Schnittliste wurde inzwischen an anderer Stelle geändert (zweites Fenster, von Hand) | Den Knopf „Änderungen verwerfen und die Datei neu laden“ benutzen |
| In der Bibliothek steht „Das Bild ließ sich nicht berechnen“ | Diese Szene hat einen Fehler in ihrer Beschreibung | Der Grund steht dahinter. Nach der Korrektur die Bilder der Folge neu berechnen |
| „Neuesten Stand holen“ nennt Dateien, die verschieden geändert sind | Hier und auf GitHub wurde dieselbe Szene geändert | „Änderungen sichern“ drücken und beide Fassungen von Claude zusammenführen lassen |
| Die Vorschau ruckelt oder bleibt stehen | Der Tab liegt im Hintergrund, der Browser bremst ihn | Den Tab in den Vordergrund holen |
| Die Prüfung eines fertigen Videos meldet einen Fehler | Format, Ton, Bild oder Untertitel weichen ab | Die Einzelheiten stehen beim Video. Erklärt sind die Prüfpunkte in der README unter [Qualitätsprüfung](../README.md#qualitätsprüfung) |
| Nach einer Aktualisierung des Programms sieht die Oberfläche aus wie vorher | Seite und Programm laden Änderungen nicht von selbst nach | Das Studio beenden, neu starten und die Seite neu laden |

## 10. Drei Regeln, auf die du dich verlassen kannst

- **Originale werden nie verändert.** Das Studio liest die Quelldatei nur und arbeitet mit einer Kopie.
- **Geschnitten wird nur, was du freigegeben hast.** Schnitte sind Vorschläge in einem eigenen Plan, jeder wird einzeln entschieden, und der Schnitt entsteht erst beim Export.
- **Verarbeitet wird auf diesem Rechner.** Die einzige Ausnahme ist das freiwillige Häkchen für Claude in Schritt 2, und dann geht nur Text hinaus.
