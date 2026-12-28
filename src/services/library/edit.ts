import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {z} from 'zod';
import {parseSceneFile, parseSceneList, type ExplainerFilmSource} from '../../shared/explainer';
import {
  changedFilesSchema,
  checksSchema,
  drawnSceneSchema,
  editChoicesSchema,
  emptyHistory,
  episodeEditSchema,
  historySchema,
  sceneCheckSchema,
  uncheckedScenes,
  withEntry,
  type EditChoices,
  type EditEntry,
  type EditHistory,
  type EditRequest,
  type EpisodeEdit,
  type PreviewRequest,
  type SceneCheck,
  type ScenePreview,
} from '../../shared/libraryEdit';
import {writeJsonAtomic, writeTextAtomic} from '../files';
import {isInside} from '../paths';
import {findEpisodeFolders, SCENE_LIST} from './folder';
import {cardFrame, propsOfScene} from './images';
import {libraryEpisodeFile, libraryPreviewDir} from './paths';
import {runTool} from './python';

/**
 * Der Editor der Bibliothek. Was eine Änderung bedeutet, rechnet das Werkzeug im Ordner der Erklärfilme; es gibt die neuen
 * Dateien zurück, statt sie zu schreiben. Geschrieben wird nur hier, und nur, wenn die Datei noch so aussieht wie beim Rechnen.
 * Jede Änderung steht vorher im Verlauf und lässt sich zurücknehmen.
 */

type EditCommand = 'lesen' | 'aendern' | 'zeichnen' | 'pruefen' | 'auswahl';
/** Führt einen Befehl des Werkzeugs aus und liefert seine Meldungen. Tests setzen hier eine Attrappe ein. */
export type EditTool = (folder: string, command: EditCommand, order: unknown, onMessage?: (message: unknown) => void) => Promise<unknown[]>;

export const editWithPython: EditTool = async (folder, command, order, onMessage) => {
  const messages: unknown[] = [];
  await runTool({
    folder,
    tool: 'szenenaenderung.py',
    args: [command],
    input: JSON.stringify(order),
    onLine: (line) => {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        // Fremde Zeilen, zum Beispiel Warnungen eines Pakets.
        return;
      }
      messages.push(message);
      onMessage?.(message);
    },
  });
  return messages;
};

/** Der Wunsch geht nicht, geändert ist nichts. Die Meldung ist für den Nutzer geschrieben. */
export class EditRefused extends Error {}

const refusalSchema = z.object({ungueltig: z.string()});
const missingSchema = z.object({fehlt: z.string()});

/** Die Antwort eines Befehls. Eine Ablehnung oder ein fehlendes Programm wird zum Fehler. */
export function answerOf<T>(messages: readonly unknown[], schema: z.ZodType<T>): T {
  for (const message of messages) {
    const refusal = refusalSchema.safeParse(message);
    if (refusal.success) throw new EditRefused(`${refusal.data.ungueltig.replace(/\.$/, '')}.`);
  }
  for (const message of messages) {
    const answer = schema.safeParse(message);
    if (answer.success) return answer.data;
  }
  const missing = messages.flatMap((message) => missingSchema.safeParse(message).data?.fehlt ?? []);
  if (missing.length > 0) throw new Error(`Zum Zeichnen fehlt ein Programm. Bitte einmal in der PowerShell ausführen: ${missing.join(' und ')}`);
  throw new Error('Das Werkzeug zum Ändern der Szenen hat nicht verständlich geantwortet. Bitte den Ordner der Erklärfilme auf den neuesten Stand bringen.');
}

async function readJson<T>(file: string, schema: z.ZodType<T>): Promise<T | null> {
  const text = await fs.readFile(file, 'utf8').catch(() => null);
  if (text === null) return null;
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

const loadHistory = async (root: string, episode: string): Promise<EditHistory> => (await readJson(libraryEpisodeFile(root, 'verlauf', episode), historySchema)) ?? emptyHistory();
const loadChecks = async (root: string, episode: string) => (await readJson(libraryEpisodeFile(root, 'regeln', episode), checksSchema)) ?? {};

/** Alle Dateien, die der Editor geändert hat, so weit der Verlauf zurückreicht. Relativ zum Ordner der Erklärfilme. */
export async function editedFiles(root: string, folder: string): Promise<string[]> {
  const histories = await Promise.all((await findEpisodeFolders(folder)).map((episode) => loadHistory(root, episode)));
  return [...new Set(histories.flatMap(({entries}) => entries.flatMap(({files}) => files.map(({file}) => file))))].sort();
}

/** Alle Änderungen laufen nacheinander, damit keine auf einem alten Stand beruht. */
let queue: Promise<unknown> = Promise.resolve();
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work);
  queue = next.catch(() => undefined);
  return next;
}

