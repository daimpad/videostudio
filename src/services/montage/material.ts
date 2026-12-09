import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import type {Size} from '../../shared/framing';
import {isMaterialFileName, materialKind, MONTAGE_AUDIO_EXTENSIONS, MONTAGE_IMAGE_EXTENSIONS, type MaterialKind} from '../../shared/montage';
import type {MontageMaterialInfo} from '../../shared/montageCheck';
import {probeFile, type ProbeFile} from '../ffmpeg/probe';
import {finalizeFile, fingerprintFile, partialPath} from '../files';
import {assertInside, projectPaths} from '../paths';

/**
 * Das Material einer Montage: Musik, Geräusche und Bilder liegen als Kopie in projects/<name>/material/.
 * Die Quelle wird nur gelesen, eine vorhandene Datei im Materialordner wird nie ersetzt.
 * Die Schnittliste nennt nur den Dateinamen. So bleibt die Montage vollständig, auch wenn die Quelle später verschwindet.
 * Ob eine Datei Ton oder Bild ist, sagt ihre Endung (materialKind). Gelesen wird sie dann als das, was ihr Name verspricht.
 */

/** Eine Datei im Materialordner, so wie die Montage sie vorfindet. */
export interface MontageMaterialFile extends MontageMaterialInfo {
  file: string;
  /** Größe des Bildes in Pixeln. null bei Ton, bei einer fehlenden Datei und wenn sie sich nicht als Bild lesen lässt. */
  picture: Size | null;
  /** Wo die Datei liegt oder liegen müsste. */
  path: string;
  /** Anzahl der Tonkanäle. null, wenn die Datei fehlt oder sich nicht als Ton lesen lässt. */
  channels: number | null;
  /** null, wenn die Datei fehlt. */
  sizeBytes: number | null;
  sha256: string | null;
}

const exists = (target: string) => fs.access(target).then(() => true, () => false);

/** Länge und Kanäle des Tons einer Datei. null, wenn sie sich nicht als Ton lesen lässt. */
async function probeAudio(file: string, config: StudioConfig, probe: ProbeFile): Promise<{durationSec: number; channels: number} | null> {
  try {
    const {info} = await probe(file, config.tools.ffprobe);
    return info.audio !== null && info.durationSec > 0 ? {durationSec: info.durationSec, channels: info.audio.channels} : null;
  } catch {
    return null;
  }
}

/** Breite und Höhe eines Bildes, so wie es gezeigt wird. null, wenn sich die Datei nicht als Bild lesen lässt. */
async function probePicture(file: string, config: StudioConfig, probe: ProbeFile): Promise<Size | null> {
  try {
    const {info} = await probe(file, config.tools.ffprobe);
    return info.video !== null && info.video.displayWidth > 0 && info.video.displayHeight > 0
      ? {width: info.video.displayWidth, height: info.video.displayHeight}
      : null;
  } catch {
    return null;
  }
}

/** Was sich an einer Datei messen lässt: bei Ton Länge und Kanäle, bei einem Bild die Größe. */
async function measure(
  file: string,
  name: string,
  config: StudioConfig,
  probe: ProbeFile = probeFile,
): Promise<{durationSec: number | null; channels: number | null; picture: Size | null}> {
  if (materialKind(name) === 'bild') {
    return {durationSec: null, channels: null, picture: await probePicture(file, config, probe)};
  }
  const audio = await probeAudio(file, config, probe);
  return {durationSec: audio?.durationSec ?? null, channels: audio?.channels ?? null, picture: null};
}

/** Wer eine Datei misst. Ohne Angabe jedes Mal frisch mit ffprobe, der Server der Oberfläche gibt eine Messung mit Gedächtnis mit. */
export interface MeasureOptions {
  probe?: ProbeFile;
}

/** Liest Länge oder Bildgröße und die Prüfsumme einer Datei im Materialordner. Schreibt nichts. */
export async function readMaterialFile(config: StudioConfig, materialDir: string, file: string, options: MeasureOptions = {}): Promise<MontageMaterialFile> {
  const target = path.join(materialDir, file);
  const stat = await fs.stat(target).catch(() => null);
  if (stat === null || !stat.isFile()) {
    return {file, path: target, exists: false, durationSec: null, channels: null, picture: null, sizeBytes: null, sha256: null};
  }
  const [fingerprint, measured] = await Promise.all([fingerprintFile(target), measure(target, file, config, options.probe)]);
  return {file, path: target, exists: true, ...measured, sizeBytes: fingerprint.sizeBytes, sha256: fingerprint.sha256};
}

async function assertMontage(root: string, slug: string): Promise<void> {
  if (!(await exists(projectPaths(root, slug).montageFile))) {
    throw new Error(`Montage nicht gefunden: ${slug}\nTon- und Bildmaterial gehört zu einer Montage. Montagen zeigt: studio montage list`);
  }
}

