import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {loadStudioConfig} from '../../src/services/config';
import {run} from '../../src/services/exec';
import {probeFile} from '../../src/services/ffmpeg/probe';
import {fingerprintFile} from '../../src/services/files';
import {startMediaServer} from '../../src/services/media/server';
import {renderExplainer, type ExplainerReport} from '../../src/services/render/renderExplainer';
import {buildExplainerProps, DEFAULT_EXPLAINER_DESIGN, EXPLAINER_COMPOSITION_ID, type ExplainerProps} from '../../src/shared/explainer';
import {average, isDark, isWhite, readMonoSamples, readRegion, toneLevel} from './helpers';
import {testConfig} from '../testConfig';

// Prüft die Komposition des Erklärfilms: Format, Tafel, Untertitel, gezeichnete Szenen mit Klängen,
// und den Weg über die Szenenliste bis zum Video.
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

/** Ein Bild einer gezeichneten Szene: Papiergrund, ein schwarzes Quadrat an der Stelle x. */
function svgFrame(x: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="#FFFEE5"/><rect x="${x}" y="300" width="200" height="200" fill="#000000"/></svg>`;
}

/** Szenendatei mit `frames` Bildern; das Quadrat wandert je Bild um 700 px nach rechts und beginnt dann wieder links. */
function sceneFileJson(frames: number, sounds: {frame: number; id: string; file: string; levelDb: number}[] = []): string {
  return JSON.stringify({scene: 'bruecke', fps: 30, width: 1920, height: 1080, frames: Array.from({length: frames}, (_, index) => svgFrame(100 + (index % 3) * 700)), sounds});
}

const dB = (ratio: number) => 20 * Math.log10(ratio);

describe('Erklaerfilm mit gezeichneter Szene', () => {
  it('spielt die Bilder der Szenendatei statt der Tafel, mit Untertitel und ohne Fortschritt', async () => {
    const file = path.join(temp, 'gezeichnet', 'bruecke.szene.json');
    await fs.mkdir(path.dirname(file), {recursive: true});
    await fs.writeFile(file, sceneFileJson(3), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [
          {id: '1', section: 'Einstieg', durationSec: 1, picture: 'Brücke', animation: '', content: 'Tafel', text: ''},
          {id: '2', section: 'Brücke', durationSec: 9, picture: '', animation: '', content: '', text: 'Erika Beispiel zeigt.', sceneFile: 'bruecke.szene.json'},
        ],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([['bruecke.szene.json', {src: media.fileUrl(file), frames: 3}]]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      // Die gezeichnete Szene ist so lang wie ihre Bilder: 30 + 3 Bilder statt 30 + 270.
      expect(composition.durationInFrames).toBe(33);
      const output = path.join(temp, 'gezeichnet.png');
      await renderStill({composition, serveUrl, output, inputProps, frame: 31});
      // Bild 1 der Szene: das Quadrat steht bei x 800 bis 1000, nicht links und nicht rechts.
      expect(isDark(average(await readRegion(output, {x: 850, y: 350, width: 100, height: 100})))).toBe(true);
      expect(isDark(average(await readRegion(output, {x: 150, y: 350, width: 100, height: 100})))).toBe(false);
      expect(isDark(average(await readRegion(output, {x: 1550, y: 350, width: 100, height: 100})))).toBe(false);
      // Keine Tafel (deren Schatten stünde bei x 1809) und keine Linie des Fortschritts bei y 820.
      expect(isDark(average(await readRegion(output, {x: 1809, y: 400, width: 2, height: 40})))).toBe(false);
      expect(isDark(average(await readRegion(output, {x: 1500, y: 820, width: 60, height: 2})))).toBe(false);
      // Der Untertitel steht in der Freizone.
      const caption = await readRegion(output, {x: 600, y: 930, width: 720, height: 50});
      expect(caption.filter(isDark).length).toBeGreaterThan(50);
    } finally {
      await media.close();
    }
  });
});

describe('renderExplainer mit gezeichneter Szene und Klang', () => {
  let root: string;
  let library: string;
  let list: string;

  beforeAll(async () => {
    root = path.join(temp, 'wurzel-klang');
    await fs.mkdir(path.join(root, 'config'), {recursive: true});
    await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});
    await fs.writeFile(path.join(root, 'config', 'studio.json'), JSON.stringify(testConfig), 'utf8');
    // Die Bibliothek liegt außerhalb des Ordners der Szenenliste, wie in einem Repository mit mehreren Serien.
    library = path.join(temp, 'bibliothek');
    await fs.mkdir(library, {recursive: true});
    await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=0.6:sample_rate=48000', '-ac', '2', path.join(library, 'ton 1000.wav')]);
    list = path.join(temp, 'serie', 'probe_szenenliste.tsv');
    await fs.mkdir(path.join(temp, 'serie', 'szenen'), {recursive: true});
  });

  it('legt den Klang auf sein Bild, liest ihn aus der Bibliothek und nennt ihn mit Prüfsumme im Bericht', async () => {
    await fs.writeFile(path.join(temp, 'serie', 'szenen', 'bruecke.szene.json'), sceneFileJson(60, [{frame: 15, id: 'ton', file: '../../bibliothek/ton 1000.wav', levelDb: -12}]), 'utf8');
    await fs.writeFile(
      list,
      'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tdatei_vertonung\tszenendatei\n1\tEinstieg\t1\tBrücke\tZeichnen\tAn der Brücke\t\t\n2\tBrücke\t5\t\t\t\t\tszenen/bruecke.szene.json\n',
      'utf8',
    );
    const result = await renderExplainer({root, config: await loadStudioConfig(root), sceneList: list, draft: true});
    expect([result.scenes, result.drawnScenes, result.sounds, result.durationSec]).toEqual([2, 1, 1, 3]);
    const {info} = await probeFile(result.output);
    expect([info.video?.displayWidth, info.video?.displayHeight, info.audio?.codec]).toEqual([960, 540, 'aac']);

    // Der Klang setzt mit Bild 15 der Szene ein, die nach 1 s beginnt: bei 1,5 s.
    const samples = await readMonoSamples(result.output);
    const tone = toneLevel(samples, 1.6, 2.0, 1000);
    expect(toneLevel(samples, 1.0, 1.4, 1000)).toBeLessThan(tone / 100);

    const report = JSON.parse(await fs.readFile(result.report, 'utf8')) as ExplainerReport;
    const source = path.join(library, 'ton 1000.wav');
    expect(report.sounds).toHaveLength(1);
    expect(report.sounds[0]).toMatchObject({sceneId: '2', id: 'ton', file: source, startSec: 1.5, durationSec: 0.6, levelDb: -12, sha256: (await fingerprintFile(source)).sha256});
    // Pegel: 12 dB unter einer Stimme mit -14 LUFS, abzüglich der Lautheit der Datei.
    expect(report.sounds[0].gainDb).toBeCloseTo(-14 - 12 - report.sounds[0].fileLufs, 2);
    const reference = toneLevel(await readMonoSamples(source), 0.1, 0.5, 1000);
    expect(Math.abs(dB(tone / reference) - report.sounds[0].gainDb)).toBeLessThan(0.5);
    expect(report.loudness).toMatchObject({targetLufs: -14, adjusted: false});
    // Die Bibliothek bleibt, wie sie war: nur gelesen, nichts kopiert.
    expect(await fs.readdir(library)).toEqual(['ton 1000.wav']);
  });

  it('bricht vor dem Rendern ab, wenn ein Klang fehlt, und schreibt kein Video', async () => {
    await fs.writeFile(path.join(temp, 'serie', 'szenen', 'bruecke.szene.json'), sceneFileJson(30, [{frame: 0, id: 'fehlt', file: '../../bibliothek/fehlt.mp3', levelDb: -8}]), 'utf8');
    const before = await fs.readdir(path.join(root, 'output', 'probe')).catch(() => []);
    await expect(renderExplainer({root, config: await loadStudioConfig(root), sceneList: list, draft: true})).rejects.toThrow(/Szene 2: Den Klang fehlt gibt es nicht/);
    expect(await fs.readdir(path.join(root, 'output', 'probe')).catch(() => [])).toEqual(before);
  });
});
