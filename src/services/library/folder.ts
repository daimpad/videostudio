import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {z} from 'zod';
import {writeJsonAtomic} from '../files';
import {libraryFolderFile} from './paths';

/** Name des Ordners, in dem die Erklärfilme entstehen. Unter diesem Namen sucht das Studio ihn von selbst. */
const FOLDER_NAME = 'erklaervideos';
export const SCENE_LIST = 'szenenliste.tsv';
/** So tief liegen die Folgen höchstens: Serie, Phase, Folge und eine Ebene Reserve. */
const MAX_DEPTH = 4;

const folderSchema = z.strictObject({folder: z.string().min(1)});

/** Ordner aller Folgen mit Szenenliste, relativ zu `folder`, mit Schrägstrichen und sortiert. */
export async function findEpisodeFolders(folder: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (relative: string, depth: number): Promise<void> => {
    const entries = await fs.readdir(path.join(folder, relative), {withFileTypes: true}).catch(() => []);
    if (depth > 0 && entries.some((entry) => entry.isFile() && entry.name === SCENE_LIST)) found.push(relative);
    if (depth === MAX_DEPTH) return;
    await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
        .map((entry) => walk(relative === '' ? entry.name : `${relative}/${entry.name}`, depth + 1)),
    );
  };
  await walk('', 0);
  return found.sort((a, b) => a.localeCompare(b, 'de', {numeric: true}));
}

async function savedFolder(root: string): Promise<string | null> {
  const text = await fs.readFile(libraryFolderFile(root), 'utf8').catch(() => null);
  if (text === null) return null;
  try {
    return folderSchema.parse(JSON.parse(text)).folder;
  } catch {
    // Eine unlesbare Angabe ist wie keine: Die Oberfläche fragt dann nach dem Ordner.
    return null;
  }
}

export interface FolderSearch {
  env?: NodeJS.ProcessEnv;
  home?: string;
}

/** Der Ordner der Erklärfilme: der eingetragene, sonst der aus der Umgebung, neben dem Studio oder bei den Klonen von GitHub Desktop. */
export async function findLibraryFolder(root: string, {env = process.env, home = os.homedir()}: FolderSearch = {}): Promise<string | null> {
  const candidates = [
    await savedFolder(root),
    env.VIDEOSTUDIO_ERKLAERFILME ?? null,
    path.resolve(root, '..', FOLDER_NAME),
    path.join(home, 'Documents', 'GitHub', FOLDER_NAME),
  ];
  for (const candidate of candidates) {
    if (candidate !== null && (await findEpisodeFolders(candidate)).length > 0) return path.resolve(candidate);
  }
  return null;
}

/** Trägt den Ordner der Erklärfilme ein. Angenommen wird nur einer, in dem Folgen liegen. */
export async function saveLibraryFolder(root: string, folder: string): Promise<string> {
  // Windows setzt beim Kopieren eines Pfads Anführungszeichen darum.
  const wanted = folder.trim().replace(/^"(.*)"$/, '$1');
  if (!path.isAbsolute(wanted)) throw new Error('Bitte den vollständigen Pfad des Ordners angeben, zum Beispiel C:\\Filme\\erklaervideos.');
  if (!(await fs.stat(wanted).then((stat) => stat.isDirectory(), () => false))) throw new Error(`Diesen Ordner gibt es nicht: ${wanted}`);
  if ((await findEpisodeFolders(wanted)).length === 0) {
    throw new Error(`In diesem Ordner liegt keine Folge mit einer Szenenliste (${SCENE_LIST}): ${wanted}`);
  }
  await writeJsonAtomic(libraryFolderFile(root), {folder: path.resolve(wanted)});
  return path.resolve(wanted);
}