/** Im Materialordner liegt unter diesem Namen schon eine andere Datei. Sie wird nie ersetzt. */
export class MaterialNameTakenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MaterialNameTakenError';
  }
}

export interface ImportMaterialOptions {
  /** Unter diesem Namen wird die Kopie abgelegt. Ohne Angabe behält sie den Namen der Quelle. */
  name?: string;
}

export interface ImportedMaterial {
  /** Der Dateiname, unter dem die Schnittliste die Datei nennt. */
  file: string;
  target: string;
  kind: MaterialKind;
  /** Länge des Tons. null bei einem Bild. */
  durationSec: number | null;
  /** Größe des Bildes in Pixeln. null bei Ton. */
  picture: Size | null;
  /** false, wenn genau diese Datei schon im Materialordner lag. */
  copied: boolean;
}

/**
 * Kopiert eine Ton- oder Bilddatei in den Materialordner der Montage. Die Quelle wird nur gelesen.
 * Liegt dort schon dieselbe Datei, bleibt alles, wie es ist. Liegt dort eine andere unter demselben Namen, wird nichts ersetzt.
 */
export async function importMaterial(root: string, config: StudioConfig, slug: string, sourcePath: string, options: ImportMaterialOptions = {}): Promise<ImportedMaterial> {
  await assertMontage(root, slug);
  const source = path.resolve(sourcePath);
  const file = options.name ?? path.basename(source);
  const kind = materialKind(file);
  const stat = await fs.stat(source).catch(() => null);
  if (stat === null || !stat.isFile()) {
    throw new Error(`${kind === 'bild' ? 'Bilddatei' : kind === 'ton' ? 'Tondatei' : 'Datei'} nicht gefunden: ${source}`);
  }
  if (kind === null) {
    throw new Error(
      `"${file}" ist kein Name für Material. Erwartet wird ein Dateiname ohne Ordner mit einer dieser Endungen: ` +
        `${MONTAGE_AUDIO_EXTENSIONS.join(', ')} für Ton, ${MONTAGE_IMAGE_EXTENSIONS.join(', ')} für Bilder.`,
    );
  }
  const {durationSec, picture} = await measure(source, file, config);
  if (kind === 'ton' && durationSec === null) {
    throw new Error(`Die Datei lässt sich nicht als Ton lesen: ${source}`);
  }
  if (kind === 'bild' && picture === null) {
    throw new Error(`Die Datei lässt sich nicht als Bild lesen: ${source}`);
  }

  const {materialDir} = projectPaths(root, slug);
  const target = path.join(materialDir, file);
  assertInside(materialDir, target);
  if (await exists(target)) {
    const [present, given] = await Promise.all([fingerprintFile(target), fingerprintFile(source)]);
    if (present.sha256 === given.sha256) {
      return {file, target, kind, durationSec, picture, copied: false};
    }
    throw new MaterialNameTakenError(
      `Im Materialordner von "${slug}" liegt schon eine andere Datei mit dem Namen "${file}". Sie wird nicht ersetzt.\n` +
        `Unter einem anderen Namen ablegen mit: studio montage material ${slug} "<Datei>" --name "<anderer Name>"`,
    );
  }
  await fs.mkdir(materialDir, {recursive: true});
  const partial = partialPath(target);
  try {
    await fs.copyFile(source, partial);
    await finalizeFile(partial, target);
  } finally {
    await fs.rm(partial, {force: true});
  }
  return {file, target, kind, durationSec, picture, copied: true};
}

/** Eine Datei in der Liste des Materials. */
export interface ListedMaterial {
  file: string;
  kind: MaterialKind;
  /** Länge des Tons. null bei einem Bild und wenn sich die Datei nicht als Ton lesen lässt. */
  durationSec: number | null;
  /** Größe des Bildes. null bei Ton und wenn sich die Datei nicht als Bild lesen lässt. */
  picture: Size | null;
  sizeBytes: number;
}

/** Die Ton- und Bilddateien im Materialordner einer Montage, nach Namen sortiert. */
export async function listMaterial(root: string, config: StudioConfig, slug: string, options: MeasureOptions = {}): Promise<ListedMaterial[]> {
  await assertMontage(root, slug);
  const {materialDir} = projectPaths(root, slug);
  const entries = await fs.readdir(materialDir).catch(() => [] as string[]);
  const files: ListedMaterial[] = [];
  for (const file of entries.filter(isMaterialFileName).sort((a, b) => a.localeCompare(b, 'de'))) {
    const target = path.join(materialDir, file);
    const stat = await fs.stat(target);
    if (!stat.isFile()) continue;
    const {durationSec, picture} = await measure(target, file, config, options.probe);
    files.push({file, kind: materialKind(file) ?? 'ton', durationSec, picture, sizeBytes: stat.size});
  }
  return files;
}
