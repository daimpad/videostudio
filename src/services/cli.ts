import {parseArgs} from 'node:util';
import type {CutMode} from '../shared/cutplan';
import {qcLines} from '../shared/qc';
import {loadStudioConfig} from './config';
import {CUT_USAGE, runCutCommand} from './cutCli';
import {checkEnvironment} from './env/checkEnv';
import {isMontage, listMontages} from './montage/montage';
import {renderMontage, renderMontageStills, runMontagePreview} from './montage/renderMontage';
import {MONTAGE_USAGE, runMontageCommand} from './montageCli';
import {projectPaths} from './paths';
import {importVideo} from './projects/importVideo';
import {listProjects} from './projects/store';
import {runFileQc} from './qc/fileQc';
import {runQc} from './qc/runQc';
import {normalizationLabel} from './render/loudness';
import {runPreview} from './render/preview';
import {renderProject, type RenderProjectResult, type RenderStage} from './render/renderProject';
import {renderExplainer, writeExplainerTimeline} from './render/renderExplainer';
import {renderProjectStills} from './render/renderStills';
import {startOrJoinStudio} from '../server/start';
import {transcribeProject} from './transcribe/transcribeProject';
import {measureWordTimes} from './transcribe/wordTimes';

// Steuerung per Kommandozeile. Dieselben Dienste stehen hinter der Oberfläche (studio ui).
const root = process.env.VIDEOSTUDIO_ROOT ?? process.cwd();

const USAGE = `VideoStudio

  studio ui [--port <nr>] [--no-open]    Oberfläche im Browser öffnen (Ende mit Strg+C)
  studio check-env                       Werkzeuge und Umgebung prüfen
  studio import <video> [--name "Name"]  Video als Projekt anlegen (Original wird nur gelesen)
  studio transcribe <projekt>            Projekt lokal transkribieren
  studio list                            Projekte auflisten
  studio still <projekt> --at <sek> ...  Einzelbilder des fertigen Videos zur Kontrolle rendern
  studio preview <projekt>               Vorschau im Remotion Studio öffnen (Ende mit Strg+C)
  studio render <projekt> [--draft]      Video exportieren: 1080 x 1920, 30 fps, MP4
                                         --draft: schneller, verkleinerter Entwurf
  studio qc <projekt> [--export <nr>]    Fertiges Video prüfen: Format, Ton, Bild, Untertitel, Einblendungen
                                         (läuft nach jedem Export von selbst, ohne Angabe: das neueste Video)
  studio qc --file <video>               Ein Video prüfen, das nicht aus dem Studio stammt (zum Beispiel eine Montage):
                                         Format, Lautheit, Schwarz- und Standbild. Die Datei wird nur gelesen.

Schnittplan (geschnitten wird erst beim Rendern und nur nach Freigabe):
${CUT_USAGE}
Schnitte bei render, still und preview:
  ohne Angabe                            Der freigegebene Schnittplan wird angewendet. Ist er nicht freigegeben,
                                         bricht render ab, still und preview zeigen das ungeschnittene Video.
  --cut-preview                          Geplante Schnitte ansehen, im Bild als nicht freigegeben gekennzeichnet
                                         (bei render nur zusammen mit --draft)
  --uncut                                Ohne Schnitte, auch wenn ein Plan freigegeben ist

Erklärfilm im Querformat (1920 x 1080), Vorschau aus Szenenplan und Sprechertext:
  studio erklaer <szenenliste.tsv> [--name "Name"] [--draft] [--mit-untertitel] [--musik <datei>] [--profil <profil.json>]
                                         Eine Tafel je Szene, Dauer aus dem Szenenplan. Der Sprechertext kommt als
                                         SRT-Datei neben den Film, nie ins Bild; --mit-untertitel zeichnet ihn nur
                                         für eine Prüffassung zusätzlich ins Bild.
                                         Nennt die Spalte szenendatei eine gezeichnete Szene, spielt der Film deren
                                         Bilder und Klänge (Klänge direkt aus den genannten Dateien, ohne Kopie).
                                         Text- und Szenendateien liegen relativ zur Szenenliste. Ergebnis unter
                                         output/<name>/, Angaben und Bericht dazu unter analysis/<name>/.
                                         --musik mischt eine Hintergrundmusik dazu, die für den Zeitplan dieses Films
                                         gesetzt ist (Begleitdatei <datei>.json daneben).
                                         --profil gibt dem Film ein anderes Erscheinungsbild: Farben, Schriften, Karten
                                         und Claim aus einem CI-Profil. Seine Szenendateien sind mit demselben Profil
                                         gezeichnet, sonst bricht der Befehl ab.
  studio erklaer <szenenliste.tsv> --zeitplan [--name "Name"] [--profil <profil.json>]
                                         Schreibt nur den Zeitplan des Films nach analysis/<name>/, ohne zu rendern:
                                         Szenen, Wörter, Stimme und Klänge mit ihren Zeiten, für die Hintergrundmusik.
  studio wortzeiten <aufnahme> [--name "Name"]
                                         Wortzeiten einer Aufnahme mit Whisper messen, wenn keine Zeitmarken der
                                         Vertonung vorliegen. Die Aufnahme wird nur gelesen. Ergebnis unter
                                         analysis/wortzeiten/<name>.woerter.json, in der Form der Zeitmarken von
                                         ElevenLabs ({"words": [{"text", "type", "start", "end"}]}, Sekunden).

Montage aus mehreren Clips (die Clips bleiben Projekte, die Schnittliste steht in projects/<name>/montage.json):
${MONTAGE_USAGE}
  preview, still, render und qc nehmen statt eines Projekts auch eine Montage. Ein fertiges Video gibt es erst nach
  der Freigabe der Schnittliste. Ein Entwurf (--draft) geht vorher und ist im Bild als nicht freigegeben gekennzeichnet.
`;

