import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {startMediaServer, type MediaServer} from '../../src/services/media/server';

// Der Medienserver reicht Remotion die Arbeitskopie eines Projekts. Er darf nichts anderes herausgeben.
const slug = 'testprojekt';
const content = Buffer.from(Array.from({length: 1000}, (_, index) => index % 251));
let root: string;
let server: MediaServer;

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/** Anfrage mit frei wählbaren Kopfzeilen, auch solchen, die fetch nicht setzen darf (Host). */
function rawRequest(url: string, options: {method?: string; headers?: Record<string, string>} = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const request = http.request(url, {method: options.method ?? 'GET', headers: options.headers}, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        resolve({status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks)}),
      );
    });
    request.on('error', reject);
    request.end();
  });
}

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio medien ü-'));
  const mediaDir = path.join(root, 'projects', slug, 'media');
  await fs.mkdir(mediaDir, {recursive: true});
  await fs.writeFile(path.join(mediaDir, 'working.mp4'), content);
  await fs.writeFile(path.join(root, 'projects', slug, 'project.json'), '{"geheim": true}');
  await fs.writeFile(path.join(root, 'geheim.txt'), 'nicht für Fremde');
  const materialDir = path.join(root, 'projects', slug, 'material');
  await fs.mkdir(materialDir, {recursive: true});
  await fs.writeFile(path.join(materialDir, 'Musik für ü.mp3'), content.subarray(0, 300));
  server = await startMediaServer(root);
});

afterAll(async () => {
  await server.close();
  await fs.rm(root, {recursive: true, force: true});
});

describe('Medienserver', () => {
  it('lauscht nur auf dem eigenen Rechner', () => {
    expect(server.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('liefert die Arbeitskopie vollständig aus', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug));
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('video/mp4');
    expect(response.headers['content-length']).toBe('1000');
    expect(response.headers['accept-ranges']).toBe('bytes');
    expect(response.body.equals(content)).toBe(true);
  });

  it('liefert einen angefragten Abschnitt mit Status 206', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {headers: {Range: 'bytes=100-199'}});
    expect(response.status).toBe(206);
    expect(response.headers['content-range']).toBe('bytes 100-199/1000');
    expect(response.headers['content-length']).toBe('100');
    expect(response.body.equals(content.subarray(100, 200))).toBe(true);
  });

  it('liefert bei offenem Ende den Rest der Datei', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {headers: {Range: 'bytes=990-'}});
    expect(response.status).toBe(206);
    expect(response.headers['content-range']).toBe('bytes 990-999/1000');
    expect(response.body.equals(content.subarray(990))).toBe(true);
  });

  it('liefert bei einer Endangabe die letzten Bytes', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {headers: {Range: 'bytes=-10'}});
    expect(response.status).toBe(206);
    expect(response.headers['content-range']).toBe('bytes 990-999/1000');
  });

  it('kürzt einen Abschnitt, der über das Dateiende hinausreicht', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {headers: {Range: 'bytes=900-5000'}});
    expect(response.status).toBe(206);
    expect(response.headers['content-range']).toBe('bytes 900-999/1000');
  });

  it('antwortet mit 416, wenn der Abschnitt hinter dem Dateiende beginnt', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {headers: {Range: 'bytes=2000-3000'}});
    expect(response.status).toBe(416);
    expect(response.headers['content-range']).toBe('bytes */1000');
  });

  it('beantwortet HEAD ohne Inhalt, aber mit der Länge', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {method: 'HEAD'});
    expect(response.status).toBe(200);
    expect(response.headers['content-length']).toBe('1000');
    expect(response.body.length).toBe(0);
  });

  it('gibt ohne das Sitzungskennwort in der Adresse nichts heraus', async () => {
    const withoutToken = `${server.origin}/projects/${slug}/media/working.mp4`;
    const wrongToken = server.workingVideoUrl(slug).replace(/\/[0-9a-f]{32}\//, `/${'0'.repeat(32)}/`);
    expect(wrongToken).not.toBe(server.workingVideoUrl(slug));
    expect((await rawRequest(withoutToken)).status).toBe(404);
    expect((await rawRequest(wrongToken)).status).toBe(404);
  });

  it('gibt nur Dateien aus dem Medienordner eines Projekts heraus', async () => {
    const base = server.workingVideoUrl(slug).replace(/working\.mp4$/, '');
    for (const attempt of [
      '../project.json',
      '..%2Fproject.json',
      '..%5Cproject.json',
      '%2e%2e/%2e%2e/%2e%2e/geheim.txt',
      'gibt-es-nicht.mp4',
    ]) {
      const response = await rawRequest(base + attempt);
      expect(response.status, attempt).toBe(404);
      expect(response.body.toString(), attempt).not.toContain('geheim');
    }
    const projectFile = server.workingVideoUrl(slug).replace('/media/working.mp4', '/project.json');
    expect((await rawRequest(projectFile)).status).toBe(404);
  });

  it('liefert Tonmaterial aus dem Materialordner einer Montage, auch mit Leerzeichen und Umlauten im Namen', async () => {
    const url = server.materialUrl(slug, 'Musik für ü.mp3');
    expect(url).toMatch(/\/projects\/testprojekt\/material\/Musik%20f%C3%BCr%20%C3%BC\.mp3$/);
    const response = await rawRequest(url);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('audio/mpeg');
    expect(response.body.equals(content.subarray(0, 300))).toBe(true);

    const part = await rawRequest(url, {headers: {Range: 'bytes=10-19'}});
    expect(part.status).toBe(206);
    expect(part.body.equals(content.subarray(10, 20))).toBe(true);
  });

  it('liefert Bilder aus dem Materialordner mit dem Typ, an dem der Browser ein Bild erkennt', async () => {
    const materialDir = path.join(root, 'projects', slug, 'material');
    const types: [string, string][] = [
      ['Grabstein ü.png', 'image/png'],
      ['skizze.webp', 'image/webp'],
      ['foto.jpg', 'image/jpeg'],
      ['foto.JPEG', 'image/jpeg'],
    ];
    for (const [file, type] of types) {
      await fs.writeFile(path.join(materialDir, file), content.subarray(0, 50));
      const response = await rawRequest(server.materialUrl(slug, file));
      expect(response.status, file).toBe(200);
      expect(response.headers['content-type'], file).toBe(type);
      expect(response.body.equals(content.subarray(0, 50)), file).toBe(true);
    }
  });

  it('gibt aus dem Materialordner nichts heraus, was nicht darin liegt', async () => {
    const base = server.materialUrl(slug, 'x.mp3').replace(/x\.mp3$/, '');
    for (const attempt of ['../project.json', '..%2Fproject.json', '..%5Cmedia%5Cworking.mp4', 'gibt-es-nicht.mp3']) {
      const response = await rawRequest(base + attempt);
      expect(response.status, attempt).toBe(404);
      expect(response.body.toString(), attempt).not.toContain('geheim');
    }
    // Andere Ordner eines Projekts bleiben verschlossen.
    expect((await rawRequest(server.workingVideoUrl(slug).replace('/media/working.mp4', '/renders/working.mp4'))).status).toBe(404);
  });

  it('lehnt schreibende Anfragen ab', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {method: 'POST'});
    expect(response.status).toBe(405);
  });

  it('erlaubt Seiten vom eigenen Rechner den Zugriff aus dem Browser', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {headers: {Origin: 'http://localhost:3000'}});
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(response.headers['access-control-expose-headers']).toContain('Content-Range');
  });

  it('erlaubt fremden Webseiten den Zugriff nicht', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {headers: {Origin: 'https://example.com'}});
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('beantwortet die Vorabanfrage des Browsers für Abschnitte', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {
      method: 'OPTIONS',
      headers: {Origin: 'http://localhost:3000', 'Access-Control-Request-Headers': 'range'},
    });
    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-headers']?.toString().toLowerCase()).toContain('range');
  });

  it('lehnt Anfragen ab, die unter einem fremden Rechnernamen ankommen', async () => {
    const response = await rawRequest(server.workingVideoUrl(slug), {headers: {Host: 'boese.example.com'}});
    expect(response.status).toBe(403);
    expect(response.body.length).toBeLessThan(200);
  });

  it('nimmt nach dem Beenden keine Anfragen mehr an', async () => {
    const second = await startMediaServer(root);
    const url = second.workingVideoUrl(slug);
    expect((await rawRequest(url)).status).toBe(200);
    await second.close();
    await expect(rawRequest(url)).rejects.toThrow();
  });
});

