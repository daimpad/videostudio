import {createHash} from 'node:crypto';
import {constants, createReadStream} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';

/** Name der Zwischendatei, in die geschrieben wird, bis ein Schritt vollständig gelungen ist. */
export function partialPath(file: string): string {
  const extension = path.extname(file);
  return `${file.slice(0, file.length - extension.length)}.partial${extension}`;
}

export interface FileFingerprint {
  sizeBytes: number;
  modifiedMs: number;
  sha256: string;
}

/** Größe, Änderungszeit und Prüfsumme einer Datei. Die Datei wird dabei nur gelesen. */
export async function fingerprintFile(file: string): Promise<FileFingerprint> {
  const stat = await fs.stat(file);
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return {sizeBytes: stat.size, modifiedMs: stat.mtimeMs, sha256: hash.digest('hex')};
}

/** Schreibt Text erst in eine Nachbardatei und benennt dann um, damit nie eine halbe Datei liegen bleibt. */
export async function writeTextAtomic(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), {recursive: true});
  const temporary = `${file}.tmp`;
  await fs.writeFile(temporary, text, 'utf8');
  await fs.rename(temporary, file);
}

/** Schreibt JSON über eine Nachbardatei, siehe writeTextAtomic. */
export function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  return writeTextAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
}

/**
 * Macht aus einer fertig geschriebenen Zwischendatei die Zieldatei, ohne je eine vorhandene Datei zu ersetzen.
 * Gibt es das Ziel schon, bleibt alles, wie es ist, und die Zwischendatei bleibt liegen.
 */
export async function finalizeFile(partial: string, target: string): Promise<void> {
  try {
    // COPYFILE_EXCL lässt das Betriebssystem prüfen, ob das Ziel frei ist. Ein Umbenennen würde unter Windows ersetzen.
    await fs.copyFile(partial, target, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`Die Zieldatei existiert bereits und wird nicht überschrieben: ${target}`);
    }
    throw error;
  }
  await fs.rm(partial, {force: true});
}
