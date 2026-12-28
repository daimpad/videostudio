import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {savedChangesSchema, type ChangedParts, type SavedChanges, type SyncState, type UpdateResult} from '../../shared/librarySync';
import {CANCELLED, ProcessError, run} from '../exec';
import {writeJsonAtomic} from '../files';
import {editedFiles, inTurn} from './edit';
import {findEpisodeFolders} from './folder';
import {librarySavedFile} from './paths';

/**
 * Änderungen sichern und den neuesten Stand holen, beides über Git und nur auf Knopfdruck.
 *
 * Gesichert wird ausschließlich, was der Editor und „Profil speichern“ geschrieben haben, in einem eigenen Zweig. Der Zweig, der
 * auf dem Rechner ausgecheckt ist, seine Vormerkungen und die Dateien bleiben dabei, wie sie sind: Der Commit entsteht über eine
 * eigene Vormerkliste. Geholt wird nur, was sich ohne Zusammenführen übernehmen lässt. Nichts wird je mit Gewalt überschrieben.
 */

const PROFILES = 'animationssystem/profile';
const BRANCH = 'studio/aenderungen-';
const LOCAL_MS = 60_000;
const NETWORK_MS = 10 * 60_000;

interface GitOptions {
  env?: NodeJS.ProcessEnv;
  input?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

async function git(dir: string, args: string[], {env, ...options}: GitOptions = {}): Promise<string> {
  const {stdout} = await run('git', ['--literal-pathspecs', '-C', dir, ...args], {
    timeoutMs: LOCAL_MS,
    ...options,
    // Ohne Fenster kann niemand ein Passwort eintippen. Die Anmeldung von Git für Windows öffnet ihr eigenes.
    env: {...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', ...env},
  });
  return stdout;
}
const line = async (dir: string, args: string[], options?: GitOptions) => (await git(dir, args, options)).trim();
const names = async (dir: string, args: string[], options?: GitOptions) => (await git(dir, args, options)).split('\0').filter(Boolean);
/** Pfade gehen über die Standardeingabe, eine Befehlszeile unter Windows fasst nicht beliebig viele. */
const FROM_INPUT = ['--pathspec-from-file=-', '--pathspec-file-nul'];
const asInput = (files: readonly string[]) => files.map((file) => `${file}\0`).join('');

const isRepository = (dir: string): Promise<boolean> => line(dir, ['rev-parse', '--show-prefix']).then((prefix) => prefix === '', () => false);

async function readSaved(root: string, folder: string): Promise<SavedChanges | null> {
  const text = await fs.readFile(librarySavedFile(root), 'utf8').catch(() => null);
  if (text === null) return null;
  try {
    const saved = savedChangesSchema.parse(JSON.parse(text));
    await git(folder, ['cat-file', '-e', `${saved.commit}^{commit}`]);
    return saved;
  } catch {
    // Unlesbar, oder der Ordner wurde neu geklont: Dann gilt alles Geänderte als ungesichert.
    return null;
  }
}

/** Alles, was die Oberfläche geschrieben haben kann und was es noch gibt. */
async function ownFiles(root: string, folder: string): Promise<string[]> {
  const profiles = await fs.readdir(path.join(folder, ...PROFILES.split('/')), {withFileTypes: true, recursive: true}).catch(() => []);
  const inProfiles = profiles.filter((entry) => entry.isFile()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
  const files = [...(await editedFiles(root, folder)), ...inProfiles.filter((file) => !file.split('/').some((part) => part.startsWith('.')))];
  const there = await Promise.all(files.map((file) => fs.stat(path.join(folder, ...file.split('/'))).then((stat) => stat.isFile(), () => false)));
  return files.filter((_, index) => there[index]);
}

interface Snapshot {
  base: string;
  tree: string;
  saved: SavedChanges | null;
  unsaved: string[];
}

/** Der jetzige Stand als Baum von Git und was davon noch nicht gesichert ist. */
async function takeSnapshot(root: string, folder: string): Promise<Snapshot> {
  const [base, files, saved] = await Promise.all([line(folder, ['rev-parse', 'HEAD']), ownFiles(root, folder), readSaved(root, folder)]);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-sichern-'));
  try {
    const env = {GIT_INDEX_FILE: path.join(dir, 'index')};
    await git(folder, ['read-tree', base], {env});
    if (files.length > 0) await git(folder, ['add', ...FROM_INPUT], {env, input: asInput(files)});
    const tree = await line(folder, ['write-tree'], {env});
    const between = (from: string) => names(folder, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', from, tree]);
    const changed = await between(base);
    if (saved === null) return {base, tree, saved, unsaved: changed};
    const different = await between(saved.commit);
    // Auf demselben Stand zählt auch, was nach dem Sichern zurückgenommen wurde. Sonst kommen Unterschiede auch vom neuen Stand.
    return {base, tree, saved, unsaved: saved.base === base ? different : different.filter((file) => changed.includes(file))};
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
}

async function partsOf(folder: string, files: readonly string[]): Promise<ChangedParts> {
  if (files.length === 0) return {episodes: [], profiles: []};
  const episodes = (await findEpisodeFolders(folder)).filter((episode) => files.some((file) => file.startsWith(`${episode}/`)));
  const profiles = files.filter((file) => file.startsWith(`${PROFILES}/`)).map((file) => file.slice(PROFILES.length + 1).split('/')[0]);
  return {episodes, profiles: [...new Set(profiles)].sort()};
}

/** Das Programm auf der Platte ist neuer als das laufende. Das endet erst mit dem Neustart. */
let restart: SyncState['restart'] = 'nein';

export async function readSyncState({root, folder}: {root: string; folder: string}): Promise<SyncState> {
  if (!(await isRepository(folder))) return {possible: false, unsaved: {episodes: [], profiles: []}, saved: null, restart};
  const {saved, unsaved} = await takeSnapshot(root, folder);
  return {possible: true, unsaved: await partsOf(folder, unsaved), saved: saved && {at: saved.at, branch: saved.branch}, restart};
}

/** Was Git selbst sagt, ohne die Hinweise für die Kommandozeile. */
const reason = (error: unknown): string =>
  error instanceof ProcessError ? (error.stderrTail.split(/\r?\n/).filter((entry) => /^(?:fatal|error|remote|ssh|!| !)/.test(entry)).join(' ').trim() || error.stderrTail.trim()) : error instanceof Error ? error.message : String(error);

/** Ohne Namen und Adresse nimmt Git keinen Commit an. Auf einem frisch eingerichteten Rechner fehlen sie. */
async function identity(folder: string): Promise<string[]> {
  const known = await Promise.all(['user.name', 'user.email'].map((key) => line(folder, ['config', key]).catch(() => '')));
  return known.every((value) => value !== '') ? [] : ['-c', 'user.name=VideoStudio', '-c', 'user.email=videostudio@localhost'];
}

const stamp = (now: Date): string => now.toISOString().slice(0, 19).replace(/\D/g, '').replace(/^(\d{8})/, '$1-');

export interface SaveRequest {
  root: string;
  folder: string;
  now?: Date;
}

/** Sichert alle Änderungen der Oberfläche in einem eigenen Zweig auf GitHub. */
export function saveChanges({root, folder, now = new Date()}: SaveRequest): Promise<ChangedParts> {
  return inTurn(async () => {
    if (!(await isRepository(folder))) throw new Error('Der Ordner der Erklärfilme gehört zu keinem Git-Repository. Deshalb lässt sich hier nichts sichern.');
    const {base, tree, saved, unsaved} = await takeSnapshot(root, folder);
    const parts = await partsOf(folder, unsaved);
    if (unsaved.length === 0) return parts;
    const text = ['Save edits from the VideoStudio', '', ...[...parts.episodes, ...parts.profiles.map((id) => `${PROFILES}/${id}`)].map((entry) => `- ${entry}`)].join('\n');
    const fresh = {branch: `${BRANCH}${stamp(now)}`, parent: base};
    const commitAndPush = async ({branch, parent}: typeof fresh) => {
      const commit = await line(folder, [...(await identity(folder)), 'commit-tree', tree, '-p', parent, '-F', '-'], {input: text});
      await git(folder, ['push', 'origin', `${commit}:refs/heads/${branch}`], {timeoutMs: NETWORK_MS});
      await writeJsonAtomic(librarySavedFile(root), {at: now.toISOString(), branch, commit, base} satisfies SavedChanges);
    };
    try {
      if (saved === null || saved.base !== base) await commitAndPush(fresh);
      else {
        await commitAndPush({branch: saved.branch, parent: saved.commit}).catch((error: unknown) => {
          // Jemand hat im Zweig weitergearbeitet. Dort wird nichts überschrieben, diese Sicherung bekommt einen neuen.
          if (error instanceof ProcessError && error.stderrTail.includes('[rejected]')) return commitAndPush(fresh);
          throw error;
        });
      }
    } catch (error) {
      throw new Error(`Die Änderungen konnten nicht gesichert werden. Auf diesem Rechner sind sie unverändert da. GitHub oder Git meldet: ${reason(error)}`);
    }
    return parts;
  });
}

export interface UpdatePart {
  /** So heißt der Teil in den Meldungen. */
  name: string;
  dir: string;
  /** Das Programm selbst. Es braucht danach einen Neustart. */
  program?: boolean;
}

export interface UpdateRequest {
  parts: readonly UpdatePart[];
  signal?: AbortSignal;
  onProgress?: (stage: string) => void;
}

/** Diese Dateien nennen Pakete, die eingerichtet sein müssen. */
const PACKAGES = /^(?:package-lock\.json|requirements[^/]*\.txt)$/;

interface Incoming extends UpdatePart {
  target: string;
  news: number;
  files: string[];
  /** Hier schon genauso geändert, zum Beispiel nach der Übernahme einer Sicherung. */
  same: string[];
}

async function fetchPart(part: UpdatePart, signal?: AbortSignal): Promise<Incoming | null> {
  const {name, dir} = part;
  if (!(await isRepository(dir))) return null;
  const upstream = await line(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']).catch(() => null);
  if (upstream === null) throw new Error(`${name}: Der Ordner steht auf einem Zweig ohne Gegenstück auf GitHub. Bitte dort zum Zweig „main“ wechseln: ${dir}`);
  try {
    await git(dir, ['fetch', '--quiet'], {timeoutMs: NETWORK_MS, signal});
  } catch (error) {
    if (signal?.aborted) throw new Error(CANCELLED);
    throw new Error(`${name}: Der neueste Stand ließ sich nicht holen. Bitte die Verbindung zum Internet prüfen. Git meldet: ${reason(error)}`);
  }
  const target = await line(dir, ['rev-parse', '@{upstream}']);
  const [ahead, news] = (await line(dir, ['rev-list', '--left-right', '--count', `HEAD...${target}`])).split(/\s+/).map(Number);
  if (news === 0) return {...part, target, news, files: [], same: []};
  if (ahead > 0) throw new Error(`${name}: Auf diesem Rechner liegen Commits, die es auf GitHub nicht gibt. Das führt nur jemand von Hand zusammen, deshalb ist nichts geändert.`);
  const files = await names(dir, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', 'HEAD', target]);
  const incoming = new Set(files);
  const local = new Set([...(await names(dir, ['diff-index', '-z', '--name-only', '--no-renames', 'HEAD'])), ...(await names(dir, ['ls-files', '-z', '--others']))]);
  const same: string[] = [];
  const other: string[] = [];
  for (const file of local) {
    if (!incoming.has(file)) continue;
    const [here, there] = await Promise.all([line(dir, ['hash-object', '--', file]).catch(() => null), line(dir, ['rev-parse', `${target}:${file}`]).catch(() => null)]);
    // Eine Datei kann nur nach ihren Zeitangaben geändert aussehen. Dann gleicht sie dem alten Stand.
    if (here !== null && here === (await line(dir, ['rev-parse', `HEAD:${file}`]).catch(() => null))) continue;
    (here === there ? same : other).push(file);
  }
  if (other.length > 0) {
    throw new Error(
      `${name}: ${other.length === 1 ? 'Diese Datei wurde' : 'Diese Dateien wurden'} hier und auf GitHub verschieden geändert: ${other.slice(0, 5).join(', ')}${other.length > 5 ? ' und weitere' : ''}. ` +
        'Bitte zuerst „Änderungen sichern“ drücken und Claude bitten, beide Fassungen zusammenzuführen. Bis dahin bleibt alles, wie es ist.',
    );
  }
  return {...part, target, news, files, same};
}

async function takeOver({name, dir, target, same}: Incoming): Promise<void> {
  // Was schon genauso dasteht, wird vorgemerkt. Sonst hielte Git es für eine Änderung, die verloren ginge.
  if (same.length > 0) await git(dir, ['add', ...FROM_INPUT], {input: asInput(same)});
  try {
    await git(dir, ['merge', '--ff-only', '--quiet', target], {timeoutMs: NETWORK_MS});
  } catch (error) {
    if (same.length > 0) await git(dir, ['reset', '--quiet', ...FROM_INPUT], {input: asInput(same)}).catch(() => undefined);
    throw new Error(`${name}: Der neueste Stand ist geholt, ließ sich aber nicht übernehmen. Git meldet: ${reason(error)}`);
  }
}

/**
 * Bringt Erklärfilme, Erscheinungsbild und Programm auf den neuesten Stand. Erst wird alles geholt und geprüft, dann übernommen:
 * Passt etwas nicht, bleibt alles, wie es ist, damit die Teile zueinander passen.
 */
export async function updateStudio({parts, signal, onProgress}: UpdateRequest): Promise<UpdateResult> {
  const incoming: Incoming[] = [];
  for (const part of parts) {
    onProgress?.(`${part.name}: wird geholt`);
    const found = await fetchPart(part, signal);
    if (found !== null) incoming.push(found);
  }
  if (incoming.length === 0) throw new Error('Keiner der Ordner gehört zu einem Git-Repository. Deshalb lässt sich hier nichts holen.');
  if (signal?.aborted) throw new Error(CANCELLED);
  // Der Editor wartet so lange, damit er keine Datei schreibt, die gerade wechselt.
  await inTurn(async () => {
    for (const part of incoming.filter(({news}) => news > 0)) {
      onProgress?.(`${part.name}: wird übernommen`);
      await takeOver(part);
      if (part.program !== true) continue;
      if (part.files.some((file) => PACKAGES.test(file))) restart = 'einrichten';
      else if (restart === 'nein') restart = 'neu starten';
    }
  });
  return {parts: incoming.map(({name, news}) => ({name, news})), restart};
}
