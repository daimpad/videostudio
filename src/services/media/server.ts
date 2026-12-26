import {randomBytes} from 'node:crypto';
import {createReadStream} from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {SLUG_PATTERN} from '../../shared/slug';
import {isInside, projectPaths} from '../paths';

/**
 * Reicht Remotion (Rendern und Vorschau) die Mediendateien eines Projekts über HTTP.
 * Der Browser darf lokale Dateien nicht direkt öffnen, deshalb dieser Umweg.
 *
 * Schutz, weil hier privates Videomaterial liegt:
 * - lauscht nur auf 127.0.0.1, ist also aus dem Netz nicht erreichbar
 * - gibt ausschließlich Dateien aus projects/<projekt>/media/ und projects/<montage>/material/ heraus, nur lesend,
 *   dazu einzelne Dateien, die der laufende Dienst ausdrücklich freigibt (fileUrl), etwa die Szenendateien eines Erklärfilms
 * - jede Sitzung hat ein zufälliges Kennwort in der Adresse
 * - Browserzugriff von fremden Webseiten wird nicht freigegeben
 */

const HOST = '127.0.0.1';
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  // Die Wortmarke im Abspann eines Erklärfilms. Ohne diesen Typ zeichnet der Browser eine SVG-Datei nicht als Bild.
  '.svg': 'image/svg+xml',
  // Schriften eines CI-Profils (Erklärfilm)
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.json': 'application/json; charset=utf-8',
};

export interface MediaServer {
  /** Zum Beispiel http://127.0.0.1:51234 */
  origin: string;
  /** Adresse der Arbeitskopie eines Projekts, gültig bis close(). */
  workingVideoUrl(slug: string): string;
  /** Adresse einer Tondatei aus dem Materialordner einer Montage, gültig bis close(). */
  materialUrl(slug: string, file: string): string;
  /** Gibt genau diese Datei (absoluter Pfad) frei und liefert ihre Adresse, gültig bis close(). Sonst nichts aus ihrem Ordner. */
  fileUrl(file: string): string;
  close(): Promise<void>;
}

export interface MediaServerOptions {
  /** 0 lässt das Betriebssystem einen freien Port wählen. */
  port?: number;
}

type ByteRange = {start: number; end: number};

/** Wertet eine Range-Kopfzeile aus. `null` heißt: ganze Datei liefern. */
function parseRange(header: string | undefined, size: number): ByteRange | 'unsatisfiable' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return null;
  if (match[1] === '') {
    const suffix = Number(match[2]);
    if (suffix === 0 || size === 0) return 'unsatisfiable';
    return {start: Math.max(0, size - suffix), end: size - 1};
  }
  const start = Number(match[1]);
  if (start >= size) return 'unsatisfiable';
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (end < start) return 'unsatisfiable';
  return {start, end};
}

