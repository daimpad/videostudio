import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {probeFile} from '../../src/services/ffmpeg/probe';
import {fingerprintFile} from '../../src/services/files';
import {projectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import {loadProject} from '../../src/services/projects/store';
import type {Project} from '../../src/shared/project';
import {testConfig} from '../testConfig';

// Echtes FFmpeg, kleines synthetisches Material. Pfade enthalten absichtlich Leerzeichen und Umlaute.
const config = testConfig;

let workDir: string;
let root: string;
let sourceDir: string;
let source: string;
let audioOnly: string;
let project: Project;

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio import ü-'));
  root = path.join(workDir, 'studio');
  sourceDir = path.join(workDir, 'Quell Ordner ü');
  await fs.mkdir(root, {recursive: true});
  await fs.mkdir(sourceDir, {recursive: true});

  // Querformat 640x360 mit 25 fps und 44,1-kHz-Ton ...
  const plain = path.join(workDir, 'plain.mp4');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
    '-t', '2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ac', '2',
    plain,
  ]);
  // ... und daraus ein "Handyclip": gleiche Bilddaten, aber mit Dreh-Markierung (hochkant).
  source = path.join(sourceDir, 'Handy Clip ü.mp4');
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-display_rotation', '90', '-i', plain, '-c', 'copy', source]);

  audioOnly = path.join(sourceDir, 'Nur Ton.m4a');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '1', '-c:a', 'aac', audioOnly,
  ]);

  project = await importVideo(root, config, {sourcePath: source});
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('importVideo', () => {
  it('erkennt die Quelle als hochkant mit Dreh-Markierung', () => {
    expect(project.sourceInfo.video).toMatchObject({codedWidth: 640, codedHeight: 360, displayWidth: 360, displayHeight: 640});
    expect(project.sourceInfo.video!.rotation).not.toBe(0);
  });

  it('legt eine Arbeitskopie mit konstant 30 fps und angewandter Drehung an', () => {
    expect(project.workingInfo!.video).toMatchObject({
      codec: 'h264',
      rotation: 0,
      displayWidth: 360,
      displayHeight: 640,
      nominalFps: 30,
      averageFps: 30,
      variableFrameRateSuspected: false,
      pixelFormat: 'yuv420p',
    });
  });

  it('wandelt den Ton der Arbeitskopie in AAC 48 kHz Stereo', () => {
    expect(project.workingInfo!.audio).toEqual({codec: 'aac', sampleRate: 48000, channels: 2});
  });

  it('behält die Länge der Quelle bei', () => {
    expect(project.workingInfo!.durationSec).toBeCloseTo(2, 0);
  });

  it('erzeugt 16-kHz-Mono-Ton für die Spracherkennung', async () => {
    const {info} = await probeFile(projectPaths(root, project.id).audio16k);
    expect(info.audio).toEqual({codec: 'pcm_s16le', sampleRate: 16000, channels: 1});
    expect(info.durationSec).toBeCloseTo(2, 0);
  });

  it('verändert die Quelldatei nicht und legt nichts neben ihr ab', async () => {
    const after = await fingerprintFile(source);
    expect(after.sha256).toBe(project.source.sha256);
    expect(after.sizeBytes).toBe(project.source.sizeBytes);
    expect((await fs.readdir(sourceDir)).sort()).toEqual(['Handy Clip ü.mp4', 'Nur Ton.m4a']);
  });

  it('leitet die Projektkennung aus dem Dateinamen ab', () => {
    expect(project.id).toBe('handy-clip-ue');
    expect(project.name).toBe('Handy Clip ü');
  });

  it('speichert die vollständige ffprobe-Ausgabe der Quelle zur Nachvollziehbarkeit', async () => {
    const raw = JSON.parse(await fs.readFile(projectPaths(root, project.id).probeJson, 'utf8'));
    expect(Array.isArray(raw.streams)).toBe(true);
  });

  it('hinterlässt keine Zwischendateien im Medienordner', async () => {
    expect((await fs.readdir(projectPaths(root, project.id).mediaDir)).sort()).toEqual(['audio_16k.wav', 'working.mp4']);
  });

  it('speichert project.json so, dass es sich unverändert wieder laden lässt', async () => {
    expect(await loadProject(root, project.id)).toEqual(project);
    expect(project.steps.import.status).toBe('done');
    expect(project.steps.transcribe.status).toBe('pending');
  });

  it('vergibt bei gleichem Namen eine neue Kennung, statt ein Projekt zu überschreiben', async () => {
    const second = await importVideo(root, config, {sourcePath: source});
    expect(second.id).toBe('handy-clip-ue-2');
    expect(await loadProject(root, 'handy-clip-ue')).toEqual(project);
  });

  it('übernimmt einen frei gewählten Projektnamen', async () => {
    const named = await importVideo(root, config, {sourcePath: source, name: 'Brücken-Video Teil 1'});
    expect(named.id).toBe('bruecken-video-teil-1');
    expect(named.name).toBe('Brücken-Video Teil 1');
  });

  it('lehnt Dateien ohne Videospur ab und legt dafür kein Projekt an', async () => {
    await expect(importVideo(root, config, {sourcePath: audioOnly})).rejects.toThrow(/keine Videospur/);
    await expect(fs.access(path.join(root, 'projects', 'nur-ton'))).rejects.toThrow();
  });

  it('meldet eine fehlende Quelldatei verständlich', async () => {
    await expect(importVideo(root, config, {sourcePath: path.join(sourceDir, 'fehlt.mp4')})).rejects.toThrow(/nicht gefunden/);
  });

  it('weigert sich, eine Datei aus einem Projektordner als Quelle zu importieren', async () => {
    const working = projectPaths(root, project.id).workingVideo;
    await expect(importVideo(root, config, {sourcePath: working})).rejects.toThrow(/Arbeitsdatei/);
  });
});
