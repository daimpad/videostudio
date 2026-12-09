import type {StudioConfig} from '../shared/config';
import {OUTPUT_FORMAT} from '../shared/format';
import type {MontageFinding} from '../shared/montageCheck';
import {findingCounts} from '../shared/montageReview';
import type {CommandIo} from './cutCli';
import type {Size} from '../shared/framing';
import {MONTAGE_FRAME} from '../shared/montageCheck';
import {importMaterial, listMaterial, type ListedMaterial} from './montage/material';
import {approveMontageProject, createMontageProject, inspectMontage, listMontages, readMontage, type MontageState} from './montage/montage';
import {projectPaths} from './paths';

/**
 * Die Befehle "studio montage …": Schnittliste anlegen, ansehen, prüfen, freigeben, Ton und Bilder hineinlegen.
 * Hier steht nur das Gespräch mit dem Nutzer. Die Arbeit macht src/services/montage/montage.ts.
 * Die Ausschnitte selbst kommen von Hand oder über die Oberfläche in projects/<name>/montage.json, dafür gibt es bewusst
 * keinen Befehl: So bleibt die Datei die eine Stelle, an der die Schnittliste steht.
 */

export const MONTAGE_USAGE = `  studio montage new "<Name>"            Montage anlegen: eine leere Schnittliste in projects/<name>/montage.json
  studio montage show <name>             Schnittliste mit dem Gesprochenen und allen Befunden anzeigen
  studio montage check <name>            Nur die Prüfung: Liegt ein Schnitt mitten in einem Wort, fehlt ein Clip?
  studio montage approve <name>          Schnittliste freigeben. Erst danach entsteht das fertige Video.
  studio montage material <name>         Musik, Geräusche und Bilder der Montage auflisten
  studio montage material <name> "<Datei>" [--name <dateiname>]
                                         Ton oder Bild als Kopie in die Montage legen
                                         (Ton: mp3, wav, m4a, flac, ogg; Bild: png, webp, jpg, jpeg)
  studio montage list                    Montagen auflisten
`;

const FPS = OUTPUT_FORMAT.fps;

interface Context {
  root: string;
  config: StudioConfig;
  io: CommandIo;
}

const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');
const clipCount = (count: number) => (count === 1 ? '1 Ausschnitt' : `${count} Ausschnitte`);

function usageError(context: Context, message: string): number {
  context.io.error(`${message}\n\n${MONTAGE_USAGE}`);
  return 2;
}

const findingLine = (finding: MontageFinding) =>
  `  ${finding.clipId === null ? '' : `${finding.clipId}: `}${finding.level === 'fehler' ? 'FEHLER' : 'Hinweis'}: ${finding.message}`;

/** Sagt, was als Nächstes zu tun ist. Der Weg zur Freigabe soll nie geraten werden müssen. */
function nextSteps(state: MontageState): string[] {
  const {slug, check, approval, paths} = state;
  if (state.montage.clips.length === 0) {
    return [
      'Ausschnitte kommen von Hand in die Schnittliste, je Ausschnitt ein Eintrag unter "clips":',
      '  {"id": "c01", "project": "<clip>", "startSec": 1.5, "endSec": 4.8, "note": "Begrüßung"}',
      `  Datei:        ${paths.montageFile}`,
      '  Clips:        studio list   (Zeiten und Text eines Clips stehen in seinem Transkript)',
      `  Danach:       studio montage show ${slug}`,
    ];
  }
  if (!check.renderable) {
    return [
      `Die Schnittliste lässt sich so noch nicht zeigen. Bitte die Fehler in ${paths.montageFile} beheben, dann: studio montage show ${slug}`,
    ];
  }
  if (check.errors > 0) {
    return [
      'Nächste Schritte:',
      `  Anhören:      studio render ${slug} --draft   (Entwurf, im Bild als nicht freigegeben gekennzeichnet)`,
      `  Beheben:      ${paths.montageFile}`,
      '  Freigeben geht erst, wenn die Prüfung keinen Fehler mehr meldet.',
    ];
  }
  if (approval.approved) {
    return [`Die Schnittliste ist freigegeben. Exportieren: studio render ${slug}   (Entwurf: --draft)`];
  }
  return [
    'Nächste Schritte:',
    `  Vorschau:     studio preview ${slug}`,
    `  Entwurf:      studio render ${slug} --draft   (im Bild als nicht freigegeben gekennzeichnet)`,
    `  Ändern:       ${paths.montageFile}`,
    `  Freigeben:    studio montage approve ${slug}   (erst nach dem Ansehen, danach entsteht das fertige Video)`,
  ];
}

async function commandNew(context: Context, args: string[]): Promise<number> {
  if (args.length !== 1 || args[0].trim() === '') {
    return usageError(context, 'Bitte einen Namen für die Montage angeben: studio montage new "Mein Zusammenschnitt"');
  }
  const montage = await createMontageProject(context.root, args[0]);
  const state = await readMontage(context.root, context.config, montage.id);
  context.io.log(`Montage angelegt: ${montage.id} ("${montage.name}")`);
  context.io.log(`  Schnittliste: ${state.paths.montageFile}`);
  for (const line of nextSteps(state)) context.io.log(line);
  return 0;
}

