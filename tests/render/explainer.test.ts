import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import {renderMedia, renderStill, selectComposition} from '@remotion/renderer';
import {Easing} from 'remotion';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {loadStudioConfig} from '../../src/services/config';
import {run} from '../../src/services/exec';
import {probeFile} from '../../src/services/ffmpeg/probe';
import {buildMeasureArgs, parseLoudnormReport} from '../../src/services/render/loudness';
import {fingerprintFile} from '../../src/services/files';
import {startMediaServer} from '../../src/services/media/server';
import {renderExplainer, writeExplainerTimeline, type ExplainerReport} from '../../src/services/render/renderExplainer';
import {buildExplainerProps, CHAPTER_CARD_FRAMES, CHAPTER_SOUND_LEVEL_DB, CHAPTER_TITLE_FRAME, DEFAULT_EXPLAINER_DESIGN, EXPLAINER_COMPOSITION_ID, type ExplainerProps, type ExplainerScene} from '../../src/shared/explainer';
import {transitionState} from '../../src/shared/explainerTransition';
import {average, extractFrame, isDark, isWhite, readMonoSamples, readRegion, toneLevel} from './helpers';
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

/** Kontrollbilder eines Films als PNG, in der Reihenfolge der Bilder. */
const stills = async (cardProps: ExplainerProps, frames: number[]) => {
  const inputProps = cardProps as unknown as Record<string, unknown>;
  const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
  const files: string[] = [];
  for (const frame of frames) {
    const file = path.join(temp, `rahmen-${cardProps.scenes[0].id}-${frame}.png`);
    await renderStill({composition, serveUrl, output: file, inputProps, frame});
    files.push(file);
  }
  return files;
};

