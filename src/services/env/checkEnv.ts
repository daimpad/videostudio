import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {run} from '../exec';
import {pythonExecutable} from '../transcribe/transcribeProject';

export interface EnvCheck {
  id: 'node' | 'ffmpeg' | 'ffprobe' | 'python' | 'whisper-model' | 'qc-model' | 'claude';
  label: string;
  ok: boolean;
  detail: string;
  /** Was zu tun ist, wenn die Prüfung fehlschlägt. */
  hint?: string;
  /** Freiwillige Ergänzung: Fehlt sie, läuft das Studio trotzdem. */
  optional?: boolean;
}

const MIN_NODE_MAJOR = 20;
const SETUP_HINT = 'Bitte scripts/setup.ps1 ausführen.';

const firstLine = (text: string) => text.split(/\r?\n/)[0]?.trim() ?? '';

function checkNode(): EnvCheck {
  const version = process.versions.node;
  const ok = Number(version.split('.')[0]) >= MIN_NODE_MAJOR;
  return {
    id: 'node',
    label: 'Node.js',
    ok,
    detail: `Node.js ${version}`,
    hint: ok ? undefined : `Node.js ${MIN_NODE_MAJOR} oder neuer installieren.`,
  };
}

async function checkFfmpeg(command: string): Promise<EnvCheck> {
  const base = {id: 'ffmpeg' as const, label: 'FFmpeg'};
  try {
    const version = firstLine((await run(command, ['-hide_banner', '-version'])).stdout);
    const encoders = (await run(command, ['-hide_banner', '-encoders'])).stdout;
    const missing = ['libx264', 'aac'].filter((name) => !new RegExp(`\\s${name}\\s`).test(encoders));
    if (missing.length > 0) {
      return {...base, ok: false, detail: `${version}, es fehlen: ${missing.join(', ')}`, hint: 'Einen vollständigen FFmpeg-Build installieren (winget install Gyan.FFmpeg).'};
    }
    return {...base, ok: true, detail: version};
  } catch (error) {
    return {
      ...base,
      ok: false,
      detail: (error as Error).message,
      hint: 'FFmpeg installieren (winget install Gyan.FFmpeg) oder den Pfad in config/studio.json unter tools.ffmpeg eintragen.',
    };
  }
}

async function checkFfprobe(command: string): Promise<EnvCheck> {
  const base = {id: 'ffprobe' as const, label: 'ffprobe'};
  try {
    return {...base, ok: true, detail: firstLine((await run(command, ['-hide_banner', '-version'])).stdout)};
  } catch (error) {
    return {
      ...base,
      ok: false,
      detail: (error as Error).message,
      hint: 'ffprobe gehört zu FFmpeg. Pfad in config/studio.json unter tools.ffprobe prüfen.',
    };
  }
}

async function checkPython(python: string, available: boolean): Promise<EnvCheck> {
  const base = {id: 'python' as const, label: 'Python-Umgebung'};
  if (!available) {
    return {...base, ok: false, detail: `Umgebung nicht gefunden: ${python}`, hint: SETUP_HINT};
  }
  const script =
    'import sys, faster_whisper, av, ctranslate2; ' +
    "print(f'Python {sys.version.split()[0]}, faster-whisper {faster_whisper.__version__}, " +
    "PyAV {av.__version__}, CTranslate2 {ctranslate2.__version__}')";
  try {
    return {...base, ok: true, detail: (await run(python, ['-c', script])).stdout.trim()};
  } catch (error) {
    return {...base, ok: false, detail: (error as Error).message, hint: SETUP_HINT};
  }
}

