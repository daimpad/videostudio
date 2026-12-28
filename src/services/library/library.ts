import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {episodeTitle, filmCheckSchema, readLibraryRows, spokenText, type LibraryEpisode, type LibraryFilm, type LibraryImage, type LibraryRow, type LibraryScene} from '../../shared/library';
import {SLUG_PATTERN} from '../../shared/slug';
import {isInside} from '../paths';
import {findEpisodeFolders, SCENE_LIST} from './folder';
import {libraryImageFile, libraryImageStateFile} from './paths';

/** Liest Serien, Folgen und Szenen aus dem Ordner der Erklärfilme, dazu fertige Filme und Szenenbilder des Studios. Geschrieben wird nichts. */

/** Titel und Beschreibungen aller Folgen, auch der geplanten. Die Datei ist freiwillig. */
const CATALOGUE = path.join('animationssystem', 'vorschau', 'bilder.json');
const catalogueSchema = z.object({
  reihen: z.record(z.string(), z.string()).catch({}),
  bilder: z.record(z.string(), z.object({titel: z.array(z.string()).catch([]), beschreibung: z.string().catch('')}).catch({titel: [], beschreibung: ''})).catch({}),
});
type Catalogue = z.infer<typeof catalogueSchema>;

/** Welcher Stand der Szene im Bild zu sehen ist, oder warum es keines gibt. */
export const imageStatesSchema = z.record(z.string(), z.strictObject({state: z.string(), error: z.string().nullable()}));
export type ImageStates = z.infer<typeof imageStatesSchema>;

const reportSchema = z.object({
  createdAt: z.string(),
  draft: z.boolean(),
  durationSec: z.number(),
  scenes: z.array(z.object({id: z.string(), startFrame: z.number()})),
  provenance: z.object({sources: z.array(z.object({file: z.string()}))}),
});
const REPORT = /^([a-z0-9-]+-vorschau-v\d+)\.bericht\.json$/;
const FILM_FILE = /^[a-z0-9-]+-vorschau-v\d+\.mp4$/;
const FPS = 30;

const readText = (file: string) => fs.readFile(file, 'utf8').catch(() => null);

async function readJson<T>(file: string, schema: z.ZodType<T>): Promise<T | null> {
  const text = await readText(file);
  if (text === null) return null;
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

export const loadImageStates = async (root: string, key: string): Promise<ImageStates> => (await readJson(libraryImageStateFile(root, key), imageStatesSchema)) ?? {};

/** Name der Bilddatei einer Szene. */
export const imageName = (row: Pick<LibraryRow, 'id' | 'kind' | 'source'>): string =>
  row.kind === 'gezeichnet' && row.source !== null ? row.source : `tafel-${row.id.replace(/[^\w-]/g, '_')}`;

const stateOf = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 16);

async function imageOf(root: string, key: string, row: LibraryRow, state: string, states: ImageStates): Promise<LibraryImage> {
  const name = imageName(row);
  const known = states[name];
  if (known === undefined) return {url: null, outdated: false, error: null};
  const there = known.error === null && (await fs.stat(libraryImageFile(root, key, name)).then(() => true, () => false));
  return {
    url: there ? `/api/library/image?${new URLSearchParams({episode: key, name, state: known.state}).toString()}` : null,
    outdated: known.state !== state,
    error: known.state === state ? known.error : null,
  };
}

/** Fertige Filme nach Folge: Der Bericht des Renderns nennt die Szenenliste, aus der ein Film entstanden ist. */
async function findFilms(root: string): Promise<Map<string, LibraryFilm[]>> {
  const films = new Map<string, LibraryFilm[]>();
  const analysis = path.join(root, 'analysis');
  for (const slug of await fs.readdir(analysis).catch(() => [] as string[])) {
    if (!SLUG_PATTERN.test(slug)) continue;
    for (const file of await fs.readdir(path.join(analysis, slug)).catch(() => [] as string[])) {
      const name = REPORT.exec(file)?.[1];
      if (name === undefined) continue;
      const report = await readJson(path.join(analysis, slug, file), reportSchema);
      const list = report?.provenance.sources.map((source) => source.file.replaceAll('\\', '/')).find((source) => source.endsWith(`/${SCENE_LIST}`));
      if (!report || list === undefined) continue;
      if (!(await fs.stat(path.join(root, 'output', slug, `${name}.mp4`)).then(() => true, () => false))) continue;
      const folder = list.slice(0, -SCENE_LIST.length - 1);
      const film: LibraryFilm = {
        url: `/api/library/film/${slug}/${name}.mp4`,
        durationSec: report.durationSec,
        createdAt: report.createdAt,
        draft: report.draft,
        starts: Object.fromEntries(report.scenes.map((scene) => [scene.id, scene.startFrame / FPS])),
        check: await readJson(path.join(analysis, slug, `${name}.pruefung.json`), filmCheckSchema),
      };
      films.set(folder, [...(films.get(folder) ?? []), film]);
    }
  }
  return films;
}

