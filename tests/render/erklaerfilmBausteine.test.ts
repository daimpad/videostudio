import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {BLOCKS_LAYOUT} from '../../src/compositions/ErklaerfilmBausteine';
import {loadExplainerDesign} from '../../src/services/explainerDesign';
import type {FilmProbeProps} from '../../src/shared/explainerProps';
import {radarPoints} from '../../src/shared/explainerGeometry';
import {easedProgress} from '../../src/shared/explainerMotion';
import {EXPLAINER_BLOCKS_COMPOSITION_ID} from '../../src/shared/format';
import {average, readRegion} from './helpers';

// Stufe 8b: Bausteine des Erklärfilms, gemessen an Bildpunkten der Bausteinseite.
const repoRoot = path.resolve(__dirname, '..', '..');

let root: string;
let serveUrl: string;
let props: FilmProbeProps;
const stills: Record<string, string> = {};

async function still(name: string, frame: number): Promise<string> {
  const composition = await selectComposition({serveUrl, id: EXPLAINER_BLOCKS_COMPOSITION_ID, inputProps: props});
  const output = path.join(root, `${name}.png`);
  await renderStill({composition, serveUrl, output, inputProps: props, frame});
  if (process.env.ERKLAERFILM_STILLS) {
    await fs.mkdir(process.env.ERKLAERFILM_STILLS, {recursive: true});
    await fs.copyFile(output, path.join(process.env.ERKLAERFILM_STILLS, `${name}.png`));
  }
  return output;
}

const L = BLOCKS_LAYOUT;
const isInk = (c: {r: number; g: number; b: number}) => c.r < 60 && c.g < 60 && c.b < 60;
const isSignal = (c: {r: number; g: number; b: number}) => c.g > 230 && c.r < 30 && c.b > 130 && c.b < 175;
const isWhite = (c: {r: number; g: number; b: number}) => c.r > 250 && c.g > 250 && c.b > 250;
// Papier #FFFEE5: weder Weiß noch eine Mischung aus Weiß und Papier.
const isPaper = (c: {r: number; g: number; b: number}) => c.r > 250 && c.g > 250 && c.b > 222 && c.b < 236;
const darkest = (pixels: {r: number}[]) => Math.min(...pixels.map((pixel) => pixel.r));

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'erklaerfilm bausteine ü-'));
  props = {
    design: await loadExplainerDesign(repoRoot),
    durationInFrames: 30,
    probe: {label: 'Probe', title: 'Überschrift.', body: 'Ein Satz auf Weiß.'},
  };
  serveUrl = await bundle({entryPoint: path.join(repoRoot, 'src', 'index.ts'), publicDir: path.join(repoRoot, 'assets')});
  stills.start = await still('bausteine-start', 0);
  stills.mitte = await still('bausteine-mitte', 60);
  stills.aufgebaut = await still('bausteine-aufgebaut', 140);
  stills.kamera = await still('bausteine-kamera', 179);
  stills.kameraHalb = await still('bausteine-kamera-halb', 159);
  stills.kameraHalt = await still('bausteine-kamera-halt', 174);
  // Drei Bilder nach Beginn eines Auftritts von 500 ms ist die Hälfte des Weges zurückgelegt.
  stills.labelHalb = await still('bausteine-label-halb', 3);
  stills.blattHalb = await still('bausteine-blatt-halb', 9);
  stills.punktHalb = await still('bausteine-punkt-halb', 63);
}, 240_000);

afterAll(async () => {
  await fs.rm(root, {recursive: true, force: true});
});

