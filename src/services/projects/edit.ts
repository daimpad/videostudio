import fs from 'node:fs/promises';
import {defaultEdit, editSchema, type Edit} from '../../shared/edit';
import {formatIssues} from '../../shared/validation';
import {writeJsonAtomic} from '../files';
import {projectPaths} from '../paths';

export async function saveEdit(root: string, slug: string, edit: Edit): Promise<void> {
  await writeJsonAtomic(projectPaths(root, slug).editFile, editSchema.parse(edit));
}

/**
 * Liest die Gestaltung eines Projekts. Fehlt edit.json noch, wird die Vorgabe angelegt,
 * damit es immer eine Datei gibt, die sich ansehen und ändern lässt.
 */
export async function loadEdit(root: string, slug: string): Promise<Edit> {
  const paths = projectPaths(root, slug);
  try {
    await fs.access(paths.dir);
  } catch {
    throw new Error(`Projekt nicht gefunden: ${slug}`);
  }
  let content: string;
  try {
    content = await fs.readFile(paths.editFile, 'utf8');
  } catch {
    const edit = defaultEdit();
    await saveEdit(root, slug, edit);
    return edit;
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (error) {
    throw new Error(`edit.json von "${slug}" ist kein gültiges JSON: ${(error as Error).message}`);
  }
  const result = editSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`edit.json von "${slug}" ist ungültig:\n${formatIssues(result.error)}`);
  }
  return result.data;
}
