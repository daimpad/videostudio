import fs from 'node:fs/promises';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {loadStudioConfig} from '../services/config';
import {claudeInvoker} from '../services/cutting/claudeAnalysis';
import {proposeCuts} from '../services/cutting/cutPlan';
import {loadDesign} from '../services/design';
import {run} from '../services/exec';
import {editWithPython} from '../services/library/edit';
import {renderEpisodeFilm} from '../services/library/film';
import {prepareScenePlay} from '../services/library/play';
import {saveChanges, updateStudio} from '../services/library/sync';
import {renderLibraryImages} from '../services/library/images';
import {runTool} from '../services/library/python';
import {startMediaServer} from '../services/media/server';
import {renderMontage} from '../services/montage/renderMontage';
import {importVideo} from '../services/projects/importVideo';
import {runQc} from '../services/qc/runQc';
import {CODE_ROOT} from '../services/render/prepare';
import {renderProject} from '../services/render/renderProject';
import {openFolder, openInBrowser} from '../services/system/open';
import {transcribeProject} from '../services/transcribe/transcribeProject';
import type {StudioStatus} from '../shared/api';
import {createStudioApp, type StudioServices} from './app';
import {JobManager} from './jobs';
import {createUiMiddleware, type UiMiddleware} from './ui';

/** Startet Server und Oberfläche des Studios. Erreichbar ist beides nur von diesem Rechner aus. */

const HOST = '127.0.0.1';
export const DEFAULT_PORT = 5177;
/** So lange wartet ein Start auf die Antwort eines Studios, das vielleicht schon läuft. */
const RUNNING_CHECK_MS = 3000;

export interface StartOptions {
  /** Fester Port. Ohne Angabe gilt 5177, und ist der belegt, ein freier. 0 wählt immer einen freien. */
  port?: number;
  /** Öffnet die Oberfläche im Standardbrowser. */
  open?: boolean;
  /** Liefert die Oberfläche aus. Tests der Schnittstelle schalten das ab. */
  ui?: boolean;
  /** Ersetzt einzelne Dienste, in Tests durch Attrappen. */
  services?: Partial<StudioServices>;
  /** Öffnet eine Adresse im Browser. Tests setzen hier eine Attrappe ein. */
  openInBrowser?: (url: string) => Promise<void>;
}

export interface StudioServer {
  /** Zum Beispiel http://127.0.0.1:5177 */
  url: string;
  port: number;
  jobs: JobManager;
  close(): Promise<void>;
}

export function defaultServices(): StudioServices {
  return {
    renderLibraryImages,
    renderEpisodeFilm,
    prepareScenePlay,
    saveChanges,
    updateStudio,
    libraryEditTool: editWithPython,
    brandTool: runTool,
    importVideo,
    transcribeProject,
    proposeCuts,
    renderProject,
    renderMontage,
    runQc,
    claudeInvoker,
    claudeAvailable: (command) => run(command, ['--version'], {timeoutMs: 20_000}).then(() => true, () => false),
    openFolder,
  };
}

function listen(server: http.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(port, HOST, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

export async function startStudioServer(root: string, options: StartOptions = {}): Promise<StudioServer> {
  // Früh scheitern, wenn die Konfiguration fehlt oder ungültig ist, statt erst bei der ersten Anfrage.
  await loadStudioConfig(root);
  await loadDesign(root);

  const jobs = new JobManager();
  const media = await startMediaServer(root);
  let ui: UiMiddleware | null = null;
  let server: http.Server | null = null;
  try {
    // Den Server gibt es vor der Oberfläche, damit Vite seine Verbindung zur Seite an ihn hängt statt an einen eigenen Port.
    server = http.createServer();
    ui = options.ui === false ? null : await createUiMiddleware(CODE_ROOT, server);
    let allowedHosts: ReadonlySet<string> = new Set();
    const app = createStudioApp({
      root,
      codeRoot: CODE_ROOT,
      media,
      jobs,
      services: {...defaultServices(), ...options.services},
      allowedHosts: () => allowedHosts,
      ui: ui?.handler ?? null,
    });
    server.on('request', app);
    try {
      await listen(server, options.port ?? DEFAULT_PORT);
    } catch (error) {
      // Der übliche Port ist belegt, zum Beispiel durch ein zweites Studio: dann einen freien nehmen.
      if (options.port !== undefined || (error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      await listen(server, 0);
    }
    const {port} = server.address() as AddressInfo;
    allowedHosts = new Set([`${HOST}:${port}`, `localhost:${port}`]);
    const url = `http://${HOST}:${port}`;
    if (options.open) {
      // Lässt sich der Browser nicht starten, läuft das Studio trotzdem. Die Adresse steht in der Konsole.
      await (options.openInBrowser ?? openInBrowser)(url).catch(() => undefined);
    }

    const running = server;
    return {
      url,
      port,
      jobs,
      async close() {
        const closed = new Promise<void>((resolve, reject) => {
          running.close((error) => (error ? reject(error) : resolve()));
          running.closeAllConnections();
        });
        // Erst die Oberfläche: Sie trennt die Verbindung zu offenen Seiten. Solange die besteht, wird der Server nicht fertig.
        await ui?.close();
        await closed;
        await media.close();
      },
    };
  } catch (error) {
    server?.close();
    await ui?.close().catch(() => undefined);
    await media.close().catch(() => undefined);
    throw error;
  }
}

/** Derselbe Ordner, auch wenn er anders geschrieben ist (Groß- und Kleinschreibung, Kurznamen unter Windows). */
async function sameFolder(left: string, right: string): Promise<boolean> {
  const real = (dir: string) => fs.realpath(dir).catch(() => path.resolve(dir));
  const [a, b] = await Promise.all([real(left), real(right)]);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Sucht ein Studio, das auf diesem Port schon läuft und denselben Datenordner benutzt, und liefert dessen Adresse.
 * Antwortet dort nichts, etwas anderes oder ein Studio mit anderem Datenordner, ist das Ergebnis null.
 */
export async function findRunningStudio(root: string, port: number = DEFAULT_PORT, timeoutMs: number = RUNNING_CHECK_MS): Promise<string | null> {
  const url = `http://${HOST}:${port}`;
  try {
    const response = await fetch(`${url}/api/status`, {signal: AbortSignal.timeout(timeoutMs)});
    if (!response.ok) return null;
    const status = (await response.json()) as Partial<StudioStatus> | null;
    if (status?.name !== 'VideoStudio' || typeof status.root !== 'string') return null;
    return (await sameFolder(status.root, root)) ? url : null;
  } catch {
    return null;
  }
}

export interface OpenedStudio {
  /** Adresse der Oberfläche. */
  url: string;
  /** Das gestartete Studio, oder null, wenn schon eines lief und nichts gestartet wurde. */
  server: StudioServer | null;
}

/**
 * Startet das Studio, außer es läuft auf dem verlangten Port schon eines mit demselben Datenordner:
 * Dann wird nichts gestartet und nur dessen Oberfläche geöffnet. So macht ein zweiter Doppelklick kein zweites Studio auf.
 * Port 0 (immer ein freier) startet immer.
 */
export async function startOrJoinStudio(root: string, options: StartOptions = {}): Promise<OpenedStudio> {
  const port = options.port ?? DEFAULT_PORT;
  const running = port === 0 ? null : await findRunningStudio(root, port);
  if (running === null) {
    const server = await startStudioServer(root, options);
    return {url: server.url, server};
  }
  if (options.open) await (options.openInBrowser ?? openInBrowser)(running).catch(() => undefined);
  return {url: running, server: null};
}
