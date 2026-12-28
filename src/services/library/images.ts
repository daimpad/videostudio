import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {openBrowser, renderStill, selectComposition} from '@remotion/renderer';
import type {StudioConfig} from '../../shared/config';
import {
  buildExplainerProps,
  DEFAULT_EXPLAINER_DESIGN,
  EXPLAINER_COMPOSITION_ID,
  EXPLAINER_FORMAT,
  parseSceneFile,
  parseSceneList,
  type ExplainerFilmSource,
  type ExplainerProps,
  type ExplainerScene,
} from '../../shared/explainer';
import {needsImage, type LibraryEpisode, type LibraryImagesResult, type LibraryScene} from '../../shared/library';
import {run} from '../exec';
import {partialPath, writeJsonAtomic} from '../files';
import {startMediaServer, type MediaServer} from '../media/server';
import {browserOptions, bundleComposition} from '../render/prepare';
import {SCENE_LIST} from './folder';
import {imageName, loadImageStates, type ImageStates} from './library';
import {libraryImageFile, libraryImagesDir, libraryImageStateFile} from './paths';

/**
 * Berechnet zu jeder Szene ein Bild. Das Werkzeug im Ordner der Erklärfilme zeichnet je Szene nur das eine Bild, das für
 * sie steht (szenenbilder.py). Karten, Tafeln und Schriften setzt dieselbe Komposition, die auch den Film rendert,
 * deshalb sieht das Bild aus wie die Stelle im Film. Gerechnet wird nur, was fehlt oder sich geändert hat.
 */

const DRAW_TOOL = path.join('animationssystem', 'werkzeuge', 'szenenbilder.py');
/** So viele Szenen zeichnet ein Prozess am Stück. Danach steht ein Zwischenstand, und die Bilder erscheinen. */
const CHUNK = 6;
const IMAGE_SCALE = 0.5;
const PARALLEL = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));

export interface DrawnScene {
  file: string;
  frame: number;
}

export interface DrawResult {
  /** Gezeichnete Szenen nach Namen der Beschreibung. */
  drawn: Map<string, DrawnScene>;
  errors: Map<string, string>;
  /** Befehle, die fehlende Programme einrichten. */
  missing: string[];
}

/** Zeichnet die Szenen in den Ordner `target`. Tests setzen hier eine Attrappe ein. */
export type SceneDrawer = (folder: string, descriptions: string[], target: string) => Promise<DrawResult>;

/** Liest die Meldungen von szenenbilder.py. Fremde Zeilen werden übergangen. */
export function readDrawLines(lines: readonly string[]): DrawResult {
  const result: DrawResult = {drawn: new Map(), errors: new Map(), missing: []};
  for (const line of lines) {
    let message: {szene?: unknown; datei?: unknown; bild?: unknown; fehler?: unknown; fehlt?: unknown} | null;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message === null || typeof message !== 'object') continue;
    if (typeof message.fehlt === 'string') result.missing.push(message.fehlt);
    if (typeof message.szene !== 'string') continue;
    if (typeof message.fehler === 'string') result.errors.set(message.szene, message.fehler);
    else if (typeof message.datei === 'string' && typeof message.bild === 'number') result.drawn.set(message.szene, {file: message.datei, frame: message.bild});
  }
  return result;
}

const PYTHONS: [string, string[]][] = process.platform === 'win32' ? [['py', ['-3']], ['python', []]] : [['python3', []], ['python', []]];
let python: Promise<[string, string[]] | null> | null = null;

/** Das Python des Rechners. Die eigene Umgebung des Studios kennt die Pakete zum Zeichnen nicht. */
async function findPython(): Promise<[string, string[]] | null> {
  for (const [command, args] of PYTHONS) {
    if (await run(command, [...args, '--version'], {timeoutMs: 20_000}).then(() => true, () => false)) return [command, args];
  }
  return null;
}

