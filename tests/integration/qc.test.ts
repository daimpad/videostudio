import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {probeFile} from '../../src/services/ffmpeg/probe';
import {fingerprintFile, writeJsonAtomic} from '../../src/services/files';
import {projectPaths} from '../../src/services/paths';
import {planOverlayProbes} from '../../src/services/qc/overlays';
import {runQc} from '../../src/services/qc/runQc';
import {versionedName} from '../../src/services/render/outputNames';
import type {StudioConfig} from '../../src/shared/config';
import {designSchema} from '../../src/shared/design';
import type {ExportReport} from '../../src/shared/exportReport';
import {OUTPUT_FORMAT} from '../../src/shared/format';
import {QC_CHECK_IDS, qcReportSchema, type QcCheck, type QcCheckId, type QcReport} from '../../src/shared/qc';
import type {TalkingHeadProps} from '../../src/shared/renderProps';
import {testConfig} from '../testConfig';

// Der Prüflauf an echten Dateien, aber ohne Remotion: Die "Exporte" entstehen hier mit FFmpeg aus der Arbeitskopie.
// So lässt sich gezielt ein Video bauen, dem etwas fehlt, und prüfen, ob der Bericht genau das meldet.
const SLUG = 'pruefling';
const SECONDS = 3;
const FRAMES = SECONDS * OUTPUT_FORMAT.fps;
const BAUCHBINDE = {id: 'name', title: 'Testname', subtitle: 'Testrolle', startSec: 1, durationSec: 1.5};

let workDir: string;
let root: string;
let design: TalkingHeadProps['design'];

function props(change: Partial<TalkingHeadProps> = {}): TalkingHeadProps {
  return {
    videoSrc: `projects/${SLUG}/media/working.mp4`,
    source: {width: OUTPUT_FORMAT.width, height: OUTPUT_FORMAT.height},
    durationInFrames: FRAMES,
    segments: [{fromFrame: 0, sourceFromFrame: 0, durationInFrames: FRAMES}],
    review: null,
    design,
    framing: {scale: 1, focusX: 0.5, focusY: 0.5, zooms: []},
    captionPages: [],
    lowerThirds: [],
    textOverlays: [],
    logoFile: null,
    ...change,
  };
}

const COLOR_TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];

/** Arbeitskopie: ein ruhig wandernder Farbverlauf mit Sinuston. Nichts daran ist schwarz oder eingefroren. */
async function makeWorking(file: string) {
  await fs.mkdir(path.dirname(file), {recursive: true});
  await run('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `gradients=s=1080x1920:r=30:d=${SECONDS}:c0=0x1e3c72:c1=0x2a9d8f:nb_colors=2:seed=7:speed=0.05`,
    '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${SECONDS}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '30', ...COLOR_TAGS,
    '-c:a', 'aac', '-ac', '2', '-t', String(SECONDS),
    file,
  ]);
}

interface ExportRecipe {
  /** Weißes Feld an der Stelle und zur Zeit der Bauchbinde. */
  bauchbinde?: boolean;
  /** Schwarzbild von Sekunde 1 bis 2,2. */
  black?: boolean;
  /** Verstärkung des Tons in dB. */
  gainDb?: number;
}

