import path from 'node:path';
import {assertInside} from '../paths';

/** Alles, was das Studio zur Bibliothek schreibt, liegt unter analysis/bibliothek/. Der Ordner der Erklärfilme wird nur gelesen. */

const KEY_PATTERN = /^[\w-]+(?:\/[\w-]+)*$/;
const NAME_PATTERN = /^[\w-]+$/;

export const libraryDir = (root: string): string => path.join(root, 'analysis', 'bibliothek');
export const libraryFolderFile = (root: string): string => path.join(libraryDir(root), 'ordner.json');
export const libraryNotesFile = (root: string): string => path.join(libraryDir(root), 'anmerkungen.json');

/** Ordner mit den Szenenbildern einer Folge. */
export function libraryImagesDir(root: string, key: string): string {
  if (!KEY_PATTERN.test(key)) throw new Error(`Ungültige Folge: "${key}"`);
  const base = path.join(libraryDir(root), 'bilder');
  const dir = path.join(base, key.replaceAll('/', '__'));
  assertInside(base, dir);
  return dir;
}

export function libraryImageFile(root: string, key: string, name: string): string {
  if (!NAME_PATTERN.test(name)) throw new Error(`Ungültige Szene: "${name}"`);
  return path.join(libraryImagesDir(root, key), `${name}.jpg`);
}

export const libraryImageStateFile = (root: string, key: string): string => path.join(libraryImagesDir(root, key), 'stand.json');
