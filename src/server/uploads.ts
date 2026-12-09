import {createWriteStream} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Transform, type Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {finalizeFile, partialPath} from '../services/files';
import {HttpError} from './httpError';

/**
 * Nimmt Dateien an, die der Browser schickt (Videos nach input/, Logos nach assets/logos).
 * Der Name kommt von außen und wird deshalb auf einen reinen, unter Windows gültigen Dateinamen gekürzt.
 * Vorhandene Dateien werden nie ersetzt: Ein schon vergebener Name bekommt eine Nummer.
 */

const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_STEM_LENGTH = 120;

/** Macht aus einem mitgeschickten Namen einen sicheren Dateinamen. `extensions` sind die erlaubten Endungen mit Punkt. */
export function safeFileName(name: unknown, extensions: readonly string[]): string {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new HttpError(400, 'Der Dateiname fehlt.');
  }
  // Nur der Name zählt. Ein mitgeschickter Ordneranteil wird verworfen.
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replace(/[<>:"|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '');
  const extension = path.extname(cleaned).toLowerCase();
  const stem = cleaned.slice(0, cleaned.length - extension.length).trim();
  if (!extensions.includes(extension)) {
    throw new HttpError(400, `Dieser Dateityp wird nicht angenommen. Erlaubt sind: ${extensions.join(', ')}`);
  }
  if (stem === '') {
    throw new HttpError(400, 'Der Dateiname ist leer.');
  }
  const safeStem = (RESERVED_NAMES.test(stem) ? `_${stem}` : stem).slice(0, MAX_STEM_LENGTH).trim();
  return `${safeStem}${extension}`;
}

const exists = (file: string) => fs.access(file).then(() => true, () => false);

/** Der erste freie Name: bild.png, bild-2.png, bild-3.png … */
async function freeTarget(dir: string, fileName: string): Promise<string> {
  const extension = path.extname(fileName);
  const stem = fileName.slice(0, fileName.length - extension.length);
  for (let attempt = 1; ; attempt++) {
    const candidate = path.join(dir, attempt === 1 ? fileName : `${stem}-${attempt}${extension}`);
    if (!(await exists(candidate)) && !(await exists(partialPath(candidate)))) return candidate;
  }
}

export interface ReceivedFile {
  fileName: string;
  path: string;
  sizeBytes: number;
}

/** Schreibt den Datenstrom in eine Zwischendatei und macht daraus erst nach vollständigem Empfang die Zieldatei. */
export async function receiveUpload(source: Readable, dir: string, fileName: string, options: {maxBytes?: number} = {}): Promise<ReceivedFile> {
  await fs.mkdir(dir, {recursive: true});
  const target = await freeTarget(dir, fileName);
  const partial = partialPath(target);
  let sizeBytes = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      sizeBytes += chunk.length;
      if (options.maxBytes !== undefined && sizeBytes > options.maxBytes) {
        done(new HttpError(413, tooLargeMessage(options.maxBytes)));
        return;
      }
      done(null, chunk);
    },
  });
  try {
    await pipeline(source, counter, createWriteStream(partial, {flags: 'wx'}));
    if (sizeBytes === 0) throw new HttpError(400, 'Die Datei ist leer.');
    await finalizeFile(partial, target);
  } catch (error) {
    await fs.rm(partial, {force: true});
    throw error;
  }
  return {fileName: path.basename(target), path: target, sizeBytes};
}

export const tooLargeMessage = (maxBytes: number) => `Die Datei ist zu groß. Höchstens ${Math.round(maxBytes / 1_000_000)} MB.`;
