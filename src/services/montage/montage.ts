import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {OUTPUT_FORMAT} from '../../shared/format';
import type {MediaInfo} from '../../shared/media';
import {
  approvalContent,
  approvalState,
  approveMontage,
  createMontage,
  montageSchema,
  usedMaterial,
  usedProjects,
  type Montage,
  type MontageApprovalState,
  type MontageBasis,
  type MontageCurrent,
} from '../../shared/montage';
import {checkMontage, type MontageCheck, type MontageSourceInfo} from '../../shared/montageCheck';
import {formatMontage} from '../../shared/montageReview';
import {sourceFrameCount} from '../../shared/renderProps';
import {SLUG_PATTERN} from '../../shared/slug';
import type {Transcript} from '../../shared/transcript';
import {formatIssues} from '../../shared/validation';
import {probeFile, type ProbeFile} from '../ffmpeg/probe';
import {finalizeFile, partialPath, writeJsonAtomic, writeTextAtomic} from '../files';
import {projectPaths, type ProjectPaths} from '../paths';
import {loadProject, uniqueSlug} from '../projects/store';
import {loadTranscript} from '../projects/transcript';
import {nextVersionIn, versionedName} from '../render/outputNames';
import {readMaterialFile, type MeasureOptions, type MontageMaterialFile} from './material';

/**
 * Die Schnittliste einer Montage: anlegen, lesen, prüfen, freigeben.
 * Eine Montage ist ein Ordner projects/<name>/ mit montage.json und ohne project.json. Ihre Clips bleiben gewöhnliche
 * Projekte, von denen hier nur Arbeitskopie und Transkript gelesen werden. Musik, Geräusche und Bilder liegen als Kopie im Materialordner
 * der Montage (material.ts) und werden hier ebenfalls nur gelesen. Geschrieben wird allein in den Ordner der Montage
 * und nach analysis/<name>/. Die Schnittliste selbst ändert der Nutzer: von Hand in der Datei (oder Claude in seinem Auftrag)
 * oder in der Oberfläche. Dieser Dienst schreibt sie beim Anlegen, bei der Freigabe und wenn die Oberfläche ihren Inhalt
 * speichert (saveMontageContent). Die Freigabe selbst entsteht nur über approveMontageProject.
 */

const FPS = OUTPUT_FORMAT.fps;

/** Dateiname der abgelegten Freigaben in analysis/<name>/. */
const APPROVED_PREFIX = 'schnittliste-freigabe';
const PREVIOUS_PREFIX = 'schnittliste-vor-aenderung';

/** Ein Clip-Projekt, so wie die Montage es vorfindet. */
export interface MontageProjectSource extends MontageSourceInfo {
  project: string;
  /** Die Arbeitskopie des Clips. Sie wird nur gelesen. */
  workingVideo: string;
  /** Frisch ausgelesene Angaben zur Arbeitskopie. null, wenn Projekt oder Arbeitskopie fehlen. */
  working: MediaInfo | null;
  transcript: Transcript | null;
}

export interface MontageState {
  slug: string;
  paths: ProjectPaths;
  montage: Montage;
  /** Die Clip-Projekte der Schnittliste nach Kennung. */
  sources: Map<string, MontageProjectSource>;
  /** Die Ton- und Bilddateien der Schnittliste nach Dateiname, so wie sie im Materialordner liegen oder fehlen. */
  material: Map<string, MontageMaterialFile>;
  check: MontageCheck;
  /** Der jetzige Stand, mit dem eine Freigabe verglichen wird. */
  current: MontageCurrent;
  /** Gilt die gespeicherte Freigabe für diesen Stand? */
  approval: MontageApprovalState;
  /** Die Schnittliste als lesbarer Text, so wie sie in analysis/<name>/schnittliste.txt steht. */
  text: string;
}

export interface MontageChangeOptions {
  /** Zeitpunkt der Änderung. Nur in Tests gesetzt. */
  now?: string;
}

const timestamp = (options: MontageChangeOptions) => options.now ?? new Date().toISOString();
const exists = (target: string) => fs.access(target).then(() => true, () => false);

/** Ist der Name eine Montage? Sonst ist er ein Clip-Projekt oder unbekannt. */
export async function isMontage(root: string, slug: string): Promise<boolean> {
  return SLUG_PATTERN.test(slug) && (await exists(projectPaths(root, slug).montageFile));
}

