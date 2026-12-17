import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {slugify} from '../../shared/slug';
import {transcriptSchema, type Transcript} from '../../shared/transcript';
import {formatIssues} from '../../shared/validation';
import {WORD_TIMES_FOLDER, WORD_TIMES_SUFFIX, wordTimesFromTranscript, type WordTimesFile} from '../../shared/wordTimes';
import {run} from '../exec';
import {extractAudio16k} from '../ffmpeg/audio';
import {probeFile} from '../ffmpeg/probe';
import {fingerprintFile, writeJsonAtomic} from '../files';
import {CODE_ROOT} from '../render/prepare';
import {pythonExecutable} from './transcribeProject';
import {buildTranscribeArgs, parseWorkerEvent} from './worker';

// Wortzeiten einer Aufnahme ohne Projekt: Die Aufnahme wird nur gelesen, geschrieben wird allein
// analysis/wortzeiten/<name>.woerter.json. Zwischendateien liegen im Temp-Ordner des Systems.

export interface WordTimesOptions {
  /** Ordner mit dem Python-Paket und der Umgebung `.venv`. Standard: `python/` im Programmordner. */
  pythonDir?: string;
  /** Name der Datei unter analysis/wortzeiten/, Standard: der Name der Aufnahme. */
  name?: string;
  onProgress?: (percent: number) => void;
}

export interface SavedWordTimes {
  file: string;
  wordTimes: WordTimesFile;
}

export function wordTimesPath(root: string, recording: string, name?: string): string {
  const base = name ?? path.basename(recording, path.extname(recording));
  return path.join(root, 'analysis', WORD_TIMES_FOLDER, `${slugify(base)}.${WORD_TIMES_SUFFIX}`);
}

/** Transkribiert eine Aufnahme mit dem Modell aus der Einstellung und gibt das Transkript zurück, ohne etwas zu speichern. */
export async function transcribeRecording(
  config: StudioConfig,
  recording: string,
  options: Pick<WordTimesOptions, 'pythonDir' | 'onProgress'> = {},
): Promise<Transcript> {
  const absolute = path.resolve(recording);
  if (!(await fs.stat(absolute).then((stat) => stat.isFile(), () => false))) {
    throw new Error(`Die Aufnahme gibt es nicht: ${absolute}`);
  }
  const pythonDir = options.pythonDir ?? path.join(CODE_ROOT, 'python');
  const python = pythonExecutable(pythonDir);
  if (!(await fs.access(python).then(() => true, () => false))) {
    throw new Error(`Die Python-Umgebung fehlt (${python}). Bitte zuerst scripts/setup.ps1 ausführen.`);
  }
  const {info} = await probeFile(absolute, config.tools.ffprobe);
  if (info.audio === null) throw new Error(`Die Datei hat keine Tonspur: ${absolute}`);

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-wortzeiten-'));
  try {
    const audio = path.join(tempDir, 'ton-16k.wav');
    const json = path.join(tempDir, 'transkript.json');
    await extractAudio16k(config.tools.ffmpeg, absolute, audio);
    let workerError: string | null = null;
    try {
      await run(python, buildTranscribeArgs(config.whisper, {audio, json, srt: path.join(tempDir, 'transkript.srt')}), {
        cwd: pythonDir,
        env: {...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8'},
        onStdoutLine: (line) => {
          const event = parseWorkerEvent(line);
          if (event?.event === 'progress' && typeof event.percent === 'number') options.onProgress?.(event.percent);
          if (event?.event === 'error' && typeof event.message === 'string') workerError = event.message;
        },
      });
    } catch (error) {
      throw new Error(`Transkription fehlgeschlagen: ${workerError ?? (error as Error).message}`);
    }
    const result = transcriptSchema.safeParse(JSON.parse(await fs.readFile(json, 'utf8')));
    if (!result.success) throw new Error(`Das Transkript hat ein unerwartetes Format:\n${formatIssues(result.error)}`);
    return result.data;
  } finally {
    await fs.rm(tempDir, {recursive: true, force: true});
  }
}

/**
 * Speichert die Wortzeiten zu einem Transkript mit Größe und Prüfsumme der Aufnahme. Ein erneuter Lauf ersetzt die
 * Datei. Wurde nichts erkannt, endet es mit einer Meldung, bevor etwas geschrieben ist.
 */
export async function saveWordTimes(root: string, recording: string, transcript: Transcript, name?: string): Promise<SavedWordTimes> {
  const absolute = path.resolve(recording);
  const {sizeBytes, sha256} = await fingerprintFile(absolute);
  const wordTimes = wordTimesFromTranscript(transcript, {file: path.basename(absolute), sizeBytes, sha256}, new Date().toISOString());
  const file = wordTimesPath(root, absolute, name);
  await writeJsonAtomic(file, wordTimes);
  return {file, wordTimes};
}

/** Misst die Wortzeiten einer Aufnahme mit Whisper und legt sie unter analysis/wortzeiten/ ab. */
export async function measureWordTimes(root: string, config: StudioConfig, recording: string, options: WordTimesOptions = {}): Promise<SavedWordTimes> {
  const transcript = await transcribeRecording(config, recording, options);
  const saved = await saveWordTimes(root, recording, transcript, options.name);
  options.onProgress?.(100);
  return saved;
}
