import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {fingerprintFile} from '../../src/services/files';
import {runFileQc} from '../../src/services/qc/fileQc';
import {fileQcReportSchema, QC_CHECK_IDS, type FileQcReport, type QcCheck, type QcCheckId} from '../../src/shared/qc';
import {testConfig} from '../testConfig';

// Die Prüfung einer Datei, die nicht aus dem Studio stammt (zum Beispiel eine Montage aus FFmpeg).
// Die Prüflinge entstehen hier mit FFmpeg, jeder mit genau einer Eigenschaft, die der Bericht melden soll.
const SECONDS = 3;

let workDir: string;
let root: string;

interface Recipe {
  size?: string;
  /** Verstärkung des Sinustons in dB. Ohne Verstärkung liegt er bei rund −21,8 LUFS. */
  gainDb?: number;
  /** Schwarzbild von Sekunde 1 bis 2,2. */
  black?: boolean;
  audio?: boolean;
}

/** Ein ruhig wandernder Farbverlauf mit Sinuston, als MP4 mit H.264 und AAC. */
async function makeVideo(file: string, recipe: Recipe = {}) {
  await fs.mkdir(path.dirname(file), {recursive: true});
  const withAudio = recipe.audio ?? true;
  await run('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `gradients=s=${recipe.size ?? '1080x1920'}:r=30:d=${SECONDS}:c0=0x1e3c72:c1=0x2a9d8f:nb_colors=2:seed=7:speed=0.05`,
    ...(withAudio ? ['-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${SECONDS}`] : []),
    ...(recipe.black ? ['-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='between(t,1,2.2)'"] : []),
    ...(withAudio && recipe.gainDb !== undefined ? ['-af', `volume=${recipe.gainDb}dB`] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-g', '30',
    ...(withAudio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'] : []),
    '-movflags', '+faststart', '-t', String(SECONDS),
    file,
  ]);
}

const checkOf = (report: FileQcReport, id: QcCheckId): QcCheck => report.checks.find((check) => check.id === id)!;
const montage = (name: string) => path.join(root, 'output', 'montage', name);

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio dateiprüfung ü-'));
  root = path.join(workDir, 'studio');
  // Lautheit am Ziel von −14 LUFS: der Sinuston um 7,8 dB angehoben.
  await makeVideo(montage('gut.mp4'), {gainDb: 7.8});
  await makeVideo(montage('klein.mp4'), {gainDb: 7.8, size: '540x960'});
  await makeVideo(montage('leise.mp4'));
  await makeVideo(montage('laut.mp4'), {gainDb: 20.4});
  await makeVideo(montage('schwarz.mp4'), {gainDb: 7.8, black: true});
  await makeVideo(path.join(workDir, 'woanders', 'Ohne Ton.mp4'), {audio: false});
}, 120_000);

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('runFileQc', () => {
  it('prüft Format, Ton und Bild einer fremden Datei und überspringt, was nur ein Export des Studios belegen kann', async () => {
    const file = montage('gut.mp4');
    const before = await fingerprintFile(file);
    const progress: number[] = [];

    const {report, reportFile} = await runFileQc(root, testConfig, file, {onProgress: (percent) => progress.push(percent)});

    expect(report.checks.map((check) => check.id)).toEqual([...QC_CHECK_IDS]);
    expect(checkOf(report, 'format')).toMatchObject({status: 'ok'});
    expect(checkOf(report, 'format').summary).toContain('1080 × 1920');
    expect(checkOf(report, 'ton').status).toBe('ok');
    // Gemessen wird gegen die Vorgaben der Einstellungen, nicht gegen einen Exportbericht.
    expect(checkOf(report, 'ton').summary).toMatch(/Lautheit −1[34](,\d)? LUFS \(Ziel −14\), Spitze −1[23](,\d)? dBTP \(Grenze −1\)\./);
    expect(checkOf(report, 'bildfehler').summary).toBe('Keine schwarzen oder eingefrorenen Abschnitte.');
    for (const id of ['untertitel', 'bildausschnitt', 'einblendungen', 'ablauf'] as const) {
      expect(checkOf(report, id).status).toBe('uebersprungen');
    }
    expect(report.status).toBe('ok');
    expect(report).toMatchObject({version: 1, file, fileName: 'gut.mp4'});

    expect(reportFile).toBe(path.join(root, 'analysis', 'montage', 'gut.dateipruefung.json'));
    expect(fileQcReportSchema.parse(JSON.parse(await fs.readFile(reportFile, 'utf8')))).toEqual(report);
    // Die Prüfung liest nur: Die Datei bleibt, wie sie ist, und neben ihr entsteht nichts.
    expect(await fingerprintFile(file)).toEqual(before);
    expect((await fs.readdir(path.dirname(file))).sort()).toEqual(['gut.mp4', 'klein.mp4', 'laut.mp4', 'leise.mp4', 'schwarz.mp4']);
    expect(progress.at(-1)).toBe(100);
    expect([...progress].sort((a, b) => a - b)).toEqual(progress);
  });

  it('meldet eine Bildgröße neben dem Zielformat als Fehler', async () => {
    const {report} = await runFileQc(root, testConfig, montage('klein.mp4'));
    const format = checkOf(report, 'format');
    expect(format.status).toBe('fehler');
    expect(format.findings).toEqual(['Die Bildgröße ist 540 × 960 statt 1080 × 1920.']);
    expect(report.status).toBe('fehler');
  });

  it('weist auf eine Lautheit neben dem Ziel der Einstellungen hin', async () => {
    const {report} = await runFileQc(root, testConfig, montage('leise.mp4'));
    const audio = checkOf(report, 'ton');
    expect(audio.status).toBe('warnung');
    expect(audio.findings.join(' ')).toMatch(/Die Lautheit ist \d,\d LU leiser als das Ziel\./);
    expect(report.status).toBe('warnung');
  });

  it('meldet einen Spitzenpegel über der Grenze der Einstellungen als Fehler', async () => {
    const {report} = await runFileQc(root, testConfig, montage('laut.mp4'));
    const audio = checkOf(report, 'ton');
    expect(audio.status).toBe('fehler');
    expect(audio.findings.join(' ')).toMatch(/Spitzenpegel liegt mit .* dBTP über der Grenze von −1 dBTP/);
  });

  it('weist auf einen schwarzen Abschnitt hin, ohne ihn als Fehler zu werten', async () => {
    const {report} = await runFileQc(root, testConfig, montage('schwarz.mp4'));
    const faults = checkOf(report, 'bildfehler');
    expect(faults.status).toBe('warnung');
    expect(faults.findings.join(' ')).toContain('Schwarzbild von 0:01');
    expect(report.status).toBe('warnung');
  });

  it('prüft auch eine Datei außerhalb des Studios und überspringt den Ton, wenn sie keinen hat', async () => {
    const file = path.join(workDir, 'woanders', 'Ohne Ton.mp4');
    const {report, reportFile} = await runFileQc(root, testConfig, file);
    expect(checkOf(report, 'format').status).toBe('ok');
    expect(checkOf(report, 'ton')).toMatchObject({status: 'uebersprungen', summary: 'Das Video hat keinen Ton.'});
    expect(reportFile).toBe(path.join(root, 'analysis', 'dateipruefung', 'ohne-ton.dateipruefung.json'));
    expect(await fs.readdir(path.dirname(file))).toEqual(['Ohne Ton.mp4']);
  });

  it('ersetzt bei einem erneuten Lauf den vorigen Bericht', async () => {
    const first = await runFileQc(root, testConfig, montage('gut.mp4'));
    const second = await runFileQc(root, testConfig, montage('gut.mp4'));
    expect(second.reportFile).toBe(first.reportFile);
    expect((await fs.readdir(path.dirname(second.reportFile))).filter((name) => name.startsWith('gut.'))).toEqual(['gut.dateipruefung.json']);
  });

  it('sagt verständlich, wenn es die Datei nicht gibt', async () => {
    await expect(runFileQc(root, testConfig, montage('fehlt.mp4'))).rejects.toThrow(/Die Datei gibt es nicht/);
  });

  it('sagt verständlich, wenn die Datei kein Video ist', async () => {
    const text = path.join(workDir, 'woanders', 'notiz.txt');
    await fs.writeFile(text, 'kein Video', 'utf8');
    await expect(runFileQc(root, testConfig, text)).rejects.toThrow(/kein Video, das sich prüfen lässt/);
    await fs.rm(text);
  });
});