/** Legt eine neue, leere Schnittliste an. Ein vergebener Name wird durchnummeriert, vorhandene Ordner werden nie ersetzt. */
export async function createMontageProject(root: string, name: string, options: MontageChangeOptions = {}): Promise<Montage> {
  const trimmed = name.trim();
  if (trimmed === '') {
    throw new Error('Die Montage braucht einen Namen.');
  }
  const slug = await uniqueSlug(root, trimmed);
  const montage = montageSchema.parse(createMontage({id: slug, name: trimmed, now: timestamp(options)}));
  await writeJsonAtomic(projectPaths(root, slug).montageFile, montage);
  return montage;
}

export async function loadMontage(root: string, slug: string): Promise<Montage> {
  const file = projectPaths(root, slug).montageFile;
  let content: string;
  try {
    content = await fs.readFile(file, 'utf8');
  } catch {
    if (await exists(projectPaths(root, slug).projectFile)) {
      throw new Error(`Montage nicht gefunden: "${slug}" ist ein Clip-Projekt und keine Montage. Montagen zeigt: studio montage list`);
    }
    throw new Error(`Montage nicht gefunden: ${slug}\nAnlegen mit: studio montage new "<Name>"`);
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (error) {
    throw new Error(`montage.json von "${slug}" ist kein gültiges JSON: ${(error as Error).message}\nDatei: ${file}`);
  }
  const result = montageSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`montage.json von "${slug}" ist ungültig:\n${formatIssues(result.error)}\nDatei: ${file}`);
  }
  if (result.data.id !== slug) {
    throw new Error(`montage.json nennt die Kennung "${result.data.id}", liegt aber im Ordner "${slug}". Beides muss gleich sein.\nDatei: ${file}`);
  }
  return result.data;
}

