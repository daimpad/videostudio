import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {prepareScenePlay, type PlaySteps} from '../../src/services/library/play';
import type {ToolCall} from '../../src/services/library/python';
import {prepareExplainerScene, type ExplainerSceneRequest} from '../../src/services/render/renderExplainer';
import {EXPLAINER_FORMAT} from '../../src/shared/explainer';
import {testConfig} from '../testConfig';

const EPISODE = 'fluss-bruecke/clips/clip-01';
let root: string;
let folder: string;
let work: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio szene ü-'));
  folder = path.join(root, 'filme');
  work = path.join(root, 'analysis', 'bibliothek', 'film', ...EPISODE.split('/'));
});
afterEach(() => fs.rm(root, {recursive: true, force: true}));

function dummies(answer: object[] = [{szene: '01a', neu: true, fertig: 1, von: 1}, {liste: path.join(work, 'szenenliste.tsv')}]) {
  const calls: ToolCall[] = [];
  const prepared: ExplainerSceneRequest[] = [];
  const steps: PlaySteps = {
    tool: async (call) => {
      calls.push(call);
      return answer.map((line) => JSON.stringify(line));
    },
    prepare: async (request) => {
      prepared.push(request);
      return {props: {title: 'Szene'} as never, hasSound: true, hasVoice: false};
    },
  };
  return {calls, prepared, steps};
}
const request = () => ({root, config: testConfig, folder, episode: EPISODE, scene: '01a'});

describe('Szene zum Abspielen', () => {
  it('zeichnet nur diese Szene im Arbeitsordner des Films und mischt ihren Ton', async () => {
    const {calls, prepared, steps} = dummies();
    const result = await prepareScenePlay(request(), steps);
    expect(calls.map(({tool, args}) => [tool, args])).toEqual([['filmbau.py', ['szenen', EPISODE, work, '--nur', '01a']]]);
    expect(prepared[0]).toMatchObject({sceneList: path.join(work, 'szenenliste.tsv'), scene: '01a', sound: path.join(work, 'abspielen', '01a.wav')});
    expect(result).toMatchObject({episode: EPISODE, scene: '01a', props: {title: 'Szene'}, voice: false});
    const sound = new URL(result.sound!, 'http://x').searchParams;
    expect([sound.get('episode'), sound.get('name')]).toEqual([EPISODE, 'abspielen/01a.wav']);

    const {fileUrl} = prepared[0];
    expect(new URL(fileUrl(path.join(work, 'szenen', 's01a.szene.json')), 'http://x').searchParams.get('name')).toBe('szenen/s01a.szene.json');
    expect(new URL(fileUrl(path.join(folder, 'gemeinsam', 'marke.svg')), 'http://x').searchParams.get('name')).toBe('../../../gemeinsam/marke.svg');
    expect(() => fileUrl(path.join(root, 'config', 'studio.json'))).toThrow('außerhalb');
  });

  it('nennt den Grund, wenn sich die Szene nicht zeichnen lässt', async () => {
    const {steps, prepared} = dummies([{szene: '01a', fehler: 'Die Karte verdeckt die Figur.'}]);
    await expect(prepareScenePlay(request(), steps)).rejects.toThrow('Szene 01a: Die Karte verdeckt die Figur.');
    expect(prepared).toEqual([]);
  });

  it('nimmt aus der Szenenliste nur diese Szene, ohne Kapitelkarte und auch wenn andere noch fehlen', async () => {
    const sceneList = path.join(root, 'szenenliste.tsv');
    await fs.writeFile(sceneList, ['szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tkarte\tkarte_dauer_s\tinhalt\tszenendatei', 'T\t1\t4\t\t\ttitel\t4\tFluss · Teil 1 von 1 | Der *Fluss*.\t', '01a\t1\t4\t\t\t\t\t\tszenen/fehlt.szene.json'].join('\n'));
    const sound = path.join(root, 'abspielen', 'T.wav');
    const {props, hasSound, hasVoice} = await prepareExplainerScene({config: testConfig, sceneList, scene: 'T', sound, fileUrl: (file) => file});
    expect([props.scenes.length, props.scenes[0].id, props.scenes[0].startFrame, hasSound, hasVoice]).toEqual([1, 'T', 0, false, false]);
    expect(props.durationInFrames).toBeGreaterThan(EXPLAINER_FORMAT.fps);
    await expect(prepareExplainerScene({config: testConfig, sceneList, scene: '09', sound, fileUrl: (file) => file})).rejects.toThrow('09');
  });
});