/**
 * Der Film einer Folge ist der neueste, auch wenn er ein Entwurf ist: Er zeigt, was zuletzt gerendert wurde. Verglichen wird das Ende des Pfads, weil ein Film
 * auch auf einem anderen Rechner entstanden sein kann.
 */
export function filmOf(films: ReadonlyMap<string, readonly LibraryFilm[]>, key: string): LibraryFilm | null {
  const candidates = [...films].filter(([folder]) => folder === key || folder.endsWith(`/${key}`)).flatMap(([, entries]) => entries);
  candidates.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return candidates[0] ?? null;
}

async function readScene(root: string, key: string, dir: string, row: LibraryRow, states: ImageStates): Promise<LibraryScene> {
  let text: string | null = null;
  if (row.file !== null) {
    const file = path.resolve(dir, row.file);
    text = isInside(dir, file) ? await readText(file) : null;
  }
  let description: unknown = null;
  try {
    description = text === null ? null : JSON.parse(text);
  } catch {
    // Eine Beschreibung, an der gerade gearbeitet wird, hält das Blättern nicht auf.
  }
  const recording = row.recording === null ? null : path.resolve(dir, row.recording);
  const there = (file: string) => fs.stat(file).then(() => true, () => false);
  const voiced = recording !== null && isInside(dir, recording) && (await there(recording)) && (await there(recording.replace(/\.\w+$/, '.woerter.json')));
  const state = stateOf(row.kind === 'gezeichnet' ? (text ?? '') : row.lines.join('|'));
  return {...row, text: spokenText(description), state, drawable: row.kind === 'tafel' || text !== null, voiced, image: await imageOf(root, key, row, state, states)};
}

/** Alle Folgen des Ordners in der Reihenfolge der Serien, am Ende jeder Serie die nur geplanten. */
export async function readLibrary(root: string, folder: string): Promise<LibraryEpisode[]> {
  const [keys, catalogue, films] = await Promise.all([
    findEpisodeFolders(folder),
    readJson<Catalogue>(path.join(folder, CATALOGUE), catalogueSchema).then((found) => found ?? {reihen: {}, bilder: {}}),
    findFilms(root),
  ]);
  const clean = (text: string) => text.replaceAll('\u00AD', '');
  const seriesOf = (key: string) => key.split('/')[0];
  // Bei manchen Serien liegen Konzept und Produktion einer Folge in verschiedenen Ordnern. Gleich sind Serie und Name der Folge.
  const place = (key: string) => `${seriesOf(key)}/${key.split('/').at(-1)}`;
  const planned = new Map(Object.keys(catalogue.bilder).map((key) => [place(key), key]));
  const positions = new Map<string, number>();
  const base = (key: string, lines: readonly string[], entry: Catalogue['bilder'][string] | undefined) => {
    const series = seriesOf(key);
    const position = (positions.get(series) ?? 0) + 1;
    positions.set(series, position);
    const own = episodeTitle(lines.length > 0 ? lines : (entry?.titel ?? []), position);
    const season = /\/s(\d+)-/.exec(key)?.[1];
    return {
      key,
      series,
      seriesName: clean(catalogue.reihen[series] ?? series),
      label: season === undefined ? own.label : `Staffel ${season}, ${own.label}`,
      title: clean(own.title) || key.split('/').at(-1)!,
      description: clean(entry?.beschreibung ?? ''),
    };
  };

  const episodes: LibraryEpisode[] = [];
  for (const key of keys) {
    const dir = path.join(folder, ...key.split('/'));
    const states = await loadImageStates(root, key);
    let rows: LibraryRow[] = [];
    let problem: string | null = null;
    try {
      rows = readLibraryRows(await fs.readFile(path.join(dir, SCENE_LIST), 'utf8'));
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    const planKey = planned.get(place(key));
    planned.delete(place(key));
    episodes.push({
      ...base(key, rows.find((row) => row.card === 'titel')?.lines ?? [], planKey === undefined ? undefined : catalogue.bilder[planKey]),
      scenes: await Promise.all(rows.map((row) => readScene(root, key, dir, row, states))),
      film: filmOf(films, key),
      problem,
    });
  }
  for (const key of [...planned.values()].sort((a, b) => a.localeCompare(b, 'de', {numeric: true}))) {
    episodes.push({...base(key, [], catalogue.bilder[key]), scenes: [], film: null, problem: null});
  }
  const name = new Map(episodes.map((episode) => [episode.series, episode.seriesName]));
  const order = [...name.keys()].sort((a, b) => name.get(a)!.localeCompare(name.get(b)!, 'de'));
  return order.flatMap((series) => episodes.filter((episode) => episode.series === series));
}

/** Eine Filmdatei aus output/, wenn Name und Ordner zu einem Erklärfilm passen. */
export function libraryFilmFile(root: string, slug: string, name: string): {dir: string; name: string} | null {
  return SLUG_PATTERN.test(slug) && FILM_FILE.test(name) ? {dir: path.join(root, 'output', slug), name} : null;
}
