import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {projectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import {loadProject} from '../../src/services/projects/store';
import {transcribeProject} from '../../src/services/transcribe/transcribeProject';
import type {StudioConfig} from '../../src/shared/config';
import type {Project} from '../../src/shared/project';
import {testConfig} from '../testConfig';
import {transcriptSchema} from '../../src/shared/transcript';

// Echter Lauf durch Node -> Python -> faster-whisper mit dem kleinen Modell "base".
// Das Testmaterial enthält nur einen Sinuston, geprüft wird also das Zusammenspiel, nicht die Erkennungsqualität.
const repoPythonDir = path.resolve(__dirname, '..', '..', 'python');

const config = testConfig;

let workDir: string;
let root: string;
let withAudio: Project;
let silent: Project;

async function makeClip(file: string, audio: boolean) {
  const inputs = ['-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=30'];
  if (audio) inputs.push('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    ...inputs,
    '-t', '2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    ...(audio ? ['-c:a', 'aac'] : []),
    file,
  ]);
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio whisper ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(root, {recursive: true});
  const toneClip = path.join(workDir, 'Ton Clip.mp4');
  const silentClip = path.join(workDir, 'Stummer Clip.mp4');
  await makeClip(toneClip, true);
  await makeClip(silentClip, false);
  withAudio = await importVideo(root, config, {sourcePath: toneClip});
  silent = await importVideo(root, config, {sourcePath: silentClip});
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('transcribeProject', () => {
  it('schreibt Transkript und SRT und vermerkt den Schritt im Projekt', async () => {
    const transcript = await transcribeProject(root, config, withAudio.id, {pythonDir: repoPythonDir});
    expect(transcript.language).toBe('de');
    expect(transcript.model).toBe('base');
    expect(transcript.durationSec).toBeCloseTo(2, 0);

    const paths = projectPaths(root, withAudio.id);
    const saved = transcriptSchema.parse(JSON.parse(await fs.readFile(paths.transcriptJson, 'utf8')));
    expect(saved).toEqual(transcript);
    await expect(fs.access(paths.transcriptSrt)).resolves.toBeUndefined();
    expect((await fs.readdir(paths.dir)).sort()).toEqual(['media', 'project.json', 'transcript.json', 'transcript.srt']);

    const project = await loadProject(root, withAudio.id);
    expect(project.steps.transcribe.status).toBe('done');
    expect(project.steps.transcribe.durationMs).toBeGreaterThan(0);
  });

  it('lehnt Projekte ohne Tonspur ab', async () => {
    await expect(transcribeProject(root, config, silent.id, {pythonDir: repoPythonDir})).rejects.toThrow(/Tonspur/);
  });

  it('weist bei fehlender Python-Umgebung auf die Einrichtung hin', async () => {
    const missing = path.join(workDir, 'kein-python');
    await expect(transcribeProject(root, config, withAudio.id, {pythonDir: missing})).rejects.toThrow(/setup/);
  });

  it('meldet die Ursache und vermerkt den Fehlschlag im Projekt', async () => {
    const broken: StudioConfig = {...config, whisper: {...config.whisper, model: 'dieses-modell-gibt-es-nicht'}};
    await expect(transcribeProject(root, broken, withAudio.id, {pythonDir: repoPythonDir})).rejects.toThrow(
      /Transkription fehlgeschlagen/,
    );
    const project = await loadProject(root, withAudio.id);
    expect(project.steps.transcribe.status).toBe('failed');
    expect(project.steps.transcribe.error).toMatch(/dieses-modell-gibt-es-nicht|model/i);
  });
});
