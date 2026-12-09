import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {OUTPUT_FORMAT} from '../../shared/format';
import {fileQcReportSchema, overallStatus, QC_CHECK_IDS, type FileQcReport, type QcCheck, type QcCheckId} from '../../shared/qc';
import {slugify} from '../../shared/slug';
import {run} from '../exec';
import {probeFile, probeFrameDurations} from '../ffmpeg/probe';
import {writeJsonAtomic} from '../files';
import {buildMeasureArgs, parseLoudnormReport} from '../render/loudness';
import {verifyExport} from '../render/verify';
import {audioCheck, exportOnlyCheck, failedCheck, formatCheck, pictureFaultCheckWithoutSource} from './checks';
import {detectPictureFaults, OUTPUT_FAULTS} from './picture';

/**
 * Dateiprüfung: die Qualitätsprüfung für ein fertiges Video, das nicht aus dem Studio stammt, zum Beispiel eine
 * Montage aus mehreren Clips, die mit FFmpeg entstanden ist. Gemessen wird wie bei runQc an der Datei selbst:
 * Zielformat, Lautheit und Spitzenpegel gegen die Vorgaben der Einstellungen, schwarze und eingefrorene Abschnitte.
 * Untertitel, Bildausschnitt, Einblendungen und Ablauf brauchen die Angaben eines Exports und stehen als übersprungen
 * im Bericht. Die Datei wird nur gelesen, geschrieben wird allein der Bericht unter analysis/.
 */

/** Endung des Berichts. Bewusst anders als die des Prüfberichts eines Exports (qc.json), damit keiner den anderen ersetzt. */
export const FILE_QC_SUFFIX = 'dateipruefung.json';
/** Ordner unter analysis/ für Berichte zu Dateien, die nicht in output/<name>/ liegen. */
export const FILE_QC_FOLDER = 'dateipruefung';

/** Prüfpunkte, die ohne die Angaben eines Exports nicht möglich sind. */
const EXPORT_ONLY: readonly QcCheckId[] = ['untertitel', 'bildausschnitt', 'einblendungen', 'ablauf'];

/** Anteile des Gesamtlaufs je Schritt. Zusammen 100. Die Bildsuche liest jedes Bild und dauert am längsten. */
const SHARE = {format: 10, ton: 30, bildfehler: 60} as const;

export interface RunFileQcOptions {
  onProgress?: (percent: number) => void;
}

export interface RunFileQcResult {
  reportFile: string;
  report: FileQcReport;
}

/**
 * Wohin der Bericht zu einer Datei gehört: zu einem Video aus output/<name>/ nach analysis/<name>/, zu jeder
 * anderen Datei nach analysis/dateipruefung/. Neben die geprüfte Datei wird nie geschrieben.
 */
export function fileQcReportPath(root: string, file: string): string {
  const absolute = path.resolve(file);
  const name = slugify(path.basename(absolute, path.extname(absolute)));
  const parts = path.relative(path.join(root, 'output'), absolute).split(path.sep);
  const inOutputFolder = parts.length === 2 && parts[0] !== '..' && !path.isAbsolute(parts[0]);
  const folder = inOutputFolder ? slugify(parts[0]) : FILE_QC_FOLDER;
  return path.join(root, 'analysis', folder, `${name}.${FILE_QC_SUFFIX}`);
}

const finiteOrNull = (value: number) => (Number.isFinite(value) ? value : null);

export async function runFileQc(root: string, config: StudioConfig, file: string, options: RunFileQcOptions = {}): Promise<RunFileQcResult> {
  const started = Date.now();
  const absolute = path.resolve(file);
  if (!(await fs.stat(absolute).then((stat) => stat.isFile(), () => false))) {
    throw new Error(`Die Datei gibt es nicht: ${absolute}`);
  }
  const {ffmpeg, ffprobe} = config.tools;
  const info = await probeFile(absolute, ffprobe).then((result) => result.info, () => null);
  if (info === null || info.video === null) {
    throw new Error(`"${absolute}" ist kein Video, das sich prüfen lässt: ffprobe findet darin keine Bildspur.`);
  }
  const video = info.video;
  const durationSec = video.durationSec ?? info.durationSec;

  let done = 0;
  options.onProgress?.(0);
  const checks = new Map<QcCheckId, QcCheck>();
  /** Führt einen Prüfschritt aus. Scheitert er, steht das im Bericht, und die übrigen Schritte laufen weiter. */
  const step = async (id: QcCheckId, share: number, work: () => Promise<QcCheck>) => {
    try {
      checks.set(id, await work());
    } catch (error) {
      checks.set(id, failedCheck(id, error));
    }
    done += share;
    options.onProgress?.(Math.min(100, Math.round(done)));
  };

  await step('format', SHARE.format, async () => {
    // Eine erwartete Länge gibt es bei einer fremden Datei nicht: Verglichen wird mit ihrer eigenen.
    const expected = {...OUTPUT_FORMAT, durationInFrames: Math.round(durationSec * OUTPUT_FORMAT.fps), audio: info.audio !== null};
    const problems = verifyExport(info, expected, await probeFrameDurations(absolute, ffprobe));
    return formatCheck(problems, {
      width: video.displayWidth,
      height: video.displayHeight,
      fps: video.nominalFps,
      durationSec,
      videoCodec: video.codec,
      audioCodec: info.audio?.codec ?? null,
    });
  });

  await step('ton', SHARE.ton, async () => {
    const {targetLufs, truePeakDb} = config.export.loudness;
    const target = {targetLufs, truePeakDb};
    const toleranceLu = config.qc.loudnessToleranceLu;
    // Ob die Datei Ton haben soll, weiß hier niemand. Ohne Tonspur steht der Prüfpunkt deshalb als übersprungen im Bericht.
    if (info.audio === null) return audioCheck({expected: false, levels: null, target, toleranceLu});
    const measurement = parseLoudnormReport((await run(ffmpeg, buildMeasureArgs(absolute, config.export.loudness))).stderr);
    if (!measurement) throw new Error('FFmpeg hat keinen Messbericht zur Lautheit geliefert.');
    const levels = {
      integratedLufs: finiteOrNull(measurement.inputI),
      truePeakDb: finiteOrNull(measurement.inputTp),
      rangeLu: finiteOrNull(measurement.inputLra),
    };
    return audioCheck({expected: true, levels, target, toleranceLu});
  });

  await step('bildfehler', SHARE.bildfehler, async () => pictureFaultCheckWithoutSource(await detectPictureFaults(absolute, OUTPUT_FAULTS, durationSec, ffmpeg)));

  for (const id of EXPORT_ONLY) checks.set(id, exportOnlyCheck(id));

  const ordered = QC_CHECK_IDS.map((id) => checks.get(id) ?? failedCheck(id, new Error('Die Prüfung wurde nicht ausgeführt.')));
  const report: FileQcReport = fileQcReportSchema.parse({
    version: 1,
    file: absolute,
    fileName: path.basename(absolute),
    createdAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    status: overallStatus(ordered),
    checks: ordered,
  });
  const reportFile = fileQcReportPath(root, absolute);
  await writeJsonAtomic(reportFile, report);
  options.onProgress?.(100);
  return {reportFile, report};
}
