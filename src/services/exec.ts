import {spawn} from 'node:child_process';

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  /** Text für die Standardeingabe des Programms. */
  input?: string;
  /** Das Programm wird beendet, wenn es länger läuft. */
  timeoutMs?: number;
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
 * Startet ein Programm ohne Shell. Argumente werden einzeln übergeben, deshalb sind
 * Leerzeichen und Umlaute in Pfaden unkritisch.
 */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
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
      if (timer) clearTimeout(timer);
      const reason = error.code === 'ENOENT' ? 'Programm nicht gefunden' : `Start fehlgeschlagen (${error.message})`;
      reject(new ProcessError(command, args, null, '', `${reason}: ${command}`));
    });

    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      outLines.flush();
      errLines.flush();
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