/** Schreibt alle Dateien oder keine. Vorher wird jede verglichen: Was sich seit dem Rechnen geändert hat, bleibt stehen. */
async function replaceFiles(folder: string, files: readonly {file: string; from: string; to: string}[], stale: string): Promise<void> {
  const targets = files.map(({file, from, to}) => ({target: path.resolve(folder, ...file.split('/')), from, to}));
  for (const {target, from} of targets) {
    if (!isInside(folder, target)) throw new Error('Das Werkzeug wollte außerhalb des Ordners der Erklärfilme schreiben.');
    if ((await fs.readFile(target, 'utf8').catch(() => null)) !== from) throw new EditRefused(stale);
  }
  const written: typeof targets = [];
  try {
    for (const entry of targets) {
      await writeTextAtomic(entry.target, entry.to);
      written.push(entry);
    }
  } catch (error) {
    for (const {target, from} of written) await writeTextAtomic(target, from);
    throw error;
  }
}

export interface EditContext {
  root: string;
  folder: string;
  tool?: EditTool;
}

/** Nur Folgen, die es im Ordner gibt. Der Name kommt von der Seite. */
async function checkEpisode(folder: string, episode: string): Promise<void> {
  if (!(await findEpisodeFolders(folder)).includes(episode)) throw new EditRefused('Diese Folge gibt es nicht.');
}

export async function readEpisodeEdit({root, folder, tool = editWithPython}: EditContext, episode: string): Promise<EpisodeEdit> {
  await checkEpisode(folder, episode);
  const [answer, history, checks] = await Promise.all([
    tool(folder, 'lesen', {folge: episode}).then((messages) => answerOf(messages, episodeEditSchema)),
    loadHistory(root, episode),
    loadChecks(root, episode),
  ]);
  const last = history.entries.at(-1);
  return {scenes: answer.szenen, cover: answer.vorschaubild, undo: last === undefined ? null : {scene: last.scene, label: last.label}, checks};
}

export const readEditChoices = async ({folder, tool = editWithPython}: EditContext): Promise<EditChoices> => answerOf(await tool(folder, 'auswahl', {}), editChoicesSchema);

/** Ändert eine Szene. Liefert, was von Hand nachzuziehen bleibt. */
export function changeScene({root, folder, tool = editWithPython}: EditContext, {episode, scene, stand, change, label}: EditRequest): Promise<{notes: string[]}> {
  return inTurn(async () => {
    await checkEpisode(folder, episode);
    const {dateien, nachziehen} = answerOf(await tool(folder, 'aendern', {folge: episode, szene: scene, stand, wunsch: change}), changedFilesSchema);
    if (dateien.length === 0) return {notes: []};
    const entry: EditEntry = {at: new Date().toISOString(), scene, label, files: dateien.map(({datei, vorher, nachher}) => ({file: datei, before: vorher, after: nachher}))};
    const file = libraryEpisodeFile(root, 'verlauf', episode);
    const history = await loadHistory(root, episode);
    // Erst der Verlauf, dann die Szene: Bricht etwas dazwischen ab, ist nichts verloren.
    await writeJsonAtomic(file, withEntry(history, entry));
    try {
      await replaceFiles(folder, entry.files.map(({file: name, before, after}) => ({file: name, from: before, to: after})), 'Die Szene hat sich gerade geändert. Bitte die Seite neu laden.');
    } catch (error) {
      await writeJsonAtomic(file, history);
      throw error;
    }
    return {notes: nachziehen};
  });
}

/** Nimmt die letzte Änderung der Folge zurück. Liefert die Szene, zu der sie gehört. */
export function undoChange({root, folder}: EditContext, episode: string): Promise<{scene: string; label: string}> {
  return inTurn(async () => {
    await checkEpisode(folder, episode);
    const history = await loadHistory(root, episode);
    const last = history.entries.at(-1);
    if (last === undefined) throw new EditRefused('Es gibt keine Änderung, die sich zurücknehmen lässt.');
    await replaceFiles(
      folder,
      last.files.map(({file, before, after}) => ({file, from: after, to: before})),
      `„${last.label}“ lässt sich nicht zurücknehmen, weil die Dateien danach außerhalb des Studios geändert wurden.`,
    );
    await writeJsonAtomic(libraryEpisodeFile(root, 'verlauf', episode), {...history, entries: history.entries.slice(0, -1)});
    return {scene: last.scene, label: last.label};
  });
}

/** So viele gezeichnete Vorschauen bleiben liegen. */
const PREVIEWS_KEPT = 20;
export const PREVIEW_NAME = /^[0-9a-f]{16}\.json$/;

