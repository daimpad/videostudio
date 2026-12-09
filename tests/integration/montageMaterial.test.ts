import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {fingerprintFile, writeJsonAtomic} from '../../src/services/files';
import {importMaterial, listMaterial} from '../../src/services/montage/material';
import {approveMontageProject, createMontageProject, loadMontage, readMontage} from '../../src/services/montage/montage';
import {projectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import type {Montage} from '../../src/shared/montage';
import {testConfig} from '../testConfig';

// Musik und Geräusche einer Montage: Material als Kopie ins Projekt, Prüfung gegen die echten Dateien, Freigabe mit Prüfsumme.
// Echtes FFmpeg. Ein Clip von 6 s, eine Musik von 3 s (MP3), ein Geräusch von 1 s (WAV, andere Abtastrate, eine Spur).
const config = testConfig;
const T0 = '2026-12-08T10:00:00.000Z';
const T1 = '2026-12-08T10:05:00.000Z';

let workDir: string;
let root: string;
let sourceDir: string;
let music: string;
let noise: string;
let otherMusic: string;
let picture: string;
let photo: string;
let otherPicture: string;

const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));

const clips: Montage['clips'] = [
  {id: 'c01', project: 'clip', startSec: 0, endSec: 2, note: ''},
  {id: 'c02', project: 'clip', startSec: 4, endSec: 6, note: ''},
];

async function newMontage(name: string, change: Record<string, unknown> = {}): Promise<string> {
  const montage = await createMontageProject(root, name, {now: T0});
  const file = projectPaths(root, montage.id).montageFile;
  await writeJsonAtomic(file, {...(await readJson(file)), clips, ...change});
  return montage.id;
}

