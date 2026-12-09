import fs from 'node:fs/promises';
import path from 'node:path';
import {designSchema, type Design} from '../shared/design';
import {formatIssues} from '../shared/validation';
import {finalizeFile, partialPath, writeTextAtomic} from './files';
import {nextVersionIn, versionedName} from './render/outputNames';

/** Liest das zentrale Gestaltungssystem aus config/design.json. */
export async function loadDesign(root: string): Promise<Design> {
  const file = path.join(root, 'config', 'design.json');
  let content: string;
  try {
    content = await fs.readFile(file, 'utf8');
  } catch {
    throw new Error(`config/design.json fehlt oder ist nicht lesbar: ${file}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (error) {
    throw new Error(`config/design.json ist kein gültiges JSON: ${(error as Error).message}`);
  }
  const result = designSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`config/design.json ist ungültig:\n${formatIssues(result.error)}`);
  }
  return result.data;
}

/** Ordner in analysis/, in dem frühere Stände der Gestaltung aufgehoben werden. */
const DESIGN_ARCHIVE = 'gestaltung';
const DESIGN_PREFIX = 'design';

/**
 * Speichert eine neue zentrale Gestaltung. Der bisherige Stand wird vorher unverändert und nummeriert nach
 * analysis/gestaltung/ gelegt, damit sich jede Änderung zurückholen lässt. Liefert den Pfad dieser Sicherung,
 * oder null, wenn sich nichts geändert hat.
 */
export async function saveDesign(root: string, design: Design): Promise<string | null> {
  const valid = designSchema.parse(design);
  const file = path.join(root, 'config', 'design.json');
  const next = `${JSON.stringify(valid, null, 2)}\n`;
  const previous = await fs.readFile(file, 'utf8').catch(() => null);
  if (previous === next) return null;

  let archivedTo: string | null = null;
  if (previous !== null) {
    const dir = path.join(root, 'analysis', DESIGN_ARCHIVE);
    await fs.mkdir(dir, {recursive: true});
    archivedTo = path.join(dir, versionedName(DESIGN_PREFIX, await nextVersionIn([dir], DESIGN_PREFIX), 'json'));
    await fs.writeFile(partialPath(archivedTo), previous, 'utf8');
    await finalizeFile(partialPath(archivedTo), archivedTo);
  }
  await writeTextAtomic(file, next);
  return archivedTo;
}

export interface MissingAsset {
  kind: 'Schrift' | 'Logo';
  file: string;
}

/** Dateien, die die Gestaltung nennt, die aber nicht in assets/ liegen. */
export async function findMissingAssets(assetsDir: string, design: Design, withLogo: boolean): Promise<MissingAsset[]> {
  const wanted: MissingAsset[] = design.fonts.map((font) => ({kind: 'Schrift', file: path.join(assetsDir, 'fonts', font.file)}));
  if (withLogo && design.logo.file !== null) {
    wanted.push({kind: 'Logo', file: path.join(assetsDir, 'logos', design.logo.file)});
  }
  const missing: MissingAsset[] = [];
  for (const asset of wanted) {
    try {
      await fs.access(asset.file);
    } catch {
      missing.push(asset);
    }
  }
  return missing;
}