async function commandShow(context: Context, slug: string): Promise<number> {
  const state = await readMontage(context.root, context.config, slug);
  context.io.log(state.text);
  context.io.log('');
  context.io.log(`  Schnittliste: ${state.paths.montageFile}`);
  context.io.log(`  Als Text:     ${state.paths.montageReviewFile}`);
  for (const line of nextSteps(state)) context.io.log(line);
  return 0;
}

async function commandCheck(context: Context, slug: string): Promise<number> {
  const state = await readMontage(context.root, context.config, slug);
  const {check, montage} = state;
  const length = check.timeline === null ? '' : `, ${decimal(check.timeline.durationInFrames / FPS, 1)} s`;
  context.io.log(`Schnittliste "${montage.name}" (${slug}): ${clipCount(montage.clips.length)}${length}`);
  context.io.log(`Prüfung: ${findingCounts(check)}`);
  for (const finding of check.findings) context.io.log(findingLine(finding));
  if (!state.approval.approved && state.approval.reason !== 'offen') context.io.log(`Freigabe: ${state.approval.message}`);
  for (const line of nextSteps(state)) context.io.log(line);
  return check.errors > 0 ? 1 : 0;
}

async function commandApprove(context: Context, slug: string): Promise<number> {
  const state = await approveMontageProject(context.root, context.config, slug);
  const {check} = state;
  context.io.log(`Die Schnittliste von "${slug}" ist freigegeben: ${clipCount(state.montage.clips.length)}, ${decimal((check.timeline?.durationInFrames ?? 0) / FPS, 1)} s.`);
  for (const finding of check.findings) context.io.log(findingLine(finding));
  context.io.log(`  Abgelegt:     ${state.archivedTo}`);
  context.io.log('  Die Freigabe gilt für genau diesen Stand. Jede Änderung an der Schnittliste nimmt sie zurück.');
  context.io.log(`  Exportieren:  studio render ${slug}   (Entwurf: --draft)`);
  return 0;
}

/** Zeigt, wie eine Tondatei in der Schnittliste steht. Die Werte sind ein Anfang, kein Vorschlag für die Mischung. */
function audioExample(slug: string, file: string, paths: {montageFile: string}): string[] {
  return [
    'In die Schnittliste kommt die Datei von Hand, je Tonspur ein Eintrag unter "audio":',
    `  {"id": "m1", "clip": "<Ausschnitt>", "offsetSec": 0, "file": ${JSON.stringify(file)}, "gainDb": -12, "fadeInSec": 0.5, "fadeOutSec": 1}`,
    '  "clip" und "offsetSec" sagen, wo die Tonspur beginnt. "fromSec" und "durationSec" wählen einen Teil der Datei.',
    `  Datei:        ${paths.montageFile}`,
    `  Danach:       studio montage show ${slug}`,
  ];
}

const pixels = (picture: Size) => `${picture.width} × ${picture.height} px`;

/** Zeigt, wie ein Bild in der Schnittliste steht: in seiner eigenen Breite, höchstens so breit wie das Video, in der Bildmitte. */
function imageExample(slug: string, file: string, picture: Size, paths: {montageFile: string}): string[] {
  const width = Math.min(picture.width, MONTAGE_FRAME.width);
  return [
    'In die Schnittliste kommt das Bild von Hand, je Bild ein Eintrag unter "images":',
    `  {"id": "b1", "clip": "<Ausschnitt>", "offsetSec": 0, "file": ${JSON.stringify(file)}, "width": ${width}, ` +
      `"centerX": ${MONTAGE_FRAME.width / 2}, "centerY": ${MONTAGE_FRAME.height / 2}, "motion": "erscheinen"}`,
    `  "clip" und "offsetSec" sagen, wann das Bild kommt. "width" ist seine Breite im Video (${MONTAGE_FRAME.width} × ${MONTAGE_FRAME.height}), die Höhe folgt aus der Datei.`,
    '  "centerX" und "centerY" sind seine Mitte. "motion": keine, erscheinen, fallen, von-links, von-rechts.',
    `  Datei:        ${paths.montageFile}`,
    `  Danach:       studio montage show ${slug}`,
  ];
}

const fileCount = (count: number) => (count === 1 ? '1 Datei' : `${count} Dateien`);

/** Die Zeilen einer Gruppe in der Liste des Materials: Name und was über die Datei zu wissen ist, bündig untereinander. */
function materialRows(files: ListedMaterial[], describe: (entry: ListedMaterial) => string): string[] {
  const width = Math.max(...files.map((entry) => entry.file.length));
  return files.map((entry) => `  ${entry.file.padEnd(width)}  ${describe(entry)}`);
}

