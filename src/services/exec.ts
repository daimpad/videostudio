import {spawn, type ChildProcess} from 'node:child_process';

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  /** Text für die Standardeingabe des Programms. */
  input?: string;
  /** Das Programm wird beendet, wenn es länger läuft. */
  timeoutMs?: number;
  /** Bricht das Programm samt allem ab, was es selbst gestartet hat. */
  signal?: AbortSignal;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
}

const STDERR_TAIL_CHARS = 2000;

export class ProcessError extends Error {
  constructor(
    readonly command: string,
    readonly args: readonly string[],
    readonly code: number | null,
    readonly stderrTail: string,
    message: string,
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

/** Ruft für jede vollständige Zeile den Empfänger auf, auch wenn Daten zerstückelt ankommen. */
function lineSplitter(onLine: ((line: string) => void) | undefined) {
  let rest = '';
  return {
    push(chunk: string) {
      if (!onLine) return;
      const parts = (rest + chunk).split(/\r?\n/);
      rest = parts.pop() ?? '';
      for (const line of parts) onLine(line);
    },
    flush() {
      if (onLine && rest !== '') onLine(rest);
      rest = '';
    },
  };
}

/**
 * Beendet ein Programm mit seinen Kindern. Unter Windows überleben die Kinder sonst ihren Elternprozess, zum Beispiel das
 * Python hinter „py“.
 */
function killTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid !== undefined) {
    spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {stdio: 'ignore', windowsHide: true}).on('error', () => child.kill());
  } else child.kill();
}

export const CANCELLED = 'Der Lauf wurde abgebrochen.';

/**
 * Startet ein Programm ohne Shell. Argumente werden einzeln übergeben, deshalb sind
 * Leerzeichen und Umlaute in Pfaden unkritisch.
 */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error(CANCELLED));
      return;
    }
    const common = {cwd: options.cwd, env: options.env, shell: false, windowsHide: true};
    // Ohne Eingabe bekommt das Programm gar keine Standardeingabe, damit es nie auf eine Antwort wartet.
    const child =
      options.input === undefined
        ? spawn(command, args, {...common, stdio: ['ignore', 'pipe', 'pipe']})
        : spawn(command, args, {...common, stdio: ['pipe', 'pipe', 'pipe']});

    let timedOut = false;
    const timer =
      options.timeoutMs === undefined
        ? null
        : setTimeout(() => {
            timedOut = true;
            child.kill();
          }, options.timeoutMs);

    const onAbort = () => killTree(child);
    options.signal?.addEventListener('abort', onAbort, {once: true});
    const settled = () => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    if (child.stdin) {
      // Beendet sich das Programm, bevor es alles gelesen hat, meldet das der Exit-Code, nicht dieser Schreibfehler.
      child.stdin.on('error', () => {});
      child.stdin.end(options.input, 'utf8');
    }

    let stdout = '';
    let stderr = '';
    const outLines = lineSplitter(options.onStdoutLine);
    const errLines = lineSplitter(options.onStderrLine);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      outLines.push(chunk);
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      errLines.push(chunk);
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      settled();
      const reason = error.code === 'ENOENT' ? 'Programm nicht gefunden' : `Start fehlgeschlagen (${error.message})`;
      reject(new ProcessError(command, args, null, '', `${reason}: ${command}`));
    });

    child.on('close', (code) => {
      settled();
      outLines.flush();
      errLines.flush();
      if (options.signal?.aborted) {
        reject(new Error(CANCELLED));
        return;
      }
      if (timedOut) {
        const limit = `${Math.round((options.timeoutMs ?? 0) / 1000)} s`;
        reject(new ProcessError(command, args, code, stderr.slice(-STDERR_TAIL_CHARS).trim(), `${command} wurde beendet, weil das Zeitlimit von ${limit} überschritten ist.`));
        return;
      }
      if (code === 0) {
        resolve({stdout, stderr, code});
        return;
      }
      const tail = stderr.slice(-STDERR_TAIL_CHARS).trim();
      reject(new ProcessError(command, args, code, tail, `${command} ist mit Code ${code} fehlgeschlagen:\n${tail}`));
    });
  });
}
