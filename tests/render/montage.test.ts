import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {probeFile, probeFrameDurations} from '../../src/services/ffmpeg/probe';
import {fingerprintFile, writeJsonAtomic, type FileFingerprint} from '../../src/services/files';
import {approveMontageProject, createMontageProject} from '../../src/services/montage/montage';
import {prepareMontage} from '../../src/services/montage/prepareMontage';
import {renderMontage, renderMontageStills} from '../../src/services/montage/renderMontage';
import {projectPaths, type ProjectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import {runQc} from '../../src/services/qc/runQc';
import type {RenderProjectResult} from '../../src/services/render/renderProject';
import {exportReportSchema} from '../../src/shared/exportReport';
import type {Montage} from '../../src/shared/montage';
import {montagePropsSchema} from '../../src/shared/montageProps';
import {qcReportSchema, type QcCheckId, type QcReport} from '../../src/shared/qc';
import type {Transcript} from '../../src/shared/transcript';
import {testConfig} from '../testConfig';
import {
  average,
  createSectionClip,
  createTestClip,
  extractFrame,
  isBluish,
  isReddish,
  readMonoSamples,
  readRegion,
  rms,
  type Region,
} from './helpers';

// Die Montage von der Schnittliste bis zum fertigen Video mit echtem Werkzeug. Zwei Clips:
// "farben" hat drei Abschnitte von je 2 s (rot, grün, blau), "halb" ist links rot und rechts blau.
// Die Schnittliste stellt um: blau (farben 4 bis 6 s), halb (1 bis 2 s), rot (farben 0 bis 2 s),
// und noch einmal halb (2 bis 3 s) mit eigenem Bildausschnitt auf die rechte, blaue Hälfte.
const repoRoot = path.resolve(__dirname, '..', '..');
const TOTAL_FRAMES = 180;
const APPROVED_AT = '2026-12-08T11:00:00.000Z';

/** Freie Bildflächen ohne Einblendungen, in voller Auflösung: links und rechts der Mitte. */
const LEFT_AREA: Region = {x: 100, y: 600, width: 200, height: 200};
const RIGHT_AREA: Region = {x: 780, y: 600, width: 200, height: 200};
/** Linker Rand des Schriftzugs auf Entwürfen ohne Freigabe, neben dem Text. */
const BANNER_AREA: Region = {x: 10, y: 10, width: 100, height: 60};

const half = (region: Region): Region => ({x: region.x / 2, y: region.y / 2, width: region.width / 2, height: region.height / 2});

const transcript: Transcript = {
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 6,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-08T09:00:00.000Z',
  timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
  words: [
    {index: 0, start: 0.2, end: 0.9, text: 'Hallo', probability: 1},
    {index: 1, start: 0.9, end: 1.3, text: 'Welt.', probability: 1},
    {index: 2, start: 2.4, end: 3.0, text: 'Weg', probability: 1},
    {index: 3, start: 3.0, end: 3.6, text: 'damit.', probability: 1},
    {index: 4, start: 4.5, end: 5.0, text: 'Bis', probability: 1},
    {index: 5, start: 5.0, end: 5.5, text: 'bald.', probability: 1},
  ],
  sentences: [
    {id: 1, start: 0.2, end: 1.3, text: 'Hallo Welt.', firstWord: 0, lastWord: 1},
    {id: 2, start: 2.4, end: 3.6, text: 'Weg damit.', firstWord: 2, lastWord: 3},
    {id: 3, start: 4.5, end: 5.5, text: 'Bis bald.', firstWord: 4, lastWord: 5},
  ],
  segments: [],
};

const clips: Montage['clips'] = [
  {id: 'c01', project: 'farben', startSec: 4, endSec: 6, note: 'Blau: Bis bald.'},
  {id: 'c02', project: 'halb', startSec: 1, endSec: 2, note: 'Links rot, rechts blau'},
  {id: 'c03', project: 'farben', startSec: 0, endSec: 2, note: 'Rot: Hallo Welt.'},
  {id: 'c04', project: 'halb', startSec: 2, endSec: 3, note: 'Nur die blaue Hälfte', framing: {scale: 2, focusX: 1, focusY: 0.5}},
];
const lowerThirds: Montage['lowerThirds'] = [{id: 'b1', clip: 'c03', offsetSec: 0.2, durationSec: 1.5, title: 'Erika Beispiel', subtitle: 'Probe'}];

let workDir: string;
let root: string;
let slug: string;
let paths: ProjectPaths;
let workingBefore: FileFingerprint[];

const workingFiles = () => ['farben', 'halb'].map((project) => projectPaths(root, project).workingVideo);

/** Durchschnittsfarbe einer Fläche in einem Bild des Videos. */
async function colorAt(video: string, frame: number, region: Region) {
  const image = await extractFrame(video, frame, path.join(workDir, `bild-${path.basename(video)}-${frame}.png`));
  return average(await readRegion(image, region));
}

async function writeMontage(target: string, change: Partial<Montage>): Promise<void> {
  const file = projectPaths(root, target).montageFile;
  await writeJsonAtomic(file, {...JSON.parse(await fs.readFile(file, 'utf8')), ...change});
}

const checkOf = (report: QcReport, id: QcCheckId) => report.checks.find((check) => check.id === id)!;

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio montage export ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(path.join(root, 'config'), {recursive: true});
  await fs.copyFile(path.join(repoRoot, 'config', 'design.json'), path.join(root, 'config', 'design.json'));
  await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});

  const sections = path.join(workDir, 'Quell Ordner ü', 'Drei Abschnitte.mp4');
  await createSectionClip(sections, 2);
  const halves = path.join(workDir, 'Quell Ordner ü', 'Zwei Hälften.mp4');
  await createTestClip(halves, 4);
  await importVideo(root, testConfig, {sourcePath: sections, name: 'Farben'});
  await importVideo(root, testConfig, {sourcePath: halves, name: 'Halb'});
  await writeJsonAtomic(projectPaths(root, 'farben').transcriptJson, transcript);

  slug = (await createMontageProject(root, 'Probe')).id;
  paths = projectPaths(root, slug);
  await writeMontage(slug, {clips, lowerThirds});
  workingBefore = await Promise.all(workingFiles().map((file) => fingerprintFile(file)));
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('Montage, solange die Schnittliste nicht freigegeben ist', () => {
  it('verweigert das fertige Video und schreibt nichts', async () => {
    await expect(renderMontage(root, testConfig, slug)).rejects.toThrow(/nicht freigegeben[\s\S]*studio montage approve probe/);
    await expect(fs.readdir(paths.outputDir)).rejects.toThrow();
  });

  describe('Entwurf', () => {
    let draft: RenderProjectResult;

    beforeAll(async () => {
      draft = await renderMontage(root, testConfig, slug, {draft: true});
    });

    it('liegt im Ordner der Montage, nicht im Ausgabeordner, und wird nicht geprüft wie ein fertiges Video', async () => {
      expect(draft.output).toBe(path.join(paths.rendersDir, `${slug}-entwurf-v001.mp4`));
      expect(draft.report).toMatchObject({kind: 'draft', subtitles: null, project: slug});
      expect(draft.qc).toBeNull();
      await expect(fs.readdir(paths.outputDir)).rejects.toThrow();
    });

    it('zeigt die Ausschnitte in der Reihenfolge der Schnittliste', async () => {
      expect(draft.report.settings.durationInFrames).toBe(TOTAL_FRAMES);
      expect(draft.report.verification).toEqual({ok: true, problems: []});
      expect(isBluish(await colorAt(draft.output, 30, half(LEFT_AREA)))).toBe(true);
      expect(isReddish(await colorAt(draft.output, 75, half(LEFT_AREA)))).toBe(true);
      expect(isBluish(await colorAt(draft.output, 75, half(RIGHT_AREA)))).toBe(true);
      expect(isReddish(await colorAt(draft.output, 120, half(RIGHT_AREA)))).toBe(true);
    });

    it('ist im Bild durchgehend als nicht freigegeben gekennzeichnet', async () => {
      expect(isReddish(await colorAt(draft.output, 30, half(BANNER_AREA)))).toBe(true);
      expect(isReddish(await colorAt(draft.output, 165, half(BANNER_AREA)))).toBe(true);
    });

    it('hält im Bericht fest, dass die Schnittliste nicht freigegeben war', () => {
      expect(draft.report.cuts).toBeUndefined();
      expect(draft.report.montage).toMatchObject({approved: false, approvedAt: null, cutPointsSec: [2, 3, 5], fadeMs: null});
      expect(draft.report.warnings.join('\n')).toContain('nicht freigegeben');
    });
  });

  it('zeigt im Standbild den Ausschnitt an dieser Stelle, gekennzeichnet und mit Hinweis', async () => {
    const warnings: string[] = [];
    const [image] = await renderMontageStills(root, testConfig, slug, [2.5], {onWarnings: (list) => warnings.push(...list)});

    expect(image).toBe(path.join(paths.rendersDir, `${slug}-bild-2.50s-v001.png`));
    expect(isReddish(average(await readRegion(image, LEFT_AREA)))).toBe(true);
    expect(isBluish(average(await readRegion(image, RIGHT_AREA)))).toBe(true);
    expect(isReddish(average(await readRegion(image, BANNER_AREA)))).toBe(true);
    expect(warnings.join('\n')).toContain('nicht freigegeben');
  });

  it('lässt einen Entwurf auch mit einer Grenze mitten im Wort zu, das fertige Video nicht', async () => {
    const broken = (await createMontageProject(root, 'Im Wort')).id;
    await writeMontage(broken, {clips: [{id: 'c01', project: 'farben', startSec: 0.5, endSec: 2, note: ''}]});

    const prepared = await prepareMontage(root, testConfig, broken);
    await prepared.server.close();
    expect(prepared.props.review).not.toBeNull();
    expect(prepared.warnings.join('\n')).toContain('mitten im Wort „Hallo“');

    await expect(renderMontage(root, testConfig, broken)).rejects.toThrow(/mitten im Wort „Hallo“/);
    await expect(approveMontageProject(root, testConfig, broken)).rejects.toThrow(/nicht freigegeben/);
  });

  it('sagt, wenn sich die Schnittliste gar nicht zeigen lässt', async () => {
    const empty = (await createMontageProject(root, 'Leer')).id;
    await expect(renderMontage(root, testConfig, empty, {draft: true})).rejects.toThrow(/keinen Ausschnitt/);
  });
});

