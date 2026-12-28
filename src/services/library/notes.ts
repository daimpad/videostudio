import fs from 'node:fs/promises';
import {emptyLibraryNotes, libraryNotesSchema, type LibraryNotes} from '../../shared/library';
import {formatIssues} from '../../shared/validation';
import {writeJsonAtomic} from '../files';
import {libraryNotesFile} from './paths';

/** Anmerkungen und Abnahmen des Nutzers. Eine unlesbare Datei ist ein Fehler und wird nie durch eine leere ersetzt. */
export async function loadLibraryNotes(root: string): Promise<LibraryNotes> {
  const file = libraryNotesFile(root);
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyLibraryNotes();
    throw error;
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Die Anmerkungen lassen sich nicht lesen, die Datei ist kein gültiges JSON: ${file}`);
  }
  const parsed = libraryNotesSchema.safeParse(data);
  if (!parsed.success) throw new Error(`Die Anmerkungen lassen sich nicht lesen: ${file}\n${formatIssues(parsed.error)}`);
  return parsed.data;
}

let queue: Promise<unknown> = Promise.resolve();

/** Ändert die Anmerkungen. Änderungen laufen nacheinander, damit keine auf einem alten Stand beruht. null aus `change`: nichts zu ändern. */
export function updateLibraryNotes(root: string, change: (notes: LibraryNotes) => LibraryNotes | null): Promise<LibraryNotes | null> {
  const next = queue.then(async () => {
    const changed = change(await loadLibraryNotes(root));
    if (changed !== null) await writeJsonAtomic(libraryNotesFile(root), changed);
    return changed;
  });
  queue = next.catch(() => undefined);
  return next;
}
