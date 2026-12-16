import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {loadStudioConfig} from '../../src/services/config';
import {probeFile} from '../../src/services/ffmpeg/probe';
import {renderExplainer} from '../../src/services/render/renderExplainer';
import {buildExplainerProps, EXPLAINER_COMPOSITION_ID, type ExplainerProps} from '../../src/shared/explainer';
import {average, isDark, isWhite, readRegion} from './helpers';
import {testConfig} from '../testConfig';

// Prüft die Komposition des Erklärfilms: Format, Tafel, Untertitel, und den Weg über die Szenenliste bis zum Video.
const repoRoot = path.resolve(__dirname, '..', '..');

let temp: string;
let serveUrl: string;
let props: ExplainerProps;

beforeAll(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio erklär ü-'));
  serveUrl = await bundle({entryPoint: path.join(repoRoot, 'src', 'index.ts'), publicDir: path.join(repoRoot, 'assets')});
  props = buildExplainerProps('Probe', [
    {id: '1', section: 'Einstieg', durationSec: 2, picture: 'Fluss-Brücke', animation: 'Brücke zeichnet sich', content: 'Erika Beispiel an der Fluss-Brücke.', text: 'Erika Beispiel liest den Pegel ab.'},
    {id: '2', section: 'Abspann', durationSec: 1, picture: 'Kennung', animation: 'Abblende', content: 'Abspann', text: ''},
  ]);
});

afterAll(async () => {
  await fs.rm(temp, {recursive: true, force: true});
});

describe('Komposition Erklaerfilm', () => {
  it('hat 1920 x 1080 bei 30 fps und die Länge der Szenen', async () => {
    const inputProps = props as unknown as Record<string, unknown>;
    const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
    expect([composition.width, composition.height, composition.fps, composition.durationInFrames]).toEqual([1920, 1080, 30, 90]);
  });

  it('zeichnet die weiße Tafel auf hellem Grund und den Untertitel in dunkler Schrift', async () => {
    const inputProps = props as unknown as Record<string, unknown>;
    const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
    const output = path.join(temp, 'tafel.png');
    await renderStill({composition, serveUrl, output, inputProps, frame: 30});
    // Rechts unten in der Tafel ist nur Fläche.
    expect(isWhite(average(await readRegion(output, {x: 1600, y: 600, width: 80, height: 60})))).toBe(true);
    // Der Grund links neben der Tafel ist hell, aber nicht weiß.
    const ground = average(await readRegion(output, {x: 20, y: 400, width: 60, height: 60}));
    expect(ground.r).toBeGreaterThan(240);
    expect(ground.b).toBeLessThan(240);
    // Der Untertitel steht in der Freizone (unteres Fünftel, ab y 864) in dunkler Schrift.
    const caption = await readRegion(output, {x: 600, y: 930, width: 720, height: 50});
    expect(caption.filter(isDark).length).toBeGreaterThan(50);
    // Der harte Schatten der Tafel reicht 12 px nach rechts (Tafel endet bei x 1800).
    expect(isDark(average(await readRegion(output, {x: 1809, y: 400, width: 2, height: 40})))).toBe(true);
    expect(isDark(average(await readRegion(output, {x: 1813, y: 400, width: 4, height: 40})))).toBe(false);
    // Striche werden im Video nicht verdoppelt: Die Kante der Tafel ist 3 px breit (x 1797 bis 1799),
    // die Linie des Fortschritts 2 px hoch (y 820 und 821).
    expect(isDark(average(await readRegion(output, {x: 1797, y: 400, width: 3, height: 40})))).toBe(true);
    expect(isWhite(average(await readRegion(output, {x: 1792, y: 400, width: 4, height: 40})))).toBe(true);
    expect(isDark(average(await readRegion(output, {x: 1500, y: 820, width: 60, height: 2})))).toBe(true);
    expect(isDark(average(await readRegion(output, {x: 1500, y: 822, width: 60, height: 2})))).toBe(false);
  });

  it('zeigt in einer Szene ohne Text keinen Untertitel', async () => {
    const inputProps = props as unknown as Record<string, unknown>;
    const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
    const output = path.join(temp, 'abspann.png');
    await renderStill({composition, serveUrl, output, inputProps, frame: 80});
    // In der Freizone steht ohne Untertitel nichts.
    const freizone = await readRegion(output, {x: 0, y: 866, width: 1920, height: 214});
    expect(freizone.filter(isDark).length).toBe(0);
  });
});

describe('renderExplainer', () => {
  it('rendert aus Szenenliste und Textdateien ein Video ohne Ton und ersetzt nichts', async () => {
    const root = path.join(temp, 'wurzel');
    await fs.mkdir(path.join(root, 'config'), {recursive: true});
    await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});
    await fs.writeFile(path.join(root, 'config', 'studio.json'), JSON.stringify(testConfig), 'utf8');
    const list = path.join(temp, 'liste', 'probe_szenenliste.tsv');
    await fs.mkdir(path.join(temp, 'liste', 'vertonung'), {recursive: true});
    await fs.writeFile(path.join(temp, 'liste', 'vertonung', 'probe_1.txt'), 'Erika Beispiel liest den Pegel ab.', 'utf8');
    await fs.writeFile(
      list,
      'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tdatei_vertonung\n1\tEinstieg\t1\tBrücke\tZeichnen\tAn der Brücke\tvertonung/probe_1.txt\n',
      'utf8',
    );
    const config = await loadStudioConfig(root);
    const first = await renderExplainer({root, config, sceneList: list, draft: true});
    const second = await renderExplainer({root, config, sceneList: list, draft: true});
    expect(path.basename(first.output)).toBe('probe-vorschau-v001.mp4');
    expect(path.basename(second.output)).toBe('probe-vorschau-v002.mp4');
    const {info} = await probeFile(first.output);
    expect([info.video?.displayWidth, info.video?.displayHeight, info.audio]).toEqual([960, 540, null]);
    const saved = JSON.parse(await fs.readFile(first.props, 'utf8')) as ExplainerProps;
    expect(saved.scenes[0].text).toBe('Erika Beispiel liest den Pegel ab.');
  });
});
