import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {probeFile, probeFrameDurations} from '../../src/services/ffmpeg/probe';
import {fingerprintFile, type FileFingerprint} from '../../src/services/files';
import {projectPaths, type ProjectPaths} from '../../src/services/paths';
import {loadEdit, saveEdit} from '../../src/services/projects/edit';
import {importVideo} from '../../src/services/projects/importVideo';
import {runQc} from '../../src/services/qc/runQc';
import {renderProject, type RenderProjectResult} from '../../src/services/render/renderProject';
import {renderProjectStills} from '../../src/services/render/renderStills';
import type {StudioConfig} from '../../src/shared/config';
import {exportReportSchema} from '../../src/shared/exportReport';
import {qcReportSchema, type QcCheckId, type QcReport} from '../../src/shared/qc';
import {testConfig} from '../testConfig';
import {createTestClip} from './helpers';

const checkOf = (report: QcReport, id: QcCheckId) => report.checks.find((check) => check.id === id)!;

// Der ganze Weg mit echtem Werkzeug: Clip importieren, rendern, Lautheit anpassen, Ergebnis prüfen.
const repoRoot = path.resolve(__dirname, '..', '..');
const CLIP_SECONDS = 3;
const SRT = '1\n00:00:00,200 --> 00:00:01,300\nHallo Welt\n';