describe('Bausteinseite des Erklärfilms', () => {
  it('ist 6,5 s lang im Querformat', async () => {
    const composition = await selectComposition({serveUrl, id: EXPLAINER_BLOCKS_COMPOSITION_ID, inputProps: props});
    expect([composition.width, composition.height, composition.fps, composition.durationInFrames]).toEqual([1920, 1080, 30, 195]);
  });

  it('zeigt am Anfang noch kein Blatt und keinen Punkt', async () => {
    const sheet = average(await readRegion(stills.start, {x: 700, y: 380, width: 40, height: 30}));
    expect(isWhite(sheet)).toBe(false);
    const dot = average(await readRegion(stills.start, {x: L.punkt.from.x - 5, y: L.punkt.from.y - 5, width: 10, height: 10}));
    expect(isSignal(dot)).toBe(false);
  });

  it('zeigt das weiße Blatt mit hartem Schatten von 12 px', async () => {
    const b = L.blatt;
    const inside = average(await readRegion(stills.aufgebaut, {x: b.x + b.width - 60, y: b.y + b.height - 40, width: 30, height: 20}));
    expect(isWhite(inside)).toBe(true);
    // Schatten: rechts neben dem Blatt, unterhalb der oberen Schattenkante, bis 12 px weit.
    const shadow = average(await readRegion(stills.aufgebaut, {x: b.x + b.width + 1, y: b.y + 40, width: 3, height: 40}));
    expect(isInk(shadow)).toBe(true);
    const far = average(await readRegion(stills.aufgebaut, {x: b.x + b.width + 7, y: b.y + 40, width: 4, height: 40}));
    expect(isInk(far)).toBe(true);
    const beyond = average(await readRegion(stills.aufgebaut, {x: b.x + b.width + 16, y: b.y + 40, width: 6, height: 40}));
    expect(isInk(beyond)).toBe(false);
  });

  it('lässt das Label aus seiner Zeile steigen, ohne Deckkraft', async () => {
    // Mit Deckkraft wäre die Schrift auf halbem Weg grau; steigend ist der sichtbare Teil schon ganz schwarz.
    expect(darkest(await readRegion(stills.labelHalb, {x: 80, y: 40, width: 220, height: 50}))).toBeLessThan(40);
    expect(darkest(await readRegion(stills.start, {x: 80, y: 40, width: 220, height: 50}))).toBeGreaterThan(200);
  });

  it('öffnet das Blatt von oben nach unten, ohne Deckkraft', async () => {
    const b = L.blatt;
    const p = easedProgress({frame: 9, fps: 30, atSec: 0.2, durSec: props.design.motion.inSec, easing: props.design.motion.easing});
    expect(p).toBeGreaterThan(0.3);
    expect(p).toBeLessThan(0.7);
    // Unterkante des sichtbaren Teils: der Anteil p von Blatt und Schatten.
    const edge = Math.round(b.y + p * (b.height + props.design.form.shadowOffset));
    const x = b.x + b.width - 60;
    expect(isWhite(average(await readRegion(stills.blattHalb, {x, y: edge - 30, width: 30, height: 10})))).toBe(true);
    expect(isPaper(average(await readRegion(stills.blattHalb, {x, y: edge + 20, width: 30, height: 10})))).toBe(true);
  });

  it('zeigt Teilstriche und Stationen erst, wenn ihre Linie sie erreicht', async () => {
    // Achse ab (180, 560), Pfad ab (180, 830): Beide beginnen erst nach 2 s, der erste Strich steht am Anfang der Linie.
    expect(darkest(await readRegion(stills.start, {x: 176, y: 546, width: 9, height: 28}))).toBeGreaterThan(200);
    expect(darkest(await readRegion(stills.start, {x: 176, y: 780, width: 9, height: 70}))).toBeGreaterThan(200);
    expect(darkest(await readRegion(stills.aufgebaut, {x: 176, y: 546, width: 9, height: 28}))).toBeLessThan(60);
  });

  it('zeigt den Punkt beim Erscheinen nie halb durchsichtig', async () => {
    const center = average(await readRegion(stills.punktHalb, {x: L.punkt.from.x - 3, y: L.punkt.from.y - 3, width: 6, height: 6}));
    expect(isSignal(center) || isPaper(center)).toBe(true);
  });

  it('lässt den Punkt mit schwarzer Kontur ans Ziel gleiten', async () => {
    const atTarget = average(await readRegion(stills.aufgebaut, {x: L.punkt.to.x - 5, y: L.punkt.to.y - 5, width: 10, height: 10}));
    expect(isSignal(atTarget)).toBe(true);
    const leftBehind = average(await readRegion(stills.aufgebaut, {x: L.punkt.from.x - 5, y: L.punkt.from.y - 5, width: 10, height: 10}));
    expect(isSignal(leftBehind)).toBe(false);
    // Kontur: am Rand des Kreises (Radius 28) schwarz.
    const rim = average(await readRegion(stills.aufgebaut, {x: L.punkt.to.x + 27, y: L.punkt.to.y - 1, width: 2, height: 2}));
    expect(isInk(rim)).toBe(true);
  });

  it('zeichnet die Rollenformen weiß gefüllt mit schwarzer Kontur', async () => {
    for (const center of Object.values(L.rollen)) {
      const inside = average(await readRegion(stills.aufgebaut, {x: center.x - 5, y: center.y + 10, width: 10, height: 10}));
      expect(isWhite(inside)).toBe(true);
    }
    // Quadrat: linke Kante bei x - 50.
    const edge = average(await readRegion(stills.aufgebaut, {x: L.rollen.quadrat.x - 51, y: L.rollen.quadrat.y, width: 2, height: 10}));
    expect(isInk(edge)).toBe(true);
  });

  it('zeichnet die Linie zuerst gestrichelt und später durchgezogen', async () => {
    const [a, b] = L.linie;
    const row = async (file: string) => readRegion(file, {x: a.x, y: a.y - 1, width: b.x - a.x, height: 3});
    // Anteil der Spalten, in denen die Linie dunkel ist.
    const darkShare = (pixels: Awaited<ReturnType<typeof readRegion>>) => {
      const width = b.x - a.x;
      let dark = 0;
      for (let x = 0; x < width; x++) if (Math.min(pixels[x].r, pixels[width + x].r, pixels[2 * width + x].r) < 100) dark++;
      return dark / width;
    };
    // Frame 90 (3 s): ganz gezeichnet, gestrichelt (Strich 10, Lücke 8 → gut die Hälfte dunkel).
    const dashed = await still('bausteine-linie-gestrichelt', 90);
    const dashedShare = darkShare(await row(dashed));
    expect(dashedShare).toBeGreaterThan(0.4);
    expect(dashedShare).toBeLessThan(0.75);
    expect(darkShare(await row(stills.aufgebaut))).toBeGreaterThan(0.95);
  });

  it('zeichnet den aktuellen Stand im Radar durchgezogen auf der richtigen Stufe', async () => {
    const points = radarPoints([3, 2, 2, 3, 1, 2, 2, 1], 4, L.radar.center, L.radar.radius);
    // Erste Achse nach oben, Stufe 3: Ecke bei y = 620 - 150.
    const corner = average(await readRegion(stills.aufgebaut, {x: points[0].x - 2, y: points[0].y - 1, width: 4, height: 3}));
    expect(isInk(corner)).toBe(true);
  });

  it('hält die Untertitelzone frei', async () => {
    const zone = average(await readRegion(stills.aufgebaut, {x: 200, y: 940, width: 1500, height: 100}));
    expect(zone.r).toBeGreaterThan(245);
    expect(zone.b).toBeGreaterThan(215);
  });

  it('fährt mit der Kamera auf das Radar, ohne die Linien dicker zu machen', async () => {
    // Die Mitte des Radars steht jetzt in der Bildmitte; dort treffen sich die Achsen.
    const center = average(await readRegion(stills.kamera, {x: 958, y: 538, width: 4, height: 4}));
    expect(isInk(center)).toBe(true);
    // Feine Achse nach oben: weiter 2 px breit trotz Zoom 1,6.
    const across = await readRegion(stills.kamera, {x: 940, y: 400, width: 40, height: 1});
    // Summe der Abdunklung quer zur Linie in Bildpunkten Breite: 2 px fein, mit mitwachsender Linie wären es 3,2.
    const width = across.reduce((sum, pixel) => sum + (255 - pixel.r) / 255, 0);
    expect(width).toBeGreaterThan(1.5);
    expect(width).toBeLessThan(2.6);
  });

  it('fährt eine Sekunde lang und steht danach', async () => {
    // Die Fahrt beginnt bei 4,8 s (Bild 144). Nach einer halben Sekunde ist die Kamera noch unterwegs,
    // nach einer Sekunde (Bild 174) steht sie: Das Bild gleicht dann dem letzten Bild der Seite.
    const region = {x: 760, y: 340, width: 400, height: 400};
    const difference = async (a: string, b: string) => {
      const [first, second] = [await readRegion(a, region), await readRegion(b, region)];
      return first.reduce((sum, pixel, i) => sum + Math.abs(pixel.r - second[i].r), 0) / first.length;
    };
    expect(await difference(stills.kameraHalb, stills.kamera)).toBeGreaterThan(2);
    expect(await difference(stills.kameraHalt, stills.kamera)).toBeLessThan(0.05);
  });
});