const CUT_FLAGS = {'cut-preview': {type: 'boolean'}, uncut: {type: 'boolean'}} as const;

/** Liest --cut-preview und --uncut. null heißt: Beide zusammen ergeben keinen Sinn. */
function cutModeOf(values: {'cut-preview'?: boolean; uncut?: boolean}): CutMode | null {
  if (values['cut-preview'] && values.uncut) return null;
  return values['cut-preview'] ? 'vorschau' : values.uncut ? 'ohne' : 'freigegeben';
}

const CUT_FLAG_CONFLICT = 'Bitte nur eine der beiden Angaben verwenden: --cut-preview oder --uncut.\n\n';

const MONTAGE_WITHOUT_CUT_FLAGS =
  'Eine Montage hat keinen Schnittplan, --cut-preview und --uncut gibt es hier nicht. ' +
  'Was sie zeigt, steht in ihrer Schnittliste. Ohne Freigabe ist jeder Entwurf im Bild gekennzeichnet.';

function progressLine(text: string) {
  if (process.stdout.isTTY) {
    process.stdout.write(`\r${text.padEnd(60)}`);
  }
}

const seconds = (ms: number | undefined) => `${((ms ?? 0) / 1000).toFixed(1)} s`;

async function commandCheckEnv(): Promise<number> {
  const checks = await checkEnvironment(root, await loadStudioConfig(root));
  for (const check of checks) {
    console.log(`${check.ok ? '[ok]    ' : check.optional ? '[fehlt] ' : '[FEHLT] '}${check.label}: ${check.detail}`);
    if (!check.ok && check.hint) console.log(`         -> ${check.hint}`);
  }
  // Freiwillige Ergänzungen wie Claude Code dürfen fehlen.
  return checks.every((check) => check.ok || check.optional) ? 0 : 1;
}

