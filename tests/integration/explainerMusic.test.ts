import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {readMusic, writeExplainerTimeline} from '../../src/services/render/renderExplainer';
import type {ExplainerTimeline} from '../../src/shared/explainerTimeline';
import {testConfig} from '../testConfig';

let temp: string;
let list: string;
let timeline: ExplainerTimeline;

const tone = async (name: string, seconds: number, sidecar: object | null) => {
  const file = path.join(temp, name);
  await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}:sample_rate=48000`, '-ac', '2', file]);
  if (sidecar) await fs.writeFile(`${file}.json`, JSON.stringify(sidecar), 'utf8');
  return file;
};

beforeAll(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio musik ü-'));
  list = path.join(temp, 'pegel_szenenliste.tsv');
  await fs.writeFile(list, 'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tmusik\n1\tUfer\t2\t\t\t\tfern\n', 'utf8');
  timeline = (await writeExplainerTimeline({root: temp, config: testConfig, sceneList: list})).timeline;
});

afterAll(async () => {
  await fs.rm(temp, {recursive: true, force: true});
});

describe('Hintergrundmusik des Erklärfilms', () => {
  it('schreibt den Zeitplan ohne zu rendern und ersetzt keinen vorhandenen', async () => {
    const {file} = await writeExplainerTimeline({root: temp, config: testConfig, sceneList: list});
    expect(path.relative(temp, file)).toBe(path.join('analysis', 'pegel', 'pegel-zeitplan-v002.json'));
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual(timeline);
    expect(timeline.scenes).toEqual([{id: '1', kind: 'tafel', startFrame: 0, frames: 60, music: 'fern', words: []}]);
    await expect(fs.stat(path.join(temp, 'output'))).rejects.toThrow();
  });

  it('nimmt eine Musik, die für diesen Zeitplan gesetzt ist, im Pegel der Stimme', async () => {
    const file = await tone('passt.wav', 2, {fingerprint: timeline.fingerprint, voiceLufs: timeline.targetLufs - 2, werkzeug: 'probe'});
    const music = await readMusic(testConfig, file, timeline);
    expect(music.track).toEqual({file, channels: 2, startSec: 0, fromSec: 0, durationSec: 2, gainDb: 2, fadeInSec: 0, fadeOutSec: 0});
    expect(music.file.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('weist eine Musik zurück, die nicht zum Film gehört', async () => {
    const good = {fingerprint: timeline.fingerprint, voiceLufs: -16};
    await expect(readMusic(testConfig, path.join(temp, 'fehlt.wav'), timeline)).rejects.toThrow('gibt es nicht');
    await expect(readMusic(testConfig, await tone('allein.wav', 2, null), timeline)).rejects.toThrow('fehlt die Begleitdatei');
    await expect(readMusic(testConfig, await tone('leer.wav', 2, {}), timeline)).rejects.toThrow('nennt nicht');
    await expect(readMusic(testConfig, await tone('alt.wav', 2, {...good, fingerprint: 'x'}), timeline)).rejects.toThrow('anderen Stand des Films');
    await expect(readMusic(testConfig, await tone('kurz.wav', 1.5, good), timeline)).rejects.toThrow('1.50 s lang');
  });
});
