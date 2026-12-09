import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {fingerprintFile, writeJsonAtomic, type FileFingerprint} from '../../src/services/files';
import {importMaterial} from '../../src/services/montage/material';
import {approveMontageProject, createMontageProject} from '../../src/services/montage/montage';
import {prepareMontage} from '../../src/services/montage/prepareMontage';
import {renderMontage} from '../../src/services/montage/renderMontage';
import {projectPaths, type ProjectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import {renderComposition} from '../../src/services/render/renderCore';
import type {RenderProjectResult} from '../../src/services/render/renderProject';
import {exportReportSchema} from '../../src/shared/exportReport';
import {MONTAGE_COMPOSITION_ID} from '../../src/shared/format';
import type {Montage} from '../../src/shared/montage';
import {montagePropsSchema} from '../../src/shared/montageProps';
import {testConfig} from '../testConfig';
import {createTestClip, readMonoSamples, rms, toneLevel} from './helpers';

// Der Ton einer Montage von der Schnittliste bis zum fertigen Video. Der Clip "halb" klingt durchgehend mit 440 Hz.
// Drei Ausschnitte von je 2 s: der erste 12 dB leiser, der zweite unverändert, der dritte 6 dB lauter.
// Dazu eine Musik mit 880 Hz (von 0,5 bis 2,5 s, 6 dB leiser, ein- und ausgeblendet) und ein Geräusch mit 1320 Hz
// (Mono, 44,1 kHz, MP3, von 4,25 bis 5,25 s). An den drei Tonhöhen lässt sich ablesen, was wo wie laut zu hören ist.
const repoRoot = path.resolve(__dirname, '..', '..');
const APPROVED_AT = '2026-12-08T15:00:00.000Z';
const ORIGINAL = 440;
const MUSIC = 880;
const NOISE = 1320;
const MUSIC_FILE = 'Ton 880 ü.wav';
const NOISE_FILE = 'klick.mp3';

const clips: Montage['clips'] = [
  {id: 'c01', project: 'halb', startSec: 0, endSec: 2, note: 'leiser', gainDb: -12},
  {id: 'c02', project: 'halb', startSec: 2, endSec: 4, note: 'unverändert'},
  {id: 'c03', project: 'halb', startSec: 4, endSec: 6, note: 'lauter', gainDb: 6},
];
const audio: Montage['audio'] = [
  {id: 'm1', clip: 'c01', offsetSec: 0.5, file: MUSIC_FILE, fromSec: 0.5, durationSec: 2, gainDb: -6, fadeInSec: 0.5, fadeOutSec: 0.5, note: 'Musik'},
  {id: 'g1', clip: 'c03', offsetSec: 0.25, file: NOISE_FILE, fromSec: 0, gainDb: 0, fadeInSec: 0, fadeOutSec: 0, note: 'Geräusch'},
];

let workDir: string;
let root: string;
let slug: string;
let paths: ProjectPaths;
let untouched: {file: string; before: FileFingerprint}[];

async function writeMontage(change: Partial<Montage>): Promise<void> {
  await writeJsonAtomic(paths.montageFile, {...JSON.parse(await fs.readFile(paths.montageFile, 'utf8')), ...change});
}

async function sine(file: string, frequency: number, seconds: number, extra: string[]): Promise<string> {
  await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=48000:duration=${seconds}`, ...extra, file]);
  return file;
}

/** Was vom Ton einer Datei zu erwarten ist, gemessen am unveränderten Originalton im zweiten Ausschnitt. */
async function measure(video: string) {
  const samples = await readMonoSamples(video);
  const reference = toneLevel(samples, 2.6, 3.6, ORIGINAL);
  const relative = (from: number, to: number, frequency: number) => toneLevel(samples, from, to, frequency) / reference;
  return {samples, reference, relative};
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio montage ton ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(path.join(root, 'config'), {recursive: true});
  await fs.copyFile(path.join(repoRoot, 'config', 'design.json'), path.join(root, 'config', 'design.json'));
  await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});

  const clip = path.join(workDir, 'Quell Ordner ü', 'Zwei Hälften.mp4');
  await createTestClip(clip, 6);
  await importVideo(root, testConfig, {sourcePath: clip, name: 'Halb'});

  slug = (await createMontageProject(root, 'Mit Ton')).id;
  paths = projectPaths(root, slug);
  const music = await sine(path.join(workDir, 'Quell Ordner ü', MUSIC_FILE), MUSIC, 3, ['-ac', '2', '-c:a', 'pcm_s16le']);
  const noise = await sine(path.join(workDir, 'Quell Ordner ü', NOISE_FILE), NOISE, 1, ['-ar', '44100', '-ac', '1', '-c:a', 'libmp3lame']);
  await importMaterial(root, testConfig, slug, music);
  await importMaterial(root, testConfig, slug, noise);
  await writeMontage({clips, audio});

  const files = [projectPaths(root, 'halb').workingVideo, music, noise, path.join(paths.materialDir, MUSIC_FILE), path.join(paths.materialDir, NOISE_FILE)];
  untouched = await Promise.all(files.map(async (file) => ({file, before: await fingerprintFile(file)})));
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('Vorbereitung einer Montage mit Ton', () => {
  it('trennt die Angaben fürs Rendern von denen für die Vorschau', async () => {
    const prepared = await prepareMontage(root, testConfig, slug);
    await prepared.server.close();

    // Gerendert wird der unveränderte Originalton, gemischt wird danach.
    expect(prepared.props.audio).toEqual([]);
    expect(prepared.props.clips.every((clip) => clip.volume === undefined)).toBe(true);

    // Die Vorschau spielt Musik, Geräusche und Lautstärken selbst.
    expect(prepared.previewProps.clips.map((clip) => clip.volume)).toEqual([expect.closeTo(0.2512, 4), undefined, expect.closeTo(1.9953, 4)]);
    expect(prepared.previewProps.audio).toEqual([
      {id: 'm1', src: expect.stringMatching(/\/projects\/mit-ton\/material\/Ton%20880%20%C3%BC\.wav$/), startSec: 0.5, fromSec: 0.5, durationSec: 2, volume: expect.closeTo(0.5012, 4), fadeInSec: 0.5, fadeOutSec: 0.5},
      {id: 'g1', src: expect.stringMatching(/\/projects\/mit-ton\/material\/klick\.mp3$/), startSec: 4.25, fromSec: 0, durationSec: expect.closeTo(1, 1), volume: 1, fadeInSec: 0, fadeOutSec: 0},
    ]);
    expect({...prepared.previewProps, audio: [], clips: prepared.props.clips}).toEqual(prepared.props);

    expect(prepared.audio).toBe(true);
    expect(prepared.sound).toEqual({
      clipGains: [
        {clip: 'c01', startSec: 0, gainDb: -12},
        {clip: 'c02', startSec: 2, gainDb: 0},
        {clip: 'c03', startSec: 4, gainDb: 6},
      ],
      tracks: [
        {id: 'm1', file: MUSIC_FILE, path: path.join(paths.materialDir, MUSIC_FILE), channels: 2, startSec: 0.5, fromSec: 0.5, durationSec: 2, gainDb: -6, fadeInSec: 0.5, fadeOutSec: 0.5},
        {id: 'g1', file: NOISE_FILE, path: path.join(paths.materialDir, NOISE_FILE), channels: 1, startSec: 4.25, fromSec: 0, durationSec: expect.closeTo(1, 1), gainDb: 0, fadeInSec: 0, fadeOutSec: 0},
      ],
    });
  });
});

describe('Entwurf einer Montage mit Ton', () => {
  let draft: RenderProjectResult;
  let sound: Awaited<ReturnType<typeof measure>>;

  beforeAll(async () => {
    draft = await renderMontage(root, testConfig, slug, {draft: true});
    sound = await measure(draft.output);
  });

  it('entsteht ohne Freigabe und besteht die Prüfung der Datei', () => {
    expect(draft.output).toBe(path.join(paths.rendersDir, `${slug}-entwurf-v001.mp4`));
    expect(draft.report).toMatchObject({kind: 'draft', loudness: null});
    expect(draft.report.verification).toEqual({ok: true, problems: []});
    expect(draft.report.outputInfo.audio).not.toBeNull();
    expect(draft.report.montage).toMatchObject({approved: false, fadeMs: null});
  });

  it('stellt die Lautstärke des Originaltons je Ausschnitt ein', () => {
    expect(sound.reference).toBeGreaterThan(2000);
    expect(sound.relative(0.6, 1.6, ORIGINAL)).toBeCloseTo(10 ** (-12 / 20), 1);
    expect(sound.relative(4.6, 5.6, ORIGINAL)).toBeCloseTo(10 ** (6 / 20), 1);
  });

  it('legt die Musik an ihre Stelle, mit ihrer Lautstärke und ein- und ausgeblendet', () => {
    const level = 10 ** (-6 / 20);
    expect(sound.relative(0.1, 0.4, MUSIC)).toBeLessThan(0.01);
    // Mitten in der Einblendung (0,5 bis 1,0 s) ist die Musik halb so laut.
    expect(sound.relative(0.7, 0.8, MUSIC)).toBeCloseTo(level / 2, 1);
    expect(sound.relative(1.1, 1.9, MUSIC)).toBeCloseTo(level, 1);
    // Mitten in der Ausblendung (2,0 bis 2,5 s) ebenfalls.
    expect(sound.relative(2.2, 2.3, MUSIC)).toBeCloseTo(level / 2, 1);
    expect(sound.relative(2.6, 2.9, MUSIC)).toBeLessThan(0.01);
  });

  it('legt das Geräusch an seine Stelle: eine Mono-Datei in voller Lautstärke', () => {
    expect(sound.relative(4.0, 4.2, NOISE)).toBeLessThan(0.02);
    // Der Ton des Testclips ist eine Stereo-Datei, die FFmpeg aus einem Mono-Ton gemacht hat: je Kanal 3 dB leiser.
    // Das Geräusch ist Mono und kommt unverändert auf beide Kanäle, ist also 3 dB lauter als der Vergleichston.
    // Die MP3-Kodierung nimmt ihm 0,4 dB (an der Datei gemessen: -21,5 statt -21,1 dB).
    expect(sound.relative(4.4, 5.1, NOISE)).toBeCloseTo(Math.SQRT2 * 10 ** (-0.4 / 20), 1);
    expect(sound.relative(5.4, 5.9, NOISE)).toBeLessThan(0.02);
  });

  it('hält im Bericht fest, was gemischt wurde', () => {
    expect(draft.report.montage!.sound).toEqual({
      clipGains: [
        {clip: 'c01', startSec: 0, gainDb: -12},
        {clip: 'c02', startSec: 2, gainDb: 0},
        {clip: 'c03', startSec: 4, gainDb: 6},
      ],
      tracks: [
        {id: 'm1', file: `projects/${slug}/material/${MUSIC_FILE}`, startSec: 0.5, fromSec: 0.5, durationSec: 2, gainDb: -6, fadeInSec: 0.5, fadeOutSec: 0.5},
        {id: 'g1', file: `projects/${slug}/material/${NOISE_FILE}`, startSec: 4.25, fromSec: 0, durationSec: expect.closeTo(1, 1), gainDb: 0, fadeInSec: 0, fadeOutSec: 0},
      ],
    });
  });

  it('entsteht auch, wenn eine Tondatei fehlt: ohne diese Spur und mit dem Fehler als Hinweis', async () => {
    const broken = (await createMontageProject(root, 'Ton fehlt')).id;
    await writeJsonAtomic(projectPaths(root, broken).montageFile, {
      ...JSON.parse(await fs.readFile(projectPaths(root, broken).montageFile, 'utf8')),
      clips: [{id: 'c01', project: 'halb', startSec: 0, endSec: 1, note: ''}],
      audio: [{id: 'm1', clip: 'c01', offsetSec: 0, file: 'gibt-es-nicht.mp3'}],
    });

    const result = await renderMontage(root, testConfig, broken, {draft: true});

    expect(result.report.warnings.join('\n')).toMatch(/FEHLER in der Schnittliste: .*gibt-es-nicht\.mp3/);
    expect(result.report.montage!.sound).toBeUndefined();
    await expect(renderMontage(root, testConfig, broken)).rejects.toThrow(/gibt-es-nicht\.mp3/);
  });
});

describe('Vorschau einer Montage mit Ton', () => {
  it('spielt in der Komposition dieselbe Mischung: Lautstärken, Musik und Geräusch an ihrer Stelle', async () => {
    // Die Vorschau läuft im Browser. Hier rendert Remotion dieselben Angaben, damit sich messen lässt, was sie spielt.
    const prepared = await prepareMontage(root, testConfig, slug);
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-vorschau-'));
    try {
      const core = await renderComposition({
        root,
        config: testConfig,
        compositionId: MONTAGE_COMPOSITION_ID,
        inputProps: prepared.previewProps,
        audio: true,
        draft: true,
        prefix: 'vorschau-probe',
        targetDir: path.join(workDir, 'vorschau'),
        analysisDir: path.join(workDir, 'vorschau'),
        cutPoints: [],
        warnings: [],
        tempDir,
        started: Date.now(),
      });
      const sound = await measure(core.output);

      expect(sound.relative(0.6, 1.6, ORIGINAL)).toBeCloseTo(10 ** (-12 / 20), 1);
      expect(sound.relative(4.6, 5.6, ORIGINAL)).toBeCloseTo(10 ** (6 / 20), 1);
      expect(sound.relative(0.1, 0.4, MUSIC)).toBeLessThan(0.02);
      expect(sound.relative(1.1, 1.9, MUSIC)).toBeCloseTo(10 ** (-6 / 20), 1);
      expect(sound.relative(2.6, 2.9, MUSIC)).toBeLessThan(0.02);
      expect(sound.relative(4.0, 4.2, NOISE)).toBeLessThan(0.05);
      expect(sound.relative(4.4, 5.1, NOISE)).toBeGreaterThan(0.6);
    } finally {
      await prepared.server.close();
      await fs.rm(tempDir, {recursive: true, force: true});
    }
  });
});

describe('Fertiges Video einer Montage mit Ton', () => {
  let final: RenderProjectResult;
  let sound: Awaited<ReturnType<typeof measure>>;

  beforeAll(async () => {
    await approveMontageProject(root, testConfig, slug, {now: APPROVED_AT});
    final = await renderMontage(root, testConfig, slug);
    sound = await measure(final.output);
  });

  it('entsteht mit gemessener Lautheit und besteht die Prüfung der Datei', async () => {
    expect(final.output).toBe(path.join(paths.outputDir, `${slug}-v001.mp4`));
    expect(final.report.verification).toEqual({ok: true, problems: []});
    const loudness = final.report.loudness!;
    expect(loudness.fileLufs!).toBeGreaterThan(-15.5);
    expect(loudness.fileLufs!).toBeLessThan(-12.5);
    expect(loudness.fileTruePeakDb!).toBeLessThanOrEqual(loudness.truePeakLimitDb! + 0.05);
    const stored = exportReportSchema.parse(JSON.parse(await fs.readFile(final.reportFile, 'utf8')));
    expect(stored.montage).toMatchObject({approved: true, approvedAt: APPROVED_AT, fadeMs: 8});
    expect(stored.montage!.sound!.tracks.map((track) => track.id)).toEqual(['m1', 'g1']);
  });

  it('enthält Musik und Geräusch an ihrer Stelle', () => {
    expect(sound.relative(0.1, 0.4, MUSIC)).toBeLessThan(0.02);
    expect(sound.relative(1.1, 1.9, MUSIC)).toBeGreaterThan(0.3);
    expect(sound.relative(2.6, 2.9, MUSIC)).toBeLessThan(0.02);
    expect(sound.relative(4.0, 4.2, NOISE)).toBeLessThan(0.03);
    expect(sound.relative(4.4, 5.1, NOISE)).toBeGreaterThan(0.6);
    expect(sound.relative(5.4, 5.9, NOISE)).toBeLessThan(0.03);
  });

  it('blendet an den Schnittstellen nur den Originalton, die Musik läuft durch', () => {
    const {samples} = sound;
    // Am Schnitt bei 4 s spielt nur der Originalton: Er geht kurz auf null.
    expect(rms(samples, 4 - 0.0015, 4 + 0.0015)).toBeLessThan(0.35 * rms(samples, 3.85, 3.95));
    // Am Schnitt bei 2 s läuft die Musik: Im Fenster um den Schnitt ist sie so laut wie direkt davor.
    // Die Ausblendung der Musik beginnt bei 2 s und nimmt dem Fenster 2,5 %. Eine Tonblende am Schnitt nähme ihm weitere 8 %.
    const across = toneLevel(samples, 1.95, 2.05, MUSIC) / toneLevel(samples, 1.85, 1.95, MUSIC);
    expect(across).toBeGreaterThan(0.94);
    expect(across).toBeLessThan(1.02);
  });

  it('legt die Angaben zum Rendern ohne Ton ab: Der Ton steht im Bericht', async () => {
    const stored = montagePropsSchema.parse(JSON.parse(await fs.readFile(final.report.propsFile, 'utf8')));
    expect(stored.audio).toEqual([]);
    expect(stored.clips.every((clip) => clip.volume === undefined)).toBe(true);
    expect(stored.clips.map((clip) => clip.videoSrc)).toEqual(Array(3).fill('projects/halb/media/working.mp4'));
  });

  it('besteht den Prüfpunkt Ton der Qualitätsprüfung', () => {
    expect(final.qcError).toBeNull();
    const check = final.qc!.report.checks.find((entry) => entry.id === 'ton')!;
    expect(check.status).toBe('ok');
  });

  it('verweigert das fertige Video, sobald eine Tondatei ausgetauscht wurde', async () => {
    const target = path.join(paths.materialDir, NOISE_FILE);
    const kept = path.join(workDir, 'klick-original.mp3');
    await fs.rename(target, kept);
    await sine(target, 990, 1, ['-ar', '44100', '-ac', '1', '-c:a', 'libmp3lame']);
    try {
      await expect(renderMontage(root, testConfig, slug)).rejects.toThrow(/Tonmaterial ausgetauscht oder entfernt \(klick\.mp3\)/);
    } finally {
      await fs.rm(target, {force: true});
      await fs.rename(kept, target);
    }
    expect((await fs.readdir(paths.outputDir)).filter((name) => name.endsWith('.mp4'))).toEqual([`${slug}-v001.mp4`]);
  });
});

// Eine Mischung, deren Spitzen ein gleichmäßiges Anpassen der Lautheit verhindern: Der Ton des Clips läuft 8 s gleich laut durch,
// in den ersten 4 s liegt lautes Rauschen darüber, bei 6 s ein kurzer Knall weit über der Vollaussteuerung.
// Ohne Vorstufe passt loudnorm so eine Mischung gleitend an: Der laute Anfang wird leiser, das leise Ende lauter.
describe('Fertiges Video einer Mischung mit hohen Spitzen', () => {
  let hot: RenderProjectResult;
  let samples: Int16Array;

  beforeAll(async () => {
    const id = (await createMontageProject(root, 'Laute Mischung')).id;
    const hotPaths = projectPaths(root, id);
    const lavfi = async (name: string, source: string, extra: string[] = []) => {
      const file = path.join(workDir, 'Quell Ordner ü', name);
      await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', source, ...extra, '-c:a', 'pcm_s16le', file]);
      return file;
    };
    // Mono-Rauschen in voller Lautstärke auf beide Kanäle, der Knall gleich als Stereo-Datei: 50 ms Ton, danach Stille.
    const noise = await lavfi('rauschen.wav', 'anoisesrc=color=pink:amplitude=1:duration=4:sample_rate=48000:seed=11', ['-af', 'pan=stereo|c0=c0|c1=c0']);
    const bang = await lavfi('knall.wav', "aevalsrc='0.89*sin(2*PI*1000*t)*lt(t,0.05)|0.89*sin(2*PI*1000*t)*lt(t,0.05)':s=48000:d=0.2");
    await importMaterial(root, testConfig, id, noise);
    await importMaterial(root, testConfig, id, bang);
    await writeJsonAtomic(hotPaths.montageFile, {
      ...JSON.parse(await fs.readFile(hotPaths.montageFile, 'utf8')),
      clips: [
        {id: 'vorn', project: 'halb', startSec: 0, endSec: 4, note: 'mit Rauschen', gainDb: 6},
        {id: 'hinten', project: 'halb', startSec: 0, endSec: 4, note: 'mit Knall', gainDb: 6},
      ],
      audio: [
        {id: 'rauschen', clip: 'vorn', offsetSec: 0, file: 'rauschen.wav', fromSec: 0, gainDb: 3, fadeInSec: 0, fadeOutSec: 0, note: 'Rauschen'},
        {id: 'knall', clip: 'hinten', offsetSec: 2, file: 'knall.wav', fromSec: 0, gainDb: 6, fadeInSec: 0, fadeOutSec: 0, note: 'Knall'},
      ],
    });
    await approveMontageProject(root, testConfig, id, {now: APPROVED_AT});
    hot = await renderMontage(root, testConfig, id);
    samples = await readMonoSamples(hot.output);
  });

  it('macht alle Stellen um denselben Betrag leiser: Der Ton des Clips ist vorn und hinten gleich laut wie in der Mischung', () => {
    // In der Mischung ist der Ton überall gleich laut. Gleitend angepasst war er vorn 11 % leiser als hinten (gemessen: 0,890), jetzt 1,006.
    const frontToBack = toneLevel(samples, 1, 3, ORIGINAL) / toneLevel(samples, 6.5, 7.5, ORIGINAL);
    expect(frontToBack).toBeGreaterThan(0.97);
    expect(frontToBack).toBeLessThan(1.05);
  });

  it('trifft die Ziellautheit und hält den Spitzenpegel ein', () => {
    const loudness = hot.report.loudness!;
    expect(hot.report.verification).toEqual({ok: true, problems: []});
    expect(loudness.normalization).toBe('linear');
    // Vor der Kodierung liegt der Ton auf -14,0 LUFS. AAC mit den 128 kbit/s der Tests nimmt dem Rauschen 0,27 LU (gemessen: -14,25).
    expect(loudness.fileLufs!).toBeGreaterThan(-14.5);
    expect(loudness.fileLufs!).toBeLessThan(-13.8);
    expect(loudness.fileTruePeakDb!).toBeLessThanOrEqual(loudness.truePeakLimitDb! + 0.05);
  });

  it('hält im Bericht fest, dass ein Begrenzer die Spitzen gehalten hat, und nennt die Werte der Mischung', () => {
    const loudness = hot.report.loudness!;
    // Eingang sind Lautheit und Spitze der Mischung, nicht die des schon begrenzten Tons.
    expect(loudness.inputTruePeakDb!).toBeGreaterThan(3);
    expect(loudness.inputLufs!).toBeGreaterThan(-12);
    expect(loudness.peakHold).toMatchObject({gainDb: expect.any(Number), limitDb: expect.any(Number), passes: expect.any(Number)});
    expect(loudness.peakHold!.limitDb).toBeLessThanOrEqual(-1.3);
    expect(loudness.peakHold!.reductionDb).toBeGreaterThan(2);
    expect(hot.report.warnings.join(' ')).not.toMatch(/gleitend/);
  });
});

describe('Clips und Tonmaterial', () => {
  it('sind nach allen Läufen unverändert', async () => {
    for (const {file, before} of untouched) {
      expect(await fingerprintFile(file), file).toEqual(before);
    }
  });
});