/** Legt einen Export mit Video, Angaben und Exportbericht so ab, wie renderProject es tut. */
async function makeExport(version: number, recipe: ExportRecipe, exportProps: TalkingHeadProps, loudness: ExportReport['loudness'] = null) {
  const paths = projectPaths(root, SLUG);
  const output = path.join(paths.outputDir, versionedName(SLUG, version, 'mp4'));
  await fs.mkdir(paths.outputDir, {recursive: true});
  const filters: string[] = [];
  if (recipe.bauchbinde) {
    const [probe] = planOverlayProbes(props({lowerThirds: [BAUCHBINDE]}), OUTPUT_FORMAT.fps, OUTPUT_FORMAT, {maxCaptionPages: 0});
    const {x, y, width, height} = probe.rect;
    const until = BAUCHBINDE.startSec + BAUCHBINDE.durationSec - 1 / OUTPUT_FORMAT.fps;
    filters.push(`drawbox=x=${Math.floor(x)}:y=${Math.floor(y)}:w=${Math.ceil(width)}:h=${Math.ceil(height)}:color=white:t=fill:enable='between(t,${BAUCHBINDE.startSec},${until.toFixed(3)})'`);
  }
  if (recipe.black) filters.push("drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='between(t,1,2.2)'");
  await run('ffmpeg', [
    '-y', '-v', 'error', '-i', paths.workingVideo,
    ...(filters.length > 0 ? ['-vf', filters.join(',')] : []),
    ...(recipe.gainDb === undefined ? [] : ['-af', `volume=${recipe.gainDb}dB`]),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-g', '30', ...COLOR_TAGS,
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart',
    output,
  ]);
  const propsFile = path.join(paths.analysisDir, versionedName(SLUG, version, 'props.json'));
  await writeJsonAtomic(propsFile, exportProps);
  const report: ExportReport = {
    version: 1,
    project: SLUG,
    kind: 'final',
    exportVersion: version,
    createdAt: new Date().toISOString(),
    output,
    subtitles: null,
    propsFile,
    settings: {width: 1080, height: 1920, fps: 30, durationInFrames: FRAMES, crf: 18, preset: 'veryfast', jpegQuality: 90, scale: 1, audioBitrateKbps: 192, concurrency: null},
    timing: {prepareMs: 10, bundleMs: 10, renderMs: 1000, audioMs: 100, totalMs: 1200, renderFps: 90},
    loudness,
    cuts: {mode: 'ohne', approvedAt: null, applied: [], sourceDurationInFrames: FRAMES, removedSec: 0, cutPointsSec: [], fadeMs: null},
    verification: {ok: true, problems: []},
    outputInfo: (await probeFile(output)).info,
    warnings: [],
    remotionVersion: 'test',
  };
  await writeJsonAtomic(path.join(paths.analysisDir, versionedName(SLUG, version, 'export.json')), report);
  return output;
}

