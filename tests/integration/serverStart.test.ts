import fs from 'node:fs/promises';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterAll, afterEach, beforeAll, describe, expect, it} from 'vitest';
import {findRunningStudio, startOrJoinStudio} from '../../src/server/start';
import {startTestStudio, type TestStudio} from './serverHelpers';

/**
 * Ein zweiter Start (zum Beispiel ein zweiter Doppelklick auf start.bat) soll kein zweites Studio auf denselben
 * Daten öffnen, sondern die Oberfläche des laufenden zeigen. Als dasselbe gilt nur ein Studio mit demselben Datenordner.
 */

type Closable = {close(): Promise<void>};

/** Ein fremdes Programm, das auf jede Anfrage dasselbe antwortet, oder gar nicht (answer: null). */
async function startStranger(answer: {type: string; body: string} | null): Promise<Closable & {port: number}> {
  const server = http.createServer((_request, response) => {
    if (answer === null) return;
    response.writeHead(200, {'Content-Type': answer.type});
    response.end(answer.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Ein Port, auf dem gerade nichts wartet. */
async function freePort(): Promise<number> {
  const stranger = await startStranger(null);
  await stranger.close();
  return stranger.port;
}

describe('Zweiter Start des Studios', () => {
  let studio: TestStudio;
  let other: TestStudio;
  const opened: Closable[] = [];

  beforeAll(async () => {
    studio = await startTestStudio();
    other = await startTestStudio();
  });

  afterEach(async () => {
    for (const item of opened.splice(0)) await item.close();
  });

  afterAll(async () => {
    await studio.close();
    await other.close();
  });

  it('findet das laufende Studio mit demselben Datenordner', async () => {
    expect(await findRunningStudio(studio.root, studio.server.port)).toBe(studio.server.url);
  });

  it.runIf(process.platform === 'win32')('erkennt den Datenordner auch in anderer Schreibweise', async () => {
    // Der Testordner liegt unter dem Kurznamen des Benutzerordners. Ausgeschrieben und in Großbuchstaben ist es derselbe Ordner.
    const written = (await fs.realpath(studio.root)).toUpperCase();
    expect(written).not.toBe(studio.root);

    expect(await findRunningStudio(written, studio.server.port)).toBe(studio.server.url);
  });

  it('hält ein Studio mit anderem Datenordner nicht für dasselbe', async () => {
    expect(await findRunningStudio(studio.root, other.server.port)).toBeNull();
  });

  it('findet nichts, wo nichts läuft', async () => {
    expect(await findRunningStudio(studio.root, await freePort())).toBeNull();
  });

  it('hält ein fremdes Programm auf dem Port nicht für das Studio', async () => {
    const answers = [
      {type: 'text/html', body: '<h1>Hallo</h1>'},
      {type: 'application/json', body: JSON.stringify({name: 'Anderes', root: studio.root})},
      {type: 'application/json', body: JSON.stringify({name: 'VideoStudio'})},
      {type: 'application/json', body: 'null'},
    ];
    for (const answer of answers) {
      const stranger = await startStranger(answer);
      opened.push(stranger);

      expect(await findRunningStudio(studio.root, stranger.port), answer.body).toBeNull();
    }
  });

  it('wartet nicht lange auf ein Programm, das nicht antwortet', async () => {
    const silent = await startStranger(null);
    opened.push(silent);
    const before = Date.now();

    expect(await findRunningStudio(studio.root, silent.port, 300)).toBeNull();
    expect(Date.now() - before).toBeLessThan(3000);
  });

  it('öffnet die Oberfläche des laufenden Studios, statt ein zweites zu starten', async () => {
    const shown: string[] = [];

    const result = await startOrJoinStudio(studio.root, {
      port: studio.server.port,
      ui: false,
      open: true,
      openInBrowser: async (url) => void shown.push(url),
    });

    expect(result).toEqual({url: studio.server.url, server: null});
    expect(shown).toEqual([studio.server.url]);
  });

  it('öffnet auch beim laufenden Studio keinen Browser, wenn das abgeschaltet ist', async () => {
    const shown: string[] = [];

    const result = await startOrJoinStudio(studio.root, {port: studio.server.port, ui: false, open: false, openInBrowser: async (url) => void shown.push(url)});

    expect(result.server).toBeNull();
    expect(shown).toEqual([]);
  });

  it('startet ein eigenes Studio, wenn auf dem Port keines läuft', async () => {
    const shown: string[] = [];
    const port = await freePort();

    const result = await startOrJoinStudio(studio.root, {
      port,
      ui: false,
      open: true,
      openInBrowser: async (url) => void shown.push(url),
      services: {claudeAvailable: async () => false},
    });
    if (result.server !== null) opened.push(result.server);

    expect(result.server).not.toBeNull();
    expect(result.url).toBe(`http://127.0.0.1:${port}`);
    expect(shown).toEqual([result.url]);
    expect(await findRunningStudio(studio.root, port)).toBe(result.url);
  });

  it('startet neben einem Studio mit anderem Datenordner sein eigenes und nimmt dessen Port nicht', async () => {
    // Der Port des anderen Studios ist belegt, und es ist nicht dasselbe: Ein fest verlangter Port ist dann ein Fehler wie bisher.
    await expect(startOrJoinStudio(studio.root, {port: other.server.port, ui: false, open: false})).rejects.toMatchObject({code: 'EADDRINUSE'});
  });
});
