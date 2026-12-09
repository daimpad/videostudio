import {afterAll, afterEach, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {startTestStudio, type TestStudio} from './serverHelpers';

/**
 * Der Server mit der echten Oberfläche (eingebettetes Vite). Geprüft wird, was das Studio verspricht:
 * Es ist nur von diesem Rechner aus erreichbar. Vite bekommt dafür keinen eigenen Port,
 * seine Verbindung zur Seite läuft über den Server des Studios.
 */

/** Alle Adressen, auf denen dieser Prozess auf Verbindungen wartet, zum Beispiel "127.0.0.1:5177" oder "[::]:24678". */
async function listeningAddresses(pid: number): Promise<string[]> {
  // netstat gibt es unter Windows immer. Die Spalte mit dem Zustand ist übersetzt, die Gegenstelle nicht:
  // Bei einem wartenden Socket ist sie 0.0.0.0:0 oder [::]:0.
  const {stdout} = await run('netstat', ['-ano'], {timeoutMs: 20_000});
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter((columns) => columns[0] === 'TCP' && columns.at(-1) === String(pid) && /^(0\.0\.0\.0|\[::\]):0$/.test(columns[2] ?? ''))
    .map((columns) => columns[1]);
}

/** Öffnet die Verbindung, die auch die Seite öffnet, und liefert die erste Nachricht des Servers. */
async function connectLikeThePage(studio: TestStudio): Promise<{socket: WebSocket; message: string}> {
  const client = await (await studio.request('/@vite/client')).text();
  const token = /const wsToken = "([^"]+)"/.exec(client)?.[1];
  if (!token) throw new Error('Der Zugriffsschlüssel der Verbindung steht nicht im ausgelieferten Skript.');
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${studio.server.port}/?token=${token}`, 'vite-hmr');
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Über den Port des Studios kam keine Verbindung zustande.'));
    }, 10_000);
    socket.addEventListener('message', (event) => {
      clearTimeout(timer);
      resolve({socket, message: String(event.data)});
    });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('Der Port des Studios hat die Verbindung der Seite abgewiesen.'));
    });
  });
}

describe('Server mit Oberfläche', () => {
  let studio: TestStudio;
  const sockets: WebSocket[] = [];

  beforeAll(async () => {
    studio = await startTestStudio({}, {ui: true});
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.close();
  });

  afterAll(async () => {
    await studio.close();
  });

  it('liefert die Seite der Oberfläche aus', async () => {
    const response = await studio.request('/');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<div id="root">');
  });

  it('wartet nur auf diesem Rechner auf Verbindungen, auch mit der Oberfläche', async () => {
    const addresses = await listeningAddresses(process.pid);
    // Mindestens der Server selbst und der Server für das Projektvideo.
    expect(addresses).toContain(`127.0.0.1:${studio.server.port}`);
    expect(addresses.filter((address) => !address.startsWith('127.0.0.1:'))).toEqual([]);
  });

  it('nimmt die Verbindung der Seite über den eigenen Port an, ohne einen zweiten zu öffnen', async () => {
    const {socket, message} = await connectLikeThePage(studio);
    sockets.push(socket);
    expect(JSON.parse(message)).toEqual({type: 'connected'});
  });
});

describe('Beenden des Servers mit Oberfläche', () => {
  it('beendet sich auch, solange eine Seite verbunden ist', async () => {
    const studio = await startTestStudio({}, {ui: true});
    const {socket} = await connectLikeThePage(studio);
    try {
      const outcome = await Promise.race([
        studio.close().then(() => 'beendet'),
        new Promise<string>((resolve) => setTimeout(() => resolve('hängt'), 15_000)),
      ]);
      expect(outcome).toBe('beendet');
    } finally {
      socket.close();
    }
  });
});