const checkOf = (report: QcReport, id: QcCheckId): QcCheck => report.checks.find((check) => check.id === id)!;

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio prüfung ü-'));
  root = path.join(workDir, 'studio');
  design = designSchema.parse(JSON.parse(await fs.readFile(path.resolve(__dirname, '..', '..', 'config', 'design.json'), 'utf8')));
  await makeWorking(projectPaths(root, SLUG).workingVideo);
  const withBauchbinde = props({lowerThirds: [BAUCHBINDE]});
  // 1: alles in Ordnung. 2: Die Bauchbinde fehlt im Bild. 3: ein schwarzer Abschnitt. 4: zu laute Spitzen.
  await makeExport(1, {bauchbinde: true}, withBauchbinde);
  await makeExport(2, {}, withBauchbinde);
  await makeExport(3, {black: true}, props());
  await makeExport(4, {gainDb: 20.4}, props(), {
    targetLufs: -14,
    inputLufs: -21.8,
    inputTruePeakDb: -20.8,
    outputLufs: -14,
    outputTruePeakDb: -1,
    normalization: 'linear',
    truePeakLimitDb: -1,
  });
}, 120_000);

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('runQc', () => {
  it('prüft einen fehlerfreien Export und legt den Bericht neben den Exportbericht', async () => {
    const paths = projectPaths(root, SLUG);
    const output = path.join(paths.outputDir, versionedName(SLUG, 1, 'mp4'));
    const before = [await fingerprintFile(output), await fingerprintFile(paths.workingVideo)];
    const progress: number[] = [];

    const {report, reportFile} = await runQc(root, testConfig, SLUG, {exportVersion: 1, onProgress: (percent) => progress.push(percent)});

    expect(report.checks.map((check) => check.id)).toEqual([...QC_CHECK_IDS]);
    expect(report.checks.filter((check) => check.status === 'fehler' || check.status === 'warnung')).toEqual([]);
    expect(report.status).toBe('ok');
    expect(report).toMatchObject({version: 1, project: SLUG, exportFile: versionedName(SLUG, 1, 'mp4'), exportVersion: 1});
    expect(checkOf(report, 'format').summary).toContain('1080 × 1920');
    expect(checkOf(report, 'ton').status).toBe('ok');
    expect(checkOf(report, 'bildfehler').summary).toBe('Keine schwarzen oder eingefrorenen Abschnitte.');
    expect(checkOf(report, 'bildausschnitt').status).toBe('ok');
    expect(checkOf(report, 'einblendungen').summary).toBe('Im Bild gefunden: 1 Bauchbinde.');
    // Der Gleichlauf ist in der Testkonfiguration abgeschaltet.
    expect(checkOf(report, 'untertitel').status).toBe('uebersprungen');

    expect(reportFile).toBe(path.join(paths.analysisDir, versionedName(SLUG, 1, 'qc.json')));
    expect(qcReportSchema.parse(JSON.parse(await fs.readFile(reportFile, 'utf8')))).toEqual(report);
    // Die Prüfung liest nur: Video und Arbeitskopie bleiben, wie sie sind.
    expect([await fingerprintFile(output), await fingerprintFile(paths.workingVideo)]).toEqual(before);
    expect(progress.at(-1)).toBe(100);
    expect([...progress].sort((a, b) => a - b)).toEqual(progress);
  });

  it('meldet eine Bauchbinde, die geplant ist, aber im Bild fehlt', async () => {
    const {report} = await runQc(root, testConfig, SLUG, {exportVersion: 2});
    const overlays = checkOf(report, 'einblendungen');
    expect(overlays.status).toBe('fehler');
    expect(overlays.findings).toHaveLength(1);
    expect(overlays.findings[0]).toContain('Bauchbinde „Testname“');
    expect(report.status).toBe('fehler');
    // Alles andere an diesem Video stimmt.
    expect(checkOf(report, 'bildausschnitt').status).toBe('ok');
    expect(checkOf(report, 'bildfehler').status).toBe('ok');
  });

  it('meldet einen schwarzen Abschnitt, den das Quellvideo nicht hat', async () => {
    const {report} = await runQc(root, testConfig, SLUG, {exportVersion: 3});
    const faults = checkOf(report, 'bildfehler');
    expect(faults.status).toBe('fehler');
    expect(faults.findings.join(' ')).toContain('Schwarzbild von 0:01');
    expect(report.status).toBe('fehler');
  });

  it('meldet einen Spitzenpegel über der Grenze des Exports', async () => {
    const {report} = await runQc(root, testConfig, SLUG, {exportVersion: 4});
    const audio = checkOf(report, 'ton');
    expect(audio.status).toBe('fehler');
    expect(audio.findings.join(' ')).toMatch(/Spitzenpegel liegt mit .* dBTP über der Grenze von −1 dBTP/);
  });

  it('nimmt ohne Angabe den neuesten Export', async () => {
    const {report} = await runQc(root, testConfig, SLUG);
    expect(report.exportVersion).toBe(4);
  });

  it('überspringt den Gleichlauf, wenn das Video keine Untertitel zeigt', async () => {
    const config: StudioConfig = {...testConfig, qc: {...testConfig.qc, sync: {...testConfig.qc.sync, enabled: true}}};
    const {report} = await runQc(root, config, SLUG, {exportVersion: 3});
    expect(checkOf(report, 'untertitel')).toMatchObject({status: 'uebersprungen', summary: 'Das Video zeigt keine Untertitel.'});
  });

  it('überspringt den Gleichlauf mit einem Hinweis, wenn die Python-Umgebung fehlt', async () => {
    const page = {index: 0, startSec: 0.5, endSec: 1.5, scale: 1, lines: [[{text: 'Hallo', startSec: 0.5, endSec: 1}]]};
    await makeExport(5, {}, props({captionPages: [page]}));
    const config: StudioConfig = {...testConfig, qc: {...testConfig.qc, sync: {...testConfig.qc.sync, enabled: true}}};
    const {report} = await runQc(root, config, SLUG, {exportVersion: 5, pythonDir: path.join(workDir, 'kein-python')});
    const sync = checkOf(report, 'untertitel');
    expect(sync.status).toBe('uebersprungen');
    expect(sync.summary).toContain('setup.ps1');
  });

  it('sagt verständlich, wenn es den Export nicht gibt', async () => {
    await expect(runQc(root, testConfig, SLUG, {exportVersion: 9})).rejects.toThrow(/Export Nummer 9 gibt es nicht/);
  });

  it('sagt verständlich, wenn der Exportbericht fehlt', async () => {
    const paths = projectPaths(root, SLUG);
    await makeExport(6, {}, props());
    await fs.rm(path.join(paths.analysisDir, versionedName(SLUG, 6, 'export.json')));
    await expect(runQc(root, testConfig, SLUG, {exportVersion: 6})).rejects.toThrow(/Exportbericht/);
  });

  it('sagt verständlich, wenn das Projekt noch kein fertiges Video hat', async () => {
    await fs.mkdir(projectPaths(root, 'leer').dir, {recursive: true});
    await expect(runQc(root, testConfig, 'leer')).rejects.toThrow(/noch kein fertiges Video/);
  });
});
