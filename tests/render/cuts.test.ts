import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {addManualCut, approveCutPlan, proposeCuts} from '../../src/services/cutting/cutPlan';
import {probeFile, probeFrameDurations} from '../../src/services/ffmpeg/probe';
import {fingerprintFile, writeJsonAtomic, type FileFingerprint} from '../../src/services/files';
import {projectPaths, type ProjectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import {renderProject, type RenderProjectResult} from '../../src/services/render/renderProject';
import {renderProjectStills} from '../../src/services/render/renderStills';
import {exportReportSchema} from '../../src/shared/exportReport';
import type {Transcript} from '../../src/shared/transcript';
import {testConfig} from '../testConfig';
import {
  average,
  createSectionClip,
  extractFrame,
  isBluish,
  isDark,
  isGreenish,
  isReddish,
  readMonoSamples,
  readRegion,
  rms,
  type Region,
} from './helpers';

// Der Schnitt von Anfang bis Ende mit echtem Werkzeug. Der Clip besteht aus drei Abschnitten von je 2 s:
// rot, grün, blau. Der Schnittplan entfernt den grünen Abschnitt (2 bis 4 s).
const repoRoot = path.resolve(__dirname, '..', '..');
const FULL_FRAMES = 180;
const CUT_FRAMES = 120;
const APPROVED_AT = '2026-12-07T11:00:00.000Z';
const SRT_UNCUT = '1\n00:00:00,200 --> 00:00:01,300\nHallo Welt.\n';

/** Freie Bildfläche ohne Einblendungen, in voller Auflösung. */
const VIDEO_AREA: Region = {x: 100, y: 600, width: 200, height: 200};
/** Linker Rand des Schriftzugs der Schnittvorschau, neben dem Text. */
const BANNER_AREA: Region = {x: 10, y: 10, width: 100, height: 60};
/** Fläche der Marke, die nach einem Schnitt erscheint. */
const MARKER_AREA: Region = {x: 60, y: 140, width: 200, height: 60};

const half = (region: Region): Region => ({x: region.x / 2, y: region.y / 2, width: region.width / 2, height: region.height / 2});

const transcript: Transcript = {
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 6,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-07T09:00:00.000Z',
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

let workDir: string;
let root: string;
let slug: string;
let paths: ProjectPaths;
let workingBefore: FileFingerprint;

/** Durchschnittsfarbe einer Fläche in einem Bild des Videos. */
async function colorAt(video: string, frame: number, region: Region) {
  const image = await extractFrame(video, frame, path.join(workDir, `bild-${path.basename(video)}-${frame}.png`));
  return average(await readRegion(image, region));
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio schnitt export ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(path.join(root, 'config'), {recursive: true});
  await fs.copyFile(path.join(repoRoot, 'config', 'design.json'), path.join(root, 'config', 'design.json'));
  await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});

  const source = path.join(workDir, 'Quell Ordner ü', 'Drei Abschnitte.mp4');
  await createSectionClip(source, 2);
  const project = await importVideo(root, testConfig, {sourcePath: source, name: 'Schnitt Test'});
  slug = project.id;
  paths = projectPaths(root, slug);
  await writeJsonAtomic(paths.transcriptJson, transcript);
  await fs.writeFile(paths.transcriptSrt, SRT_UNCUT);

  // Der Ton ist durchgehend laut: Die Regeln schlagen nichts vor, der Plan enthält nur den eigenen Schnitt.
  await proposeCuts(root, testConfig, slug);
  await addManualCut(root, testConfig, slug, {startSec: 2, endSec: 4, reason: 'Grüner Abschnitt'});
  workingBefore = await fingerprintFile(paths.workingVideo);
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('Export, solange der Schnittplan nicht freigegeben ist', () => {
  it('verweigert das fertige Video und schreibt nichts', async () => {
    await expect(renderProject(root, testConfig, slug)).rejects.toThrow(/nicht freigegeben/);
    await expect(fs.readdir(paths.outputDir)).rejects.toThrow();
  });

  it('verweigert auch den gewöhnlichen Entwurf', async () => {
    await expect(renderProject(root, testConfig, slug, {draft: true})).rejects.toThrow(/nicht freigegeben/);
  });

  it('gibt es die Schnittvorschau nur als Entwurf', async () => {
    await expect(renderProject(root, testConfig, slug, {cuts: 'vorschau'})).rejects.toThrow(/nur als Entwurf/);
    await expect(fs.readdir(paths.outputDir)).rejects.toThrow();
  });

  describe('ungeschnitten auf ausdrücklichen Wunsch', () => {
    let uncut: RenderProjectResult;

    beforeAll(async () => {
      uncut = await renderProject(root, testConfig, slug, {cuts: 'ohne'});
    });

    it('rendert das ganze Video', async () => {
      expect(uncut.output).toBe(path.join(paths.outputDir, `${slug}-v001.mp4`));
      expect(uncut.report.settings.durationInFrames).toBe(FULL_FRAMES);
      expect(uncut.report.verification).toEqual({ok: true, problems: []});
      expect(isGreenish(await colorAt(uncut.output, 90, VIDEO_AREA))).toBe(true);
    });

    it('vermerkt im Bericht, dass nichts geschnitten wurde', () => {
      expect(uncut.report.cuts).toEqual({
        mode: 'ohne',
        approvedAt: null,
        applied: [],
        sourceDurationInFrames: FULL_FRAMES,
        removedSec: 0,
        cutPointsSec: [],
        fadeMs: null,
      });
    });

    it('übernimmt die Untertiteldatei der Transkription', async () => {
      expect(await fs.readFile(uncut.subtitles!, 'utf8')).toBe(SRT_UNCUT);
    });

    it('lässt den Ton an der späteren Schnittstelle unverändert', async () => {
      const samples = await readMonoSamples(uncut.output);
      expect(rms(samples, 1.9985, 2.0015)).toBeGreaterThan(0.7 * rms(samples, 1, 1.1));
    });
  });

  describe('Schnittvorschau als Entwurf', () => {
    let preview: RenderProjectResult;

    beforeAll(async () => {
      preview = await renderProject(root, testConfig, slug, {draft: true, cuts: 'vorschau'});
    });

    it('liegt unter eigenem Namen im Projektordner, nicht im Ausgabeordner', async () => {
      expect(preview.output).toBe(path.join(paths.rendersDir, `${slug}-schnittvorschau-v001.mp4`));
      expect(preview.report).toMatchObject({kind: 'draft', subtitles: null});
      expect(await fs.readdir(paths.outputDir)).not.toContain(path.basename(preview.output));
    });

    it('zeigt das Video mit den geplanten Schnitten', async () => {
      expect(preview.report.settings.durationInFrames).toBe(CUT_FRAMES);
      expect(preview.report.verification).toEqual({ok: true, problems: []});
      expect(preview.report.cuts).toMatchObject({mode: 'vorschau', approvedAt: null, removedSec: 2, cutPointsSec: [2]});
      expect(isReddish(await colorAt(preview.output, 59, half(VIDEO_AREA)))).toBe(true);
      expect(isBluish(await colorAt(preview.output, 60, half(VIDEO_AREA)))).toBe(true);
    });

    it('ist im Bild durchgehend als nicht freigegeben gekennzeichnet', async () => {
      expect(isReddish(await colorAt(preview.output, 90, half(BANNER_AREA)))).toBe(true);
      expect(isBluish(await colorAt(preview.output, 90, half(VIDEO_AREA)))).toBe(true);
    });

    it('markiert die Schnittstelle kurz mit der Nummer des Vorschlags', async () => {
      const image = await extractFrame(preview.output, 63, path.join(workDir, 'marke.png'));
      const atCut = await readRegion(image, half(MARKER_AREA));
      expect(atCut.filter(isDark).length).toBeGreaterThan(atCut.length * 0.4);
      // Eine Sekunde später ist die Marke wieder weg.
      expect(isBluish(await colorAt(preview.output, 95, half(MARKER_AREA)))).toBe(true);
    });
  });

  describe('Standbilder', () => {
    it('zeigen das ungeschnittene Video und weisen auf die fehlende Freigabe hin', async () => {
      const warnings: string[] = [];
      const [image] = await renderProjectStills(root, testConfig, slug, [3], {onWarnings: (list) => warnings.push(...list)});
      expect(path.basename(image)).toBe(`${slug}-bild-3.00s-v001.png`);
      expect(isGreenish(average(await readRegion(image, VIDEO_AREA)))).toBe(true);
      expect(warnings.join('\n')).toMatch(/nicht freigegeben.*ungeschnittene Video/s);
    });

    it('zeigen auf Wunsch die gekennzeichnete Schnittvorschau', async () => {
      const [image] = await renderProjectStills(root, testConfig, slug, [3], {cuts: 'vorschau'});
      expect(path.basename(image)).toBe(`${slug}-schnittvorschau-bild-3.00s-v001.png`);
      expect(isBluish(average(await readRegion(image, VIDEO_AREA)))).toBe(true);
      expect(isReddish(average(await readRegion(image, BANNER_AREA)))).toBe(true);
    });
  });
});

describe('Export mit freigegebenem Schnittplan', () => {
  let cut: RenderProjectResult;

  beforeAll(async () => {
    await approveCutPlan(root, testConfig, slug, {now: APPROVED_AT});
    cut = await renderProject(root, testConfig, slug);
  });

  it('schneidet auf das Bild genau', async () => {
    expect(cut.output).toBe(path.join(paths.outputDir, `${slug}-v002.mp4`));
    expect(cut.report.settings.durationInFrames).toBe(CUT_FRAMES);
    expect(cut.report.verification).toEqual({ok: true, problems: []});
    const {info} = await probeFile(cut.output);
    expect(info.video!.durationSec).toBeCloseTo(CUT_FRAMES / 30, 3);
    expect(isReddish(await colorAt(cut.output, 0, VIDEO_AREA))).toBe(true);
    expect(isReddish(await colorAt(cut.output, 59, VIDEO_AREA))).toBe(true);
    expect(isBluish(await colorAt(cut.output, 60, VIDEO_AREA))).toBe(true);
    expect(isBluish(await colorAt(cut.output, CUT_FRAMES - 1, VIDEO_AREA))).toBe(true);
  });

  it('gibt jedem Bild dieselbe Dauer', async () => {
    expect(await probeFrameDurations(cut.output)).toHaveLength(1);
  });

  it('trägt keine Kennzeichnung der Schnittvorschau', async () => {
    expect(isBluish(await colorAt(cut.output, 90, BANNER_AREA))).toBe(true);
    expect(isBluish(await colorAt(cut.output, 63, MARKER_AREA))).toBe(true);
  });

  it('hält die angewendeten Schnitte im Bericht fest', async () => {
    const stored = exportReportSchema.parse(JSON.parse(await fs.readFile(cut.reportFile, 'utf8')));
    expect(stored.cuts).toEqual({
      mode: 'freigegeben',
      approvedAt: APPROVED_AT,
      applied: [{id: 's01', kind: 'manuell', startSec: 2, endSec: 4}],
      sourceDurationInFrames: FULL_FRAMES,
      removedSec: 2,
      cutPointsSec: [2],
      fadeMs: 8,
    });
  });

  it('schreibt die Untertitel mit den Zeiten des geschnittenen Videos', async () => {
    expect(cut.subtitles).toBe(path.join(paths.outputDir, `${slug}-v002.srt`));
    expect(await fs.readFile(cut.subtitles!, 'utf8')).toBe(
      '1\n00:00:00,200 --> 00:00:01,300\nHallo Welt.\n\n2\n00:00:02,500 --> 00:00:03,500\nBis bald.\n',
    );
  });

  it('blendet den Ton am Schnitt kurz aus und wieder ein', async () => {
    const samples = await readMonoSamples(cut.output);
    const usual = rms(samples, 1, 1.1);
    expect(usual).toBeGreaterThan(500);
    expect(rms(samples, 1.9985, 2.0015)).toBeLessThan(0.35 * usual);
    // Kurz davor und danach ist der Ton wieder voll da.
    expect(rms(samples, 1.9, 1.95)).toBeGreaterThan(0.8 * usual);
    expect(rms(samples, 2.05, 2.1)).toBeGreaterThan(0.8 * usual);
  });

  it('hinterlässt im Ausgabeordner nur die fertigen Dateien', async () => {
    expect((await fs.readdir(paths.outputDir)).sort()).toEqual([`${slug}-v001.mp4`, `${slug}-v001.srt`, `${slug}-v002.mp4`, `${slug}-v002.srt`]);
  });

  it('zeigt im Standbild jetzt das geschnittene Video ohne Kennzeichnung', async () => {
    const [image] = await renderProjectStills(root, testConfig, slug, [3]);
    expect(isBluish(average(await readRegion(image, VIDEO_AREA)))).toBe(true);
    expect(isBluish(average(await readRegion(image, BANNER_AREA)))).toBe(true);
  });
});

describe('Arbeitskopie', () => {
  it('ist nach allen Läufen unverändert', async () => {
    expect(await fingerprintFile(paths.workingVideo)).toEqual(workingBefore);
  });
});