let workDir: string;
let root: string;
let slug: string;
let paths: ProjectPaths;
let workingBefore: FileFingerprint;
let first: RenderProjectResult;

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio export ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(path.join(root, 'config'), {recursive: true});
  await fs.copyFile(path.join(repoRoot, 'config', 'design.json'), path.join(root, 'config', 'design.json'));
  await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});

  const source = path.join(workDir, 'Quell Ordner ü', 'Clip.mp4');
  await createTestClip(source, CLIP_SECONDS);
  const project = await importVideo(root, testConfig, {sourcePath: source, name: 'Export Test'});
  slug = project.id;
  paths = projectPaths(root, slug);

  await fs.writeFile(
    paths.transcriptJson,
    JSON.stringify({
      version: 1,
      language: 'de',
      languageProbability: 1,
      durationSec: CLIP_SECONDS,
      model: 'test',
      computeType: 'int8',
      createdAt: '2026-12-07T00:00:00.000Z',
      timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
      words: [
        {index: 0, start: 0.2, end: 0.9, text: 'Hallo', probability: 1},
        {index: 1, start: 0.9, end: 1.3, text: 'Welt', probability: 1},
      ],
      sentences: [{id: 1, start: 0.2, end: 1.3, text: 'Hallo Welt', firstWord: 0, lastWord: 1}],
      segments: [],
    }),
  );
  await fs.writeFile(paths.transcriptSrt, SRT);

  workingBefore = await fingerprintFile(paths.workingVideo);
  first = await renderProject(root, testConfig, slug);
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('renderProject', () => {
  it('schreibt das fertige Video als erste Version in den Ausgabeordner', async () => {
    expect(first.output).toBe(path.join(root, 'output', slug, `${slug}-v001.mp4`));
    const {info} = await probeFile(first.output);
    expect(info.video).toMatchObject({codec: 'h264', displayWidth: 1080, displayHeight: 1920, nominalFps: 30, pixelFormat: 'yuv420p'});
    expect(info.video!.variableFrameRateSuspected).toBe(false);
    expect(info.video!.durationSec).toBeCloseTo(CLIP_SECONDS, 1);
    expect(info.audio).toMatchObject({codec: 'aac', sampleRate: 48000});
  });

  it('gibt jedem Bild des fertigen Videos exakt dieselbe Dauer', async () => {
    expect(await probeFrameDurations(first.output)).toHaveLength(1);
  });

  it('prüft das Ergebnis und hält es in einem Bericht fest', async () => {
    expect(first.report.verification).toEqual({ok: true, problems: []});
    expect(first.report).toMatchObject({project: slug, kind: 'final', exportVersion: 1});
    const stored = exportReportSchema.parse(JSON.parse(await fs.readFile(first.reportFile, 'utf8')));
    expect(stored.output).toBe(first.output);
    expect(stored.settings).toMatchObject({width: 1080, height: 1920, fps: 30, durationInFrames: CLIP_SECONDS * 30});
    expect(stored.timing.renderMs).toBeGreaterThan(0);
    await expect(fs.access(stored.propsFile)).resolves.toBeUndefined();
  });

  it('bringt den Ton auf die Ziellautheit', () => {
    expect(first.report.loudness).not.toBeNull();
    expect(first.report.loudness!.inputLufs).not.toBeNull();
    expect(first.report.loudness!.outputLufs!).toBeGreaterThan(-15.5);
    expect(first.report.loudness!.outputLufs!).toBeLessThan(-12.5);
  });

  it('misst den Ton der fertigen Datei nach und hält die Spitzengrenze auch nach der AAC-Kodierung ein', () => {
    const loudness = first.report.loudness!;
    expect(loudness.truePeakLimitDb).toBe(testConfig.export.loudness.truePeakDb);
    expect(loudness.fileTruePeakDb!).toBeLessThanOrEqual(loudness.truePeakLimitDb! + 0.05);
    expect(loudness.fileLufs!).toBeGreaterThan(-15.5);
    expect(loudness.fileLufs!).toBeLessThan(-12.5);
    expect(loudness.encodePasses).toBeGreaterThanOrEqual(1);
    expect(loudness.peakCeilingDb!).toBeLessThanOrEqual(loudness.truePeakLimitDb!);
  });

  it('prüft das fertige Video und legt den Prüfbericht neben den Exportbericht', async () => {
    expect(first.qcError).toBeNull();
    const qc = first.qc!;
    expect(qc.reportFile).toBe(path.join(paths.analysisDir, `${slug}-v001.qc.json`));
    expect(qcReportSchema.parse(JSON.parse(await fs.readFile(qc.reportFile, 'utf8')))).toEqual(qc.report);
    expect(qc.report.checks.filter((check) => check.status === 'fehler' || check.status === 'warnung')).toEqual([]);
    expect(qc.report.status).toBe('ok');
    expect(checkOf(qc.report, 'einblendungen').summary).toBe('Im Bild gefunden: 1 Untertitel, das Logo.');
    expect(checkOf(qc.report, 'ton').summary).toContain('Ziel −14');
  });

  it('legt die Untertiteldatei mit derselben Nummer daneben und hinterlässt keine Zwischendateien', async () => {
    expect(first.subtitles).toBe(path.join(root, 'output', slug, `${slug}-v001.srt`));
    expect(await fs.readFile(first.subtitles!, 'utf8')).toBe(SRT);
    expect((await fs.readdir(paths.outputDir)).sort()).toEqual([`${slug}-v001.mp4`, `${slug}-v001.srt`]);
  });

  it('überschreibt beim nächsten Export nichts und vergibt die nächste Nummer', async () => {
    const before = await fingerprintFile(first.output);
    const second = await renderProject(root, testConfig, slug);
    expect(second.output).toBe(path.join(root, 'output', slug, `${slug}-v002.mp4`));
    expect(second.report.exportVersion).toBe(2);
    expect(second.reportFile).not.toBe(first.reportFile);
    expect(await fingerprintFile(first.output)).toEqual(before);
  });

  it('findet Untertitel, Bauchbinde, Texteinblendung und Logo im gerenderten Bild', async () => {
    const edit = await loadEdit(root, slug);
    await saveEdit(root, slug, {
      ...edit,
      lowerThirds: [{id: 'name', title: 'Erika Muster', subtitle: 'Testerin', startSec: 0.3, durationSec: 2.4}],
      textOverlays: [{id: 'hinweis', text: 'Kurz gesagt', startSec: 1.5, durationSec: 1.2}],
    });
    const result = await renderProject(root, testConfig, slug);
    await saveEdit(root, slug, edit);
    const report = result.qc!.report;
    expect(checkOf(report, 'einblendungen')).toMatchObject({status: 'ok', summary: 'Im Bild gefunden: 1 Untertitel, 1 Bauchbinde, 1 Texteinblendung, das Logo.'});
    expect(checkOf(report, 'bildausschnitt').status).toBe('ok');
    expect(report.status).toBe('ok');
  });

  it('rendert auf Wunsch über die Grafikkarte, vermerkt das im Bericht und besteht dieselbe Prüfung', async () => {
    const accelerated: StudioConfig = {...testConfig, export: {...testConfig.export, gl: 'angle'}};
    const result = await renderProject(root, accelerated, slug);
    expect(result.report.settings.gl).toBe('angle');
    expect(first.report.settings.gl).toBeNull();
    expect(result.report.verification).toEqual({ok: true, problems: []});
    expect(result.qc!.report.checks.filter((check) => check.status === 'fehler' || check.status === 'warnung')).toEqual([]);
    expect(result.qc!.report.status).toBe('ok');
  });

  it('rendert einen Entwurf verkleinert in den Projektordner und prüft ihn nur auf sein Format', async () => {
    const draft = await renderProject(root, testConfig, slug, {draft: true});
    expect(draft.output).toBe(path.join(paths.rendersDir, `${slug}-entwurf-v001.mp4`));
    expect(draft.qc).toBeNull();
    expect(draft.report).toMatchObject({kind: 'draft', loudness: null, subtitles: null});
    expect(draft.report.verification).toEqual({ok: true, problems: []});
    const {info} = await probeFile(draft.output);
    expect(info.video).toMatchObject({displayWidth: 540, displayHeight: 960});
  });

  it('bricht vor dem Rendern ab, wenn eine Datei der Gestaltung fehlt', async () => {
    const edit = await loadEdit(root, slug);
    await saveEdit(root, slug, {...edit, designOverrides: {logo: {file: 'gibt-es-nicht.png'}}});
    const outputsBefore = await fs.readdir(paths.outputDir);
    await expect(renderProject(root, testConfig, slug)).rejects.toThrow(/Logo.*gibt-es-nicht\.png/s);
    expect(await fs.readdir(paths.outputDir)).toEqual(outputsBefore);
    await saveEdit(root, slug, edit);
  });

  it('meldet ein unbekanntes Projekt verständlich', async () => {
    await expect(renderProject(root, testConfig, 'gibt-es-nicht')).rejects.toThrow(/Projekt nicht gefunden/);
  });
});