const tone = (file: string, frequency: number, seconds: number, extra: string[] = []) =>
  run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=44100:duration=${seconds}`, ...extra, file]);

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio material ü-'));
  root = path.join(workDir, 'studio');
  sourceDir = path.join(workDir, 'Musik Ordner ü');
  await fs.mkdir(root, {recursive: true});
  await fs.mkdir(path.join(sourceDir, 'anders'), {recursive: true});

  const clip = path.join(workDir, 'Clip.mp4');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    clip,
  ]);
  await importVideo(root, config, {sourcePath: clip, name: 'Clip'});

  music = path.join(sourceDir, 'Musik für die Brücke.mp3');
  noise = path.join(sourceDir, 'hupe.wav');
  otherMusic = path.join(sourceDir, 'anders', 'Musik für die Brücke.mp3');
  await tone(music, 660, 3, ['-c:a', 'libmp3lame', '-b:a', '128k']);
  await tone(noise, 880, 1, ['-ac', '1']);
  await tone(otherMusic, 330, 2, ['-c:a', 'libmp3lame', '-b:a', '128k']);

  // Ein Bild mit Transparenz (400 × 300), ein Foto (640 × 360) und ein anderes Bild unter demselben Namen.
  picture = path.join(sourceDir, 'Grabstein ü.png');
  photo = path.join(sourceDir, 'skizze.jpg');
  otherPicture = path.join(sourceDir, 'anders', 'Grabstein ü.png');
  const still = (file: string, source: string, extra: string[] = []) =>
    run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', source, '-frames:v', '1', ...extra, file]);
  await still(picture, 'color=c=red@0.5:s=400x300,format=rgba');
  await still(photo, 'testsrc2=size=640x360');
  await still(otherPicture, 'color=c=blue:s=200x100,format=rgba');
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('importMaterial', () => {
  it('legt eine Kopie in den Materialordner der Montage und lässt die Quelle, wie sie ist', async () => {
    const slug = await newMontage('Kopie');
    const before = await fingerprintFile(music);

    const result = await importMaterial(root, config, slug, music);

    const target = path.join(projectPaths(root, slug).materialDir, 'Musik für die Brücke.mp3');
    expect(result).toMatchObject({file: 'Musik für die Brücke.mp3', target, copied: true});
    expect(result.durationSec).toBeGreaterThan(2.9);
    expect(result.durationSec).toBeLessThan(3.2);
    expect((await fingerprintFile(target)).sha256).toBe(before.sha256);
    expect(await fingerprintFile(music)).toEqual(before);
    expect(await fs.readdir(projectPaths(root, slug).materialDir)).toEqual(['Musik für die Brücke.mp3']);
  });

  it('ersetzt nie eine vorhandene Datei: Dieselbe Datei noch einmal ist in Ordnung, eine andere unter demselben Namen nicht', async () => {
    const slug = await newMontage('Nie ersetzen');
    const first = await importMaterial(root, config, slug, music);
    const stored = await fingerprintFile(first.target);

    const again = await importMaterial(root, config, slug, music);
    expect(again).toMatchObject({file: first.file, copied: false});

    await expect(importMaterial(root, config, slug, otherMusic)).rejects.toThrow(/liegt schon eine andere Datei[\s\S]*--name/);
    expect(await fingerprintFile(first.target)).toEqual(stored);

    const renamed = await importMaterial(root, config, slug, otherMusic, {name: 'Musik ruhig.mp3'});
    expect(renamed).toMatchObject({file: 'Musik ruhig.mp3', copied: true});
    expect((await fs.readdir(projectPaths(root, slug).materialDir)).sort()).toEqual(['Musik für die Brücke.mp3', 'Musik ruhig.mp3']);
  });

  it('nimmt nur Tondateien an', async () => {
    const slug = await newMontage('Nur Ton');
    const text = path.join(sourceDir, 'notiz.mp3');
    await fs.writeFile(text, 'das ist kein Ton', 'utf8');

    await expect(importMaterial(root, config, slug, text)).rejects.toThrow(/lässt sich nicht als Ton lesen/);
    await expect(importMaterial(root, config, slug, path.join(workDir, 'Clip.mp4'))).rejects.toThrow(/mp3, wav, m4a, flac, ogg/);
    await expect(importMaterial(root, config, slug, music, {name: '../raus.mp3'})).rejects.toThrow(/ohne Ordner/);
    await expect(importMaterial(root, config, slug, path.join(sourceDir, 'gibt-es-nicht.mp3'))).rejects.toThrow(/nicht gefunden/);
    await expect(fs.readdir(projectPaths(root, slug).materialDir)).rejects.toThrow();
  });

  it('gehört zu einer Montage, nicht zu einem Clip-Projekt', async () => {
    await expect(importMaterial(root, config, 'clip', music)).rejects.toThrow(/Montage nicht gefunden/);
    await expect(importMaterial(root, config, 'gibt-es-nicht', music)).rejects.toThrow(/Montage nicht gefunden/);
    await expect(fs.access(projectPaths(root, 'clip').materialDir)).rejects.toThrow();
  });
});

describe('listMaterial', () => {
  it('nennt die Tondateien einer Montage mit ihrer Länge', async () => {
    const slug = await newMontage('Liste');
    expect(await listMaterial(root, config, slug)).toEqual([]);

    await importMaterial(root, config, slug, noise);
    await importMaterial(root, config, slug, music);

    const files = await listMaterial(root, config, slug);
    expect(files.map((entry) => entry.file)).toEqual(['hupe.wav', 'Musik für die Brücke.mp3']);
    expect(files[0].durationSec).toBeCloseTo(1, 2);
    expect(files[0].sizeBytes).toBeGreaterThan(40000);
  });
});

describe('Schnittliste mit Ton', () => {
  const audio = [
    {id: 'm1', clip: 'c01', offsetSec: 0.5, file: 'Musik für die Brücke.mp3', gainDb: -6, fadeOutSec: 0.5, note: 'Musik'},
    {id: 'h1', clip: 'c02', offsetSec: 0.25, file: 'hupe.wav', durationSec: 0.5},
  ];

  it('prüft die Tonspuren gegen die Dateien im Materialordner und legt sie in die Zeit des Videos', async () => {
    const slug = await newMontage('Mit Ton', {audio});
    await importMaterial(root, config, slug, music);
    await importMaterial(root, config, slug, noise);

    const state = await readMontage(root, config, slug);

    // Der Clip dieser Probe ist nicht transkribiert, das ist der einzige Befund.
    expect(state.check.findings.map((finding) => finding.code)).toEqual(['kein-transkript']);
    expect(state.check.audio.map((track) => [track.id, track.startSec])).toEqual([['m1', 0.5], ['h1', 2.25]]);
    // Die Musik ist 3 s lang und läuft über den Schnitt bei 2 s hinweg.
    expect(state.check.audio[0].durationSec).toBeGreaterThan(2.9);
    expect(state.check.audio[0].durationSec).toBeLessThan(3.2);
    expect(state.check.audio[1].durationSec).toBe(0.5);
    expect(state.material.get('hupe.wav')).toMatchObject({exists: true, path: path.join(state.paths.materialDir, 'hupe.wav')});
    expect(state.current.material).toEqual([
      {file: 'Musik für die Brücke.mp3', sizeBytes: expect.any(Number), sha256: (await fingerprintFile(music)).sha256},
      {file: 'hupe.wav', sizeBytes: expect.any(Number), sha256: (await fingerprintFile(noise)).sha256},
    ]);
    expect(state.text).toContain('Tonspur "m1" an c01');
    expect(state.text).toContain('Tonspur "h1" an c02, 0,25 s nach dessen Beginn (im Video ab 2,25 s), 0,5 s lang: hupe.wav');
  });

  it('meldet fehlendes Material als Fehler und gibt die Schnittliste damit nicht frei', async () => {
    const slug = await newMontage('Ohne Material', {audio});
    await importMaterial(root, config, slug, music);

    const state = await readMontage(root, config, slug);
    const errors = state.check.findings.filter((finding) => finding.level === 'fehler');
    expect(errors.map((finding) => finding.code)).toEqual(['ton']);
    expect(errors[0].message).toContain(`studio montage material ${slug}`);
    expect(state.current.material.map((entry) => entry.file)).toEqual(['Musik für die Brücke.mp3']);

    await expect(approveMontageProject(root, config, slug, {now: T1})).rejects.toThrow(/nicht freigegeben[\s\S]*hupe\.wav/);
  });

  it('hält bei der Freigabe fest, für welche Dateien sie gilt, und gilt nicht mehr, wenn eine ausgetauscht wird', async () => {
    const slug = await newMontage('Freigabe mit Ton', {audio});
    await importMaterial(root, config, slug, music);
    const stored = (await importMaterial(root, config, slug, noise)).target;

    const approved = await approveMontageProject(root, config, slug, {now: T1});
    expect(approved.approval).toEqual({approved: true, approvedAt: T1});
    expect((await loadMontage(root, slug)).approval.material).toEqual(approved.current.material);
    expect((await readMontage(root, config, slug)).approval).toEqual({approved: true, approvedAt: T1});

    // Jemand legt von Hand eine andere Datei unter demselben Namen in den Ordner.
    await tone(stored, 220, 1, ['-ac', '1']);
    const state = await readMontage(root, config, slug);
    expect(state.approval).toMatchObject({approved: false, reason: 'veraltet'});
    expect(state.approval.approved === false && state.approval.message).toContain('hupe.wav');
  });

  it('nimmt die Freigabe zurück, wenn eine Tonspur geändert wird', async () => {
    const slug = await newMontage('Ton geändert', {audio});
    await importMaterial(root, config, slug, music);
    await importMaterial(root, config, slug, noise);
    await approveMontageProject(root, config, slug, {now: T1});

    const file = projectPaths(root, slug).montageFile;
    const saved = await readJson(file);
    await writeJsonAtomic(file, {...saved, audio: [{...saved.audio[0], gainDb: -3}, saved.audio[1]]});

    expect((await readMontage(root, config, slug)).approval).toMatchObject({approved: false, reason: 'geaendert'});
  });
});

describe('Bildmaterial', () => {
  it('legt ein Bild als Kopie in den Materialordner und nennt seine Größe', async () => {
    const slug = await newMontage('Bild Kopie');
    const before = await fingerprintFile(picture);

    const result = await importMaterial(root, config, slug, picture);

    const target = path.join(projectPaths(root, slug).materialDir, 'Grabstein ü.png');
    expect(result).toEqual({file: 'Grabstein ü.png', target, kind: 'bild', durationSec: null, picture: {width: 400, height: 300}, copied: true});
    expect((await fingerprintFile(target)).sha256).toBe(before.sha256);
    expect(await fingerprintFile(picture)).toEqual(before);
  });

  it('nennt bei einer Tondatei weiter die Länge und keine Bildgröße', async () => {
    const slug = await newMontage('Ton bleibt Ton');
    expect(await importMaterial(root, config, slug, noise)).toMatchObject({file: 'hupe.wav', kind: 'ton', picture: null, copied: true});
  });

  it('ersetzt auch ein Bild nie und nimmt nur an, was sich als Bild lesen lässt', async () => {
    const slug = await newMontage('Bild nie ersetzen');
    const first = await importMaterial(root, config, slug, picture);
    const stored = await fingerprintFile(first.target);

    expect(await importMaterial(root, config, slug, picture)).toMatchObject({copied: false, picture: {width: 400, height: 300}});
    await expect(importMaterial(root, config, slug, otherPicture)).rejects.toThrow(/liegt schon eine andere Datei[\s\S]*--name/);
    expect(await fingerprintFile(first.target)).toEqual(stored);

    const text = path.join(sourceDir, 'notiz.png');
    await fs.writeFile(text, 'das ist kein Bild', 'utf8');
    await expect(importMaterial(root, config, slug, text)).rejects.toThrow(/lässt sich nicht als Bild lesen/);
    // Der Name entscheidet, als was eine Datei gelesen wird: Ein Bild unter einem Namen für Ton ist kein Ton.
    await expect(importMaterial(root, config, slug, picture, {name: 'grabstein.mp3'})).rejects.toThrow(/lässt sich nicht als Ton lesen/);
    await expect(importMaterial(root, config, slug, path.join(workDir, 'Clip.mp4'))).rejects.toThrow(/png, webp, jpg, jpeg/);
  });

  it('listet Ton und Bilder mit dem, was man über sie wissen muss', async () => {
    const slug = await newMontage('Liste mit Bildern');
    await importMaterial(root, config, slug, photo);
    await importMaterial(root, config, slug, noise);
    await importMaterial(root, config, slug, picture);

    const files = await listMaterial(root, config, slug);
    expect(files.map((entry) => [entry.file, entry.kind, entry.picture])).toEqual([
      ['Grabstein ü.png', 'bild', {width: 400, height: 300}],
      ['hupe.wav', 'ton', null],
      ['skizze.jpg', 'bild', {width: 640, height: 360}],
    ]);
    expect(files[0].durationSec).toBeNull();
    expect(files[1].durationSec).toBeCloseTo(1, 2);
  });
});

describe('Schnittliste mit Bildern', () => {
  const images = [
    {id: 'b1', clip: 'c01', offsetSec: 0.5, file: 'Grabstein ü.png', width: 520, centerX: 700, centerY: 800, motion: 'fallen', note: 'Grabstein'},
    {id: 'b2', clip: 'c02', file: 'skizze.jpg', width: 960, borderPx: 12, durationSec: 1},
  ];

  it('legt die Bilder mit ihrer wahren Größe in ihre Ausschnitte und nimmt sie in die Freigabe auf', async () => {
    const slug = await newMontage('Mit Bildern', {images});
    await importMaterial(root, config, slug, picture);
    await importMaterial(root, config, slug, photo);

    const state = await readMontage(root, config, slug);

    expect(state.check.findings.map((finding) => finding.code)).toEqual(['kein-transkript']);
    // Die Höhe folgt aus dem Seitenverhältnis der Datei: 400 × 300 wird 520 × 390, 640 × 360 wird 960 × 540.
    expect(state.check.images.map((image) => [image.id, image.startSec, image.durationSec, image.placed?.width, image.placed?.height])).toEqual([
      ['b1', 0.5, 1.5, 520, 390],
      ['b2', 2, 1, 960, 540],
    ]);
    expect(state.material.get('Grabstein ü.png')).toMatchObject({exists: true, picture: {width: 400, height: 300}, durationSec: null});
    expect(state.current.material).toEqual([
      {file: 'Grabstein ü.png', sizeBytes: expect.any(Number), sha256: (await fingerprintFile(picture)).sha256},
      {file: 'skizze.jpg', sizeBytes: expect.any(Number), sha256: (await fingerprintFile(photo)).sha256},
    ]);
    expect(state.text).toContain('Bild "b1" an c01');
    expect(state.text).toContain('Grabstein ü.png');
  });

  it('meldet ein fehlendes Bild als Fehler und gibt die Schnittliste damit nicht frei', async () => {
    const slug = await newMontage('Ohne Bild', {images});
    await importMaterial(root, config, slug, photo);

    const state = await readMontage(root, config, slug);
    const errors = state.check.findings.filter((finding) => finding.level === 'fehler');
    expect(errors.map((finding) => finding.code)).toEqual(['bild']);
    expect(errors[0].message).toContain(`studio montage material ${slug}`);

    await expect(approveMontageProject(root, config, slug, {now: T1})).rejects.toThrow(/nicht freigegeben[\s\S]*Grabstein/);
  });

  it('gilt nach der Freigabe nicht mehr, wenn ein Bild ausgetauscht wird', async () => {
    const slug = await newMontage('Freigabe mit Bild', {images});
    const stored = (await importMaterial(root, config, slug, picture)).target;
    await importMaterial(root, config, slug, photo);

    const approved = await approveMontageProject(root, config, slug, {now: T1});
    expect(approved.approval).toEqual({approved: true, approvedAt: T1});
    expect((await readMontage(root, config, slug)).approval).toEqual({approved: true, approvedAt: T1});

    // Jemand legt von Hand ein anderes Bild unter demselben Namen in den Ordner.
    await fs.copyFile(otherPicture, stored);
    const state = await readMontage(root, config, slug);
    expect(state.approval).toMatchObject({approved: false, reason: 'veraltet'});
    expect(state.approval.approved === false && state.approval.message).toMatch(/Bildmaterial[\s\S]*Grabstein ü.png/);
  });
});
