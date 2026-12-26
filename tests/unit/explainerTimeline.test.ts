import {describe, expect, it} from 'vitest';
import {buildExplainerProps, DEFAULT_EXPLAINER_DESIGN, parseSceneList, type ExplainerScene} from '../../src/shared/explainer';
import {buildExplainerTimeline, explainerTimelineSchema} from '../../src/shared/explainerTimeline';

const scene = (id: string, more: Partial<ExplainerScene> = {}): ExplainerScene => ({id, section: 'Ufer', durationSec: 2, picture: '', animation: '', content: '', text: '', ...more});
const words = [{text: 'Steigt', startSec: 0.6, endSec: 0.9}, {text: 'er?', startSec: 0.9, endSec: 1.2}];
const track = (startSec: number, file = '/ton/a.mp3', gainDb = 0) => ({file, startSec, fromSec: 0, durationSec: 1, gainDb, channels: 1, fadeInSec: 0.01, fadeOutSec: 0.01});

const timeline = (music?: string, voice = [track(4.9)], sounds = [track(6.2)], hit?: {frame: number; strength: number}) => {
  const props = buildExplainerProps(
    'Pegel',
    [
      scene('T', {durationSec: 4, frameCard: {kind: 'titel', lines: ['Fluss · Teil 1 von 3', 'Pegel.']}}),
      scene('1', {sceneFile: 'ufer.szene.json', chapter: {number: '1', title: 'Messen'}, ...(music ? {music} : {})}),
      scene('2'),
    ],
    DEFAULT_EXPLAINER_DESIGN,
    30,
    new Map([['ufer.szene.json', {src: 'ufer', frames: 90, words}]]),
  );
  return buildExplainerTimeline({props, fps: 30, targetLufs: -16, wordsOf: () => words, hitOf: () => hit, voice, sounds, hash: (text) => text});
};

describe('Zeitplan des Erklärfilms', () => {
  it('nennt Art und Länge jedes Abschnitts und die Wörter mit ihrer Zeit im Film', () => {
    const plan = timeline();
    expect(plan.scenes.map(({id, kind, startFrame, frames}) => [id, kind, startFrame, frames])).toEqual([
      ['T', 'rahmenkarte', 0, 120],
      ['K1', 'kapitelkarte', 120, 72],
      ['1', 'gezeichnet', 192, 90],
      ['2', 'tafel', 282, 60],
    ]);
    expect(plan.scenes[2].words).toEqual([{text: 'Steigt', startSec: 7, endSec: 7.3}, {text: 'er?', startSec: 7.3, endSec: 7.6}]);
    expect(plan.scenes[1].words).toEqual([]);
    expect(plan.frames).toBe(342);
    expect(explainerTimelineSchema.parse(plan)).toEqual(plan);
  });

  it('ändert die Prüfsumme mit Zeiten und Regie, nicht mit Pfad oder Pegel', () => {
    const {fingerprint} = timeline();
    expect(timeline(undefined, [track(4.9, '/anderswo/a.mp3', 3)]).fingerprint).toBe(fingerprint);
    expect(timeline(undefined, [track(5)]).fingerprint).not.toBe(fingerprint);
    expect(timeline(undefined, undefined, [track(6.3)]).fingerprint).not.toBe(fingerprint);
    expect(timeline('still').fingerprint).not.toBe(fingerprint);
  });

  it('nennt den Höhepunkt eines Spezialeffekts mit seiner Zeit im Film', () => {
    const plan = timeline(undefined, undefined, undefined, {frame: 45, strength: 0.8});
    expect(plan.scenes.map((item) => item.hit)).toEqual([undefined, undefined, {atSec: 7.9, strength: 0.8}, undefined]);
    expect(explainerTimelineSchema.parse(plan)).toEqual(plan);
    expect(plan.fingerprint).not.toBe(timeline().fingerprint);
  });

  it('nimmt die Regie der Musik aus der Spalte musik', () => {
    const tsv = 'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tmusik\n1\tUfer\t2\t\t\t\tfern, 2: still\n2\tUfer\t2\t\t\t\t\n';
    const scenes = parseSceneList(tsv, () => null);
    expect(scenes.map((item) => item.music)).toEqual(['fern, 2: still', undefined]);
  });
});
