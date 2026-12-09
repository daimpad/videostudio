import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {transcriptSchema, type Transcript} from '../../shared/transcript';
import {formatIssues} from '../../shared/validation';
import {run} from '../exec';
import {projectPaths} from '../paths';
import {loadProject, saveProject} from '../projects/store';
import {buildTranscribeArgs, parseWorkerEvent, type WorkerEvent} from './worker';

export interface TranscribeOptions {
  /** Ordner mit dem Python-Paket und der Umgebung `.venv`. Standard: `<root>/python`. */
  pythonDir?: string;
  onProgress?: (percent: number) => void;
  onEvent?: (event: WorkerEvent) => void;
}

export function pythonExecutable(pythonDir: string): string {
  return process.platform === 'win32'
    ? path.join(pythonDir, '.venv', 'Scripts', 'python.exe')
    : path.join(pythonDir, '.venv', 'bin', 'python');
}

async function fileExists(file: string): Promise<boolean> {
  return fs.access(file).then(() => true, () => false);
}

/** Transkribiert die Tonspur eines Projekts lokal und speichert transcript.json und transcript.srt. */
export async function transcribeProject(
  root: string,
  config: StudioConfig,
  slug: string,
  options: TranscribeOptions = {},
): Promise<Transcript> {
  const started = Date.now();
  const project = await loadProject(root, slug);
  const paths = projectPaths(root, slug);

  if (!project.workingInfo?.audio || !(await fileExists(paths.audio16k))) {
    throw new Error(`Das Projekt "${slug}" hat keine Tonspur, eine Transkription ist nicht möglich.`);
  }
  const pythonDir = options.pythonDir ?? path.join(root, 'python');
  const python = pythonExecutable(pythonDir);
  if (!(await fileExists(python))) {
    throw new Error(`Die Python-Umgebung fehlt (${python}). Bitte zuerst scripts/setup.ps1 ausführen.`);
  }

  const fail = async (reason: string): Promise<never> => {
    project.steps.transcribe = {status: 'failed', finishedAt: new Date().toISOString(), error: reason};
    await saveProject(root, project);
    throw new Error(`Transkription fehlgeschlagen: ${reason}`);
  };

  let workerError: string | null = null;
  try {
    await run(python, buildTranscribeArgs(config.whisper, {audio: paths.audio16k, json: paths.transcriptJson, srt: paths.transcriptSrt}), {
      cwd: pythonDir,
      env: {...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8'},
      onStdoutLine: (line) => {
        const event = parseWorkerEvent(line);
        if (!event) return;
        options.onEvent?.(event);
        if (event.event === 'progress' && typeof event.percent === 'number') options.onProgress?.(event.percent);
        if (event.event === 'error' && typeof event.message === 'string') workerError = event.message;
      },
    });
  } catch (error) {
    return fail(workerError ?? (error as Error).message);
  }

  let json: unknown;
  try {
    json = JSON.parse(await fs.readFile(paths.transcriptJson, 'utf8'));
  } catch {
    return fail('Das Python-Werkzeug hat kein lesbares Transkript geschrieben.');
  }
  const result = transcriptSchema.safeParse(json);
  if (!result.success) {
    return fail(`Das Transkript hat ein unerwartetes Format:\n${formatIssues(result.error)}`);
  }

  project.steps.transcribe = {status: 'done', finishedAt: new Date().toISOString(), durationMs: Date.now() - started};
  await saveProject(root, project);
  options.onProgress?.(100);
  return result.data;
}