async function keepPreview(root: string, text: string): Promise<string> {
  const dir = libraryPreviewDir(root);
  const name = `${createHash('sha256').update(text).digest('hex').slice(0, 16)}.json`;
  await writeTextAtomic(path.join(dir, name), text);
  const files = await Promise.all(
    (await fs.readdir(dir)).filter((entry) => PREVIEW_NAME.test(entry)).map(async (entry) => ({entry, at: (await fs.stat(path.join(dir, entry)).catch(() => null))?.mtimeMs ?? 0})),
  );
  files.sort((a, b) => b.at - a.at);
  await Promise.all(files.slice(PREVIEWS_KEPT).filter(({entry}) => entry !== name).map(({entry}) => fs.rm(path.join(dir, entry), {force: true})));
  return name;
}

/** Zeichnet das eine Bild, das für die Szene steht, und legt es für die Vorschau bereit. */
export async function previewScene({root, folder, tool = editWithPython}: EditContext, {episode, scene, shows}: PreviewRequest): Promise<ScenePreview> {
  await checkEpisode(folder, episode);
  const listDir = path.join(folder, ...episode.split('/'));
  const row = parseSceneList(await fs.readFile(path.join(listDir, SCENE_LIST), 'utf8'), () => null).find((entry) => entry.id === scene);
  if (row === undefined) throw new EditRefused('Die Szene steht nicht in der Szenenliste.');
  if (row.frameCard !== undefined || row.sceneFile === undefined) {
    const image = row.frameCard?.image;
    // Auch eine gesprochene Tafel zeigt nur ihren Text, dafür braucht es keine Szenendatei.
    const props = propsOfScene(row, null, image === undefined ? undefined : `/api/library/card-image?${new URLSearchParams({episode, name: image}).toString()}`);
    return {props, frame: cardFrame(props), boxes: []};
  }
  const target = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-vorschau-'));
  try {
    const file = path.join(target, 'vorschau.szene.json');
    const drawn = answerOf(await tool(folder, 'zeichnen', {folge: episode, szene: scene, ziel: file, ...(shows === null ? {} : {zeigt: shows})}), drawnSceneSchema);
    const text = await fs.readFile(file, 'utf8');
    const frames = parseSceneFile(JSON.parse(text), `${scene}.szene.json`).frames.length;
    const film: ExplainerFilmSource = {src: `/api/library/preview/${await keepPreview(root, text)}`, frames};
    const props = propsOfScene(row, film);
    return {props, frame: Math.min(drawn.bild, props.durationInFrames - 1), boxes: drawn.kaesten};
  } finally {
    await fs.rm(target, {recursive: true, force: true});
  }
}

/** So viele Prüfungen laufen nebeneinander. Eine braucht einige Sekunden und einen Kern für sich. */
const PARALLEL = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));

export interface EpisodeCheckResult {
  checked: number;
  /** Szenen mit Regelverstoß. */
  failed: string[];
}

/** Prüft alle Szenen einer Folge nach den Regeln der Zeichenbibliothek. Was zum jetzigen Stand schon geprüft ist, bleibt. */
export async function checkEpisodeRules(context: EditContext, episode: string, onProgress?: (done: number, total: number) => void): Promise<EpisodeCheckResult> {
  const {root, folder, tool = editWithPython} = context;
  const edit = await readEpisodeEdit(context, episode);
  const scenes = uncheckedScenes(edit);
  // Ergebnisse von Szenen, die es nicht mehr gibt, fallen weg.
  const checks: Record<string, SceneCheck> = Object.fromEntries(Object.entries(edit.checks).filter(([scene]) => edit.scenes[scene] !== undefined));
  const file = libraryEpisodeFile(root, 'regeln', episode);
  const queued = [...scenes];
  let done = 0;
  let saving: Promise<void> = Promise.resolve();
  onProgress?.(0, scenes.length);
  await Promise.all(
    Array.from({length: Math.min(PARALLEL, scenes.length)}, async () => {
      for (let scene = queued.shift(); scene !== undefined; scene = queued.shift()) {
        const check = answerOf(await tool(folder, 'pruefen', {folge: episode, szenen: [scene]}), sceneCheckSchema);
        checks[scene] = check;
        saving = saving.then(() => writeJsonAtomic(file, checks));
        await saving;
        onProgress?.(++done, scenes.length);
      }
    }),
  );
  return {checked: scenes.length, failed: Object.keys(edit.scenes).filter((scene) => (checks[scene]?.fehler.length ?? 0) > 0)};
}

/** Bild einer Karte aus dem Ordner der Folge. null, wenn es nicht dort liegt. */
export async function cardImageFile(folder: string, episode: string, name: string): Promise<string | null> {
  if (!(await findEpisodeFolders(folder)).includes(episode) || !/\.(svg|png|jpe?g)$/i.test(name)) return null;
  const file = path.resolve(folder, ...episode.split('/'), name);
  return isInside(folder, file) ? file : null;
}