async function commandImport(args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({args, options: {name: {type: 'string'}}, allowPositionals: true});
  if (positionals.length !== 1) {
    console.error('Bitte genau eine Videodatei angeben.\n\n' + USAGE);
    return 2;
  }
  const config = await loadStudioConfig(root);
  const project = await importVideo(root, config, {
    sourcePath: positionals[0],
    name: values.name,
    onProgress: (stage, percent) => progressLine(`${stage}: ${percent} %`),
  });
  progressLine('');
  const video = project.workingInfo!.video!;
  const paths = projectPaths(root, project.id);
  console.log(`\nProjekt angelegt: ${project.id} ("${project.name}")`);
  console.log(`  Quelle:       ${project.source.path} (unverändert, SHA-256 ${project.source.sha256.slice(0, 12)}…)`);
  console.log(`  Arbeitskopie: ${paths.workingVideo}`);
  console.log(`                ${video.displayWidth}x${video.displayHeight}, ${video.nominalFps} fps konstant, ${project.workingInfo!.durationSec.toFixed(2)} s`);
  console.log(`  Dauer Import: ${seconds(project.steps.import.durationMs)}`);
  for (const warning of project.warnings) console.log(`  Hinweis:      ${warning.message}`);
  return 0;
}

async function commandTranscribe(args: string[]): Promise<number> {
  const {positionals} = parseArgs({args, allowPositionals: true});
  if (positionals.length !== 1) {
    console.error('Bitte genau eine Projektkennung angeben (siehe "studio list").\n\n' + USAGE);
    return 2;
  }
  const config = await loadStudioConfig(root);
  const slug = positionals[0];
  console.log(`Transkribiere "${slug}" mit ${config.whisper.model} (${config.whisper.computeType}, CPU) …`);
  const transcript = await transcribeProject(root, config, slug, {
    onProgress: (percent) => progressLine(`Transkription: ${percent} %`),
  });
  progressLine('');
  const paths = projectPaths(root, slug);
  console.log(`\nFertig: ${transcript.words.length} Wörter in ${transcript.sentences.length} Sätzen, Sprache ${transcript.language}`);
  console.log(`  Tonlänge:     ${transcript.durationSec.toFixed(1)} s`);
  console.log(`  Modell laden: ${transcript.timing.modelLoadSec} s`);
  console.log(`  Erkennung:    ${transcript.timing.transcribeSec} s (${transcript.timing.realtimeFactor}-fache Echtzeit)`);
  console.log(`  Transkript:   ${paths.transcriptJson}`);
  console.log(`  Untertitel:   ${paths.transcriptSrt}`);
  return 0;
}

const RENDER_STAGES: Record<RenderStage, string> = {
  vorbereiten: 'Vorbereiten',
  rendern: 'Rendern',
  ton: 'Ton anpassen',
  pruefung: 'Prüfen',
  qualitaet: 'Qualität prüfen',
};

async function commandRender(args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({args, options: {draft: {type: 'boolean'}, ...CUT_FLAGS}, allowPositionals: true});
  if (positionals.length !== 1) {
    console.error('Bitte genau eine Projektkennung angeben (siehe "studio list").\n\n' + USAGE);
    return 2;
  }
  const cuts = cutModeOf(values);
  if (cuts === null) {
    console.error(CUT_FLAG_CONFLICT + USAGE);
    return 2;
  }
  const config = await loadStudioConfig(root);
  const slug = positionals[0];
  const onProgress = (stage: RenderStage, percent: number) => progressLine(`${RENDER_STAGES[stage]}: ${percent} %`);
  if (await isMontage(root, slug)) {
    if (cuts !== 'freigegeben') {
      console.error(MONTAGE_WITHOUT_CUT_FLAGS);
      return 2;
    }
    console.log(values.draft ? `Rendere Entwurf der Montage "${slug}" …` : `Exportiere die Montage "${slug}" …`);
    return printRenderResult(slug, await renderMontage(root, config, slug, {draft: values.draft, onProgress}));
  }
  console.log(
    cuts === 'vorschau' ? `Rendere Schnittvorschau von "${slug}" …` : values.draft ? `Rendere Entwurf von "${slug}" …` : `Exportiere "${slug}" …`,
  );
  return printRenderResult(slug, await renderProject(root, config, slug, {draft: values.draft, cuts, onProgress}));
}