/** Alle Montagen mit lesbarer Schnittliste, neueste zuerst. */
export async function listMontages(root: string): Promise<Montage[]> {
  const entries = await fs.readdir(path.join(root, 'projects')).catch(() => [] as string[]);
  const montages: Montage[] = [];
  for (const entry of entries) {
    if (!(await isMontage(root, entry))) continue;
    try {
      montages.push(await loadMontage(root, entry));
    } catch {
      // Eine beschädigte Schnittliste meldet sich, sobald sie benutzt wird. Die Liste soll daran nicht scheitern.
    }
  }
  return montages.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Die Prüfsumme über den Inhalt einer Schnittliste. An ihr hängen die Freigabe und das Speichern aus der Oberfläche. */
export function montageFingerprint(montage: Montage): string {
  return createHash('sha256').update(approvalContent(montage), 'utf8').digest('hex');
}

/** Die Schnittliste auf der Platte ist nicht mehr die, auf der eine Änderung beruht. */
export class MontageConflictError extends Error {
  constructor(slug: string) {
    super(
      `Die Schnittliste von "${slug}" wurde inzwischen außerhalb der Oberfläche geändert. ` +
        'Damit dabei nichts verloren geht, wird sie nicht überschrieben. Bitte die Montage neu laden und die Änderung wiederholen.',
    );
    this.name = 'MontageConflictError';
  }
}

/** Der Inhalt einer Schnittliste, so wie er von außen kommt. Geprüft wird er beim Speichern als Ganzes. */
export type MontageContentInput = Record<'clips' | 'lowerThirds' | 'textOverlays' | 'audio' | 'effects' | 'images', unknown> & {captions?: unknown};

export interface SaveMontageOptions {
  /**
   * Die Prüfsumme des Stands, auf dem die Änderung beruht (montageFingerprint). Steht in der Datei inzwischen etwas anderes,
   * wird nichts geschrieben (MontageConflictError).
   */
  base?: string;
  /**
   * Hebt die Datei, wie sie vor dem Speichern war, unter der nächsten freien Nummer in analysis/<name>/ auf
   * (schnittliste-vor-aenderung-vNNN.json). Gedacht für einen Stand, den nicht die Oberfläche geschrieben hat: Was von Hand
   * entstanden ist, soll eine Änderung in der Oberfläche nicht spurlos ersetzen. Eine leere Schnittliste und ein Speichern,
   * das am Inhalt nichts ändert, heben nichts auf.
   */
  keepPrevious?: boolean;
}

const hasContent = (montage: Montage) =>
  [montage.clips, montage.lowerThirds, montage.textOverlays, montage.audio, montage.effects, montage.images].some((items) => items.length > 0);

/** Kopiert montage.json unverändert nach analysis/<name>/. Vorhandene Dateien werden nie ersetzt. */
async function keepPreviousList(paths: ReturnType<typeof projectPaths>): Promise<void> {
  await fs.mkdir(paths.analysisDir, {recursive: true});
  const version = await nextVersionIn([paths.analysisDir], PREVIOUS_PREFIX);
  const target = path.join(paths.analysisDir, versionedName(PREVIOUS_PREFIX, version, 'json'));
  await fs.copyFile(paths.montageFile, partialPath(target));
  await finalizeFile(partialPath(target), target);
}

/**
 * Speichert den Inhalt der Schnittliste: Ausschnitte, Einblendungen, Ton, Effekte, Bilder und den Stil der Untertitel.
 * Kennung, Name, Anlagezeit und die gespeicherte Freigabe bleiben, wie sie in der Datei stehen. Ob die Freigabe für den
 * neuen Inhalt noch gilt, entscheidet wie immer der Vergleich der Prüfsummen (approvalState).
 * Eine Schnittliste, die das Format nicht einhält, wird nicht geschrieben.
 */
export async function saveMontageContent(root: string, slug: string, content: MontageContentInput, options: SaveMontageOptions = {}): Promise<Montage> {
  const stored = await loadMontage(root, slug);
  if (options.base !== undefined && montageFingerprint(stored) !== options.base) {
    throw new MontageConflictError(slug);
  }
  const result = montageSchema.safeParse({
    version: stored.version,
    id: stored.id,
    name: stored.name,
    createdAt: stored.createdAt,
    clips: content.clips,
    lowerThirds: content.lowerThirds,
    textOverlays: content.textOverlays,
    audio: content.audio,
    effects: content.effects,
    images: content.images,
    ...(content.captions === undefined ? {} : {captions: content.captions}),
    approval: stored.approval,
  });
  if (!result.success) {
    throw new Error(`Die Schnittliste ist so nicht gültig und wurde nicht gespeichert:\n${formatIssues(result.error)}`);
  }
  const paths = projectPaths(root, slug);
  if (options.keepPrevious && hasContent(stored) && montageFingerprint(result.data) !== montageFingerprint(stored)) {
    await keepPreviousList(paths);
  }
  await writeJsonAtomic(paths.montageFile, result.data);
  return result.data;
}

/** Liest, was die Montage von einem Clip-Projekt braucht. Eine Montage zählt nicht als Clip. */
async function readSource(
  root: string,
  config: StudioConfig,
  project: string,
  probe: ProbeFile = probeFile,
): Promise<{source: MontageProjectSource; basis: MontageBasis | null}> {
  const paths = projectPaths(root, project);
  const missing: MontageProjectSource = {project, workingVideo: paths.workingVideo, exists: false, sourceFrames: null, working: null, transcript: null};
  if (!(await exists(paths.projectFile))) {
    return {source: missing, basis: null};
  }
  const loaded = await loadProject(root, project);
  const transcript = await loadTranscript(root, project);
  const basis: MontageBasis = {
    project,
    projectCreatedAt: loaded.createdAt,
    transcriptCreatedAt: transcript?.createdAt ?? null,
    wordCount: transcript?.words.length ?? 0,
  };
  if (!(await exists(paths.workingVideo))) {
    return {source: {...missing, exists: true, transcript}, basis};
  }
  const {info} = await probe(paths.workingVideo, config.tools.ffprobe);
  return {
    source: {project, workingVideo: paths.workingVideo, exists: true, sourceFrames: sourceFrameCount(info, FPS), working: info, transcript},
    basis,
  };
}

/** Ein Clip-Projekt, so wie eine Montage es vorfände: Arbeitskopie und Transkript. Schreibt nichts. */
export async function readMontageSource(root: string, config: StudioConfig, project: string, options: MeasureOptions = {}): Promise<MontageProjectSource> {
  return (await readSource(root, config, project, options.probe)).source;
}

/** Der Stand einer Montage, ohne etwas zu schreiben. */
async function inspect(root: string, config: StudioConfig, slug: string, montage: Montage, options: MeasureOptions = {}): Promise<MontageState> {
  const sources = new Map<string, MontageProjectSource>();
  const basis: MontageBasis[] = [];
  for (const project of usedProjects(montage)) {
    const read = await readSource(root, config, project, options.probe);
    sources.set(project, read.source);
    if (read.basis !== null) basis.push(read.basis);
  }
  const paths = projectPaths(root, slug);
  const material = new Map<string, MontageMaterialFile>();
  for (const file of usedMaterial(montage)) {
    material.set(file, await readMaterialFile(config, paths.materialDir, file, options));
  }
  const check = checkMontage(montage, sources, FPS, material);
  const current: MontageCurrent = {
    fingerprint: montageFingerprint(montage),
    basis,
    material: [...material.values()].flatMap((entry) =>
      entry.sizeBytes === null || entry.sha256 === null ? [] : [{file: entry.file, sizeBytes: entry.sizeBytes, sha256: entry.sha256}],
    ),
  };
  const approval = approvalState(montage, current);
  return {slug, paths, montage, sources, material, check, current, approval, text: formatMontage(montage, check, approval, FPS)};
}

/**
 * Der Stand einer Montage für Vorschau, Entwurf und Export: Schnittliste, Clips, Prüfung und ob die Freigabe gilt.
 * Schreibt nichts.
 */
export async function inspectMontage(root: string, config: StudioConfig, slug: string, options: MeasureOptions = {}): Promise<MontageState> {
  return inspect(root, config, slug, await loadMontage(root, slug), options);
}

/** Wie inspectMontage, legt zusätzlich die lesbare Schnittliste nach analysis/<name>/schnittliste.txt. */
export async function readMontage(root: string, config: StudioConfig, slug: string): Promise<MontageState> {
  const state = await inspectMontage(root, config, slug);
  await writeTextAtomic(state.paths.montageReviewFile, `${state.text}\n`);
  return state;
}

/** Legt den freigegebenen Stand unter der nächsten freien Nummer in analysis/<name>/ ab. Vorhandene Dateien werden nie ersetzt. */
async function archive(state: MontageState): Promise<string> {
  const dir = state.paths.analysisDir;
  await fs.mkdir(dir, {recursive: true});
  const version = await nextVersionIn([dir], APPROVED_PREFIX);
  const files: [string, string][] = [
    [path.join(dir, versionedName(APPROVED_PREFIX, version, 'json')), `${JSON.stringify(state.montage, null, 2)}\n`],
    [path.join(dir, versionedName(APPROVED_PREFIX, version, 'txt')), `${state.text}\n`],
  ];
  for (const [file, content] of files) {
    await fs.writeFile(partialPath(file), content, 'utf8');
    await finalizeFile(partialPath(file), file);
  }
  return files[0][0];
}

/**
 * Gibt die Schnittliste in ihrem jetzigen Stand frei. Das ist die Entscheidung des Nutzers: Erst danach entsteht ein fertiges Video.
 * Mit einem Fehler in der Prüfung (zum Beispiel einer Grenze mitten im Wort) gibt es keine Freigabe.
 * Die Freigabe gilt nur für genau diesen Stand und wird nummeriert in analysis/<name>/ abgelegt.
 */
export async function approveMontageProject(
  root: string,
  config: StudioConfig,
  slug: string,
  options: MontageChangeOptions = {},
): Promise<MontageState & {archivedTo: string}> {
  const before = await readMontage(root, config, slug);
  const errors = before.check.findings.filter((finding) => finding.level === 'fehler');
  if (errors.length > 0) {
    throw new Error(
      [
        `Die Schnittliste von "${slug}" wird nicht freigegeben, die Prüfung meldet ${errors.length === 1 ? 'einen Fehler' : `${errors.length} Fehler`}:`,
        ...errors.map((finding) => `- ${finding.clipId === null ? '' : `${finding.clipId}: `}${finding.message}`),
        `Die Schnittliste steht in ${before.paths.montageFile}. Ansehen: studio montage show ${slug}`,
      ].join('\n'),
    );
  }
  const approved = montageSchema.parse(approveMontage(before.montage, before.current, timestamp(options)));
  await writeJsonAtomic(before.paths.montageFile, approved);
  const state = await inspect(root, config, slug, approved);
  await writeTextAtomic(state.paths.montageReviewFile, `${state.text}\n`);
  return {...state, archivedTo: await archive(state)};
}
