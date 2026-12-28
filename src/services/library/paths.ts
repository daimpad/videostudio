import path from 'node:path';
import {assertInside} from '../paths';

/**
 * Alles Eigene der Bibliothek liegt unter analysis/bibliothek/. In den Ordner der Erklärfilme schreibt nur edit.ts, und nur, was
 * der Nutzer im Editor ändert.
 */

const KEY_PATTERN = /^[\w-]+(?:\/[\w-]+)*$/;
const NAME_PATTERN = /^[\w-]+$/;

export const libraryDir = (root: string): string => path.join(root, 'analysis', 'bibliothek');
export const libraryFolderFile = (root: string): string => path.join(libraryDir(root), 'ordner.json');
/** Was zuletzt auf GitHub gesichert wurde. */
export const librarySavedFile = (root: string): string => path.join(libraryDir(root), 'sicherung.json');
export const libraryNotesFile = (root: string): string => path.join(libraryDir(root), 'anmerkungen.json');

/** Ordner mit den Szenenbildern einer Folge. */
export function libraryImagesDir(root: string, key: string): string {
  if (!KEY_PATTERN.test(key)) throw new Error(`Ungültige Folge: "${key}"`);
  const base = path.join(libraryDir(root), 'bilder');
  const dir = path.join(base, key.replaceAll('/', '__'));
  assertInside(base, dir);
  return dir;
}

/** Datei zu einer Folge in einem Unterordner: „verlauf“ für Rückgängig, „regeln“ für die Ergebnisse der Prüfung. */
export function libraryEpisodeFile(root: string, kind: 'verlauf' | 'regeln', key: string): string {
  if (!KEY_PATTERN.test(key)) throw new Error(`Ungültige Folge: "${key}"`);
  return path.join(libraryDir(root), kind, `${key.replaceAll('/', '__')}.json`);
}

/**
 * Arbeitsordner für den Film einer Folge: Szenenliste, Aufnahmen, gezeichnete Szenen, Musik. Der Pfad endet wie der Ordner der
 * Folge, daran erkennt die Bibliothek, zu welcher ein Film gehört.
 */
export function libraryFilmDir(root: string, key: string): string {
  if (!KEY_PATTERN.test(key)) throw new Error(`Ungültige Folge: "${key}"`);
  return path.join(libraryDir(root), 'film', ...key.split('/'));
}

/**
 * Arbeitsordner für eine Folge im Erscheinungsbild einer anderen Organisation. Er endet mit Absicht nicht wie der Ordner der Folge:
 * Ein solcher Film gehört nicht in die Bibliothek.
 */
export function brandFilmDir(root: string, profile: string, key: string): string {
  if (!NAME_PATTERN.test(profile)) throw new Error(`Ungültiges Profil: "${profile}"`);
  if (!KEY_PATTERN.test(key)) throw new Error(`Ungültige Folge: "${key}"`);
  return path.join(libraryDir(root), 'film-profil', profile, key.replaceAll('/', '__'));
}

/** Die zuletzt gezeichneten Vorschauen des Editors. */
export const libraryPreviewDir = (root: string): string => path.join(libraryDir(root), 'vorschau');

export function libraryImageFile(root: string, key: string, name: string): string {
  if (!NAME_PATTERN.test(name)) throw new Error(`Ungültige Szene: "${name}"`);
  return path.join(libraryImagesDir(root, key), `${name}.jpg`);
}

export const libraryImageStateFile = (root: string, key: string): string => path.join(libraryImagesDir(root, key), 'stand.json');