describe('Qualitätsprüfung am gerenderten Video', () => {
  it('meldet eine Bauchbinde als fehlend, die in den Angaben steht, aber nicht gerendert wurde', async () => {
    // Eine Kopie des ersten Exports unter eigener Nummer, deren Angaben mehr behaupten, als im Bild ist.
    const name = (extension: string) => `${slug}-v040.${extension}`;
    await fs.copyFile(first.output, path.join(paths.outputDir, name('mp4')));
    const props = JSON.parse(await fs.readFile(first.report.propsFile, 'utf8'));
    props.lowerThirds = [{id: 'falsch', title: 'Nicht gerendert', subtitle: 'Fehlt im Bild', startSec: 0.5, durationSec: 2}];
    await fs.writeFile(path.join(paths.analysisDir, name('props.json')), JSON.stringify(props));
    await fs.writeFile(path.join(paths.analysisDir, name('export.json')), JSON.stringify({...first.report, exportVersion: 40}));

    const {report} = await runQc(root, testConfig, slug, {exportVersion: 40});

    const overlays = checkOf(report, 'einblendungen');
    expect(overlays.status).toBe('fehler');
    expect(overlays.findings).toHaveLength(1);
    expect(overlays.findings[0]).toContain('Bauchbinde „Nicht gerendert“');
    expect(report.status).toBe('fehler');
  });
});

describe('renderProjectStills', () => {
  it('rendert Standbilder in voller Auflösung in den Projektordner', async () => {
    const [image] = await renderProjectStills(root, testConfig, slug, [0.5]);
    expect(path.dirname(image)).toBe(paths.rendersDir);
    expect(path.basename(image)).toBe(`${slug}-bild-0.50s-v001.png`);
    const {info} = await probeFile(image);
    expect(info.video).toMatchObject({displayWidth: 1080, displayHeight: 1920});
  });
});

describe('Arbeitskopie', () => {
  it('ist nach allen Exporten unverändert', async () => {
    expect(await fingerprintFile(paths.workingVideo)).toEqual(workingBefore);
  });
});