describe('Montage mit freigegebener Schnittliste', () => {
  let final: RenderProjectResult;

  beforeAll(async () => {
    await approveMontageProject(root, testConfig, slug, {now: APPROVED_AT});
    final = await renderMontage(root, testConfig, slug);
  });

  it('setzt die Ausschnitte auf das Bild genau aneinander', async () => {
    expect(final.output).toBe(path.join(paths.outputDir, `${slug}-v001.mp4`));
    expect(final.report.settings.durationInFrames).toBe(TOTAL_FRAMES);
    expect(final.report.verification).toEqual({ok: true, problems: []});
    const {info} = await probeFile(final.output);
    expect(info.video!.durationSec).toBeCloseTo(TOTAL_FRAMES / 30, 3);
    expect(info.video).toMatchObject({displayWidth: 1080, displayHeight: 1920});
    expect(info.audio).not.toBeNull();

    // c01: blau.
    expect(isBluish(await colorAt(final.output, 0, LEFT_AREA))).toBe(true);
    expect(isBluish(await colorAt(final.output, 59, LEFT_AREA))).toBe(true);
    // c02: links rot, rechts blau.
    expect(isReddish(await colorAt(final.output, 60, LEFT_AREA))).toBe(true);
    expect(isBluish(await colorAt(final.output, 60, RIGHT_AREA))).toBe(true);
    expect(isBluish(await colorAt(final.output, 89, RIGHT_AREA))).toBe(true);
    // c03: rot.
    expect(isReddish(await colorAt(final.output, 90, RIGHT_AREA))).toBe(true);
    expect(isReddish(await colorAt(final.output, 149, LEFT_AREA))).toBe(true);
    // c04: derselbe Clip wie c02, mit eigenem Bildausschnitt auf die blaue Hälfte.
    expect(isBluish(await colorAt(final.output, 150, LEFT_AREA))).toBe(true);
    expect(isBluish(await colorAt(final.output, TOTAL_FRAMES - 1, LEFT_AREA))).toBe(true);
  });

  it('gibt jedem Bild dieselbe Dauer', async () => {
    expect(await probeFrameDurations(final.output)).toHaveLength(1);
  });

  it('trägt keine Kennzeichnung', async () => {
    expect(isBluish(await colorAt(final.output, 30, BANNER_AREA))).toBe(true);
  });

  it('hält im Bericht fest, welche Ausschnitte im Video stecken und wann die Schnittliste freigegeben wurde', async () => {
    const stored = exportReportSchema.parse(JSON.parse(await fs.readFile(final.reportFile, 'utf8')));
    expect(stored).toMatchObject({project: slug, kind: 'final', exportVersion: 1});
    expect(stored.cuts).toBeUndefined();
    expect(stored.montage).toEqual({
      approved: true,
      approvedAt: APPROVED_AT,
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      clips: [
        {id: 'c01', project: 'farben', startSec: 4, endSec: 6, fromFrame: 0, sourceFromFrame: 120, durationInFrames: 60},
        {id: 'c02', project: 'halb', startSec: 1, endSec: 2, fromFrame: 60, sourceFromFrame: 30, durationInFrames: 30},
        {id: 'c03', project: 'farben', startSec: 0, endSec: 2, fromFrame: 90, sourceFromFrame: 0, durationInFrames: 60},
        {id: 'c04', project: 'halb', startSec: 2, endSec: 3, fromFrame: 150, sourceFromFrame: 60, durationInFrames: 30},
      ],
      cutPointsSec: [2, 3, 5],
      fadeMs: 8,
    });
    expect(stored.warnings.join('\n')).toContain('"halb" ist nicht transkribiert');
  });

  it('legt die Angaben zum Rendern mit den Arbeitskopien statt der Adressen ab', async () => {
    const stored = montagePropsSchema.parse(JSON.parse(await fs.readFile(final.report.propsFile, 'utf8')));
    expect(stored.review).toBeNull();
    expect(stored.clips.map((clip) => clip.videoSrc)).toEqual([
      'projects/farben/media/working.mp4',
      'projects/halb/media/working.mp4',
      'projects/farben/media/working.mp4',
      'projects/halb/media/working.mp4',
    ]);
    expect(stored.lowerThirds).toEqual([{id: 'b1', title: 'Erika Beispiel', subtitle: 'Probe', startSec: 3.2, durationSec: 1.5}]);
  });

  it('schreibt die Untertitel mit den Zeiten des fertigen Videos', async () => {
    expect(final.subtitles).toBe(path.join(paths.outputDir, `${slug}-v001.srt`));
    expect(await fs.readFile(final.subtitles!, 'utf8')).toBe(
      '1\n00:00:00,500 --> 00:00:01,500\nBis bald.\n\n2\n00:00:03,200 --> 00:00:04,300\nHallo Welt.\n',
    );
  });

  it('blendet den Ton an jeder Schnittstelle kurz aus und wieder ein', async () => {
    const samples = await readMonoSamples(final.output);
    const usual = rms(samples, 1, 1.1);
    expect(usual).toBeGreaterThan(500);
    for (const cut of [2, 3, 5]) {
      expect(rms(samples, cut - 0.0015, cut + 0.0015)).toBeLessThan(0.35 * usual);
      expect(rms(samples, cut - 0.1, cut - 0.05)).toBeGreaterThan(0.8 * usual);
      expect(rms(samples, cut + 0.05, cut + 0.1)).toBeGreaterThan(0.8 * usual);
    }
  });

  it('besteht die Qualitätsprüfung: jedes Kontrollbild gleicht dem Bild seines eigenen Clips', async () => {
    expect(final.qcError).toBeNull();
    const qc = final.qc!;
    expect(qc.reportFile).toBe(path.join(paths.analysisDir, `${slug}-v001.qc.json`));
    expect(qcReportSchema.parse(JSON.parse(await fs.readFile(qc.reportFile, 'utf8')))).toEqual(qc.report);
    // Alles Gemessene ist in Ordnung. Als Hinweis des Exports bleibt stehen, dass ein Clip nicht transkribiert ist.
    const flagged = qc.report.checks.filter((check) => check.status === 'fehler' || check.status === 'warnung');
    expect(flagged.map((check) => [check.id, check.status])).toEqual([['ablauf', 'warnung']]);
    expect(flagged[0].findings.join('\n')).toContain('"halb" ist nicht transkribiert');
    expect(qc.report.status).toBe('warnung');
    expect(checkOf(qc.report, 'bildausschnitt').status).toBe('ok');
    expect(checkOf(qc.report, 'bildfehler').status).toBe('ok');
    expect(checkOf(qc.report, 'ton').status).toBe('ok');

    const framing = checkOf(qc.report, 'bildausschnitt');
    const frames = framing.values.frames as {frame: number; sourceFrame: number}[];
    const expectedSource = (frame: number) => (frame < 60 ? 120 + frame : frame < 90 ? frame - 30 : frame < 150 ? frame - 90 : frame - 90);
    expect(frames.length).toBeGreaterThanOrEqual(4);
    for (const {frame, sourceFrame} of frames) expect(sourceFrame).toBe(expectedSource(frame));
    // Aus jedem der vier Ausschnitte ist mindestens ein Bild dabei.
    for (const [from, to] of [[0, 60], [60, 90], [90, 150], [150, 180]]) {
      expect(frames.some(({frame}) => frame >= from && frame < to)).toBe(true);
    }
    expect(checkOf(qc.report, 'einblendungen').summary).toContain('2 Untertitel');
    expect(checkOf(qc.report, 'einblendungen').summary).toContain('Bauchbinde');
  });

  it('lässt sich erneut prüfen', async () => {
    const again = await runQc(root, testConfig, slug);
    expect(again.report.exportFile).toBe(`${slug}-v001.mp4`);
    expect(again.report.checks.map((check) => [check.id, check.status])).toEqual(final.qc!.report.checks.map((check) => [check.id, check.status]));
  });

  it('hinterlässt im Ausgabeordner nur die fertigen Dateien', async () => {
    expect((await fs.readdir(paths.outputDir)).sort()).toEqual([`${slug}-v001.mp4`, `${slug}-v001.srt`]);
  });

  it('zeigt Entwurf und Standbild jetzt ohne Kennzeichnung', async () => {
    const [image] = await renderMontageStills(root, testConfig, slug, [0.5]);
    expect(isBluish(average(await readRegion(image, BANNER_AREA)))).toBe(true);
  });

  it('verweigert das fertige Video wieder, sobald die Schnittliste von Hand geändert wurde', async () => {
    await writeMontage(slug, {clips: [clips[0], clips[1], clips[2]], lowerThirds});
    await expect(renderMontage(root, testConfig, slug)).rejects.toThrow(/nach der Freigabe[\s\S]*geändert/);
    expect((await fs.readdir(paths.outputDir)).sort()).toEqual([`${slug}-v001.mp4`, `${slug}-v001.srt`]);
  });
});

describe('Arbeitskopien der Clips', () => {
  it('sind nach allen Läufen unverändert', async () => {
    expect(await Promise.all(workingFiles().map((file) => fingerprintFile(file)))).toEqual(workingBefore);
  });
});
