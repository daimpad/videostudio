import type {StudioConfig} from '../../shared/config';

export interface TranscribeFiles {
  audio: string;
  json: string;
  srt: string;
}

/** Argumente für `python -m studio_py.transcribe`. */
export function buildTranscribeArgs(whisper: StudioConfig['whisper'], files: TranscribeFiles): string[] {
  const args = [
    '-m', 'studio_py.transcribe',
    '--audio', files.audio,
    '--out-json', files.json,
    '--out-srt', files.srt,
    '--model', whisper.model,
    '--language', whisper.language,
    '--compute-type', whisper.computeType,
    '--threads', String(whisper.cpuThreads),
    '--beam-size', String(whisper.beamSize),
  ];
  if (!whisper.vadFilter) args.push('--no-vad');
  if (whisper.initialPrompt !== '') args.push('--initial-prompt', whisper.initialPrompt);
  if (whisper.hotwords !== '') args.push('--hotwords', whisper.hotwords);
  return args;
}

export interface WorkerEvent {
  event: string;
  [key: string]: unknown;
}

/** Liest eine Zeile des Python-Werkzeugs. Alles, was kein Ereignis ist (z. B. Bibliotheksmeldungen), ergibt null. */
export function parseWorkerEvent(line: string): WorkerEvent | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === 'object' && parsed !== null && typeof (parsed as WorkerEvent).event === 'string') {
      return parsed as WorkerEvent;
    }
  } catch {
    // keine JSON-Zeile
  }
  return null;
}