/** Gibt aus, was ein Export ergeben hat. Einzelnes Video und Montage unterscheiden sich nur in der Zeile zum Schnitt. */
function printRenderResult(slug: string, {output, subtitles, reportFile, report, qc, qcError}: RenderProjectResult): number {
  progressLine('');
  const video = report.outputInfo.video;
  console.log(`\n${report.verification.ok ? 'Fertig' : 'Geschrieben, aber die Prüfung meldet Abweichungen'}: ${output}`);
  if (video) {
    console.log(`  Format:      ${video.displayWidth} x ${video.displayHeight}, ${video.nominalFps} fps, ${video.codec}, ${(video.durationSec ?? report.outputInfo.durationSec).toFixed(2)} s, ${(report.outputInfo.sizeBytes / 1_000_000).toFixed(1)} MB`);
  }
  if (report.outputInfo.audio) {
    console.log(`  Ton:         ${report.outputInfo.audio.codec}, ${report.outputInfo.audio.sampleRate} Hz`);
  }
  if (report.loudness) {
    const {inputLufs, outputLufs, outputTruePeakDb, normalization, fileLufs, fileTruePeakDb, encodePasses, peakHold} = report.loudness;
    // Gezeigt wird, was an der fertigen Datei gemessen wurde, also nach der AAC-Kodierung.
    console.log(
      outputLufs === null
        ? `  Lautheit:    ${normalization}`
        : `  Lautheit:    ${inputLufs} LUFS -> ${fileLufs ?? outputLufs} LUFS, Spitze ${fileTruePeakDb ?? outputTruePeakDb} dBTP (${normalizationLabel(normalization)})`,
    );
    if (peakHold !== undefined) {
      console.log(`               Vorher hat ein Begrenzer die Spitzen der Mischung um bis zu ${peakHold.reductionDb} dB zurückgenommen, damit alle Stellen um denselben Betrag angepasst werden.`);
    }
    if (encodePasses !== undefined && encodePasses > 1) {
      console.log(`               Der Ton wurde ${encodePasses}-mal kodiert, bis die fertige Datei die Spitzengrenze einhielt.`);
    }
  }
  if (report.cuts) {
    const {mode, applied, removedSec, cutPointsSec, fadeMs} = report.cuts;
    if (mode === 'ohne') {
      console.log('  Schnitt:     keiner, das Video ist ungeschnitten');
    } else {
      console.log(
        `  Schnitt:     ${mode === 'vorschau' ? 'SCHNITTVORSCHAU, nicht freigegeben. ' : 'freigegebener Schnittplan. '}` +
          `${applied.length === 1 ? '1 Vorschlag' : `${applied.length} Vorschläge`} angewendet, ${removedSec.toFixed(1).replace('.', ',')} s entfernt, ` +
          `${cutPointsSec.length === 1 ? '1 Schnittstelle' : `${cutPointsSec.length} Schnittstellen`}` +
          (fadeMs === null ? '' : `, Tonblende ${fadeMs} ms`),
      );
    }
  }
  if (report.montage) {
    const {approved, clips, cutPointsSec, fadeMs} = report.montage;
    const projects = new Set(clips.map((clip) => clip.project)).size;
    console.log(
      `  Montage:     ${approved ? 'freigegebene Schnittliste. ' : 'ENTWURF, Schnittliste nicht freigegeben. '}` +
        `${clips.length === 1 ? '1 Ausschnitt' : `${clips.length} Ausschnitte`} aus ${projects === 1 ? '1 Clip' : `${projects} Clips`}, ` +
        `${cutPointsSec.length === 1 ? '1 Schnittstelle' : `${cutPointsSec.length} Schnittstellen`}` +
        (fadeMs === null ? '' : `, Tonblende ${fadeMs} ms`),
    );
    if (report.montage.sound) {
      const {tracks, clipGains} = report.montage.sound;
      const changed = clipGains.filter((entry) => entry.gainDb !== 0).length;
      const parts = [
        ...(tracks.length === 0 ? [] : [`${tracks.length === 1 ? '1 Tonspur' : `${tracks.length} Tonspuren`} unter den Originalton gemischt`]),
        ...(changed === 0 ? [] : [`Originalton in ${changed === 1 ? '1 Ausschnitt' : `${changed} Ausschnitten`} lauter oder leiser gestellt`]),
      ];
      console.log(`  Tonmischung: ${parts.join(', ')}`);
    }
  }
  if (subtitles) console.log(`  Untertitel:  ${subtitles}`);
  console.log(`  Dauer:       ${seconds(report.timing.totalMs)} gesamt, davon Rendern ${seconds(report.timing.renderMs)} (${report.timing.renderFps} Bilder pro Sekunde)`);
  console.log(`  Bericht:     ${reportFile}`);
  for (const warning of report.warnings) console.log(`  Hinweis:     ${warning}`);
  for (const problem of report.verification.problems) console.log(`  ABWEICHUNG:  ${problem}`);
  if (qc !== null) {
    console.log('');
    for (const line of qcLines(qc.report)) console.log(line);
    console.log(`  Prüfbericht: ${qc.reportFile}`);
  }
  if (qcError !== null) console.log(`\nDie Qualitätsprüfung lief nicht: ${qcError}\nNachholen mit: studio qc ${slug}`);
  return report.verification.ok && qc?.report.status !== 'fehler' ? 0 : 1;
}

