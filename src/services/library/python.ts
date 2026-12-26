import fs from 'node:fs/promises';
import path from 'node:path';
import {run} from '../exec';

/** Startet die Werkzeuge im Ordner der Erklärfilme. Sie antworten mit einer Zeile JSON je Meldung. */

const TOOLS = path.join('animationssystem', 'werkzeuge');
const PYTHONS: [string, string[]][] = process.platform === 'win32' ? [['py', ['-3']], ['python', []]] : [['python3', []], ['python', []]];
let python: Promise<[string, string[]] | null> | null = null;

/** Das Python des Rechners. Die eigene Umgebung des Studios kennt die Pakete zum Zeichnen nicht. */
async function findPython(): Promise<[string, string[]] | null> {
  for (const [command, args] of PYTHONS) {
    if (await run(command, [...args, '--version'], {timeoutMs: 20_000}).then(() => true, () => false)) return [command, args];
  }
  return null;
}

export interface ToolCall {
  folder: string;
  /** Dateiname des Werkzeugs, zum Beispiel „szenenbilder.py“. */
  tool: string;
  args: string[];
  input?: string;
  onLine?: (line: string) => void;
  signal?: AbortSignal;
  /** Ordner, in denen das Werkzeug weitere Programme findet, zum Beispiel FFmpeg. */
  programs?: string[];
}

/** Die Umgebung mit weiteren Ordnern vorn im Suchpfad. Unter Windows heißt er „Path“. */
export function withPrograms(env: NodeJS.ProcessEnv, dirs: readonly string[]): NodeJS.ProcessEnv {
  const name = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  return {...env, [name]: [...dirs, env[name]].filter(Boolean).join(path.delimiter)};
}

/** Führt ein Werkzeug aus und liefert seine Ausgabe zeilenweise. */
export async function runTool({folder, tool: name, args, input, onLine, signal, programs = []}: ToolCall): Promise<string[]> {
  const tool = path.join(folder, TOOLS, name);
  if (!(await fs.stat(tool).then(() => true, () => false))) {
    throw new Error(`Das Werkzeug zum Zeichnen fehlt: ${tool}. Bitte den Ordner der Erklärfilme auf den neuesten Stand bringen.`);
  }
  python ??= findPython();
  const found = await python;
  if (found === null) {
    python = null;
    throw new Error('Python ist nicht eingerichtet. Zum Zeichnen der Szenen braucht der Rechner Python 3.11 oder neuer: https://www.python.org');
  }
  const [command, before] = found;
  const lines: string[] = [];
  await run(command, [...before, tool, ...args], {
    env: {...withPrograms(process.env, programs), PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1'},
    input,
    signal,
    onStdoutLine: (line) => {
      lines.push(line);
      onLine?.(line);
    },
  });
  return lines;
}