async function checkWhisperModel(python: string, available: boolean, model: string): Promise<EnvCheck> {
  const base = {id: 'whisper-model' as const, label: 'Whisper-Modell'};
  if (!available) {
    return {...base, ok: false, detail: 'Ohne Python-Umgebung nicht prüfbar.', hint: SETUP_HINT};
  }
  const location = await modelLocation(python, model);
  if (location !== null) return {...base, ok: true, detail: `${model} liegt in ${location}`};
  return {
    ...base,
    ok: false,
    detail: `${model} ist noch nicht heruntergeladen.`,
    hint: 'Das Modell wird beim ersten Transkriptionslauf geladen (ca. 1,6 GB) oder vorab mit scripts/setup.ps1.',
  };
}

/** Wo ein Whisper-Modell auf diesem Rechner liegt. `null`, wenn es noch nicht heruntergeladen ist. Lädt nichts nach. */
async function modelLocation(python: string, model: string): Promise<string | null> {
  const script = 'import sys; from faster_whisper import download_model; print(download_model(sys.argv[1], local_files_only=True))';
  try {
    return (await run(python, ['-c', script, model])).stdout.trim();
  } catch {
    return null;
  }
}

/**
 * Das kleine Modell, mit dem die Qualitätsprüfung das fertige Video noch einmal abhört. Die Prüfung lädt nichts
 * aus dem Netz nach: Fehlt das Modell, überspringt sie nur den Gleichlauf der Untertitel.
 */
async function checkQcModel(python: string, available: boolean, model: string): Promise<EnvCheck> {
  const base = {id: 'qc-model' as const, label: 'Prüfmodell (freiwillig)', optional: true};
  const hint =
    'Nur für den Gleichlauf der Untertitel in der Qualitätsprüfung nötig. Mit scripts/setup.ps1 herunterladen (ca. 140 MB). ' +
    'Ohne das Modell wird dieser eine Prüfpunkt übersprungen, alle anderen laufen.';
  if (!available) return {...base, ok: false, detail: 'Ohne Python-Umgebung nicht prüfbar.', hint};
  const location = await modelLocation(python, model);
  if (location !== null) return {...base, ok: true, detail: `${model} liegt in ${location}`};
  return {...base, ok: false, detail: `${model} ist noch nicht heruntergeladen.`, hint};
}

/** Claude Code wird nur für die Analyse des Transkripts gebraucht (studio cut propose --claude). Ohne es gelten die lokalen Regeln. */
async function checkClaude(command: string): Promise<EnvCheck> {
  const base = {id: 'claude' as const, label: 'Claude Code (freiwillig)', optional: true};
  try {
    return {...base, ok: true, detail: firstLine((await run(command, ['--version'], {timeoutMs: 20_000})).stdout)};
  } catch (error) {
    return {
      ...base,
      ok: false,
      detail: firstLine((error as Error).message),
      hint:
        'Nur für "studio cut propose --claude" nötig. Claude Code installieren und anmelden oder den Pfad zur .exe ' +
        'in config/studio.json unter cutting.claude.command eintragen. Ohne Claude Code schlagen die lokalen Regeln Schnitte vor.',
    };
  }
}

/** Prüft alle Werkzeuge, die das Studio braucht. Jede Prüfung läuft unabhängig von den anderen. */
export async function checkEnvironment(root: string, config: StudioConfig): Promise<EnvCheck[]> {
  const python = pythonExecutable(path.join(root, 'python'));
  const pythonAvailable = await fs.access(python).then(() => true, () => false);
  // Dasselbe Modell wie für die Transkription wird nicht zweimal genannt.
  const ownQcModel = config.qc.enabled && config.qc.sync.enabled && config.qc.sync.model !== config.whisper.model;
  return [
    checkNode(),
    await checkFfmpeg(config.tools.ffmpeg),
    await checkFfprobe(config.tools.ffprobe),
    await checkPython(python, pythonAvailable),
    await checkWhisperModel(python, pythonAvailable, config.whisper.model),
    ...(ownQcModel ? [await checkQcModel(python, pythonAvailable, config.qc.sync.model)] : []),
    await checkClaude(config.cutting.claude.command),
  ];
}