/** Prüft ein Video, das nicht aus dem Studio stammt: Format, Ton und Bild, ohne die Angaben eines Exports. */
async function commandFileQc(file: string): Promise<number> {
  const config = await loadStudioConfig(root);
  console.log(`Prüfe die Datei ${file} …`);
  const {report, reportFile} = await runFileQc(root, config, file, {onProgress: (percent) => progressLine(`Datei prüfen: ${percent} %`)});
  progressLine('');
  console.log('');
  for (const line of qcLines({exportFile: report.fileName, checks: report.checks})) console.log(line);
  console.log(`  Prüfbericht: ${reportFile}`);
  console.log(`  Dauer:       ${seconds(report.durationMs)}`);
  return report.status === 'fehler' ? 1 : 0;
}

async function commandQc(args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({args, options: {export: {type: 'string'}, file: {type: 'string'}}, allowPositionals: true});
  if (values.file !== undefined) {
    if (positionals.length !== 0 || values.export !== undefined) {
      console.error('Mit --file wird genau eine Datei geprüft, ohne Projektkennung und ohne --export: studio qc --file "output\\montage\\video.mp4"\n\n' + USAGE);
      return 2;
    }
    return commandFileQc(values.file);
  }
  const version = values.export === undefined ? undefined : Number(values.export);
  if (positionals.length !== 1 || (version !== undefined && (!Number.isInteger(version) || version < 1))) {
    console.error('Bitte eine Projektkennung angeben, auf Wunsch mit der Nummer des Exports: studio qc mein-video --export 2\n\n' + USAGE);
    return 2;
  }
  const config = await loadStudioConfig(root);
  const slug = positionals[0];
  console.log(`Prüfe ${version === undefined ? 'das neueste fertige Video' : `den Export Nummer ${version}`} von "${slug}" …`);
  const {report, reportFile} = await runQc(root, config, slug, {
    exportVersion: version,
    onProgress: (percent) => progressLine(`Qualität prüfen: ${percent} %`),
  });
  progressLine('');
  console.log('');
  for (const line of qcLines(report)) console.log(line);
  console.log(`  Prüfbericht: ${reportFile}`);
  console.log(`  Dauer:       ${seconds(report.durationMs)}`);
  return report.status === 'fehler' ? 1 : 0;
}

