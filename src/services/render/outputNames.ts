import fs from 'node:fs/promises';

/**
 * Ausgaben werden durchnummeriert und nie überschrieben: <name>-v001.mp4, <name>-v002.mp4 ...
 * Dateien, die zusammengehören (Video, Untertitel, Bericht), tragen dieselbe Nummer.
 */

const escapeForRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Die nächste freie Nummer. Lücken werden nicht aufgefüllt, damit eine Nummer nie zweimal vergeben wird. */
export function nextVersion(existingNames: string[], prefix: string): number {
  const pattern = new RegExp(`^${escapeForRegex(prefix)}-v(\\d+)\\.`);
  let highest = 0;
  for (const name of existingNames) {
    const match = pattern.exec(name);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest + 1;
}

export function versionedName(prefix: string, version: number, extension: string): string {
  return `${prefix}-v${String(version).padStart(3, '0')}.${extension}`;
}

/** Die nächste freie Nummer über mehrere Ordner hinweg. Ordner, die es noch nicht gibt, zählen als leer. */
export async function nextVersionIn(dirs: string[], prefix: string): Promise<number> {
  const names: string[] = [];
  for (const dir of dirs) {
    try {
      names.push(...(await fs.readdir(dir)));
    } catch {
      // Der Ordner entsteht erst beim ersten Export.
    }
  }
  return nextVersion(names, prefix);
}
