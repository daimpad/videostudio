import fs from 'node:fs/promises';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {run} from '../../src/services/exec';

/** Farben des Testclips: linke Bildhälfte rot, rechte blau. So lässt sich der Bildausschnitt am Ergebnis ablesen. */
export const CLIP_LEFT = {r: 192, g: 32, b: 32};
export const CLIP_RIGHT = {r: 32, g: 64, b: 192};

const hex = (color: {r: number; g: number; b: number}) =>
  `0x${[color.r, color.g, color.b].map((value) => value.toString(16).padStart(2, '0')).join('')}`;

/** Erzeugt einen kurzen Hochkant-Clip mit Ton im Format einer Arbeitskopie (1080 x 1920, 30 fps, H.264, AAC). */
export async function createTestClip(file: string, seconds: number): Promise<void> {
  await fs.mkdir(path.dirname(file), {recursive: true});
  await run('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=${hex(CLIP_LEFT)}:s=540x1920:r=30:d=${seconds}`,
    '-f', 'lavfi', '-i', `color=c=${hex(CLIP_RIGHT)}:s=540x1920:r=30:d=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`,
    '-filter_complex', '[0:v][1:v]hstack=inputs=2,format=yuv420p[v]',
    '-map', '[v]', '-map', '2:a',
    '-c:v', 'libx264', '-preset', 'veryfast', '-g', '30',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:a', 'aac', '-ac', '2', '-t', String(seconds),
    file,
  ]);
}

/** Farben eines Clips aus drei Abschnitten. An der Farbe lässt sich ablesen, welcher Abschnitt gerade zu sehen ist. */
export const SECTION_COLORS = [CLIP_LEFT, {r: 32, g: 160, b: 48}, CLIP_RIGHT];

/**
 * Erzeugt einen Hochkant-Clip aus drei gleich langen, einfarbigen Abschnitten (rot, grün, blau) mit durchgehendem Ton.
 * Damit lässt sich am fertigen Bild prüfen, ob ein Schnitt genau den richtigen Abschnitt entfernt hat.
 */
export async function createSectionClip(file: string, secondsEach: number): Promise<void> {
  await fs.mkdir(path.dirname(file), {recursive: true});
  const total = secondsEach * SECTION_COLORS.length;
  await run('ffmpeg', [
    '-y', '-v', 'error',
    ...SECTION_COLORS.flatMap((color) => ['-f', 'lavfi', '-i', `color=c=${hex(color)}:s=1080x1920:r=30:d=${secondsEach}`]),
    '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${total}`,
    '-filter_complex', `[0:v][1:v][2:v]concat=n=${SECTION_COLORS.length}:v=1:a=0,format=yuv420p[v]`,
    '-map', '[v]', '-map', `${SECTION_COLORS.length}:a`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-g', '30',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:a', 'aac', '-ac', '2', '-t', String(total),
    file,
  ]);
}

/** Speichert ein einzelnes Bild eines Videos als PNG, gezählt ab 0. */
export async function extractFrame(video: string, index: number, image: string): Promise<string> {
  await run('ffmpeg', ['-y', '-v', 'error', '-i', video, '-vf', `select='eq(n,${index})'`, '-frames:v', '1', image]);
  return image;
}