async function commandStill(args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({args, options: {at: {type: 'string', multiple: true}, ...CUT_FLAGS}, allowPositionals: true});
  const times = (values.at ?? []).map((value) => Number(value.replace(',', '.')));
  if (positionals.length !== 1 || times.length === 0 || times.some((time) => !Number.isFinite(time) || time < 0)) {
    console.error('Bitte eine Projektkennung und mindestens eine Zeit in Sekunden angeben, zum Beispiel: studio still mein-video --at 3 --at 12.5\n\n' + USAGE);
    return 2;
  }
  const cuts = cutModeOf(values);
  if (cuts === null) {
    console.error(CUT_FLAG_CONFLICT + USAGE);
    return 2;
  }
  const config = await loadStudioConfig(root);
  const montage = await isMontage(root, positionals[0]);
  if (montage && cuts !== 'freigegeben') {
    console.error(MONTAGE_WITHOUT_CUT_FLAGS);
    return 2;
  }
  console.log(`Rendere ${times.length === 1 ? 'ein Standbild' : `${times.length} Standbilder`} von "${positionals[0]}" …`);
  const onWarnings = (warnings: string[]) => {
    for (const warning of warnings) console.log(`  Hinweis: ${warning}`);
  };
  const images = montage
    ? await renderMontageStills(root, config, positionals[0], times, {onWarnings})
    : await renderProjectStills(root, config, positionals[0], times, {cuts, onWarnings});
  for (const image of images) console.log(`  ${image}`);
  return 0;
}

async function commandPreview(args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({
    args,
    options: {'no-open': {type: 'boolean'}, port: {type: 'string'}, ...CUT_FLAGS},
    allowPositionals: true,
  });
  if (positionals.length !== 1) {
    console.error('Bitte genau eine Projektkennung angeben (siehe "studio list").\n\n' + USAGE);
    return 2;
  }
  const cuts = cutModeOf(values);
  if (cuts === null) {
    console.error(CUT_FLAG_CONFLICT + USAGE);
    return 2;
  }
  const config = await loadStudioConfig(root);
  const montage = await isMontage(root, positionals[0]);
  if (montage && cuts !== 'freigegeben') {
    console.error(MONTAGE_WITHOUT_CUT_FLAGS);
    return 2;
  }
  const options = {
    open: !values['no-open'],
    port: values.port === undefined ? undefined : Number(values.port),
    onReady: ({warnings}: {warnings: string[]}) => {
      console.log(`Starte die Vorschau von "${positionals[0]}" im Remotion Studio. Beenden mit Strg+C.`);
      console.log(
        montage
          ? 'Änderungen an der Schnittliste (montage.json), an edit.json oder design.json werden nach einem Neustart der Vorschau sichtbar.'
          : 'Änderungen an edit.json, design.json oder am Schnittplan werden nach einem Neustart der Vorschau sichtbar.',
      );
      for (const warning of warnings) console.log(`Hinweis: ${warning}`);
    },
    onLine: (line: string) => console.log(line),
  };
  if (montage) await runMontagePreview(root, config, positionals[0], options);
  else await runPreview(root, config, positionals[0], {cuts, ...options});
  return 0;
}

async function commandUi(args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({args, options: {'no-open': {type: 'boolean'}, port: {type: 'string'}}, allowPositionals: true});
  const port = values.port === undefined ? undefined : Number(values.port);
  if (positionals.length > 0 || (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535))) {
    console.error('Aufruf: studio ui [--port <nr>] [--no-open]\n\n' + USAGE);
    return 2;
  }
  console.log('Starte das VideoStudio …');
  const open = !values['no-open'];
  const {url, server} = await startOrJoinStudio(root, {port, open});
  if (server === null) {
    // Ein zweiter Start (zum Beispiel ein zweiter Doppelklick) macht kein zweites Studio auf denselben Daten auf.
    console.log(`\nDas VideoStudio läuft schon: ${url}`);
    console.log(open ? 'Die Oberfläche ist im Browser geöffnet. Ein zweites Mal gestartet wird es nicht.' : 'Ein zweites Mal gestartet wird es nicht.');
    return 0;
  }
  console.log(`\nDie Oberfläche läuft: ${url}`);
  console.log('Sie ist nur von diesem Rechner aus erreichbar. Beenden: dieses Fenster schließen oder Strg+C.');
  await new Promise<void>((resolve) => process.once('SIGINT', () => resolve()));
  console.log('\nBeende das VideoStudio …');
  await server.close();
  return 0;
}