function isLocalOrigin(origin: string | undefined): origin is string {
  if (!origin) return false;
  try {
    return LOCAL_HOSTNAMES.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function sendText(response: http.ServerResponse, status: number, message: string, headers: http.OutgoingHttpHeaders = {}) {
  response.writeHead(status, {...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'});
  response.end(message);
}

/** Löst den Pfad einer Anfrage zu einer Datei im Medien- oder Materialordner auf oder liefert `null`. */
function resolveMediaFile(root: string, token: string, requestUrl: string): string | null {
  const rawPath = requestUrl.split('?')[0];
  let segments: string[];
  try {
    segments = rawPath.split('/').slice(1).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (segments.length !== 5) return null;
  const [givenToken, area, slug, folder, fileName] = segments;
  if (givenToken !== token || area !== 'projects' || (folder !== 'media' && folder !== 'material')) return null;
  if (!SLUG_PATTERN.test(slug)) return null;
  if (fileName === '' || fileName === '.' || fileName === '..' || /[\\/\0]/.test(fileName)) return null;

  const paths = projectPaths(root, slug);
  const dir = folder === 'media' ? paths.mediaDir : paths.materialDir;
  const file = path.join(dir, fileName);
  return isInside(dir, file) ? file : null;
}

/** Löst den Pfad einer Anfrage zu einer einzeln freigegebenen Datei auf oder liefert `null`. */
function resolveRegisteredFile(token: string, requestUrl: string, registered: readonly string[]): string | null {
  let segments: string[];
  try {
    segments = requestUrl.split('?')[0].split('/').slice(1).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (segments.length !== 4) return null;
  const [givenToken, area, index, fileName] = segments;
  if (givenToken !== token || area !== 'dateien' || !/^\d+$/.test(index)) return null;
  const file = registered[Number(index)];
  return file !== undefined && path.basename(file) === fileName ? file : null;
}

export async function startMediaServer(root: string, options: MediaServerOptions = {}): Promise<MediaServer> {
  const token = randomBytes(16).toString('hex');
  let allowedHosts = new Set<string>();
  const registered: string[] = [];

  const server = http.createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) sendText(response, 500, 'Interner Fehler');
      else response.destroy();
    });
  });

  async function handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    // Schutz gegen Webseiten, die einen fremden Namen auf 127.0.0.1 zeigen lassen.
    if (!allowedHosts.has(request.headers.host ?? '')) {
      return sendText(response, 403, 'Zugriff nur über die lokale Adresse');
    }

    const origin = request.headers.origin;
    const cors: http.OutgoingHttpHeaders = isLocalOrigin(origin)
      ? {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
          Vary: 'Origin',
        }
      : {};

    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range',
        'Access-Control-Max-Age': '600',
      });
      response.end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return sendText(response, 405, 'Nur lesender Zugriff', {...cors, Allow: 'GET, HEAD, OPTIONS'});
    }

    const file = resolveMediaFile(root, token, request.url ?? '') ?? resolveRegisteredFile(token, request.url ?? '', registered);
    const stat = file ? await fs.stat(file).catch(() => null) : null;
    if (!file || !stat || !stat.isFile()) {
      return sendText(response, 404, 'Nicht gefunden', cors);
    }

    const size = stat.size;
    const headers: http.OutgoingHttpHeaders = {
      ...cors,
      'Content-Type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    };
    const range = parseRange(request.headers.range, size);
    if (range === 'unsatisfiable') {
      response.writeHead(416, {...headers, 'Content-Range': `bytes */${size}`});
      response.end();
      return;
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? size - 1;
    const length = size === 0 ? 0 : end - start + 1;
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    headers['Content-Length'] = length;
    response.writeHead(range ? 206 : 200, headers);

    if (request.method === 'HEAD' || length === 0) {
      response.end();
      return;
    }
    try {
      await pipeline(createReadStream(file, {start, end}), response);
    } catch {
      // Der Browser bricht Abschnitte beim Springen im Video regelmäßig ab. Das ist kein Fehler.
      response.destroy();
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, HOST, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const {port} = server.address() as AddressInfo;
  allowedHosts = new Set([`${HOST}:${port}`, `localhost:${port}`]);
  const origin = `http://${HOST}:${port}`;

  return {
    origin,
    workingVideoUrl(slug: string): string {
      const file = path.basename(projectPaths(root, slug).workingVideo);
      return `${origin}/${token}/projects/${slug}/media/${encodeURIComponent(file)}`;
    },
    materialUrl(slug: string, file: string): string {
      return `${origin}/${token}/projects/${slug}/material/${encodeURIComponent(file)}`;
    },
    fileUrl(file: string): string {
      if (!path.isAbsolute(file)) throw new Error(`Der Medienserver gibt nur Dateien mit absolutem Pfad frei, nicht ${file}.`);
      const resolved = path.resolve(file);
      let index = registered.indexOf(resolved);
      if (index < 0) index = registered.push(resolved) - 1;
      return `${origin}/${token}/dateien/${index}/${encodeURIComponent(path.basename(resolved))}`;
    },
    close(): Promise<void> {
      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    },
  };
}