/** Der Ton eines Videos als Abtastwerte: eine Spur, 48 kHz. */
export async function readMonoSamples(video: string): Promise<Int16Array> {
  const raw = `${video}.mono.raw`;
  await run('ffmpeg', ['-y', '-v', 'error', '-i', video, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-c:a', 'pcm_s16le', raw]);
  const bytes = await fs.readFile(raw);
  await fs.rm(raw, {force: true});
  const samples = new Int16Array(bytes.length / 2);
  for (let index = 0; index < samples.length; index++) samples[index] = bytes.readInt16LE(index * 2);
  return samples;
}

/** Mittlerer Pegel (Effektivwert) eines Ausschnitts. */
export function rms(samples: Int16Array, fromSec: number, toSec: number): number {
  const from = Math.round(fromSec * 48000);
  const to = Math.round(toSec * 48000);
  let sum = 0;
  for (let index = from; index < to; index++) sum += samples[index] * samples[index];
  return Math.sqrt(sum / (to - from));
}

/**
 * Pegel eines einzelnen Tons (Amplitude) in einem Ausschnitt. So lassen sich mehrere Töne auseinanderhalten, die gleichzeitig klingen.
 * Der Ausschnitt muss ganze Schwingungen aller beteiligten Töne enthalten, sonst färbt einer auf den anderen ab:
 * Bei Tönen mit Vielfachen von 10 Hz also ein Vielfaches von 0,1 s.
 */
export function toneLevel(samples: Int16Array, fromSec: number, toSec: number, frequency: number): number {
  const from = Math.round(fromSec * 48000);
  const to = Math.round(toSec * 48000);
  let real = 0;
  let imaginary = 0;
  for (let index = from; index < to; index++) {
    const phase = (2 * Math.PI * frequency * index) / 48000;
    real += samples[index] * Math.cos(phase);
    imaginary += samples[index] * Math.sin(phase);
  }
  return (2 * Math.hypot(real, imaginary)) / (to - from);
}

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Pixel {
  r: number;
  g: number;
  b: number;
}

/** Liest einen rechteckigen Bildausschnitt als Liste von Bildpunkten. */
export async function readRegion(image: string, region: Region): Promise<Pixel[]> {
  const raw = `${image}.${region.x}-${region.y}-${region.width}-${region.height}.rgb`;
  await run('ffmpeg', [
    '-y', '-v', 'error', '-i', image,
    '-vf', `crop=${region.width}:${region.height}:${region.x}:${region.y}`,
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
    raw,
  ]);
  const bytes = await fs.readFile(raw);
  await fs.rm(raw, {force: true});
  const pixels: Pixel[] = [];
  for (let offset = 0; offset + 2 < bytes.length; offset += 3) {
    pixels.push({r: bytes[offset], g: bytes[offset + 1], b: bytes[offset + 2]});
  }
  return pixels;
}

export function average(pixels: Pixel[]): Pixel {
  const sum = pixels.reduce((total, pixel) => ({r: total.r + pixel.r, g: total.g + pixel.g, b: total.b + pixel.b}), {r: 0, g: 0, b: 0});
  return {r: sum.r / pixels.length, g: sum.g / pixels.length, b: sum.b / pixels.length};
}

export const isReddish = (pixel: Pixel) => pixel.r > 130 && pixel.g < 90 && pixel.b < 90;
export const isBluish = (pixel: Pixel) => pixel.b > 130 && pixel.r < 90 && pixel.g < 120;
export const isGreenish = (pixel: Pixel) => pixel.g > 110 && pixel.r < 90 && pixel.b < 100;
/** Akzentfarbe der mitgelieferten Gestaltung (#FFD60A). */
export const isAccent = (pixel: Pixel) => pixel.r > 200 && pixel.g > 160 && pixel.b < 100;
export const isWhite = (pixel: Pixel) => pixel.r > 225 && pixel.g > 225 && pixel.b > 225;
export const isDark = (pixel: Pixel) => pixel.r < 60 && pixel.g < 60 && pixel.b < 60;

/** Mittlere Helligkeit aller Bilder eines Videos (Luma, 0 bis 255). */
export async function meanBrightness(video: string): Promise<number> {
  const {stderr} = await run('ffmpeg', ['-v', 'info', '-i', video, '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG', '-f', 'null', '-']);
  const values = [...stderr.matchAll(/YAVG=([\d.]+)/g)].map((match) => Number(match[1]));
  if (values.length === 0) throw new Error(`Die Helligkeit von ${video} ließ sich nicht messen.`);
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Prüfsumme der Bildpunkte eines Bildes oder Videos. Dieselbe Prüfsumme heißt: Bild für Bild dieselben Bildpunkte. */
export async function pictureHash(file: string): Promise<string> {
  return (await run('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'md5', '-'])).stdout.trim();
}

export interface FaultyProxy {
  /** Unter dieser Adresse liefert der Zwischenserver dieselben Dateien wie der Server dahinter. */
  origin: string;
  /** Wie viele Abrufe angekommen sind, ohne die Voranfragen des Browsers. */
  requests(): number;
  close(): Promise<void>;
}

/**
 * Stellt sich vor einen Medienserver und reicht jede Anfrage weiter, außer denen, für die `fails` wahr liefert:
 * Deren Verbindung wird ohne Antwort getrennt. Für den Browser ist das ein gescheiterter Abruf ("Failed to fetch"),
 * wie bei net::ERR_NO_BUFFER_SPACE. Gezählt werden die Abrufe ab 1.
 */
export async function startFaultyProxy(upstream: string, fails: (requestNumber: number) => boolean): Promise<FaultyProxy> {
  const target = new URL(upstream);
  let count = 0;
  const server = http.createServer((request, response) => {
    if (request.method !== 'OPTIONS' && fails(++count)) {
      request.socket.destroy();
      return;
    }
    const forward = http.request(
      {host: target.hostname, port: target.port, path: request.url, method: request.method, headers: {...request.headers, host: target.host}},
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );
    forward.on('error', () => response.destroy());
    request.pipe(forward);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const {port} = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests: () => count,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