async function commandList(): Promise<number> {
  const projects = await listProjects(root);
  const montages = await listMontages(root);
  if (projects.length === 0 && montages.length === 0) {
    console.log('Noch keine Projekte. Anlegen mit: studio import <video>');
    return 0;
  }
  for (const project of projects) {
    console.log(`${project.id.padEnd(32)} Transkript: ${project.steps.transcribe.status.padEnd(8)} ${project.name}`);
  }
  if (montages.length > 0) {
    if (projects.length > 0) console.log('');
    console.log('Montagen (Stand der Freigabe: studio montage list):');
    for (const montage of montages) {
      console.log(`${montage.id.padEnd(32)} ${(montage.clips.length === 1 ? '1 Ausschnitt' : `${montage.clips.length} Ausschnitte`).padEnd(20)} ${montage.name}`);
    }
  }
  return 0;
}

async function commandExplainer(args: string[]): Promise<number> {
  const sceneList = args.find((arg, index) => !arg.startsWith('--') && !['--name', '--musik', '--profil'].includes(args[index - 1]));
  if (!sceneList) {
    console.error('Bitte die Szenenliste angeben: studio erklaer <szenenliste.tsv> [--name "Name"] [--draft] [--mit-untertitel] [--musik <datei>] [--profil <profil.json>] [--zeitplan]');
    return 2;
  }
  const nameIndex = args.indexOf('--name');
  const name = nameIndex >= 0 ? args[nameIndex + 1] : undefined;
  const profileIndex = args.indexOf('--profil');
  const profile = profileIndex >= 0 ? args[profileIndex + 1] : undefined;
  if (profileIndex >= 0 && (profile === undefined || profile.startsWith('--'))) {
    console.error('Bitte nach --profil die Datei des CI-Profils angeben.');
    return 2;
  }
  if (args.includes('--zeitplan')) {
    const {file, timeline} = await writeExplainerTimeline({root, config: await loadStudioConfig(root), sceneList, name, profile});
    console.log(`Zeitplan: ${file}`);
    console.log(`${timeline.scenes.length} Abschnitte, ${(timeline.frames / timeline.fps).toFixed(1).replace('.', ',')} s. Es wurde nichts gerendert.`);
    return 0;
  }
  const musicIndex = args.indexOf('--musik');
  const music = musicIndex >= 0 ? args[musicIndex + 1] : undefined;
  if (musicIndex >= 0 && (music === undefined || music.startsWith('--'))) {
    console.error('Bitte nach --musik die Tondatei der Hintergrundmusik angeben.');
    return 2;
  }
  let last = -1;
  const result = await renderExplainer({
    root,
    config: await loadStudioConfig(root),
    sceneList,
    name,
    draft: args.includes('--draft'),
    music,
    profile,
    // Untertitel stehen nie im Bild, nur in der SRT-Datei. --ohne-untertitel ist deshalb die Vorgabe und bleibt erlaubt.
    captionsInPicture: args.includes('--mit-untertitel'),
    onProgress: (percent) => {
      if (percent >= last + 10 || percent === 100) {
        last = percent;
        console.log(`Rendern: ${percent} %`);
      }
    },
  });
  const minutes = Math.floor(result.durationSec / 60);
  const seconds = Math.round(result.durationSec % 60);
  console.log(`Vorschau: ${result.output}`);
  const voice = result.voicePieces > 0 ? `, ${result.voicePieces === 1 ? '1 Stück' : `${result.voicePieces} Stücke`} Stimme` : '';
  const drawn = result.drawnScenes > 0 ? ` (${result.drawnScenes} gezeichnet, ${result.sounds === 1 ? '1 Klang' : `${result.sounds} Klänge`}${voice})` : '';
  const frames = result.frameCards > 0 ? `, davon ${result.frameCards === 1 ? '1 Rahmenkarte' : `${result.frameCards} Rahmenkarten`}` : '';
  const clips = result.clips > 0 ? `, ${result.clips === 1 ? '1 Einspieler' : `${result.clips} Einspieler`}` : '';
  const loose = result.drawnScenes === 0 && result.sounds > 0 ? `, ${result.sounds === 1 ? '1 Klang' : `${result.sounds} Klänge`}` : '';
  const cards = result.chapterCards > 0 ? `, ${result.chapterCards === 1 ? '1 Kapitelkarte' : `${result.chapterCards} Kapitelkarten`}` : '';
  const transitions = result.transitions > 0 ? `, ${result.transitions === 1 ? '1 Übergang' : `${result.transitions} Übergänge`}` : '';
  console.log(`${result.scenes} Szenen${drawn}${frames}${clips}${loose}${cards}${transitions}, ${minutes}:${String(seconds).padStart(2, '0')} Minuten. Angaben: ${result.props}`);
  if (result.music) console.log('Hintergrundmusik dazugemischt.');
  console.log(result.loudnessAdjusted ? 'Lautheit eingestellt.' : 'Lautheit gemessen, nicht eingestellt (ohne Stimme oder Entwurf).');
  for (const warning of result.warnings) console.log(`Hinweis: ${warning}`);
  if (result.subtitles) console.log(`Untertitel: ${result.subtitles}${args.includes('--mit-untertitel') ? ' (auch im Bild, nur zum Durchsehen)' : ''}`);
  if (result.webVtt) console.log(`Untertitel für die Webseite: ${result.webVtt}`);
  if (result.stems.length > 0) console.log(`Getrennte Tonspuren: ${result.stems.join(', ')}`);
  if (result.transcript) console.log(`Transkript für die Webseite: ${result.transcript}`);
  console.log(`Bericht: ${result.report}`);
  return 0;
}

