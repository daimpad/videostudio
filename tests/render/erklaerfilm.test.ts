import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {probeFile} from '../../src/services/ffmpeg/probe';
import {baueErklaerfilm, type ErklaerfilmProps} from '../../src/shared/erklaerfilm';
import {ERKLAERFILM_COMPOSITION_ID} from '../../src/shared/format';
import {average, isDark, isWhite, readRegion} from './helpers';

// Rendert Bilder der Komposition Erklaerfilm und misst nach: Format, Grundfarbe, weiße Karte, schwarze Schrift.
const repoRoot = path.resolve(__dirname, '..', '..');

let root: string;
let serveUrl: string;
let props: ErklaerfilmProps;

async function still(frame: number, name: string): Promise<string> {
  const inputProps = props as unknown as Record<string, unknown>;
  const composition = await selectComposition({serveUrl, id: ERKLAERFILM_COMPOSITION_ID, inputProps});
  const output = path.join(root, `${name}.png`);
  await renderStill({composition, serveUrl, output, inputProps, frame});
  return output;
}

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio erklärfilm-'));
  props = baueErklaerfilm(
    {
      serie: 'Beispielreihe',
      teil: 2,
      teileGesamt: 4,
      titel: 'Ein Beispielthema',
      szenen: [
        {id: 'E', abschnitt: 'Einstieg', dauerGeplantSek: 2, bild: '', animation: '', inhalt: '', text: ''},
        {id: '1a', abschnitt: 'Lage', dauerGeplantSek: 2, bild: 'Ein Haus.', animation: 'Fenster erscheinen.', inhalt: 'Ein Haus im Stadtteil', text: 'Das ist ein Haus.'},
        {id: 'A', abschnitt: 'Abspann', dauerGeplantSek: 1, bild: '', animation: '', inhalt: '', text: ''},
      ],
    },
    {},
  );
  serveUrl = await bundle({entryPoint: path.join(repoRoot, 'src', 'index.ts'), publicDir: path.join(repoRoot, 'assets')});
});

afterAll(async () => {
  await fs.rm(root, {recursive: true, force: true});
});

describe('Komposition Erklaerfilm', () => {
  it('hat das Format 1920x1080 mit 30 fps und die Länge aus den Szenen', async () => {
    const composition = await selectComposition({serveUrl, id: ERKLAERFILM_COMPOSITION_ID, inputProps: props as unknown as Record<string, unknown>});
    expect(composition).toMatchObject({width: 1920, height: 1080, fps: 30, durationInFrames: 150});
  });

  it('zeigt eine Szene auf hellem Grund mit weißer Karte und schwarzer Schrift', async () => {
    const bild = await still(60 + 40, 'szene');
    const {info} = await probeFile(bild);
    expect(info.video).toMatchObject({displayWidth: 1920, displayHeight: 1080});
    // Grund oben rechts: der helle Papierton #FFFEE5.
    const grund = average(await readRegion(bild, {x: 1700, y: 20, width: 100, height: 40}));
    expect(grund.r).toBeGreaterThan(245);
    expect(grund.g).toBeGreaterThan(245);
    expect(grund.b).toBeGreaterThan(215);
    expect(grund.b).toBeLessThan(240);
    // Innen in der Karte unten rechts, wo kein Text steht: weiß.
    expect(isWhite(average(await readRegion(bild, {x: 1600, y: 700, width: 120, height: 30})))).toBe(true);
    // Der harte Schatten rechts neben der Karte: schwarz.
    const schatten = await readRegion(bild, {x: 1797, y: 560, width: 2, height: 40});
    expect(isDark(average(schatten))).toBe(true);
  });

  it('zeigt im Einstieg den Serientitel in dunkler Schrift', async () => {
    const bild = await still(40, 'einstieg');
    const mitte = await readRegion(bild, {x: 560, y: 400, width: 800, height: 110});
    expect(mitte.some(isDark)).toBe(true);
  });
});