async function commandMaterial(context: Context, slug: string, source: string | null, name: string | undefined): Promise<number> {
  const paths = projectPaths(context.root, slug);
  if (source === null) {
    const files = await listMaterial(context.root, context.config, slug);
    if (files.length === 0) {
      context.io.log(`Die Montage "${slug}" hat noch kein Tonmaterial. Bilder liegen dort auch keine.`);
      context.io.log(`  Hineinlegen:  studio montage material ${slug} "<Datei>"   (Musik, Geräusch oder Bild: Die Datei wird kopiert, die Quelle bleibt unverändert)`);
      return 0;
    }
    const sounds = files.filter((entry) => entry.kind === 'ton');
    const pictures = files.filter((entry) => entry.kind === 'bild');
    if (sounds.length > 0) {
      context.io.log(`Tonmaterial von "${slug}": ${fileCount(sounds.length)}`);
      for (const row of materialRows(sounds, (entry) => (entry.durationSec === null ? 'nicht als Ton lesbar' : `${decimal(entry.durationSec, 1)} s`))) context.io.log(row);
    }
    if (pictures.length > 0) {
      context.io.log(`Bilder von "${slug}": ${fileCount(pictures.length)}`);
      for (const row of materialRows(pictures, (entry) => (entry.picture === null ? 'nicht als Bild lesbar' : pixels(entry.picture)))) context.io.log(row);
    }
    context.io.log(`  Ordner:       ${paths.materialDir}`);
    return 0;
  }
  const imported = await importMaterial(context.root, context.config, slug, source, {name});
  const measured = imported.picture !== null ? pixels(imported.picture) : `${decimal(imported.durationSec ?? 0, 1)} s`;
  if (imported.copied) {
    context.io.log(`${imported.kind === 'bild' ? 'Bild' : 'Tonmaterial'} abgelegt: ${imported.file} (${measured})`);
    context.io.log(`  Kopie:        ${imported.target}`);
    context.io.log('  Die Quelle bleibt unverändert.');
  } else {
    context.io.log(`Diese Datei liegt schon im Materialordner: ${imported.file} (${measured})`);
    context.io.log(`  Datei:        ${imported.target}`);
  }
  const example = imported.picture !== null ? imageExample(slug, imported.file, imported.picture, paths) : audioExample(slug, imported.file, paths);
  for (const line of example) context.io.log(line);
  return 0;
}

/** Zerlegt "material <name> [<Datei>] [--name <dateiname>]". Eine Zeichenkette ist die Fehlermeldung. */
function materialArgs(args: string[]): {slug: string; source: string | null; name: string | undefined} | string {
  const positional: string[] = [];
  let name: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--name') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) return 'Nach --name fehlt der Dateiname, unter dem die Kopie abgelegt wird.';
      name = value;
      index++;
    } else if (arg.startsWith('--')) {
      return `Unbekannte Angabe: ${arg}`;
    } else {
      positional.push(arg);
    }
  }
  if (positional.length === 0 || positional.length > 2) {
    return 'Aufruf: studio montage material <name> ["<Datei>" [--name <dateiname>]]';
  }
  if (positional.length === 1 && name !== undefined) {
    return '--name gilt nur zusammen mit einer Datei: studio montage material <name> "<Datei>" --name <dateiname>';
  }
  return {slug: positional[0], source: positional[1] ?? null, name};
}

async function commandList(context: Context): Promise<number> {
  const montages = await listMontages(context.root);
  if (montages.length === 0) {
    context.io.log('Noch keine Montagen. Anlegen mit: studio montage new "<Name>"');
    return 0;
  }
  for (const montage of montages) {
    // Der Stand der Freigabe wird am jetzigen Inhalt gemessen, nicht am Wort in der Datei.
    let status: string;
    try {
      const {approval} = await inspectMontage(context.root, context.config, montage.id);
      status = approval.approved ? 'freigegeben' : approval.reason === 'geaendert' ? 'geändert' : approval.reason;
    } catch {
      status = 'nicht lesbar';
    }
    context.io.log(`${montage.id.padEnd(32)} ${status.padEnd(12)} ${clipCount(montage.clips.length).padEnd(16)} ${montage.name}`);
  }
  return 0;
}

export async function runMontageCommand(root: string, config: StudioConfig, args: string[], io: CommandIo): Promise<number> {
  const context: Context = {root, config, io};
  const [command, ...rest] = args;
  switch (command) {
    case 'new':
      return commandNew(context, rest);
    case 'list':
      return rest.length === 0 ? commandList(context) : usageError(context, 'Aufruf: studio montage list');
    case 'material': {
      const parsed = materialArgs(rest);
      if (typeof parsed === 'string') return usageError(context, parsed);
      return commandMaterial(context, parsed.slug, parsed.source, parsed.name);
    }
    case 'show':
    case 'check':
    case 'approve': {
      if (rest.length !== 1) {
        return usageError(context, 'Bitte genau eine Montage angeben (siehe "studio montage list").');
      }
      // Prüft die Kennung, bevor irgendetwas gelesen wird.
      projectPaths(root, rest[0]);
      if (command === 'show') return commandShow(context, rest[0]);
      if (command === 'check') return commandCheck(context, rest[0]);
      return commandApprove(context, rest[0]);
    }
    default:
      return usageError(context, command === undefined ? 'Bitte einen Befehl angeben.' : `Unbekannter Befehl: montage ${command}`);
  }
}