export const drawWithPython: SceneDrawer = async (folder, descriptions, target) => {
  const tool = path.join(folder, DRAW_TOOL);
  if (!(await fs.stat(tool).then(() => true, () => false))) {
    throw new Error(`Das Werkzeug zum Zeichnen fehlt: ${tool}. Bitte den Ordner der Erklärfilme auf den neuesten Stand bringen.`);
  }
  python ??= findPython();
  const found = await python;
  if (found === null) {
    python = null;
    throw new Error('Python ist nicht eingerichtet. Zum Zeichnen der Szenen braucht der Rechner Python 3.11 oder neuer: https://www.python.org');
  }
  const [command, args] = found;
  const lines: string[] = [];
  await run(command, [...args, tool, '--ziel', target, ...descriptions], {
    env: {...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1'},
    onStdoutLine: (line) => lines.push(line),
  });
  return readDrawLines(lines);
};

export interface LibraryImagesRequest {
  root: string;
  config: StudioConfig;
  folder: string;
  episodes: readonly LibraryEpisode[];
  /** Auch Bilder neu berechnen, die zum Stand der Szene passen, zum Beispiel nach einer Änderung an der Zeichenbibliothek. */
  again?: boolean;
  onProgress?: (done: number, total: number, episode: LibraryEpisode) => void;
  draw?: SceneDrawer;
}

/** Welche Szenen einer Folge ein neues Bild brauchen. */
export const scenesToRender = (episode: LibraryEpisode, again: boolean): LibraryScene[] => {
  const names = new Set<string>();
  return episode.scenes.filter((scene) => {
    const name = imageName(scene);
    // Zwei Zeilen dürfen dieselbe Szenendatei zeigen, das Bild entsteht nur einmal.
    if (names.has(name) || !scene.drawable || !(again || needsImage(scene))) return false;
    names.add(name);
    return true;
  });
};

/** Lässt `workers` Läufe nebeneinander die Liste abarbeiten. */
async function inParallel<T>(items: readonly T[], workers: number, work: (item: T, worker: number) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({length: Math.min(workers, queue.length)}, async (_, worker) => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item, worker);
    }),
  );
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Nur diese eine Szene, ohne Kapitelkarte, Übergang und Ton davor oder danach. */
function propsOf(scene: ExplainerScene, listDir: string, film: ExplainerFilmSource | null, media: MediaServer): ExplainerProps {
  const {chapter: _chapter, transition: _transition, sceneFile, ...rest} = scene;
  const image = scene.frameCard?.image;
  return buildExplainerProps(
    'Szenenbild',
    [film === null ? rest : {...rest, sceneFile}],
    DEFAULT_EXPLAINER_DESIGN,
    EXPLAINER_FORMAT.fps,
    film === null || sceneFile === undefined ? new Map() : new Map([[sceneFile, film]]),
    image === undefined ? new Map() : new Map([[image, media.fileUrl(path.resolve(listDir, image))]]),
  );
}