async function commandWordTimes(args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({args, options: {name: {type: 'string'}}, allowPositionals: true});
  if (positionals.length !== 1) {
    console.error('Bitte genau eine Aufnahme angeben: studio wortzeiten "aufnahmen\\szene-03.mp3" [--name "Name"]\n\n' + USAGE);
    return 2;
  }
  const config = await loadStudioConfig(root);
  console.log(`Messe die Wortzeiten mit ${config.whisper.model} (${config.whisper.computeType}, CPU) …`);
  const {file, wordTimes} = await measureWordTimes(root, config, positionals[0], {
    name: values.name,
    onProgress: (percent) => progressLine(`Transkription: ${percent} %`),
  });
  progressLine('');
  const last = wordTimes.words[wordTimes.words.length - 1];
  console.log(`\nFertig: ${wordTimes.words.length === 1 ? '1 Wort' : `${wordTimes.words.length} Wörter`} bis ${last.end.toFixed(2)} s, Sprache ${wordTimes.language}`);
  console.log(`  Wortzeiten: ${file}`);
  return 0;
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case 'ui':
      return commandUi(rest);
    case 'check-env':
      return commandCheckEnv();
    case 'import':
      return commandImport(rest);
    case 'transcribe':
      return commandTranscribe(rest);
    case 'list':
      return commandList();
    case 'render':
      return commandRender(rest);
    case 'qc':
      return commandQc(rest);
    case 'still':
      return commandStill(rest);
    case 'preview':
      return commandPreview(rest);
    case 'cut':
      return runCutCommand(root, await loadStudioConfig(root), rest, {log: (line) => console.log(line), error: (line) => console.error(line)});
    case 'erklaer':
      return commandExplainer(rest);
    case 'wortzeiten':
      return commandWordTimes(rest);
    case 'montage':
      return runMontageCommand(root, await loadStudioConfig(root), rest, {log: (line) => console.log(line), error: (line) => console.error(line)});
    default:
      console.log(USAGE);
      return command ? 2 : 0;
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: Error) => {
    console.error(`\nFehler: ${error.message}`);
    process.exitCode = 1;
  },
);