describe('Medienserver: einzeln freigegebene Dateien', () => {
  it('liefert eine freigegebene Datei von außerhalb der Projekte als JSON aus und sonst nichts aus ihrem Ordner', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio szenen ü-'));
    const file = path.join(outside, 'Brücke 1.szene.json');
    await fs.writeFile(file, '{"frames": []}');
    await fs.writeFile(path.join(outside, 'nachbar.json'), '{"geheim": true}');
    try {
      const url = server.fileUrl(file);
      expect(url.startsWith(server.origin)).toBe(true);
      const response = await rawRequest(url);
      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.body.toString('utf8')).toBe('{"frames": []}');
      // Dieselbe Datei bekommt dieselbe Adresse.
      expect(server.fileUrl(file)).toBe(url);
      // Unter derselben Nummer gibt es nur genau diese Datei, unter anderen Nummern nichts.
      expect((await rawRequest(url.replace(/[^/]+$/, 'nachbar.json'))).status).toBe(404);
      expect((await rawRequest(url.replace(/\/dateien\/\d+\//, '/dateien/99/'))).status).toBe(404);
      // Ohne Kennwort gibt es auch diese Datei nicht.
      expect((await rawRequest(`${server.origin}${new URL(url).pathname.replace(/^\/[^/]+/, '/falsch')}`)).status).toBe(404);
    } finally {
      await fs.rm(outside, {recursive: true, force: true});
    }
  });

  it('liefert eine freigegebene SVG-Datei als SVG, damit der Browser sie als Bild zeichnet', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio marke ü-'));
    const file = path.join(outside, 'Wort Marke.SVG');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 1"><rect width="3" height="1"/></svg>';
    await fs.writeFile(file, svg);
    try {
      const response = await rawRequest(server.fileUrl(file));
      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toBe('image/svg+xml');
      expect(response.body.toString('utf8')).toBe(svg);
    } finally {
      await fs.rm(outside, {recursive: true, force: true});
    }
  });

  it('nimmt nur absolute Pfade an', () => {
    expect(() => server.fileUrl('relativ/szene.json')).toThrow(/absolut/);
  });
});