describe('Komposition Erklaerfilm', () => {
  it('hat 1920 x 1080 bei 30 fps und die Länge der Szenen', async () => {
    const inputProps = props as unknown as Record<string, unknown>;
    const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
    expect([composition.width, composition.height, composition.fps, composition.durationInFrames]).toEqual([1920, 1080, 30, 90]);
  });

  it('zeichnet die weiße Tafel auf hellem Grund und keinen Untertitel ins Bild', async () => {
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
    // Untertitel stehen nie im Bild (VIDEO.md des CI, Abschnitt 2): Die Freizone (unteres Fünftel, ab y 864) bleibt
    // leer, die Untertitel stehen in den Angaben und kommen als Datei neben den Film.
    const freizone = await readRegion(output, {x: 0, y: 866, width: 1920, height: 214});
    expect(freizone.filter(isDark).length).toBe(0);
    expect(props.scenes[0].captions.length).toBeGreaterThan(0);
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
  it('zeigt den Untertitel nur auf ausdrücklichen Wunsch im Bild, in dunkler Schrift in der Freizone', async () => {
    const inputProps = {...props, captionsInPicture: true} as unknown as Record<string, unknown>;
    const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
    const output = path.join(temp, 'mit-untertitel.png');
    await renderStill({composition, serveUrl, output, inputProps, frame: 30});
    const caption = await readRegion(output, {x: 600, y: 930, width: 720, height: 50});
    expect(caption.filter(isDark).length).toBeGreaterThan(50);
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
    // Neben jedem Film liegen seine Untertitel als SRT mit derselben Nummer.
    expect(first.subtitles && path.basename(first.subtitles)).toBe('probe-vorschau-v001.srt');
    expect(await fs.readFile(first.subtitles!, 'utf8')).toBe('1\n00:00:00,000 --> 00:00:01,000\nErika Beispiel liest den Pegel ab.\n');
    // Daneben dieselben Untertitel als WebVTT für die Webseite.
    expect(first.webVtt && path.basename(first.webVtt)).toBe('probe-vorschau-v001.vtt');
    expect(await fs.readFile(first.webVtt!, 'utf8')).toBe('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nErika Beispiel liest den Pegel ab.\n');
    expect(JSON.parse(await fs.readFile(first.transcript!, 'utf8')).chapters).toEqual([{startSec: 0, title: 'Beginn', paragraphs: [{sentences: [{startSec: 0, text: 'Erika Beispiel liest den Pegel ab.'}]}]}]);
    // Untertitel stehen nie im Bild (VIDEO.md des CI, Abschnitt 2), nur in der Datei.
    expect(saved.captionsInPicture).toBeUndefined();
    const report = JSON.parse(await fs.readFile(first.report, 'utf8')) as ExplainerReport;
    expect(report.captions).toEqual({inPicture: false, srt: first.subtitles, vtt: first.webVtt, cues: 1});

    // Prüffassung auf ausdrücklichen Wunsch: dieselben Untertitel zusätzlich im Bild.
    const check = await renderExplainer({root, config, sceneList: list, draft: true, captionsInPicture: true});
    expect(path.basename(check.output)).toBe('probe-vorschau-v003.mp4');
    expect(await fs.readFile(check.subtitles!, 'utf8')).toBe(await fs.readFile(first.subtitles!, 'utf8'));
    expect((JSON.parse(await fs.readFile(check.props, 'utf8')) as ExplainerProps).captionsInPicture).toBe(true);
    expect((JSON.parse(await fs.readFile(check.report, 'utf8')) as ExplainerReport).captions.inPicture).toBe(true);
    // Ohne B-Bilder und ohne Makroblock-Baum: Sonst bessert der Kodierer Kanten nach, wenn eine Bewegung längst
    // steht, und die Prüfung fertiger Videos misst sie bis zu 8 Bilder zu lang (EXPLAINER_X264 in renderExplainer.ts).
    const encoder = (await fs.readFile(first.output)).toString('latin1').match(/x264 - core[^\0]*/)?.[0] ?? '';
    expect(encoder).toContain(' bframes=0 ');
    expect(encoder).toContain(' mbtree=0 ');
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
  it('spielt die Bilder der Szenendatei statt der Tafel, ohne Untertitel im Bild und ohne Fortschritt', async () => {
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
      // Der Untertitel steht in den Angaben, nicht im Bild: Die Freizone bleibt leer.
      expect(filmProps.scenes[1].captions.length).toBeGreaterThan(0);
      expect((await readRegion(output, {x: 0, y: 866, width: 1920, height: 214})).filter(isDark).length).toBe(0);
    } finally {
      await media.close();
    }
  });
});

describe('Erklaerfilm mit Spezialeffekt', () => {
  it('zeigt die Rasterbilder eines Effekts Bild für Bild und nennt ihn im Bericht', async () => {
    // Acht Bilder: Quadrat bei x 100, dann vier Rasterbilder mit dem Quadrat bei x 500, 800, 1100 und 1400, dann wieder x 100.
    const root = path.join(temp, 'effekt');
    await fs.mkdir(path.join(root, 'config'), {recursive: true});
    await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});
    await fs.writeFile(path.join(root, 'config', 'studio.json'), JSON.stringify(testConfig), 'utf8');
    const places = [500, 800, 1100, 1400];
    const raster = await Promise.all(
      places.map(async (x) => {
        const image = path.join(root, `raster-${x}.png`);
        await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xFFFEE5:s=1920x1080', '-vf', `drawbox=x=${x}:y=300:w=200:h=200:color=black:t=fill`, '-frames:v', '1', image]);
        const data = (await fs.readFile(image)).toString('base64');
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><image width="1920" height="1080" href="data:image/png;base64,${data}"/></svg>`;
      }),
    );
    const frames = [svgFrame(100), svgFrame(100), ...raster, svgFrame(100), svgFrame(100)];
    const list = path.join(root, 'probe_szenenliste.tsv');
    const rows = ['szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tdatei_vertonung\tszenendatei', '1\tUfer\t1\t\t\t\t\tufer.szene.json'];
    await fs.writeFile(list, rows.join('\n'), 'utf8');
    await fs.writeFile(
      path.join(root, 'ufer.szene.json'),
      JSON.stringify({scene: 'ufer', fps: 30, width: 1920, height: 1080, frames, sounds: [], effect: {name: 'schwarzes-loch', from: 2, to: 6}}),
      'utf8',
    );
    const result = await renderExplainer({root, config: await loadStudioConfig(root), sceneList: list, draft: true});
    for (const [index, x] of [100, 100, ...places, 100, 100].entries()) {
      const image = await extractFrame(result.output, index, path.join(root, `bild-${index}.png`));
      for (const place of [100, ...places]) {
        // Der Entwurf hat die halbe Auflösung.
        const dark = isDark(average(await readRegion(image, {x: (place + 40) / 2, y: 170, width: 60, height: 60})));
        expect(dark, `Bild ${index}, Stelle ${place}`).toBe(place === x);
      }
    }
    const report = JSON.parse(await fs.readFile(result.report, 'utf8')) as ExplainerReport;
    expect(report.effects).toEqual([{sceneId: '1', name: 'schwarzes-loch', startFrame: 2, frames: 4}]);

    // Ein Film trägt so viele Effekte, wie passen: Dieselbe Szene ein zweites Mal ist ein zweiter Effekt.
    await fs.writeFile(list, [...rows, '2\tUfer\t1\t\t\t\t\tufer.szene.json'].join('\n'), 'utf8');
    const twice = await renderExplainer({root, config: await loadStudioConfig(root), sceneList: list, draft: true});
    expect((JSON.parse(await fs.readFile(twice.report, 'utf8')) as ExplainerReport).effects).toEqual([
      {sceneId: '1', name: 'schwarzes-loch', startFrame: 2, frames: 4},
      {sceneId: '2', name: 'schwarzes-loch', startFrame: 10, frames: 4},
    ]);
    const second = await extractFrame(twice.output, 11, path.join(root, 'zweiter.png'));
    expect(isDark(average(await readRegion(second, {x: (800 + 40) / 2, y: 170, width: 60, height: 60})))).toBe(true);
  });

  it('zeigt das Rasterbild eines Effekts in jedem Bild eines Übergangs, bis zum unteren Rand', async () => {
    // Zwei Filme aus einer gezeichneten Szene (Quadrat ab x 300) und einem Effekt aus Rasterbildern (Quadrat ab x 1100, dazu
    // ein Balken am unteren Rand): Ein Vorhang führt in den Effekt, ein Schieben führt hinaus. Je drei Bilder je Szene.
    const dir = path.join(temp, 'effekt-uebergang');
    await fs.mkdir(dir, {recursive: true});
    const image = path.join(dir, 'raster.png');
    await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xFFFEE5:s=1920x1080', '-vf', 'drawbox=x=1100:y=300:w=200:h=200:color=black:t=fill,drawbox=x=0:y=980:w=1920:h=100:color=black:t=fill', '-frames:v', '1', image]);
    const raster = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><image width="1920" height="1080" href="data:image/png;base64,${(await fs.readFile(image)).toString('base64')}"/></svg>`;
    const files = {ufer: path.join(dir, 'ufer.szene.json'), effekt: path.join(dir, 'effekt.szene.json')};
    const file = (frame: string) => JSON.stringify({scene: 'probe', fps: 30, width: 1920, height: 1080, frames: [frame, frame, frame], sounds: []});
    await fs.writeFile(files.ufer, file(svgFrame(300)), 'utf8');
    await fs.writeFile(files.effekt, file(raster), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const films = new Map([
        ['ufer', {src: media.fileUrl(files.ufer), frames: 3}],
        ['effekt', {src: media.fileUrl(files.effekt), frames: 3, effect: {name: 'brei', from: 0, to: 3}}],
      ]);
      const film = async (first: string, second: string, transition: ExplainerScene['transition']) => {
        const row = (id: string, sceneFile: string) => ({id, section: 'Ufer', durationSec: 1, picture: '', animation: '', content: '', text: '', sceneFile});
        const filmProps = buildExplainerProps('Probe', [row('1', first), {...row('2', second), ...(transition ? {transition} : {})}], DEFAULT_EXPLAINER_DESIGN, 30, films);
        const inputProps = filmProps as unknown as Record<string, unknown>;
        const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
        const output = path.join(dir, `${transition?.kind}.mp4`);
        await renderMedia({composition, serveUrl, codec: 'h264', outputLocation: output, inputProps});
        return async (frame: number) => {
          const picture = await extractFrame(output, frame, path.join(dir, `${transition?.kind}-${frame}.png`));
          return async (x: number, y: number, width: number, height: number) => isDark(average(await readRegion(picture, {x, y, width, height})));
        };
      };
      // Vorhang (39 Bilder ab Bild 3): Er öffnet sich über dem Effekt; im letzten Bild liegt er ganz frei.
      const curtain = await (await film('ufer', 'effekt', {kind: 'vorhang'}))(41);
      expect(await curtain(1140, 340, 120, 120)).toBe(true);
      expect(await curtain(700, 340, 120, 120)).toBe(false);
      expect(await curtain(700, 1000, 120, 60)).toBe(true);
      // Schieben (30 Bilder ab Bild 3): In jedem Bild steht der Balken am unteren Rand, so weit das Bild des Effekts noch reicht.
      const push = await film('effekt', 'ufer', {kind: 'schieben'});
      for (let index = 0; index < 30; index++) {
        const state = transitionState({kind: 'schieben'}, index, Easing.bezier(0.2, 0, 0, 1));
        const rest = state.mode === 'welt' ? 1920 - Math.round(state.view[0]) : NaN;
        if (rest > 60) expect(await (await push(3 + index))(10, 1000, Math.min(rest - 40, 400), 60), `Bild ${index}, noch ${rest} px`).toBe(true);
      }
      expect(await (await push(33))(340, 340, 120, 120)).toBe(true);
    } finally {
      await media.close();
    }
  });
});

describe('Erklaerfilm mit Übergang', () => {
  /** Zwei gezeichnete Szenen mit je 3 Bildern und ein Übergang dazwischen; gibt die Kontrollbilder an den Bildern `at` des Übergangs zurück. */
  async function stills(name: string, transition: ExplainerScene['transition'], at: number[]): Promise<string[]> {
    const dir = path.join(temp, name);
    await fs.mkdir(dir, {recursive: true});
    const fileA = path.join(dir, 'a.szene.json');
    const fileB = path.join(dir, 'b.szene.json');
    const still = (x: number) => JSON.stringify({scene: 'probe', fps: 30, width: 1920, height: 1080, frames: [svgFrame(x), svgFrame(x), svgFrame(x)], sounds: []});
    await fs.writeFile(fileA, still(100), 'utf8');
    await fs.writeFile(fileB, still(1100), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [
          {id: '1', section: 'Ufer', durationSec: 1, picture: '', animation: '', content: '', text: '', sceneFile: 'a.szene.json'},
          {id: '2', section: 'Wiese', durationSec: 1, picture: '', animation: '', content: '', text: '', sceneFile: 'b.szene.json', transition},
        ],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([
          ['a.szene.json', {src: media.fileUrl(fileA), frames: 3}],
          ['b.szene.json', {src: media.fileUrl(fileB), frames: 3}],
        ]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const outputs: string[] = [];
      for (const frame of at) {
        const output = path.join(dir, `bild-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame: 3 + frame});
        outputs.push(output);
      }
      return outputs;
    } finally {
      await media.close();
    }
  }

  it('schließt die eckige Blende in Schwarz auf das Ziel, hält es im Fenster und öffnet am Ziel der neuen Szene', async () => {
    const [held, open] = await stills('blende', {kind: 'blende-eckig', out: [200, 400], in: [1200, 400]}, [20, 44]);
    // Im Fenster von 300 px um das Ziel steht das Quadrat der alten Szene, außen ist alles schwarz.
    expect(isDark(average(await readRegion(held, {x: 150, y: 350, width: 100, height: 100})))).toBe(true);
    expect(isDark(average(await readRegion(held, {x: 60, y: 260, width: 20, height: 20})))).toBe(false);
    expect(isDark(average(await readRegion(held, {x: 1500, y: 100, width: 100, height: 100})))).toBe(true);
    // Beim Öffnen steht um das neue Ziel schon die neue Szene, die Ecken sind noch schwarz.
    expect(isDark(average(await readRegion(open, {x: 1150, y: 350, width: 100, height: 100})))).toBe(true);
    expect(isDark(average(await readRegion(open, {x: 1100, y: 600, width: 40, height: 40})))).toBe(false);
    expect(isDark(average(await readRegion(open, {x: 10, y: 10, width: 40, height: 40})))).toBe(true);
  });

  it('fährt beim Zoom ins Ziel, ohne die Bühne in die Zone der Untertitel zu vergrößern', async () => {
    const [deep] = await stills('zoom', {kind: 'zoom-durch', out: [200, 400], in: [1200, 400]}, [30]);
    // 4,5-fach auf die Mitte des Quadrats: Es füllt das Bild bis zur Zone der Untertitel, darunter bleibt Papier.
    expect(isDark(average(await readRegion(deep, {x: 900, y: 500, width: 100, height: 100})))).toBe(true);
    expect(isDark(average(await readRegion(deep, {x: 900, y: 900, width: 100, height: 100})))).toBe(false);
  });
});

describe('Erklaerfilm mit Rückblende', () => {
  it('schiebt das Frühere als Blatt mit Kante und Schatten von links über das Bild und zieht es am Ende wieder weg', async () => {
    // Drei gezeichnete Szenen mit je 3 Bildern: heute (Quadrat ab x 1500), früher (ab x 1100), wieder heute (ab x 1400).
    // Bilder des Films: Szene 0 bis 2, blatt-zurueck 3 bis 32, Szene 33 bis 35, blatt-vor 36 bis 65, Szene 66 bis 68.
    const dir = path.join(temp, 'rueckblende');
    await fs.mkdir(dir, {recursive: true});
    const still = (x: number) => JSON.stringify({scene: 'probe', fps: 30, width: 1920, height: 1080, frames: [svgFrame(x), svgFrame(x), svgFrame(x)], sounds: []});
    const files = {heute: path.join(dir, 'heute.szene.json'), frueher: path.join(dir, 'frueher.szene.json'), weiter: path.join(dir, 'weiter.szene.json')};
    await fs.writeFile(files.heute, still(1500), 'utf8');
    await fs.writeFile(files.frueher, still(1100), 'utf8');
    await fs.writeFile(files.weiter, still(1400), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const row = (id: string, sceneFile: string, transition?: ExplainerScene['transition']) => ({id, section: 'Ufer', durationSec: 1, picture: '', animation: '', content: '', text: '', sceneFile, ...(transition ? {transition} : {})});
      const filmProps = buildExplainerProps(
        'Probe',
        [row('1', 'heute.szene.json'), row('2', 'frueher.szene.json', {kind: 'blatt-zurueck'}), row('3', 'weiter.szene.json', {kind: 'blatt-vor'})],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([
          ['heute.szene.json', {src: media.fileUrl(files.heute), frames: 3}],
          ['frueher.szene.json', {src: media.fileUrl(files.frueher), frames: 3}],
          ['weiter.szene.json', {src: media.fileUrl(files.weiter), frames: 3}],
        ]),
      );
      expect(filmProps.durationInFrames).toBe(69);
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const at = async (frame: number) => {
        const output = path.join(dir, `bild-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame});
        return output;
      };
      const [coming, there, leaving, away] = [await at(3 + 6), await at(3 + 29), await at(36 + 6), await at(36 + 29)];
      const dark = async (output: string, x: number, y: number, width: number, height: number) => isDark(average(await readRegion(output, {x, y, width, height})));

      // Nach 6 von 30 Bildern liegt die linke Kante des Blatts bei -967 (Hauskurve): Kante und Schatten stehen als Streifen
      // in Tinte von x 953 bis 967 über die ganze Höhe, auch in der Zone der Untertitel. Links davon das Frühere mit seinem
      // Quadrat (1100 - 967 = 133), rechts davon steht noch das Heute mit seinem Quadrat. Kein Schwarz daneben.
      expect(await dark(coming, 954, 0, 13, 1080)).toBe(true);
      expect(await dark(coming, 940, 0, 10, 1080)).toBe(false);
      expect(await dark(coming, 970, 0, 10, 1080)).toBe(false);
      expect(await dark(coming, 150, 320, 160, 160)).toBe(true);
      expect(await dark(coming, 1520, 320, 160, 160)).toBe(true);
      expect(await dark(coming, 500, 320, 300, 160)).toBe(false);
      // Im letzten Bild deckt das Blatt das Bild: Das Frühere steht, vom Heute ist nichts mehr zu sehen, Kante und Schatten
      // liegen rechts außerhalb.
      expect(await dark(there, 1120, 320, 160, 160)).toBe(true);
      expect(await dark(there, 1520, 320, 160, 160)).toBe(false);
      expect(await dark(there, 1900, 0, 20, 1080)).toBe(false);
      // Am Ende der Rückblende wird das Frühere nach links weggezogen, darunter steht die neue Szene (Quadrat ab 1400).
      expect(await dark(leaving, 954, 0, 13, 1080)).toBe(true);
      expect(await dark(leaving, 150, 320, 160, 160)).toBe(true);
      expect(await dark(leaving, 1420, 320, 160, 160)).toBe(true);
      expect(await dark(away, 1420, 320, 160, 160)).toBe(true);
      expect(await dark(away, 1120, 320, 160, 160)).toBe(false);
      expect(await dark(away, 0, 0, 20, 1080)).toBe(false);
    } finally {
      await media.close();
    }
  });
});

describe('Erklaerfilm mit Übergang und Einblendungen', () => {
  // Was am Ende einer Szene noch steht, gehört im Übergang zu ihrem Bild: Es verschwindet nicht hart mit dem ersten Bild
  // des Übergangs. Schritt: Zahlquadrat 96 px in Tinte, mittig über x, ab y.
  const paperWith = (x: number) => svgFrame(x);
  const step = (id: string, x: number) => ({id, kind: 'schritt', frame: 0, x, y: 600, anchor: 'oben-mitte', number: 1, text: 'Planen'});
  const sceneFile = (x: number, frames: number, overlays: unknown[]) => JSON.stringify({scene: 'probe', fps: 30, width: 1920, height: 1080, frames: Array.from({length: frames}, () => paperWith(x)), sounds: [], overlays});
  const row = (id: string, file: string, transition?: ExplainerScene['transition']) => ({id, section: 'Ufer', durationSec: 1, picture: '', animation: '', content: '', text: '', sceneFile: file, ...(transition ? {transition} : {})});
  const square = (x: number) => ({x: x - 42, y: 604, width: 8, height: 88});

  it('lässt sie unter dem Blatt der Rückblende stehen und zieht sie mit dem Blatt wieder weg', async () => {
    // Bilder des Films: heute 0 bis 59, blatt-zurueck 60 bis 89, früher 90 bis 149, blatt-vor 150 bis 179, weiter 180 bis 182.
    const dir = path.join(temp, 'rueckblende-einblendung');
    await fs.mkdir(dir, {recursive: true});
    const files = {heute: path.join(dir, 'heute.szene.json'), frueher: path.join(dir, 'frueher.szene.json'), weiter: path.join(dir, 'weiter.szene.json')};
    await fs.writeFile(files.heute, sceneFile(1500, 60, [step('links', 400), step('rechts', 1300)]), 'utf8');
    await fs.writeFile(files.frueher, sceneFile(1100, 60, [step('damals', 1500)]), 'utf8');
    await fs.writeFile(files.weiter, sceneFile(1400, 3, []), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [row('1', 'heute.szene.json'), row('2', 'frueher.szene.json', {kind: 'blatt-zurueck'}), row('3', 'weiter.szene.json', {kind: 'blatt-vor'})],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([
          ['heute.szene.json', {src: media.fileUrl(files.heute), frames: 60}],
          ['frueher.szene.json', {src: media.fileUrl(files.frueher), frames: 60}],
          ['weiter.szene.json', {src: media.fileUrl(files.weiter), frames: 3}],
        ]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const at = async (frame: number) => {
        const output = path.join(dir, `bild-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame});
        return output;
      };
      const dark = async (output: string, region: {x: number; y: number; width: number; height: number}) => isDark(average(await readRegion(output, region)));
      const [first, coming, leavingFirst, leaving] = [await at(60), await at(66), await at(150), await at(156)];

      // Erstes Bild der Rückblende: Das Blatt ist noch draußen, beide Schritte des Heute stehen.
      expect(await dark(first, square(400))).toBe(true);
      expect(await dark(first, square(1300))).toBe(true);
      // Nach 6 Bildern reicht das Blatt bis x 953: Es deckt den linken Schritt, der rechte steht noch. Der Schritt des
      // Früheren erscheint erst in seiner Szene.
      expect(await dark(coming, square(400))).toBe(false);
      expect(await dark(coming, square(1300))).toBe(true);
      expect(await dark(coming, square(1500 - 967))).toBe(false);
      // Ende der Rückblende: Der Schritt des Früheren liegt auf dem Blatt. Im ersten Bild steht er, nach 6 Bildern ist er
      // mit dem Blatt 968 Bildpunkte nach links gegangen.
      expect(await dark(leavingFirst, square(1500))).toBe(true);
      expect(await dark(leaving, square(1500))).toBe(false);
      expect(await dark(leaving, square(1500 - 968))).toBe(true);
    } finally {
      await media.close();
    }
  });

  it('nimmt sie beim Schieben mit dem Bild der alten Szene mit', async () => {
    // Bilder des Films: Szene 0 bis 59, Schieben ab 60. Nach 6 von 30 Bildern ist die Kamera 993 Bildpunkte weiter.
    const dir = path.join(temp, 'schieben-einblendung');
    await fs.mkdir(dir, {recursive: true});
    const files = {a: path.join(dir, 'a.szene.json'), b: path.join(dir, 'b.szene.json')};
    await fs.writeFile(files.a, sceneFile(100, 60, [step('rechts', 1300)]), 'utf8');
    await fs.writeFile(files.b, sceneFile(1100, 3, []), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [row('1', 'a.szene.json'), row('2', 'b.szene.json', {kind: 'schieben'})],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([
          ['a.szene.json', {src: media.fileUrl(files.a), frames: 60}],
          ['b.szene.json', {src: media.fileUrl(files.b), frames: 3}],
        ]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const at = async (frame: number) => {
        const output = path.join(dir, `bild-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame});
        return output;
      };
      const dark = async (output: string, region: {x: number; y: number; width: number; height: number}) => isDark(average(await readRegion(output, region)));
      const [first, moving] = [await at(60), await at(66)];
      expect(await dark(first, square(1300))).toBe(true);
      expect(await dark(moving, square(1300))).toBe(false);
      expect(await dark(moving, square(1300 - 993))).toBe(true);
    } finally {
      await media.close();
    }
  });
});

describe('Erklaerfilm mit Einblendungen', () => {
  const isSignal = (p: {r: number; g: number; b: number}) => p.g > 200 && p.r < 90 && p.b > 110 && p.b < 210;
  const isSheet = (p: {r: number; g: number; b: number}) => p.r > 245 && p.g > 245 && p.b > 245;
  const paper = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="#FFFEE5"/></svg>';
  // Bezeichnung oben links und über einem Ding (Mitte der Unterkante bei x 960, y 640), Karte mit Marker ab Bild 15
  // (Marker ab 15 + 15 + 9 = 39), Schritt ab Bild 30 (Mitte der Oberkante bei x 960, y 200), Linie ab Bild 54.
  const overlays = [
    {id: 'ort', kind: 'bezeichnung', frame: 0, x: 120, y: 120, anchor: 'oben-links', text: 'Fluss-Brücke'},
    {id: 'pfeiler', kind: 'bezeichnung', frame: 0, x: 960, y: 640, anchor: 'unten-mitte', text: 'Pfeiler'},
    {id: 'pegel', kind: 'karte', frame: 15, x: 1100, y: 120, anchor: 'oben-links', label: 'Pegel', title: '*4,20 m*'},
    {id: 'planen', kind: 'schritt', frame: 30, x: 960, y: 200, anchor: 'oben-mitte', number: 1, text: 'Planen'},
    {id: 'achse', kind: 'linie', frame: 54, x: 120, y: 760, anchor: 'oben-links', to: [1800, 760]},
  ];

  it('lässt jede Einblendung ab ihrem Bild erscheinen, ohne Deckkraft, und den Marker danach wachsen', async () => {
    const file = path.join(temp, 'einblendung', 'pegel.szene.json');
    await fs.mkdir(path.dirname(file), {recursive: true});
    await fs.writeFile(file, JSON.stringify({scene: 'pegel', fps: 30, width: 1920, height: 1080, frames: Array.from({length: 135}, () => paper), sounds: [], overlays}), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [{id: '1', section: 'Pegel', durationSec: 4, picture: '', animation: '', content: '', text: '', sceneFile: 'pegel.szene.json'}],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([['pegel.szene.json', {src: media.fileUrl(file), frames: 120}]]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const still = async (frame: number) => {
        const output = path.join(temp, `einblendung-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame});
        return output;
      };
      const [before, opening, growing, drawing, end] = [await still(14), await still(17), await still(44), await still(57), await still(119)];
      const free = {x: 0, y: 0, width: 1920, height: 860};

      // Vor ihrem Bild ist die Karte nicht da; nach zwei Bildern ist sie oben offen, unten noch nicht (Hauskurve: 29 %).
      expect((await readRegion(before, {x: 1100, y: 120, width: 400, height: 200})).filter((p) => isDark(p) || isSheet(p)).length).toBe(0);
      expect(isDark(average(await readRegion(opening, {x: 1110, y: 120, width: 200, height: 2})))).toBe(true);
      expect(isSheet(average(await readRegion(opening, {x: 1110, y: 200, width: 40, height: 10})))).toBe(false);
      expect(isSheet(average(await readRegion(end, {x: 1110, y: 200, width: 40, height: 10})))).toBe(true);

      // Der Marker wächst ab Bild 39 von links: nach fünf Bildern teilweise, am Ende ganz. Er ist die eine grüne Stelle.
      const green = async (output: string) => (await readRegion(output, free)).filter(isSignal).length;
      expect(await green(opening)).toBe(0);
      expect(await green(growing)).toBeGreaterThan(500);
      expect(await green(growing)).toBeLessThan(await green(end));
      expect((await readRegion(end, {x: 1100, y: 120, width: 700, height: 300})).filter(isSignal).length).toBe(await green(end));

      // Die Linie wird von links gezogen.
      expect(isDark(average(await readRegion(drawing, {x: 130, y: 759, width: 40, height: 2})))).toBe(true);
      expect(isDark(average(await readRegion(drawing, {x: 1740, y: 759, width: 40, height: 2})))).toBe(false);
      expect(isDark(average(await readRegion(end, {x: 1740, y: 759, width: 40, height: 2})))).toBe(true);

      // Bezeichnungen: weißes Feld mit Kante und dunkler Schrift, oben links und über dem Ding (unten bündig bei y 640).
      expect((await readRegion(end, {x: 120, y: 120, width: 300, height: 52})).filter(isDark).length).toBeGreaterThan(400);
      expect((await readRegion(end, {x: 900, y: 590, width: 120, height: 50})).filter(isDark).length).toBeGreaterThan(300);
      expect((await readRegion(end, {x: 900, y: 644, width: 120, height: 20})).filter(isDark).length).toBe(0);
      // Schritt: Zahlquadrat 96 px mittig über x 960, ab y 200, erst ab Bild 30.
      expect(isDark(average(await readRegion(end, {x: 918, y: 204, width: 10, height: 88})))).toBe(true);
      expect(isDark(average(await readRegion(growing, {x: 918, y: 204, width: 10, height: 88})))).toBe(true);
      expect((await readRegion(opening, {x: 912, y: 200, width: 96, height: 96})).filter(isDark).length).toBe(0);
    } finally {
      await media.close();
    }
  });

  it('lässt ein Zeichen direkt nach dem markierten Wort vollständig stehen', async () => {
    const file = path.join(temp, 'einblendung', 'zeichen.szene.json');
    await fs.mkdir(path.dirname(file), {recursive: true});
    // Der Marker ragt 6 px über das Wort hinaus. Das Zeichen danach liegt vor ihm: gleich viel Tinte wie ohne Marker.
    const signs = [
      {id: 'mit', kind: 'karte', frame: 0, x: 120, y: 120, anchor: 'oben-links', title: 'Stand', lines: ['*Wert*,']},
      {id: 'ohne', kind: 'karte', frame: 0, x: 120, y: 420, anchor: 'oben-links', title: 'Stand', lines: ['Wert,']},
    ];
    await fs.writeFile(file, JSON.stringify({scene: 'zeichen', fps: 30, width: 1920, height: 1080, frames: Array.from({length: 90}, () => paper), sounds: [], overlays: signs}), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [{id: 'zeichen', section: 'Pegel', durationSec: 3, picture: '', animation: '', content: '', text: '', sceneFile: 'zeichen.szene.json'}],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([['zeichen.szene.json', {src: media.fileUrl(file), frames: 90}]]),
      );
      const [end] = await stills(filmProps, [80]);
      // Nur der Kasten der Zeile (Kante 3, Rand 28 und 36, Titel 70, Abstand 12): Kante und Schatten zählen nicht mit.
      const ink = async (y: number) => (await readRegion(end, {x: 159, y: y + 113, width: 118, height: 56})).filter(isDark).length;
      const [marked, plain] = [await ink(120), await ink(420)];
      expect((await readRegion(end, {x: 110, y: 110, width: 700, height: 260})).filter(isSignal).length).toBeGreaterThan(500);
      expect(plain - marked).toBeLessThan(3);
    } finally {
      await media.close();
    }
  });

  it('schließt eine Einblendung ab ihrem Bild wieder, wie sie kam, und lässt die anderen stehen', async () => {
    const file = path.join(temp, 'einblendung', 'geht.szene.json');
    await fs.mkdir(path.dirname(file), {recursive: true});
    // Die Karte steht samt Marker ab Bild 54 und geht ab Bild 60, ab Bild 75 ist ihr Platz frei.
    const leaving = overlays.map((overlay) => (overlay.id === 'pegel' ? {...overlay, leaveFrame: 60} : overlay));
    await fs.writeFile(file, JSON.stringify({scene: 'geht', fps: 30, width: 1920, height: 1080, frames: Array.from({length: 120}, () => paper), sounds: [], overlays: leaving}), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [{id: '1', section: 'Pegel', durationSec: 4, picture: '', animation: '', content: '', text: '', sceneFile: 'geht.szene.json'}],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([['geht.szene.json', {src: media.fileUrl(file), frames: 120}]]),
      );
      const [standing, closing, gone] = await stills(filmProps, [60, 64, 75]);
      const card = {x: 1100, y: 120, width: 400, height: 200};
      expect(isSheet(average(await readRegion(standing, {x: 1110, y: 200, width: 40, height: 10})))).toBe(true);
      // Das Blatt schließt sich von unten nach oben: Die Oberkante steht noch, die Mitte ist schon Papier.
      expect(isDark(average(await readRegion(closing, {x: 1110, y: 120, width: 200, height: 2})))).toBe(true);
      expect(isSheet(average(await readRegion(closing, {x: 1110, y: 200, width: 40, height: 10})))).toBe(false);
      expect((await readRegion(gone, card)).filter((p) => isDark(p) || isSheet(p) || isSignal(p)).length).toBe(0);
      expect((await readRegion(gone, {x: 120, y: 120, width: 300, height: 52})).filter(isDark).length).toBeGreaterThan(400);
    } finally {
      await media.close();
    }
  });
});

describe('Erklaerfilm mit Zeichen', () => {
  const isSignal = (p: {r: number; g: number; b: number}) => p.g > 200 && p.r < 90 && p.b > 110 && p.b < 210;
  const paper = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="#FFFEE5"/></svg>';
  // Wie build-kamera des CI sie ausgibt: Terminal 96 px ab Bild 0 an (200, 200) ganz in Tinte, Käfer 128 px ab Bild 15
  // an (800, 200), ebenso ganz in Tinte. Striche in jeder Größe 4 px.
  const terminal = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="96" height="96" fill="none" stroke="#000000" stroke-width="2.7" stroke-linecap="square" stroke-linejoin="miter"><path d="M10 18 L22 30 L10 42"/><path d="M28 46 H54"/></svg>';
  const bug = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="128" height="128" fill="none" stroke="#000000" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter"><rect x="20" y="20" width="24" height="30"/><path d="M20 28 H8"/></svg>';
  const overlays = [
    {id: 'konsole', kind: 'zeichen', frame: 0, x: 200, y: 200, anchor: 'oben-links', sign: 'nz-terminal', size: 96, svg: terminal},
    {id: 'fehler', kind: 'zeichen', frame: 15, x: 800, y: 200, anchor: 'oben-links', sign: 'nz-bug', size: 128, svg: bug},
  ];

  it('öffnet Zeichen von oben, ganz in Tinte und ohne Grün', async () => {
    const file = path.join(temp, 'zeichen', 'zeichen.szene.json');
    await fs.mkdir(path.dirname(file), {recursive: true});
    await fs.writeFile(file, JSON.stringify({scene: 'zeichen', fps: 30, width: 1920, height: 1080, frames: Array.from({length: 90}, () => paper), sounds: [], overlays}), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [{id: '1', section: 'Zeichen', durationSec: 3, picture: '', animation: '', content: '', text: '', sceneFile: 'zeichen.szene.json'}],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([['zeichen.szene.json', {src: media.fileUrl(file), frames: 90}]]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const still = async (frame: number) => {
        const output = path.join(temp, `zeichen-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame});
        return output;
      };
      const [before, opening, end] = [await still(14), await still(18), await still(89)];

      // Terminal: Winkel oben (Raster 10–22, y 18–42) steht, der Strich unten (y 46) auch.
      expect((await readRegion(end, {x: 200, y: 200, width: 96, height: 96})).filter(isDark).length).toBeGreaterThan(150);
      // Strichstärke 4 px: der waagerechte Strich bei y 46 · 1,5 = 69 ist vier Bildpunkte dick.
      const stroke = (await readRegion(end, {x: 260, y: 262, width: 1, height: 14})).filter(isDark).length;
      expect(stroke).toBeGreaterThanOrEqual(3);
      expect(stroke).toBeLessThanOrEqual(5);

      // Käfer: vor Bild 15 nicht da, nach drei Bildern zu gut der Hälfte offen (Hauskurve: 64 von 128 px): oben die Kante des Körpers bei y 240, unten bei y 300 noch nicht.
      expect((await readRegion(before, {x: 800, y: 200, width: 128, height: 128})).filter(isDark).length).toBe(0);
      expect((await readRegion(opening, {x: 840, y: 238, width: 48, height: 4})).filter(isDark).length).toBeGreaterThan(20);
      expect((await readRegion(opening, {x: 840, y: 298, width: 48, height: 4})).filter(isDark).length).toBe(0);

      // Neben keinem Zeichen steht ein grüner Punkt (abgeschafft am 25. 12. 2026), das ganze Bild ist ohne Grün.
      expect((await readRegion(end, {x: 0, y: 0, width: 1920, height: 860})).filter(isSignal).length).toBe(0);
    } finally {
      await media.close();
    }
  });
});

describe('Erklaerfilm mit Tabelle und Balkenbild', () => {
  const isSignal = (p: {r: number; g: number; b: number}) => p.g > 200 && p.r < 90 && p.b > 110 && p.b < 210;
  const isSheet = (p: {r: number; g: number; b: number}) => p.r > 245 && p.g > 245 && p.b > 245;
  const paper = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="#FFFEE5"/></svg>';
  // Wie build-kamera des CI sie rechnet: Tabelle ab Bild 24 an (120, 120), Spalten 1 bis 3 ab Bild 44, 59 und 98,
  // Marker im Feld 1, 2 ab Bild 83; Spalten 125, 136, 142, 171 px, Kopf 72, Linie 3, Zeilen 80 mit Haarlinie 2, Kante 3.
  // Balkenbild ab Bild 0 an (960, 120), Balken wachsen ab Bild 120 zusammen, der Wert am ersten trägt ab Bild 144 den Marker.
  const overlays = [
    {
      id: 'felder',
      kind: 'tabelle',
      frame: 24,
      x: 120,
      y: 120,
      anchor: 'oben-links',
      table: {
        head: ['Feld', 'Länge', 'Last', 'Prüfung'],
        rows: [
          ['Nord', '42 m', '40 t', '✓'],
          ['Mitte', '60 m', '*unklar*', '–'],
        ],
        gaps: [[1, 2]],
        widths: [125, 136, 142, 171],
        headFrames: [24, 44, 59, 98],
        cellFrames: [
          [24, 44, 59, 98],
          [24, 44, 59, 98],
        ],
      },
      markerFrame: 83,
    },
    {
      id: 'last',
      kind: 'balken',
      frame: 0,
      x: 960,
      y: 120,
      anchor: 'oben-links',
      bars: [
        {label: 'Fluss-Brücke', value: '1.240', length: 320, frame: 120},
        {label: 'Steg', value: '310', length: 80, frame: 120},
        {label: 'Bahnbrücke', value: '2.480', length: 640, frame: 120},
      ],
      markedBar: 0,
      markerFrame: 144,
    },
  ];
  // Tabelle: Kante 3, Kopf bis y 120 + 3 + 72 = 195, Linie 195–198, Zeile 0 bis 278, Haarlinie 278–280, Zeile 1 bis 360.
  const columnX = [123, 248, 384, 526];

  it('öffnet das Blatt, lässt jede Spalte mit ihrem Bild steigen, zeichnet Prüfzeichen und Lücke und den Marker im Feld', async () => {
    const file = path.join(temp, 'tabelle', 'felder.szene.json');
    await fs.mkdir(path.dirname(file), {recursive: true});
    await fs.writeFile(file, JSON.stringify({scene: 'felder', fps: 30, width: 1920, height: 1080, frames: Array.from({length: 200}, () => paper), sounds: [], overlays}), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [{id: '1', section: 'Felder', durationSec: 200 / 30, picture: '', animation: '', content: '', text: '', sceneFile: 'felder.szene.json'}],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([['felder.szene.json', {src: media.fileUrl(file), frames: 200}]]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const still = async (frame: number) => {
        const output = path.join(temp, `tabelle-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame});
        if (process.env.ERKLAERFILM_STILLS) {
          await fs.mkdir(process.env.ERKLAERFILM_STILLS, {recursive: true});
          await fs.copyFile(output, path.join(process.env.ERKLAERFILM_STILLS, `tabelle-${frame}.png`));
        }
        return output;
      };
      const [opening, firstColumn, rising, marked, tableDone, barsGrowing, end] = [
        await still(26),
        await still(43),
        await still(47),
        await still(90),
        await still(113),
        await still(121),
        await still(199),
      ];
      const dark = async (output: string, region: {x: number; y: number; width: number; height: number}) => (await readRegion(output, region)).filter(isDark).length;

      // Das Blatt öffnet sich von oben: nach zwei Bildern ist die Oberkante da, die zweite Zeile noch nicht.
      expect(isDark(average(await readRegion(opening, {x: 130, y: 120, width: 300, height: 2})))).toBe(true);
      expect((await readRegion(opening, {x: 130, y: 300, width: 300, height: 40})).filter((p) => isDark(p) || isSheet(p)).length).toBe(0);
      // Kopflinie 3 px unter dem Kopf und Haarlinie 2 px zwischen den Zeilen, über die ganze Breite; keine senkrechten Linien.
      expect(isDark(average(await readRegion(end, {x: 130, y: 195, width: 560, height: 3})))).toBe(true);
      expect(isDark(average(await readRegion(end, {x: 130, y: 278, width: 560, height: 2})))).toBe(true);
      expect(await dark(end, {x: columnX[1] - 3, y: 290, width: 6, height: 60})).toBe(0);
      // Spalte 1 fehlt, bis ihr Bild kommt; dann steigt sie in ihren Zellen (oben noch leer, unten schon Schrift).
      expect(await dark(firstColumn, {x: columnX[1], y: 124, width: 136, height: 70})).toBe(0);
      expect(await dark(firstColumn, {x: columnX[0], y: 124, width: 125, height: 70})).toBeGreaterThan(100);
      expect(await dark(rising, {x: columnX[1], y: 124, width: 136, height: 70})).toBeGreaterThan(0);
      expect(await dark(tableDone, {x: columnX[1], y: 200, width: 136, height: 76})).toBeGreaterThan(200);
      // Das Prüfzeichen in Tinte steht mittig in Spalte 3, ab ihrem Bild 98.
      expect(await dark(marked, {x: columnX[3] + 60, y: 200, width: 50, height: 76})).toBe(0);
      expect(await dark(end, {x: columnX[3] + 60, y: 200, width: 50, height: 76})).toBeGreaterThan(80);
      // Die Lücke im Feld 1, 2 ist gestrichelt: eine Kante 8 px innen, mit Unterbrechungen.
      const gapEdge = await readRegion(end, {x: columnX[2] + 8, y: 287, width: 126, height: 2});
      expect(gapEdge.filter(isDark).length).toBeGreaterThan(80);
      expect(gapEdge.filter(isDark).length).toBeLessThan(200);
      // Der Marker im Feld wächst ab Bild 83 und ist die eine grüne Stelle des Bildes.
      const green = async (output: string) => (await readRegion(output, {x: 0, y: 0, width: 1920, height: 860})).filter(isSignal).length;
      expect(await green(rising)).toBe(0);
      expect(await green(marked)).toBeGreaterThan(0);
      expect((await readRegion(tableDone, {x: columnX[2], y: 280, width: 142, height: 80})).filter(isSignal).length).toBe(await green(tableDone));

      // Balkenbild: Blatt steht, Balken wachsen von links, der Wert erscheint hart, wenn der Balken steht.
      // Innen ab x 960 + 3 + 40 = 1003; erster Balken unter seiner Bezeichnung (36 + 4) bei y 120 + 3 + 32 + 40 = 195 bis 243.
      expect(isDark(average(await readRegion(barsGrowing, {x: 1003, y: 200, width: 3, height: 38})))).toBe(true);
      expect(await dark(barsGrowing, {x: 1003 + 200, y: 196, width: 100, height: 46})).toBe(0);
      expect(isDark(average(await readRegion(end, {x: 1003 + 317, y: 200, width: 3, height: 38})))).toBe(true);
      expect(await dark(barsGrowing, {x: 1003 + 344, y: 196, width: 120, height: 46})).toBe(0);
      expect(await dark(end, {x: 1003 + 344, y: 196, width: 120, height: 46})).toBeGreaterThan(100);
      // Der Balken selbst ist weiß mit Kante, nie grün; der Marker sitzt am Wert.
      expect(isSheet(average(await readRegion(end, {x: 1010, y: 205, width: 300, height: 28})))).toBe(true);
      expect((await readRegion(end, {x: 1003 + 330, y: 190, width: 160, height: 56})).filter(isSignal).length).toBeGreaterThan(200);
      // Das Blatt behält seine Breite, während die Balken wachsen: rechte Kante an derselben Stelle.
      const rightEdge = async (output: string) => (await readRegion(output, {x: 960, y: 130, width: 960, height: 1})).map((p, x) => (isDark(p) ? x : -1)).filter((x) => x >= 0).pop();
      expect(await rightEdge(barsGrowing)).toBe(await rightEdge(end));
      expect(await rightEdge(end)).toBeGreaterThan(700);
    } finally {
      await media.close();
    }
  });
});

describe('Erklaerfilm mit gestapeltem Balken und Liniendiagramm', () => {
  const isSignal = (p: {r: number; g: number; b: number}) => p.g > 200 && p.r < 90 && p.b > 110 && p.b < 210;
  const isSheet = (p: {r: number; g: number; b: number}) => p.r > 245 && p.g > 245 && p.b > 245;
  const paper = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="#FFFEE5"/></svg>';

  async function stills(name: string, overlay: Record<string, unknown>, frames: number, at: number[]): Promise<string[]> {
    const file = path.join(temp, name, `${name}.szene.json`);
    await fs.mkdir(path.dirname(file), {recursive: true});
    await fs.writeFile(file, JSON.stringify({scene: name, fps: 30, width: 1920, height: 1080, frames: Array.from({length: frames}, () => paper), sounds: [], overlays: [overlay]}), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [{id: '1', section: 'Grafik', durationSec: frames / 30, picture: '', animation: '', content: '', text: '', sceneFile: `${name}.szene.json`}],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([[`${name}.szene.json`, {src: media.fileUrl(file), frames}]]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const outputs: string[] = [];
      for (const frame of at) {
        const output = path.join(temp, `${name}-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame});
        if (process.env.ERKLAERFILM_STILLS) {
          await fs.mkdir(process.env.ERKLAERFILM_STILLS, {recursive: true});
          await fs.copyFile(output, path.join(process.env.ERKLAERFILM_STILLS, `${name}-${frame}.png`));
        }
        outputs.push(output);
      }
      return outputs;
    } finally {
      await media.close();
    }
  }
  const dark = async (output: string, region: {x: number; y: number; width: number; height: number}) => (await readRegion(output, region)).filter(isDark).length;
  const green = async (output: string, region = {x: 0, y: 0, width: 1920, height: 860}) => (await readRegion(output, region)).filter(isSignal).length;

  it('lässt die Abschnitte von links wachsen, hängt die Bezeichnungen als Treppe darunter und lässt den Wechsel gleiten', async () => {
    // Wie build-kamera des CI ihn rechnet: Blatt ab Bild 14 an (120, 120), Abschnitte ab Bild 38, 54, 93 und 108,
    // Wechsel ab Bild 123 nimmt den gestrichelten Puffer heraus, der Marker an „Bau“ wächst ab Bild 78.
    const overlay = {
      id: 'kosten',
      kind: 'stapelbalken',
      frame: 14,
      x: 120,
      y: 120,
      anchor: 'oben-links',
      stack: {
        sections: [
          {label: 'Planung', widths: [160, 160], rows: [0, 0], dashed: false, frame: 38},
          {label: 'Bau', widths: [853, 853], rows: [0, 0], dashed: false, frame: 54},
          {label: 'Prüfung', widths: [107, 107], rows: [1, 0], dashed: false, frame: 93},
          {label: 'Puffer', widths: [80, 0], rows: [0, null], dashed: true, frame: 108},
        ],
        changeFrames: [123],
        width: 1336,
        height: 218,
      },
      markedSection: 1,
      markerFrame: 78,
    };
    const [open, bauGrowing, marked, beforeChange, changing, end] = await stills('stapel', overlay, 190, [30, 60, 100, 122, 126, 189]);
    // Balken innen ab x 120 + 3 + 40 = 163, oben bei y 120 + 3 + 32 = 155, 48 hoch. Abschnitte: Planung 163–323,
    // Bau 323–1176, Prüfung 1176–1283, Puffer 1283–1363. Zeile 0 der Bezeichnungen 219–255, Zeile 1 263–299.
    expect(await dark(open, {x: 160, y: 150, width: 1220, height: 60})).toBe(0);
    expect(isDark(average(await readRegion(bauGrowing, {x: 162, y: 160, width: 3, height: 38})))).toBe(true);
    expect(isDark(average(await readRegion(bauGrowing, {x: 322, y: 160, width: 3, height: 38})))).toBe(true);
    expect(await dark(bauGrowing, {x: 1100, y: 157, width: 70, height: 44})).toBe(0);
    expect(await dark(bauGrowing, {x: 187, y: 219, width: 110, height: 36})).toBeGreaterThan(100);
    // Abschnitte sind weiß mit Kante, nie grün; die Leitlinie hängt am Beginn des Abschnitts.
    expect(isSheet(average(await readRegion(end, {x: 400, y: 165, width: 700, height: 28})))).toBe(true);
    expect(isDark(average(await readRegion(end, {x: 334, y: 206, width: 2, height: 24})))).toBe(true);
    // Der Marker sitzt an der Bezeichnung „Bau“ und ist die eine grüne Stelle.
    expect(await green(bauGrowing)).toBe(0);
    expect(await green(marked)).toBeGreaterThan(200);
    expect(await green(end, {x: 323, y: 215, width: 120, height: 44})).toBe(await green(end));
    // „Prüfung“ steht in Stand 0 eine Zeile tiefer, nach dem Wechsel in Zeile 0.
    expect(await dark(beforeChange, {x: 1200, y: 263, width: 120, height: 36})).toBeGreaterThan(100);
    expect(await dark(end, {x: 1200, y: 263, width: 120, height: 36})).toBe(0);
    expect(await dark(end, {x: 1200, y: 219, width: 120, height: 36})).toBeGreaterThan(100);
    // Der Puffer ist gestrichelt; mit dem Beginn des Wechsels geht seine Bezeichnung hart, danach ist er fort.
    const pufferEdge = (await readRegion(beforeChange, {x: 1290, y: 154, width: 66, height: 2})).filter(isDark).length;
    expect(pufferEdge).toBeGreaterThan(30);
    expect(pufferEdge).toBeLessThan(120);
    // (Die Bezeichnung „Prüfung“ steigt zugleich von Zeile 1 in Zeile 0 und reicht bis x 1321.)
    expect(await dark(beforeChange, {x: 1325, y: 219, width: 70, height: 36})).toBeGreaterThan(80);
    expect(await dark(changing, {x: 1325, y: 219, width: 70, height: 36})).toBe(0);
    expect(await dark(changing, {x: 1300, y: 160, width: 60, height: 38})).toBeGreaterThan(0);
    expect(await dark(end, {x: 1292, y: 150, width: 80, height: 60})).toBe(0);
    // Das Blatt behält seine Breite und Höhe vom Öffnen bis zum Ende.
    const rightEdge = async (output: string) => (await readRegion(output, {x: 120, y: 130, width: 1400, height: 1})).map((p, x) => (isDark(p) ? x : -1)).filter((x) => x >= 0).pop();
    expect(await rightEdge(open)).toBe(await rightEdge(end));
    expect(120 + (await rightEdge(end))!).toBe(120 + 1336 - 1);
    expect(isDark(average(await readRegion(end, {x: 400, y: 120 + 218 - 3, width: 300, height: 3})))).toBe(true);
    // Kanten liegen auf ganzen Bildpunkten: drei Zeilen Tinte oben und unten, drei Spalten an der Grenze zweier
    // Abschnitte, daneben kein Zwischenton (sonst flackert der Kodierer an der Kante nach, wenn der Abschnitt steht).
    const tones = async (region: {x: number; y: number; width: number; height: number}) => (await readRegion(end, region)).map((p) => Math.round((p.r + p.g + p.b) / 3));
    const across = await tones({x: 700, y: 148, width: 1, height: 62});
    expect(across.filter((v) => v > 40 && v < 215)).toEqual([]);
    expect(across.map((v, i) => (v <= 40 ? 148 + i : -1)).filter((y) => y >= 0)).toEqual([154, 155, 156, 202, 203, 204]);
    const boundary = await tones({x: 316, y: 180, width: 14, height: 1});
    expect(boundary.filter((v) => v > 40 && v < 215)).toEqual([]);
    expect(boundary.map((v, i) => (v <= 40 ? 316 + i : -1)).filter((x) => x >= 0)).toEqual([322, 323, 324]);
  });

  it('zieht die Linien Schritt für Schritt, stellt den Wert hart an seinen Punkt und lässt den Marker danach wachsen', async () => {
    // Wie build-kamera des CI es rechnet: Blatt ab Bild 24 an (120, 120), „Pegel“ bis Punkt 4 ab Bild 44, bis ans Ende
    // ab Bild 83, „Mittel“ ab Bild 98; der Wert 4,2 steht ab Bild 59, der Marker wächst ab Bild 68.
    const mittel = Array.from({length: 8}, (_, i) => [67 + i * 164.57, 281.5]);
    const overlay = {
      id: 'pegel',
      kind: 'liniendiagramm',
      frame: 24,
      x: 120,
      y: 120,
      anchor: 'oben-links',
      chart: {
        field: [43, 87, 1200, 400],
        lines: [
          {label: 'Pegel', points: [[67, 321], [231.6, 297.3], [396.1, 249.9], [560.7, 202.4], [725.3, 155], [889.9, 242], [1054.4, 289.4], [1219, 313.1]], labelY: 321.5, steps: [{to: 4, frame: 44}, {to: 7, frame: 83}]},
          {label: 'Mittel', points: mittel, labelY: 281.5, steps: [{to: 7, frame: 98}]},
        ],
        unit: 'Meter',
        axis: [
          {x: 67, left: 43, label: 'Jan'},
          {x: 725.3, left: 698.9, label: 'Mai'},
          {x: 1219, left: 1190.3, label: 'Aug'},
        ],
        width: 1384,
        height: 578,
      },
      markedPoint: {line: 0, point: 4, value: '4,2', x: 725.3, y: 87, frame: 59},
      markerFrame: 68,
    };
    const [open, beforeValue, valueStands, marked, beforeEnd, end] = await stills('linie', overlay, 146, [40, 58, 60, 76, 97, 145]);
    // Achsenfeld im Bild: links x 163, oben y 207, unten y 607, rechts x 1363. Achsen 2 px links und unten, Einheit darüber.
    expect(isDark(average(await readRegion(open, {x: 162, y: 250, width: 2, height: 300})))).toBe(true);
    expect(isDark(average(await readRegion(open, {x: 200, y: 606, width: 1100, height: 2})))).toBe(true);
    expect(await dark(open, {x: 163, y: 155, width: 110, height: 36})).toBeGreaterThan(80);
    expect(await dark(open, {x: 830, y: 623, width: 40, height: 36})).toBeGreaterThan(30);
    // Keine Skala mit Zahlen links und keine Hilfslinien im Feld.
    expect(await dark(end, {x: 128, y: 210, width: 30, height: 390})).toBe(0);
    expect(await dark(end, {x: 200, y: 560, width: 1100, height: 40})).toBe(0);
    // Die Linie fehlt, bis ihr Schritt kommt; dann steht sie bis Punkt 4, erst danach weiter.
    expect(await dark(open, {x: 255, y: 415, width: 30, height: 30})).toBe(0);
    expect(await dark(valueStands, {x: 255, y: 415, width: 30, height: 30})).toBeGreaterThan(0);
    expect(await dark(valueStands, {x: 910, y: 290, width: 35, height: 55})).toBe(0);
    expect(await dark(beforeEnd, {x: 910, y: 290, width: 35, height: 55})).toBeGreaterThan(0);
    // Der Wert steht hart, wenn die Linie den Punkt erreicht hat, mit einem Quadrat in Tinte am Punkt.
    expect(await dark(beforeValue, {x: 815, y: 207, width: 60, height: 45})).toBe(0);
    expect(await dark(valueStands, {x: 815, y: 207, width: 60, height: 45})).toBeGreaterThan(60);
    expect(isDark(average(await readRegion(valueStands, {x: 841, y: 271, width: 8, height: 8})))).toBe(true);
    // Der Marker am Wert ist die eine grüne Stelle, die Linie selbst ist Tinte.
    expect(await green(valueStands)).toBe(0);
    expect(await green(marked)).toBeGreaterThan(100);
    expect(await green(end, {x: 800, y: 200, width: 90, height: 60})).toBe(await green(end));
    // Die Bezeichnung am Ende steigt mit dem Schritt, der die Linie ans Ende zieht; „Mittel“ steht 40 px darüber.
    expect(await dark(end, {x: 1355, y: 424, width: 120, height: 36})).toBeGreaterThan(80);
    expect(await dark(end, {x: 1355, y: 384, width: 120, height: 36})).toBeGreaterThan(80);
    expect(await dark(marked, {x: 1355, y: 384, width: 120, height: 76})).toBe(0);
    expect(isDark(average(await readRegion(end, {x: 400, y: 400, width: 300, height: 3})))).toBe(true);
  });
});

describe('Erklaerfilm mit Begriffs-, Zitat- und Zahlkarte', () => {
  const isSignal = (p: {r: number; g: number; b: number}) => p.g > 200 && p.r < 90 && p.b > 110 && p.b < 210;
  const isSheet = (p: {r: number; g: number; b: number}) => p.r > 245 && p.g > 245 && p.b > 245;
  const paper = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="#FFFEE5"/></svg>';
  // Wie build-kamera des CI sie rechnet (scripts/formen.py), jede ab Bild 0 ihrer Szene, links an der Satzkante und in der
  // Höhe mittig. Hier stehen sie nacheinander in einer Szene: Begriffskarte ab Bild 0 (geht ab 115), Zitatkarte ab 135
  // (geht ab 260), Zahlkarte ab 280.
  type Card = {frame: number; markerFrame?: number; leaveFrame?: number; shapes: {sheets: {frame: number}[]; groups: {frame?: number}[]}};
  const later = <T extends Card>(card: T, by: number, id: string, leaveFrame?: number): T => ({
    ...card,
    id,
    frame: card.frame + by,
    ...(card.markerFrame === undefined ? {} : {markerFrame: card.markerFrame + by}),
    ...(leaveFrame === undefined ? {} : {leaveFrame}),
    shapes: {
      ...card.shapes,
      sheets: card.shapes.sheets.map((sheet) => ({...sheet, frame: sheet.frame + by})),
      groups: card.shapes.groups.map((group) => (group.frame === undefined ? group : {...group, frame: group.frame + by})),
    },
  });
  const term = {"x": 120, "y": 264, "anchor": "oben-links", "id": "karte", "kind": "formen", "frame": 0, "shapes": {"name": "begriffskarte", "width": 746, "height": 433, "sheets": [{"x": 0, "y": 0, "width": 746, "height": 433, "frame": 0, "plain": true}], "groups": [{"sheet": 0, "enter": "steigt", "frame": 0, "box": [0, 0, 144, 42], "items": [{"shape": "text", "x": 0, "y": 0, "width": 144, "height": 42, "text": "Begriff", "font": "bezeichnung", "size": 28, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 34, "box": [0, 62, 746, 138], "items": [{"shape": "text", "x": 0, "y": 62, "width": 746, "height": 138, "text": "*Offene* Daten", "font": "titel", "size": 128, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 34, "items": [{"shape": "linie", "points": [[0, 233.5], [720, 233.5]], "width": 3}]}, {"sheet": 0, "enter": "steigt", "frame": 73, "box": [0, 267, 709, 73], "items": [{"shape": "text", "x": 0, "y": 267, "width": 709, "height": 73, "text": "Daten, die alle nutzen dürfen", "font": "text", "size": 52, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 94, "box": [0, 360, 366, 73], "items": [{"shape": "text", "x": 0, "y": 360, "width": 366, "height": 73, "text": "frei zugänglich", "font": "text", "size": 52, "align": "links"}]}]}, "markerFrame": 58};
  const quote = {"x": 120, "y": 278, "anchor": "oben-links", "id": "karte", "kind": "formen", "frame": 0, "shapes": {"name": "zitatkarte", "width": 1156, "height": 403, "sheets": [{"x": 0, "y": 0, "width": 1156, "height": 403, "frame": 0}], "groups": [{"sheet": 0, "enter": "steigt", "frame": 34, "box": [67, 59, 795, 92], "items": [{"shape": "text", "x": 67, "y": 59, "width": 795, "height": 92, "text": "Daten sind dann offen,", "font": "titel", "size": 80, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 64, "box": [67, 159, 1014, 92], "items": [{"shape": "text", "x": 67, "y": 159, "width": 1014, "height": 92, "text": "wenn *alle* sie nutzen können.", "font": "titel", "size": 80, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 103, "items": [{"shape": "linie", "points": [[67, 288.5], [307, 288.5]], "width": 3}]}, {"sheet": 0, "enter": "steigt", "frame": 103, "box": [67, 310, 349, 42], "items": [{"shape": "text", "x": 67, "y": 310, "width": 349, "height": 42, "text": "Satzung der Stadt", "font": "bezeichnung", "size": 28, "align": "links"}]}]}, "markerFrame": 88};
  const figure = {"x": 120, "y": 286, "anchor": "oben-links", "id": "karte", "kind": "formen", "frame": 0, "shapes": {"name": "zahlkarte", "width": 641, "height": 387, "sheets": [{"x": 0, "y": 0, "width": 641, "height": 387, "frame": 0, "plain": true}], "groups": [{"sheet": 0, "enter": "steigt", "frame": 0, "box": [0, 0, 308, 42], "items": [{"shape": "text", "x": 0, "y": 0, "width": 308, "height": 42, "text": "Anträge im Jahr", "font": "bezeichnung", "size": 28, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 34, "box": [0, 50, 354, 240], "items": [{"shape": "text", "x": 0, "y": 50, "width": 354, "height": 240, "text": "312", "font": "titel", "size": 240, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 64, "box": [0, 314, 641, 73], "items": [{"shape": "text", "x": 0, "y": 314, "width": 641, "height": 73, "text": "davon *84 Prozent* im Netz", "font": "text", "size": 52, "align": "links"}]}]}, "markerFrame": 88};
  const overlays = [later(term, 0, 'begriff', 115), later(quote, 135, 'zitat', 260), later(figure, 280, 'zahl')];

  it('lässt Begriff und Zahl ohne Blatt Zeile für Zeile steigen, zieht die Linie und öffnet das Blatt des Zitats', async () => {
    const file = path.join(temp, 'karten', 'karten.szene.json');
    await fs.mkdir(path.dirname(file), {recursive: true});
    await fs.writeFile(file, JSON.stringify({scene: 'karten', fps: 30, width: 1920, height: 1080, frames: Array.from({length: 400}, () => paper), sounds: [], overlays}), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [{id: '1', section: 'Karten', durationSec: 400 / 30, picture: '', animation: '', content: '', text: '', sceneFile: 'karten.szene.json'}],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([['karten.szene.json', {src: media.fileUrl(file), frames: 400}]]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const still = async (frame: number) => {
        const output = path.join(temp, `karten-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame});
        if (process.env.ERKLAERFILM_STILLS) {
          await fs.mkdir(process.env.ERKLAERFILM_STILLS, {recursive: true});
          await fs.copyFile(output, path.join(process.env.ERKLAERFILM_STILLS, `karten-${frame}.png`));
        }
        return output;
      };
      const dark = async (output: string, region: {x: number; y: number; width: number; height: number}) => (await readRegion(output, region)).filter(isDark).length;
      const green = async (output: string, region = {x: 0, y: 0, width: 1920, height: 860}) => (await readRegion(output, region)).filter(isSignal).length;
      const white = async (output: string, region: {x: number; y: number; width: number; height: number}) => (await readRegion(output, region)).filter(isSheet).length;
      const all = {x: 100, y: 240, width: 1300, height: 500};
      const [label, drawing, term0, gone, sheet, quoted, number0, number1] = [await still(20), await still(37), await still(110), await still(132), await still(152), await still(255), await still(302), await still(399)];
      // Begriffskarte ohne Blatt: Die Bezeichnung ist mit dem Schnitt gestiegen, der Begriff kommt erst ab Bild 34. Nirgends
      // liegt eine weiße Fläche, die Karte steht auf dem Papier.
      expect(await dark(label, {x: 120, y: 264, width: 160, height: 42})).toBeGreaterThan(500);
      expect(await dark(label, {x: 120, y: 320, width: 1200, height: 400})).toBe(0);
      expect(await white(label, all)).toBe(0);
      // Ab Bild 34 steigt der Begriff aus seiner Zeile, in derselben Bewegung wird die Linie darunter von links gezogen:
      // 3 px auf ganzen Bildpunkten (y 496 bis 498), nach drei Bildern erst der Anfang. Die Zeilen fehlen noch.
      expect(isDark(average(await readRegion(drawing, {x: 122, y: 496, width: 40, height: 3})))).toBe(true);
      expect(await dark(drawing, {x: 500, y: 490, width: 400, height: 14})).toBe(0);
      expect(await dark(drawing, {x: 120, y: 326, width: 760, height: 138})).toBeGreaterThan(3000);
      expect(await dark(drawing, {x: 120, y: 520, width: 900, height: 190})).toBe(0);
      // Alles steht: Begriff in Zilla Slab 128 px, Linie 720 px lang, beide Zeilen; der Marker am Begriff ist die eine
      // grüne Stelle.
      expect(isDark(average(await readRegion(term0, {x: 122, y: 496, width: 716, height: 3})))).toBe(true);
      expect(await dark(term0, {x: 120, y: 490, width: 720, height: 5})).toBe(0);
      expect(await dark(term0, {x: 120, y: 326, width: 760, height: 138})).toBeGreaterThan(20000);
      expect(await dark(term0, {x: 120, y: 531, width: 709, height: 73})).toBeGreaterThan(4000);
      expect(await dark(term0, {x: 120, y: 624, width: 366, height: 73})).toBeGreaterThan(2500);
      expect(await green(term0, {x: 120, y: 326, width: 760, height: 138})).toBeGreaterThan(15000);
      expect(await green(term0)).toBe(await green(term0, {x: 120, y: 326, width: 760, height: 138}));
      expect(await white(term0, all)).toBe(0);
      // Die Karte geht ab Bild 115, wie eine Einblendung geht; danach ist das Papier leer.
      expect(await dark(gone, all)).toBe(0);
      expect(await green(gone)).toBe(0);
      // Zitatkarte: Das Blatt (1156 x 403 an 120, 278) hat sich von oben geöffnet, mit Kante und hartem Schatten rechts und
      // unten; das Zitat steigt erst ab Bild 169.
      expect(await white(sheet, {x: 130, y: 290, width: 1130, height: 380})).toBe(1130 * 380);
      expect(isDark(average(await readRegion(sheet, {x: 130, y: 278, width: 1100, height: 3})))).toBe(true);
      expect(isDark(average(await readRegion(sheet, {x: 1277, y: 300, width: 10, height: 370})))).toBe(true);
      expect(isDark(average(await readRegion(sheet, {x: 140, y: 682, width: 1100, height: 10})))).toBe(true);
      expect(await dark(sheet, {x: 187, y: 337, width: 1020, height: 300})).toBe(0);
      // Beide Zeilen in Zilla Slab 80 px, die kurze Linie (240 px, y 565 bis 567) und die Herkunft stehen; der Marker liegt
      // an einem Wort der zweiten Zeile.
      expect(await dark(quoted, {x: 187, y: 337, width: 795, height: 92})).toBeGreaterThan(12000);
      expect(await dark(quoted, {x: 187, y: 437, width: 1014, height: 92})).toBeGreaterThan(15000);
      expect(isDark(average(await readRegion(quoted, {x: 189, y: 565, width: 236, height: 3})))).toBe(true);
      expect(await dark(quoted, {x: 430, y: 560, width: 300, height: 12})).toBe(0);
      expect(await dark(quoted, {x: 187, y: 588, width: 349, height: 42})).toBeGreaterThan(1200);
      expect(await green(quoted, {x: 187, y: 437, width: 1014, height: 92})).toBeGreaterThan(3000);
      expect(await green(quoted)).toBe(await green(quoted, {x: 187, y: 437, width: 1014, height: 92}));
      // Zahlkarte ohne Blatt: erst die Bezeichnung, die Zahl kommt ab Bild 314 mit ihrem Wert in Zilla Slab 240 px, die
      // Zeile darunter ab Bild 344 mit dem Marker.
      expect(await dark(number0, {x: 120, y: 286, width: 308, height: 42})).toBeGreaterThan(1200);
      expect(await dark(number0, {x: 120, y: 336, width: 400, height: 340})).toBe(0);
      expect(await dark(number1, {x: 120, y: 336, width: 354, height: 240})).toBeGreaterThan(18000);
      expect(await dark(number1, {x: 120, y: 600, width: 641, height: 73})).toBeGreaterThan(4000);
      expect(await green(number1, {x: 120, y: 600, width: 641, height: 73})).toBeGreaterThan(8000);
      expect(await green(number1)).toBe(await green(number1, {x: 120, y: 600, width: 641, height: 73}));
      expect(await white(number1, all)).toBe(0);
    } finally {
      await media.close();
    }
  });
});

describe('Erklaerfilm mit einem Blatt aus Formen', () => {
  const isSignal = (p: {r: number; g: number; b: number}) => p.g > 200 && p.r < 90 && p.b > 110 && p.b < 210;
  const isSheet = (p: {r: number; g: number; b: number}) => p.r > 245 && p.g > 245 && p.b > 245;
  const paper = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="#FFFEE5"/></svg>';
  // Wie build-kamera des CI sie rechnet (scripts/formen.py): Zeitstrahl ab Bild 14 an (120, 96), Blatt 980 x 205, Achse bei
  // y 100, Station 1 ab Bild 64, Station 2 mit offenem Ende ab Bild 113, geht ab Bild 205. Prüfliste ab Bild 128 an
  // (1240, 96), Blatt 331 x 321, Haken im ersten Feld ab Bild 163, das Feld wird ab Bild 187 grün.
  const overlays = [{"x": 120, "y": 96, "anchor": "oben-links", "id": "weg", "kind": "formen", "frame": 14, "shapes": {"name": "zeitstrahl", "width": 980, "height": 205, "sheets": [{"x": 0, "y": 0, "width": 980, "height": 205, "frame": 14}], "groups": [{"sheet": 0, "enter": "steht", "items": [{"shape": "linie", "points": [[40, 100], [100, 100]], "width": 3}, {"shape": "linie", "points": [[100, 88], [100, 150.5]], "width": 2}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "text", "x": 98, "y": 32, "width": 74.3, "height": 36, "text": "März", "font": "bezeichnung", "size": 24, "align": "links"}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "text", "x": 112, "y": 128, "width": 113.1, "height": 45, "text": "Antrag", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 64, "items": [{"shape": "linie", "points": [[100, 100], [420, 100]], "width": 3}, {"shape": "linie", "points": [[420, 88], [420, 150.5]], "width": 2}]}, {"sheet": 0, "enter": "steigt", "frame": 64, "box": [418, 32, 56.7, 36], "items": [{"shape": "text", "x": 418, "y": 32, "width": 56.7, "height": 36, "text": "Mai", "font": "bezeichnung", "size": 24, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 64, "box": [432, 128, 132.7, 45], "items": [{"shape": "text", "x": 432, "y": 128, "width": 132.7, "height": 45, "text": "Prüfung", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 113, "items": [{"shape": "linie", "points": [[420, 100], [740, 100]], "width": 3}, {"shape": "linie", "points": [[740, 88], [740, 150.5]], "width": 2}]}, {"sheet": 0, "enter": "steigt", "frame": 113, "box": [738, 32, 109.4, 36], "items": [{"shape": "text", "x": 738, "y": 32, "width": 109.4, "height": 36, "text": "Herbst", "font": "bezeichnung", "size": 24, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 113, "box": [752, 128, 69.8, 45], "items": [{"shape": "text", "x": 752, "y": 128, "width": 69.8, "height": 45, "text": "Bau", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 113, "items": [{"shape": "linie", "points": [[740, 100], [940, 100]], "width": 3, "dash": [10, 8]}]}]}, "leaveFrame": 205}, {"x": 1240, "y": 96, "anchor": "oben-links", "id": "liste", "kind": "formen", "frame": 128, "shapes": {"name": "pruefliste", "width": 331, "height": 321, "sheets": [{"x": 0, "y": 0, "width": 331, "height": 321, "frame": 128}], "groups": [{"sheet": 0, "enter": "steht", "items": [{"shape": "linie", "points": [[3, 159], [328, 159]], "width": 2}, {"shape": "linie", "points": [[3, 239], [328, 239]], "width": 2}, {"shape": "text", "x": 27, "y": 3, "width": 277, "height": 72, "text": "Geprüft", "font": "bezeichnung", "size": 24, "align": "links"}, {"shape": "linie", "points": [[3, 76.5], [328, 76.5]], "width": 3}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "feld", "x": 27, "y": 98, "width": 40, "height": 40, "edge": 3}, {"shape": "text", "x": 91, "y": 78, "width": 212.4, "height": 80, "text": "Fluss-Brücke", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "waechst", "frame": 187, "from": "links", "items": [{"shape": "feld", "x": 30, "y": 101, "width": 34, "height": 34, "edge": 0, "fill": "gruen"}]}, {"sheet": 0, "enter": "zieht", "frame": 163, "items": [{"shape": "linie", "points": [[36, 119], [44, 127], [58, 109]], "width": 3, "cap": true}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "feld", "x": 27, "y": 178, "width": 40, "height": 40, "edge": 3}, {"shape": "text", "x": 91, "y": 160, "width": 212.4, "height": 78, "text": "Steg", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "feld", "x": 27, "y": 258, "width": 40, "height": 40, "edge": 3}, {"shape": "text", "x": 91, "y": 240, "width": 212.4, "height": 78, "text": "Bahnbrücke", "font": "text", "size": 32, "align": "links"}]}]}, "markerFrame": 187}];

  it('öffnet das Blatt, zieht die Achse von Station zu Station, lässt Stichworte steigen und das eine Feld grün wachsen', async () => {
    const file = path.join(temp, 'formen', 'formen.szene.json');
    await fs.mkdir(path.dirname(file), {recursive: true});
    await fs.writeFile(file, JSON.stringify({scene: 'formen', fps: 30, width: 1920, height: 1080, frames: Array.from({length: 235}, () => paper), sounds: [], overlays}), 'utf8');
    const media = await startMediaServer(temp);
    try {
      const filmProps = buildExplainerProps(
        'Probe',
        [{id: '1', section: 'Formen', durationSec: 235 / 30, picture: '', animation: '', content: '', text: '', sceneFile: 'formen.szene.json'}],
        DEFAULT_EXPLAINER_DESIGN,
        30,
        new Map([['formen.szene.json', {src: media.fileUrl(file), frames: 235}]]),
      );
      const inputProps = filmProps as unknown as Record<string, unknown>;
      const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
      const still = async (frame: number) => {
        const output = path.join(temp, `formen-${frame}.png`);
        await renderStill({composition, serveUrl, output, inputProps, frame});
        if (process.env.ERKLAERFILM_STILLS) {
          await fs.mkdir(process.env.ERKLAERFILM_STILLS, {recursive: true});
          await fs.copyFile(output, path.join(process.env.ERKLAERFILM_STILLS, `formen-${frame}.png`));
        }
        return output;
      };
      const [opening, first, drawing, second, checked, stand, gone] = [await still(16), await still(60), await still(66), await still(112), await still(182), await still(203), await still(234)];
      const dark = async (output: string, region: {x: number; y: number; width: number; height: number}) => (await readRegion(output, region)).filter(isDark).length;
      const green = async (output: string, region = {x: 0, y: 0, width: 1920, height: 860}) => (await readRegion(output, region)).filter(isSignal).length;

      // Das Blatt öffnet sich von oben: nach zwei Bildern ist die Oberkante da, der untere Teil noch nicht.
      expect(isDark(average(await readRegion(opening, {x: 130, y: 96, width: 300, height: 3})))).toBe(true);
      expect((await readRegion(opening, {x: 130, y: 240, width: 900, height: 50})).filter((p) => isDark(p) || isSheet(p)).length).toBe(0);
      // Was keinen Schritt hat, steht mit dem Blatt: Achse bis zur ersten Station auf ganzen Bildpunkten (3 px ab y 195),
      // ihr Querstrich und ihr Stichwort. Die zweite Station fehlt noch.
      expect(isDark(average(await readRegion(first, {x: 165, y: 195, width: 50, height: 3})))).toBe(true);
      expect(await dark(first, {x: 165, y: 190, width: 50, height: 5})).toBe(0);
      expect(await dark(first, {x: 165, y: 198, width: 50, height: 5})).toBe(0);
      expect(await dark(first, {x: 232, y: 224, width: 113, height: 45})).toBeGreaterThan(100);
      expect(await dark(first, {x: 226, y: 190, width: 800, height: 12})).toBe(0);
      expect(await dark(first, {x: 538, y: 128, width: 60, height: 36})).toBe(0);
      // Ab ihrem Bild wird die Achse zur zweiten Station gezogen: erst der Anfang, dann die ganze Strecke; ihr Querstrich
      // wird in derselben Bewegung von oben gezogen.
      expect(isDark(average(await readRegion(drawing, {x: 222, y: 195, width: 4, height: 3})))).toBe(true);
      expect(await dark(drawing, {x: 500, y: 195, width: 36, height: 3})).toBe(0);
      expect(await dark(drawing, {x: 545, y: 190, width: 480, height: 12})).toBe(0);
      expect(isDark(average(await readRegion(second, {x: 230, y: 195, width: 300, height: 3})))).toBe(true);
      expect(isDark(average(await readRegion(second, {x: 539, y: 200, width: 2, height: 40})))).toBe(true);
      // Die Stichworte der zweiten Station sind aus ihrem Kasten gestiegen, die dritte fehlt bis zu ihrem Bild.
      expect(await dark(second, {x: 538, y: 128, width: 60, height: 36})).toBeGreaterThan(60);
      expect(await dark(second, {x: 552, y: 224, width: 133, height: 45})).toBeGreaterThan(100);
      expect(await dark(second, {x: 545, y: 190, width: 480, height: 12})).toBe(0);
      // Das offene Ende ist gestrichelt: 10 px Strich, 8 px Lücke auf 200 px.
      const open = await dark(stand, {x: 860, y: 195, width: 200, height: 3});
      expect(open).toBeGreaterThan(250);
      expect(open).toBeLessThan(420);

      // Prüfliste: Kopflinie 3 px, Haarlinien 2 px, harter Schatten rechts neben dem Blatt.
      expect(isDark(average(await readRegion(stand, {x: 1250, y: 171, width: 310, height: 3})))).toBe(true);
      expect(isDark(average(await readRegion(stand, {x: 1250, y: 254, width: 310, height: 2})))).toBe(true);
      expect(isDark(average(await readRegion(stand, {x: 1572, y: 120, width: 10, height: 280})))).toBe(true);
      // Das Kästchen hat seine Kante innen (3 px ab y 194), der Haken ist ab Bild 163 gezogen, grün ist noch nichts.
      expect(isDark(average(await readRegion(checked, {x: 1270, y: 194, width: 34, height: 3})))).toBe(true);
      expect(await dark(checked, {x: 1272, y: 199, width: 30, height: 30})).toBeGreaterThan(50);
      expect(isSheet(average(await readRegion(checked, {x: 1272, y: 279, width: 30, height: 30})))).toBe(true);
      expect(await green(checked)).toBe(0);
      // Ab Bild 187 wächst das Grün im Kästchen, unter dem Haken; es ist die eine grüne Stelle des Bildes.
      const box = {x: 1270, y: 197, width: 34, height: 34};
      expect(await green(stand, box)).toBeGreaterThan(600);
      expect(await green(stand)).toBe(await green(stand, box));
      expect(await dark(stand, {x: 1272, y: 199, width: 30, height: 30})).toBeGreaterThan(50);
      // Der Zeitstrahl geht ab Bild 205, wie er kam; die Prüfliste bleibt stehen.
      expect((await readRegion(gone, {x: 110, y: 90, width: 1010, height: 240})).filter((p) => isDark(p) || isSheet(p)).length).toBe(0);
      expect(await green(gone, box)).toBeGreaterThan(600);
    } finally {
      await media.close();
    }
  });
});

describe('Erklaerfilm mit Kapitelkarte', () => {
  it('öffnet die Schrittzahl von oben, lässt danach den Zwischentitel steigen und zeigt weder Untertitel noch Fortschritt', async () => {
    const cardProps = buildExplainerProps('Probe', [
      {id: '5', section: 'Drei Schritte', durationSec: 1, picture: '', animation: '', content: 'Drei Schritte', text: 'Erika Beispiel zählt.'},
      {id: '6', section: 'Planen', durationSec: 1, picture: '', animation: '', content: 'Ausschnitt', text: 'Der erste Schritt.', chapter: {number: '1', title: 'Planen'}},
    ]);
    const inputProps = cardProps as unknown as Record<string, unknown>;
    const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps});
    expect(composition.durationInFrames).toBe(60 + CHAPTER_CARD_FRAMES);
    const opening = path.join(temp, 'karte-oeffnet.png');
    const pause = path.join(temp, 'karte-pause.png');
    const standing = path.join(temp, 'karte-steht.png');
    await renderStill({composition, serveUrl, output: opening, inputProps, frame: 30 + 2});
    await renderStill({composition, serveUrl, output: pause, inputProps, frame: 30 + CHAPTER_TITLE_FRAME});
    await renderStill({composition, serveUrl, output: standing, inputProps, frame: 30 + CHAPTER_CARD_FRAMES - 1});

    // Die Schrittzahl steht links (x 120 bis 216) mittig in der freien Fläche über den Untertiteln (y 432 bis 528).
    // Nach zwei Bildern ist sie oben schon offen, unten noch nicht, und der Zwischentitel fehlt.
    expect(isDark(average(await readRegion(opening, {x: 124, y: 434, width: 14, height: 6})))).toBe(true);
    expect(isDark(average(await readRegion(opening, {x: 124, y: 520, width: 14, height: 6})))).toBe(false);
    expect((await readRegion(opening, {x: 256, y: 440, width: 400, height: 80})).filter(isDark).length).toBe(0);

    // In der Pause steht die Zahl ganz, der Zwischentitel steigt erst mit dem nächsten Bild.
    expect(isDark(average(await readRegion(pause, {x: 124, y: 434, width: 14, height: 90})))).toBe(true);
    expect((await readRegion(pause, {x: 256, y: 440, width: 400, height: 80})).filter(isDark).length).toBe(0);

    // Am Ende steht die ganze Zahl, rechts daneben der Zwischentitel in dunkler Schrift.
    expect(isDark(average(await readRegion(standing, {x: 124, y: 434, width: 14, height: 90})))).toBe(true);
    expect((await readRegion(standing, {x: 256, y: 440, width: 400, height: 80})).filter(isDark).length).toBeGreaterThan(500);
    // Keine Tafel, keine Linie des Fortschritts bei y 820, kein Untertitel in der Freizone.
    expect(isDark(average(await readRegion(standing, {x: 1809, y: 400, width: 2, height: 40})))).toBe(false);
    expect(isDark(average(await readRegion(standing, {x: 1500, y: 820, width: 60, height: 2})))).toBe(false);
    expect((await readRegion(standing, {x: 600, y: 930, width: 720, height: 50})).filter(isDark).length).toBe(0);
  });
});

describe('Erklaerfilm mit Rahmenkarten', () => {
  // Signal-Grün #00FF9C, die weiße Fläche eines Blattes (#FFFFFF) gegen den Papiergrund (#FFFEE5).
  const isSignal = (p: {r: number; g: number; b: number}) => p.g > 200 && p.r < 90 && p.b > 110 && p.b < 210;
  const isSheet = (p: {r: number; g: number; b: number}) => p.r > 245 && p.g > 245 && p.b > 245;
  const wordmark =
    'data:image/svg+xml;base64,' +
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="300" height="100" fill="#000"/><rect x="320" y="60" width="40" height="40" fill="#00FF9C"/></svg>').toString('base64');
  const card = (id: string, durationSec: number, frameCard: NonNullable<ExplainerProps['scenes'][number]['frameCard']>) =>
    ({id, section: 'Rahmen', durationSec, picture: '', animation: '', content: '', text: '', frameCard});
  const free = async (file: string) => {
    // Kein Untertitel in der Freizone, keine Linie des Fortschritts bei y 820.
    expect((await readRegion(file, {x: 120, y: 890, width: 1680, height: 160})).filter(isDark).length).toBe(0);
    expect((await readRegion(file, {x: 120, y: 819, width: 1680, height: 3})).filter(isDark).length).toBe(0);
  };

  it('baut den Titel Zeile für Zeile auf, setzt danach den Marker und zeigt weder Untertitel noch Fortschritt', async () => {
    // Bewegungen: Bezeichnung ab Bild 0, Titel ab 24, Marker ab 48 (je 15 Bilder, 9 Bilder Pause).
    const cardProps = buildExplainerProps('Probe', [card('T', 4, {kind: 'titel', lines: ['Brücken bauen · Teil 1 von 3', '*Planen*.']})]);
    const [early, title, end] = await stills(cardProps, [2, 41, 119]);
    const titleBand = {x: 120, y: 450, width: 900, height: 130};
    expect((await readRegion(early, titleBand)).filter(isDark).length).toBe(0);
    expect((await readRegion(title, titleBand)).filter(isDark).length).toBeGreaterThan(3000);
    expect((await readRegion(title, titleBand)).filter(isSignal).length).toBe(0);
    expect((await readRegion(end, titleBand)).filter(isSignal).length).toBeGreaterThan(5000);
    // Die Bezeichnung steht darüber in kleiner Schrift.
    expect((await readRegion(end, {x: 120, y: 380, width: 900, height: 40})).filter(isDark).length).toBeGreaterThan(300);
    await free(end);
  });

  it('öffnet das Blatt der Zusammenfassung von oben, so breit wie seine Punkte, mit hartem Schatten und drei Zahlquadraten', async () => {
    const cardProps = buildExplainerProps('Probe', [card('Z', 4, {kind: 'zusammenfassung', lines: ['Ufer vermessen', 'Pfeiler setzen', 'Geländer prüfen']})]);
    const [early, end] = await stills(cardProps, [2, 119]);
    // Drei Zeilen zu 80 px mit 40 px Abstand und 48 px Rand: Das Blatt reicht etwa von y 269 bis 691, mittig über den Untertiteln.
    // Am Anfang ist es oben offen und unten noch Papier.
    expect(isSheet(average(await readRegion(early, {x: 300, y: 280, width: 40, height: 10})))).toBe(true);
    expect(isSheet(average(await readRegion(early, {x: 300, y: 670, width: 40, height: 10})))).toBe(false);
    expect(isSheet(average(await readRegion(end, {x: 300, y: 670, width: 40, height: 10})))).toBe(true);
    // Harter Schatten unter dem Blatt, rechts davon Papier: Das Blatt ist nicht breiter als seine Punkte.
    expect(isDark(average(await readRegion(end, {x: 300, y: 694, width: 40, height: 6})))).toBe(true);
    expect(isSheet(average(await readRegion(end, {x: 1200, y: 480, width: 40, height: 10})))).toBe(false);
    // Drei Zahlquadrate zu 80 × 80 px, weiß auf Schwarz.
    expect((await readRegion(end, {x: 171, y: 310, width: 80, height: 340})).filter(isDark).length).toBeGreaterThan(15000);
    await free(end);
  });

  it('lässt bei einer gesprochenen Leitfrage jede Zeile auf ihrem Bild steigen, ohne Untertitel im Bild und ohne Fortschritt', async () => {
    // Zeile 1 steigt ab Bild 5, Zeile 2 ab Bild 56, der Marker an „trägt“ wächst ab Bild 80. Die Bilder der Szenendatei
    // werden nicht geholt: Die Adresse dient nur der Stimme.
    const words = [['Wo', 0.3, 0.5], ['steht', 0.5, 0.8], ['die', 0.8, 0.9], ['Brücke,', 0.9, 1.4], ['und', 2.0, 2.2], ['wer', 2.2, 2.4], ['trägt', 2.4, 2.8], ['sie?', 2.8, 3.0]] as const;
    const lines = ['Wo steht die Brücke,', 'und wer *trägt* sie?'];
    const films = new Map([
      [
        'szenen/l.szene.json',
        {
          src: 'http://127.0.0.1:1/unbenutzt.szene.json',
          frames: 150,
          words: words.map(([text, startSec, endSec]) => ({text, startSec, endSec})),
          card: {kind: 'leitfrage' as const, lines, lineFrames: [5, 56], markerFrame: 80},
        },
      ],
    ]);
    const spoken = {...card('L', 1, {kind: 'leitfrage', lines}), sceneFile: 'szenen/l.szene.json'};
    const cardProps = buildExplainerProps('Probe', [spoken], DEFAULT_EXPLAINER_DESIGN, 30, films);
    const [early, first, both, marked] = await stills(cardProps, [2, 30, 75, 110]);
    // Zwei Zeilen zu 96 px mittig über der Freizone: Zeile 1 etwa von y 373 bis 480, Zeile 2 bis 588.
    const line1 = {x: 120, y: 385, width: 1200, height: 85};
    const line2 = {x: 120, y: 492, width: 1200, height: 85};
    const caption = {x: 120, y: 890, width: 1680, height: 160};
    expect((await readRegion(early, line1)).filter(isDark).length).toBe(0);
    expect((await readRegion(early, caption)).filter(isDark).length).toBe(0);
    expect((await readRegion(first, line1)).filter(isDark).length).toBeGreaterThan(3000);
    expect((await readRegion(first, line2)).filter(isDark).length).toBe(0);
    // Die Untertitel entstehen wie in jeder Szene mit Stimme aus den Wortzeiten, stehen aber nicht im Bild.
    expect(cardProps.scenes[0].captions.length).toBeGreaterThan(0);
    expect((await readRegion(first, caption)).filter(isDark).length).toBe(0);
    expect((await readRegion(both, line2)).filter(isDark).length).toBeGreaterThan(3000);
    expect((await readRegion(both, line2)).filter(isSignal).length).toBe(0);
    expect((await readRegion(marked, line2)).filter(isSignal).length).toBeGreaterThan(2000);
    // Keine Linie des Fortschritts bei y 820.
    expect((await readRegion(marked, {x: 120, y: 819, width: 1680, height: 3})).filter(isDark).length).toBe(0);
  });

  it('zeigt im Abspann die Wortmarke aus der Datei, darunter den Claim, und das Grün trägt die Wortmarke', async () => {
    const cardProps = buildExplainerProps('Probe', [card('A', 4, {kind: 'abspann', lines: ['beispiel.de', 'Weiter mit Teil 2 · Bauen'], image: 'w.svg'})], DEFAULT_EXPLAINER_DESIGN, 30, new Map(), new Map([['w.svg', wordmark]]));
    const [early, end] = await stills(cardProps, [2, 119]);
    expect((await readRegion(early, {x: 0, y: 0, width: 1920, height: 860})).filter(isSignal).length).toBe(0);
    const green = (await readRegion(end, {x: 0, y: 0, width: 1920, height: 860})).filter(isSignal).length;
    // Das grüne Quadrat der Test-Wortmarke: 40 von 400 Einheiten bei 560 px Breite, also 56 × 56 px.
    expect(green).toBeGreaterThan(2500);
    expect(green).toBeLessThan(3600);
    expect((await readRegion(end, {x: 640, y: 470, width: 640, height: 90})).filter(isDark).length).toBeGreaterThan(1500);
    await free(end);
  });

  it('zeichnet Karten in den Farben, mit Schatten und Rundung der Gestaltung und lässt einen leeren Claim weg', async () => {
    const design = {
      ...DEFAULT_EXPLAINER_DESIGN,
      colors: {background: '#EEF3FB', sheet: '#FFFFFF', ink: '#14213D', marker: '#FFB703', muted: '#14213DB8'},
      card: {shadow: 0, radius: 20},
      claim: '',
    };
    const near = (r: number, g: number, b: number) => (p: {r: number; g: number; b: number}) => Math.abs(p.r - r) < 12 && Math.abs(p.g - g) < 12 && Math.abs(p.b - b) < 12;
    const whole = {x: 0, y: 0, width: 1920, height: 860};
    const summary = card('G', 8, {kind: 'zusammenfassung', lines: ['Erste *Zeile*', 'Zweite Zeile']});
    const [sheet] = await stills(buildExplainerProps('Probe', [summary], design, 30), [239]);
    const pixels = await readRegion(sheet, whole);
    expect(pixels.filter(near(0xff, 0xb7, 0x03)).length).toBeGreaterThan(2000);
    expect(pixels.filter(isSignal).length).toBe(0);
    expect(pixels.filter((p) => p.r < 12 && p.g < 12 && p.b < 12).length).toBe(0);
    // Die Hausgestaltung hat 12 px Schatten: deutlich mehr Tinte als dieselbe Karte ohne Schatten.
    const [house] = await stills(buildExplainerProps('Probe', [{...summary, id: 'H'}], DEFAULT_EXPLAINER_DESIGN, 30), [239]);
    expect((await readRegion(house, whole)).filter(isDark).length - pixels.filter(near(0x14, 0x21, 0x3d)).length).toBeGreaterThan(8000);
    const closing = card('I', 4, {kind: 'abspann', lines: ['beispiel.de'], image: 'w.svg'});
    const [end] = await stills(buildExplainerProps('Probe', [closing], design, 30, new Map(), new Map([['w.svg', wordmark]])), [119]);
    expect((await readRegion(end, {x: 640, y: 520, width: 640, height: 120})).filter(near(0x14, 0x21, 0x3d)).length).toBeLessThan(1500);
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

  it('mischt eine Hintergrundmusik über den ganzen Film und nennt sie im Bericht', async () => {
    const dir = path.join(temp, 'musik');
    await fs.mkdir(dir, {recursive: true});
    const sceneList = path.join(dir, 'pegel_szenenliste.tsv');
    await fs.writeFile(sceneList, 'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\n1\tUfer\t2\t\t\t\n', 'utf8');
    const config = await loadStudioConfig(root);
    const {timeline} = await writeExplainerTimeline({root, config, sceneList});
    // Ein Ton nur in der zweiten Sekunde: So ist zu sehen, dass die Musik an ihrer Stelle liegt.
    const music = path.join(dir, 'musik.wav');
    await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=48000', '-af', 'adelay=1000:all=1', '-ac', '2', music]);
    await fs.writeFile(`${music}.json`, JSON.stringify({fingerprint: timeline.fingerprint, voiceLufs: timeline.targetLufs}), 'utf8');
    const result = await renderExplainer({root, config, sceneList, draft: true, music});
    expect(result.music).toBe(true);
    const samples = await readMonoSamples(result.output);
    expect(toneLevel(samples, 0.2, 0.8, 440)).toBeLessThan(0.001);
    expect(toneLevel(samples, 1.2, 1.8, 440)).toBeGreaterThan(1000);
    const report = JSON.parse(await fs.readFile(result.report, 'utf8')) as ExplainerReport;
    expect(report.music).toEqual({file: music, gainDb: 0, ...(await fingerprintFile(music))});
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

  it('legt den Klang einer Kapitelkarte auf ihr erstes Bild und nennt ihn im Bericht', async () => {
    const chapterList = path.join(temp, 'serie', 'kapitel_szenenliste.tsv');
    await fs.writeFile(
      chapterList,
      'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tkapitel\tkapitel_klang\n5\tSchritte\t1\tTafel\t\tDrei Schritte\t\t\n6\tPlanen\t1\tTafel\t\tAusschnitt\t1 · Planen\t../bibliothek/ton 1000.wav\n',
      'utf8',
    );
    const result = await renderExplainer({root, config: await loadStudioConfig(root), sceneList: chapterList, draft: true});
    expect([result.scenes, result.chapterCards, result.sounds]).toEqual([2, 1, 1]);
    expect(result.durationSec).toBeCloseTo((60 + CHAPTER_CARD_FRAMES) / 30, 5);

    // Die Karte beginnt nach der ersten Tafel (1 s), der Klang mit ihr.
    const samples = await readMonoSamples(result.output);
    const tone = toneLevel(samples, 1.1, 1.5, 1000);
    expect(toneLevel(samples, 0.4, 0.9, 1000)).toBeLessThan(tone / 100);
    const report = JSON.parse(await fs.readFile(result.report, 'utf8')) as ExplainerReport;
    const source = path.join(library, 'ton 1000.wav');
    expect(report.sounds).toHaveLength(1);
    expect(report.sounds[0]).toMatchObject({sceneId: 'K1', id: 'ton 1000', file: source, startSec: 1, levelDb: CHAPTER_SOUND_LEVEL_DB, sha256: (await fingerprintFile(source)).sha256});
    expect(await fs.readdir(library)).toEqual(['ton 1000.wav']);

    await fs.writeFile(chapterList, (await fs.readFile(chapterList, 'utf8')).replace('ton 1000.wav', 'fehlt.mp3'), 'utf8');
    await expect(renderExplainer({root, config: await loadStudioConfig(root), sceneList: chapterList, draft: true})).rejects.toThrow(
      /Szene K1: Den Klang fehlt gibt es nicht .* Spalte kapitel_klang/,
    );
  });

  it('rendert Rahmenkarten mit Signet und Wortmarke, liest beide nur und nennt die Wortmarke im Bericht', async () => {
    const marke = path.join(temp, 'marke');
    await fs.mkdir(marke, {recursive: true});
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="300" height="100" fill="#000"/><rect x="320" y="60" width="40" height="40" fill="#00FF9C"/></svg>';
    await fs.writeFile(path.join(marke, 'wort marke.svg'), svg, 'utf8');
    const frameList = path.join(temp, 'serie', 'rahmen_szenenliste.tsv');
    await fs.writeFile(
      frameList,
      'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tkarte\tkarte_klang\tkarte_bild\n' +
        'T\tTitel\t4\t\t\tBrücken bauen · Teil 1 von 3 | *Planen*.\ttitel\t../bibliothek/ton 1000.wav\t\n' +
        '1\tUfer\t1\tTafel\t\tAm Ufer\t\t\t\n' +
        'A\tAbspann\t4\t\t\tbeispiel.de\tabspann\t\t../marke/wort marke.svg\n',
      'utf8',
    );
    const result = await renderExplainer({root, config: await loadStudioConfig(root), sceneList: frameList, draft: true});
    expect([result.scenes, result.frameCards, result.sounds, result.durationSec]).toEqual([3, 2, 1, 9]);
    const samples = await readMonoSamples(result.output);
    expect(samples.length / 48000).toBeCloseTo(9, 1);
    expect(toneLevel(samples, 0.05, 0.5, 1000)).toBeGreaterThan(100 * toneLevel(samples, 1, 3.9, 1000));
    const report = JSON.parse(await fs.readFile(result.report, 'utf8')) as ExplainerReport;
    const file = path.join(marke, 'wort marke.svg');
    const {sizeBytes, sha256} = await fingerprintFile(file);
    expect(report.images).toEqual([{sceneId: 'A', file, sizeBytes, sha256}]);
    expect(report.sounds[0]).toMatchObject({sceneId: 'T', id: 'ton 1000', levelDb: -8, startSec: 0});
    expect(await fs.readFile(file, 'utf8')).toBe(svg);
    expect(await fs.readdir(marke)).toEqual(['wort marke.svg']);

    await fs.writeFile(frameList, (await fs.readFile(frameList, 'utf8')).replace('wort marke.svg', 'fehlt.svg'), 'utf8');
    await expect(renderExplainer({root, config: await loadStudioConfig(root), sceneList: frameList, draft: true})).rejects.toThrow(
      /Szene A: Die Wortmarke gibt es nicht unter .*fehlt\.svg.*Spalte karte_bild/,
    );
  });

  it('spielt Intro und Outro bildgenau mit ihrem Ton und liest sie nur', async () => {
    const filme = path.join(temp, 'filme');
    await fs.mkdir(filme, {recursive: true});
    const film = async (name: string, size: string, tone: number) => {
      const file = path.join(filme, name);
      // Grün, ab dem 11. Bild Schwarz: So zeigt sich, ob jedes Bild an seiner Stelle steht.
      await run((await loadStudioConfig(root)).tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=0x00FF9C:s=${size}:r=30:d=1,drawbox=color=black:t=fill:enable='gte(n,10)'`, '-f', 'lavfi', '-i', `sine=frequency=${tone}:sample_rate=48000:duration=1`, '-frames:v', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);
      return file;
    };
    const intro = await film('intro film.mp4', '1920x1080', 1000);
    await film('outro.mp4', '1920x1080', 440);
    await film('klein.mp4', '960x540', 440);
    const clipList = path.join(temp, 'serie', 'einspieler_szenenliste.tsv');
    const rows = (name: string) =>
      'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tkarte\tkarte_film\n' +
      `I\tIntro\t9\t\t\t\tintro\t../filme/${name}\n1\tUfer\t1\tTafel\t\tAm Ufer\t\t\nO\tOutro\t9\t\t\t\toutro\t../filme/outro.mp4\n`;
    await fs.writeFile(clipList, rows('intro film.mp4'), 'utf8');
    const before = (await fingerprintFile(intro)).sha256;
    const config = await loadStudioConfig(root);
    const result = await renderExplainer({root, config, sceneList: clipList, draft: true});
    expect([result.scenes, result.clips, result.sounds, result.durationSec]).toEqual([3, 2, 2, 3]);
    const shade = async (frame: number) => {
      const png = path.join(temp, `einspieler-${frame}.png`);
      await run(config.tools.ffmpeg, ['-v', 'error', '-y', '-i', result.output, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', png]);
      return average(await readRegion(png, {x: 400, y: 200, width: 40, height: 40}));
    };
    for (const start of [0, 60]) {
      expect((await shade(start + 9)).g).toBeGreaterThan(200);
      expect((await shade(start + 10)).g).toBeLessThan(40);
    }
    const samples = await readMonoSamples(result.output);
    expect(toneLevel(samples, 0.1, 0.9, 1000)).toBeGreaterThan(50 * toneLevel(samples, 2.1, 2.9, 1000));
    expect(toneLevel(samples, 2.1, 2.9, 440)).toBeGreaterThan(50 * toneLevel(samples, 1.1, 1.9, 440));
    const report = JSON.parse(await fs.readFile(result.report, 'utf8')) as ExplainerReport;
    expect(report.clips.map(({sceneId, startFrame, frames}) => [sceneId, startFrame, frames])).toEqual([['I', 0, 30], ['O', 60, 30]]);
    expect((await fingerprintFile(intro)).sha256).toBe(before);

    await fs.writeFile(clipList, rows('klein.mp4'), 'utf8');
    await expect(renderExplainer({root, config, sceneList: clipList, draft: true})).rejects.toThrow(/Szene I: Der Film \.\.\/filme\/klein\.mp4 passt nicht zum Format/);
    await fs.writeFile(clipList, rows('fehlt.mp4'), 'utf8');
    await expect(renderExplainer({root, config, sceneList: clipList, draft: true})).rejects.toThrow(/Szene I: Den Film gibt es nicht .* Spalte karte_film/);
  });

  it('bricht vor dem Rendern ab, wenn ein Klang fehlt, und schreibt kein Video', async () => {
    await fs.writeFile(path.join(temp, 'serie', 'szenen', 'bruecke.szene.json'), sceneFileJson(30, [{frame: 0, id: 'fehlt', file: '../../bibliothek/fehlt.mp3', levelDb: -8}]), 'utf8');
    const before = await fs.readdir(path.join(root, 'output', 'probe')).catch(() => []);
    await expect(renderExplainer({root, config: await loadStudioConfig(root), sceneList: list, draft: true})).rejects.toThrow(/Szene 2: Den Klang fehlt gibt es nicht/);
    expect(await fs.readdir(path.join(root, 'output', 'probe')).catch(() => [])).toEqual(before);
  });
});

describe('renderExplainer mit Stimme', () => {
  let root: string;
  let folder: string;
  let recording: string;
  let list: string;

  /** Szenendatei mit Stimme: zwei Stücke, die Pause dazwischen auf 1,2 s gedehnt, ein Klang darin. */
  function voicedSceneFile(file: string): string {
    const scene = JSON.parse(sceneFileJson(120, [{frame: 50, id: 'klang', file: '../klang/ton 1000.wav', levelDb: -12}])) as Record<string, unknown>;
    return JSON.stringify({
      ...scene,
      library: {commit: 'c'.repeat(40), changed: false},
      voice: [
        {file, fromSec: 0, toSec: 1.65, frame: 0},
        {file, fromSec: 1.65, toSec: 3, frame: 75},
      ],
      words: [
        {text: 'Erika', startSec: 0.3, endSec: 0.8},
        {text: 'zeigt.', startSec: 0.8, endSec: 1.3},
        {text: 'Die', startSec: 2.85, endSec: 3.25},
        {text: 'Brücke.', startSec: 3.25, endSec: 3.65},
      ],
    });
  }

  beforeAll(async () => {
    root = path.join(temp, 'wurzel-stimme');
    await fs.mkdir(path.join(root, 'config'), {recursive: true});
    await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});
    await fs.writeFile(path.join(root, 'config', 'studio.json'), JSON.stringify(testConfig), 'utf8');
    folder = path.join(temp, 'serie-stimme');
    await fs.mkdir(path.join(folder, 'szenen'), {recursive: true});
    await fs.mkdir(path.join(folder, 'vertonung'), {recursive: true});
    await fs.mkdir(path.join(folder, 'klang'), {recursive: true});
    // Die Aufnahme ist mono wie die Vertonung der Serien: zwei „Sätze“ als 440-Hz-Ton, dazwischen 0,7 s Stille.
    recording = path.join(folder, 'vertonung', 'clip-01_s01.wav');
    await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*440*t)*(between(t\\,0.3\\,1.3)+between(t\\,2.0\\,2.8)):s=48000:d=3', '-ac', '1', recording]);
    await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=0.4:sample_rate=48000', '-ac', '1', path.join(folder, 'klang', 'ton 1000.wav')]);
    list = path.join(folder, 'probe_szenenliste.tsv');
    await fs.writeFile(list, 'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tszenendatei\n1\tBrücke\t4\t\t\t\tszenen/bruecke.szene.json\n', 'utf8');
  });

  it('legt die Stücke der Aufnahme auf ihre Bilder, nimmt die Untertitel aus den Wortzeiten und stellt die Lautheit ein', async () => {
    await fs.writeFile(path.join(folder, 'szenen', 'bruecke.szene.json'), voicedSceneFile('../vertonung/clip-01_s01.wav'), 'utf8');
    const before = await fingerprintFile(recording);
    const result = await renderExplainer({root, config: await loadStudioConfig(root), sceneList: list});
    expect([result.voicePieces, result.sounds, result.loudnessAdjusted, result.durationSec]).toEqual([2, 1, true, 4]);

    const samples = await readMonoSamples(result.output);
    const sentence = toneLevel(samples, 0.4, 1.2, 440);
    // Der zweite Satz beginnt erst bei 2,85 s statt bei 2,0 s: Die Pause ist gedehnt, dort bleibt es still.
    expect(toneLevel(samples, 2.15, 2.75, 440)).toBeLessThan(sentence / 100);
    expect(toneLevel(samples, 2.95, 3.55, 440)).toBeGreaterThan(sentence * 0.9);
    // Der Klang liegt in der Pause.
    const klang = toneLevel(samples, 1.75, 2.0, 1000);
    expect(klang).toBeGreaterThan(sentence / 10);

    const report = JSON.parse(await fs.readFile(result.report, 'utf8')) as ExplainerReport;
    expect(report.voice.map((piece) => [piece.startSec, piece.fromSec, piece.toSec])).toEqual([[0, 0, 1.65], [2.5, 1.65, 3]]);
    expect(report.voice[0]).toMatchObject({sceneId: '1', file: recording, sha256: before.sha256, sizeBytes: before.sizeBytes});
    // Gemessen wird, wie gemischt wird: Die Mono-Aufnahme liegt auf beiden Kanälen und ist dort 3 dB lauter.
    const mono = parseLoudnormReport((await run('ffmpeg', buildMeasureArgs(recording, testConfig.export.loudness))).stderr)!;
    expect(report.voice[0].fileLufs - mono.inputI).toBeCloseTo(3.01, 1);
    expect(report.voice[0].gainDb).toBeCloseTo(-14 - report.voice[0].fileLufs, 2);
    // Klang und Stimme behalten in der fertigen Datei das Verhältnis aus dem Bericht.
    const klangSource = toneLevel(await readMonoSamples(path.join(folder, 'klang', 'ton 1000.wav')), 0.1, 0.3, 1000);
    const voiceSource = toneLevel(await readMonoSamples(recording), 0.4, 1.2, 440);
    const expected = dB(klangSource / voiceSource) + report.sounds[0].gainDb - report.voice[0].gainDb;
    expect(Math.abs(dB(klang / sentence) - expected)).toBeLessThan(0.5);

    // Neben dem Film liegen Stimme und Klänge getrennt, gleich lang wie er. Eine Datei für Musik gibt es ohne Musik nicht.
    expect(result.stems.map((file) => path.basename(file))).toEqual(['stimme', 'klaenge'].map((name) => path.basename(result.output).replace(/mp4$/, `${name}.flac`)));
    expect(report.stems?.files.map(({file, sha256}) => [file, sha256])).toEqual(await Promise.all(result.stems.map(async (file) => [file, (await fingerprintFile(file)).sha256])));
    const [voiceStem, soundStem] = await Promise.all(result.stems.map(readMonoSamples));
    expect(voiceStem.length).toBe(soundStem.length);
    expect(voiceStem.length / samples.length).toBeCloseTo(1, 1);
    const voiceLevel = toneLevel(voiceStem, 0.4, 1.2, 440);
    const soundLevel = toneLevel(soundStem, 1.75, 2.0, 1000);
    expect(toneLevel(soundStem, 0.4, 1.2, 440)).toBeLessThan(voiceLevel / 1000);
    expect(toneLevel(voiceStem, 1.75, 2.0, 1000)).toBeLessThan(soundLevel / 100);
    expect(Math.abs(dB(soundLevel / voiceLevel) - dB(klang / sentence))).toBeLessThan(0.5);
    // Der Stand: gelesene Quellen mit Prüfsumme, die Bibliothek der Szene und die Programme.
    expect(report.provenance.sources.map(({file}) => path.basename(file))).toEqual(expect.arrayContaining([path.basename(list), 'bruecke.szene.json']));
    for (const source of report.provenance.sources) expect(source.sha256).toBe((await fingerprintFile(source.file)).sha256);
    expect(report.provenance.libraries).toEqual([{file: path.join(folder, 'szenen', 'bruecke.szene.json'), library: {commit: 'c'.repeat(40), changed: false}}]);
    expect(report.provenance.remotionVersion).toMatch(/^4\./);
    expect(report.provenance.ffmpegVersion).not.toBeNull();

    expect(report.loudness).toMatchObject({targetLufs: -14, adjusted: true});
    expect(report.loudness?.applied?.normalization).toBe('linear');
    expect(Math.abs((report.loudness?.measuredLufs ?? 0) + 14)).toBeLessThan(0.5);
    expect(report.loudness?.measuredTruePeakDb ?? 0).toBeLessThanOrEqual(-0.9);

    const saved = JSON.parse(await fs.readFile(result.props, 'utf8')) as ExplainerProps;
    expect(saved.scenes[0].captions.map((caption) => [caption.text, caption.from])).toEqual([['Erika zeigt.', 9], ['Die Brücke.', 86]]);
    // Die Aufnahme bleibt, wie sie war: nur gelesen, nichts kopiert.
    expect((await fingerprintFile(recording)).sha256).toBe(before.sha256);
    expect(await fs.readdir(path.join(folder, 'vertonung'))).toEqual(['clip-01_s01.wav']);
  });

  it('spricht eine Leitfrage aus der Szenenliste mit Stimme und Takt aus ihrer Szenendatei', async () => {
    // Szene ohne Bühne: 135 Bilder leeres Papier, die Aufnahme als ein Stück, Zeile 1 steigt ab Bild 5, Zeile 2 ab Bild 56.
    const paper = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="#FFFEE5"/></svg>';
    const cardFile = {
      scene: 'leitfrage',
      fps: 30,
      width: 1920,
      height: 1080,
      frames: Array.from({length: 135}, () => paper),
      sounds: [],
      voice: [{file: '../vertonung/clip-01_s01.wav', fromSec: 0, toSec: 3, frame: 0}],
      words: [
        {text: 'Wo', startSec: 0.3, endSec: 0.6},
        {text: 'steht', startSec: 0.6, endSec: 1.3},
        {text: 'die', startSec: 2.0, endSec: 2.3},
        {text: 'Brücke?', startSec: 2.3, endSec: 2.8},
      ],
      card: {kind: 'leitfrage', lines: ['Wo steht', 'die *Brücke*?'], lineFrames: [5, 56], markerFrame: 80},
    };
    await fs.writeFile(path.join(folder, 'szenen', 'leitfrage.szene.json'), JSON.stringify(cardFile), 'utf8');
    const cardList = path.join(folder, 'leitfrage_szenenliste.tsv');
    await fs.writeFile(cardList, 'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tszenendatei\tkarte\nL\tLeitfrage\t1\t\t\tWo steht | die *Brücke*?\tszenen/leitfrage.szene.json\tleitfrage\n', 'utf8');
    const result = await renderExplainer({root, config: await loadStudioConfig(root), sceneList: cardList, draft: true});
    expect([result.frameCards, result.drawnScenes, result.voicePieces, result.durationSec]).toEqual([1, 0, 1, 4.5]);
    const saved = JSON.parse(await fs.readFile(result.props, 'utf8')) as ExplainerProps;
    expect(saved.scenes[0].cardFrames).toEqual([5, 56, 80]);
    expect(saved.scenes[0].captions.map((caption) => caption.text)).toEqual(['Wo steht die Brücke?']);
    // Die Stimme liegt auf der Karte: Der erste „Satz“ der Aufnahme ist zu hören.
    const samples = await readMonoSamples(result.output);
    expect(toneLevel(samples, 0.4, 1.2, 440)).toBeGreaterThan(toneLevel(samples, 1.5, 1.9, 440) * 10);
  });

  it('bricht vor dem Rendern ab, wenn eine Aufnahme fehlt', async () => {
    await fs.writeFile(path.join(folder, 'szenen', 'bruecke.szene.json'), voicedSceneFile('../vertonung/fehlt.wav'), 'utf8');
    const before = await fs.readdir(path.join(root, 'output', 'probe')).catch(() => []);
    await expect(renderExplainer({root, config: await loadStudioConfig(root), sceneList: list, draft: true})).rejects.toThrow(/Szene 1: Die Aufnahme \.\.\/vertonung\/fehlt\.wav gibt es nicht/);
    expect(await fs.readdir(path.join(root, 'output', 'probe')).catch(() => [])).toEqual(before);
  });
});