export async function renderLibraryImages(request: LibraryImagesRequest): Promise<LibraryImagesResult> {
  const {root, config, folder, again = false, draw = drawWithPython} = request;
  const work = request.episodes.map((episode) => ({episode, scenes: scenesToRender(episode, again)})).filter(({scenes}) => scenes.length > 0);
  const total = work.reduce((sum, {scenes}) => sum + scenes.length, 0);
  const result: LibraryImagesResult = {rendered: 0, failed: 0, missing: []};
  if (total === 0) return result;

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-szenenbilder-'));
  const media = await startMediaServer(root);
  const chromiumOptions = browserOptions(config);
  const browsers: Awaited<ReturnType<typeof openBrowser>>[] = [];
  let done = 0;
  try {
    const serveUrl = await bundleComposition(root, path.join(tempDir, 'bundle'));
    for (let index = 0; index < PARALLEL; index++) browsers.push(await openBrowser('chrome', {chromiumOptions}));

    for (const [index, {episode, scenes}] of work.entries()) {
      const listDir = path.join(folder, ...episode.key.split('/'));
      const states: ImageStates = await loadImageStates(root, episode.key);
      await fs.mkdir(libraryImagesDir(root, episode.key), {recursive: true});
      request.onProgress?.(done, total, episode);
      let rows = new Map<string, ExplainerScene>();
      let listProblem: string | null = null;
      try {
        rows = new Map(parseSceneList(await fs.readFile(path.join(listDir, SCENE_LIST), 'utf8'), () => null).map((scene) => [scene.id, scene]));
      } catch (error) {
        listProblem = errorText(error);
      }

      const renderOne = async (scene: LibraryScene, drawn: DrawnScene | null, worker: number) => {
        const row = rows.get(scene.id);
        if (row === undefined) throw new Error(listProblem ?? 'Die Szene steht nicht in der Szenenliste.');
        let film: ExplainerFilmSource | null = null;
        if (drawn !== null) {
          const data = parseSceneFile(JSON.parse(await fs.readFile(drawn.file, 'utf8')), `${scene.source}.szene.json`);
          film = {src: media.fileUrl(drawn.file), frames: data.frames.length};
        }
        const props = propsOf(row, listDir, film, media);
        const inputProps = props as unknown as Record<string, unknown>;
        const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps, chromiumOptions, puppeteerInstance: browsers[worker], logLevel: 'error'});
        const target = libraryImageFile(root, episode.key, imageName(scene));
        await renderStill({
          composition,
          serveUrl,
          inputProps,
          // Eine Tafel steht kurz vor ihrem Ende vollständig da.
          frame: Math.min(drawn?.frame ?? props.durationInFrames - 2, props.durationInFrames - 1),
          imageFormat: 'jpeg',
          jpegQuality: 88,
          scale: IMAGE_SCALE,
          output: partialPath(target),
          puppeteerInstance: browsers[worker],
          chromiumOptions,
          overwrite: true,
          logLevel: 'error',
        });
        await fs.rename(partialPath(target), target);
      };

      const chunks: LibraryScene[][] = [];
      const drawnScenes = scenes.filter((scene) => scene.kind === 'gezeichnet');
      for (let at = 0; at < drawnScenes.length; at += CHUNK) chunks.push(drawnScenes.slice(at, at + CHUNK));
      const cards = scenes.filter((scene) => scene.kind === 'tafel');
      if (cards.length > 0) chunks.push(cards);

      await inParallel(chunks, PARALLEL, async (chunk, worker) => {
        let sketches: DrawResult = {drawn: new Map(), errors: new Map(), missing: []};
        let problem: string | null = null;
        if (chunk[0].kind === 'gezeichnet') {
          try {
            sketches = await draw(folder, chunk.map((scene) => path.resolve(listDir, scene.file!)), path.join(tempDir, String(index)));
          } catch (error) {
            problem = errorText(error);
          }
          for (const command of sketches.missing) if (!result.missing.includes(command)) result.missing.push(command);
        }
        for (const scene of chunk) {
          const name = imageName(scene);
          let error: string | null = null;
          try {
            const drawn = sketches.drawn.get(name) ?? null;
            if (scene.kind === 'gezeichnet' && drawn === null) throw new Error(sketches.errors.get(name) ?? problem ?? 'Die Szene wurde nicht gezeichnet.');
            await renderOne(scene, drawn, worker);
            result.rendered++;
          } catch (caught) {
            error = errorText(caught);
            result.failed++;
          }
          // Liegt es an einem fehlenden Programm und nicht an der Szene, soll der nächste Lauf sie wieder versuchen.
          if (error === null || (problem === null && sketches.missing.length === 0)) states[name] = {state: scene.state, error};
          request.onProgress?.(++done, total, episode);
        }
        await writeState(libraryImageStateFile(root, episode.key), states);
      });
    }
    return result;
  } finally {
    await Promise.all(browsers.map((browser) => browser.close({silent: true})));
    await media.close();
    await fs.rm(tempDir, {recursive: true, force: true});
  }
}

let writing: Promise<void> = Promise.resolve();
/** Die Läufe einer Folge teilen sich die Datei, geschrieben wird deshalb nacheinander. */
function writeState(file: string, states: ImageStates): Promise<void> {
  const next = writing.then(() => writeJsonAtomic(file, states));
  writing = next.catch(() => undefined);
  return next;
}
