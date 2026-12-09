import {describe, expect, it} from 'vitest';
import {createMontage, montageSchema, type Montage} from '../../src/shared/montage';
import {dbToLinear, montageSound, trackVolume} from '../../src/shared/montageAudio';
import {checkMontage, type MontageMaterialInfo, type MontageSourceInfo} from '../../src/shared/montageCheck';

// Der Ton einer Montage als Rechnung: Pegel, Blenden und was das Mischen wissen muss.

const FPS = 30;
const sources = new Map<string, MontageSourceInfo>([['a', {exists: true, sourceFrames: 210, transcript: null}]]);
const material = new Map<string, MontageMaterialInfo>([
  ['musik.mp3', {exists: true, durationSec: 8}],
  ['hupe.wav', {exists: true, durationSec: 0.9}],
]);

// c01 ist 2,4 s lang und liegt im Video bei 0 s, c02 ist 2,0 s lang und liegt bei 2,4 s.
const list = (rest: Record<string, unknown> = {}, clips?: unknown[]): Montage =>
  montageSchema.parse({
    ...createMontage({id: 'probe', name: 'Probe', now: '2026-12-08T12:00:00.000Z'}),
    clips: clips ?? [
      {id: 'c01', project: 'a', startSec: 1.2, endSec: 3.6},
      {id: 'c02', project: 'a', startSec: 4.2, endSec: 6.2},
    ],
    ...rest,
  });

const sound = (montage: Montage) => montageSound(montage, checkMontage(montage, sources, FPS, material));

describe('dbToLinear', () => {
  it('rechnet Dezibel in einen Faktor um', () => {
    expect(dbToLinear(0)).toBe(1);
    expect(dbToLinear(20)).toBeCloseTo(10, 9);
    expect(dbToLinear(-6)).toBeCloseTo(0.501187, 6);
    expect(dbToLinear(6)).toBeCloseTo(1.995262, 6);
    expect(dbToLinear(-60)).toBeCloseTo(0.001, 9);
  });
});

describe('trackVolume', () => {
  const track = {volume: 0.5, durationSec: 4, fadeInSec: 1, fadeOutSec: 2};

  it('blendet am Anfang gleichmäßig ein und am Ende gleichmäßig aus', () => {
    expect(trackVolume(track, 0)).toBe(0);
    expect(trackVolume(track, 0.5)).toBeCloseTo(0.25, 9);
    expect(trackVolume(track, 1)).toBeCloseTo(0.5, 9);
    expect(trackVolume(track, 1.5)).toBeCloseTo(0.5, 9);
    expect(trackVolume(track, 3)).toBeCloseTo(0.25, 9);
    expect(trackVolume(track, 4)).toBe(0);
  });

  it('spielt ohne Blenden von Anfang bis Ende mit vollem Pegel', () => {
    const plain = {volume: 2, durationSec: 4, fadeInSec: 0, fadeOutSec: 0};
    expect(trackVolume(plain, 0)).toBe(2);
    expect(trackVolume(plain, 3.99)).toBe(2);
  });

  it('ist außerhalb der Spur still', () => {
    expect(trackVolume(track, -0.1)).toBe(0);
    expect(trackVolume(track, 4.1)).toBe(0);
  });
});

describe('montageSound', () => {
  it('ist null, solange nur der unveränderte Originalton zu hören ist', () => {
    expect(sound(list())).toBeNull();
    expect(sound(list({}, [{id: 'c01', project: 'a', startSec: 1.2, endSec: 3.6, gainDb: 0}]))).toBeNull();
  });

  it('nennt die Lautstärke des Originaltons je Ausschnitt mit dessen Beginn im Video', () => {
    const result = sound(
      list({}, [
        {id: 'c01', project: 'a', startSec: 1.2, endSec: 3.6, gainDb: -9},
        {id: 'c02', project: 'a', startSec: 4.2, endSec: 6.2},
      ]),
    );
    expect(result).toEqual({
      clipGains: [
        {clip: 'c01', startSec: 0, gainDb: -9},
        {clip: 'c02', startSec: 2.4, gainDb: 0},
      ],
      tracks: [],
    });
  });

  it('nennt jede spielbare Tonspur mit Stelle, Länge, Lautstärke und Blenden', () => {
    const result = sound(
      list({
        audio: [
          {id: 'm1', clip: 'c02', offsetSec: 0.5, file: 'musik.mp3', fromSec: 1, gainDb: 3, fadeInSec: 0.2, fadeOutSec: 0.5},
          {id: 'h1', clip: 'c01', offsetSec: 1, file: 'hupe.wav', durationSec: 0.5},
        ],
      }),
    )!;
    expect(result.clipGains).toEqual([
      {clip: 'c01', startSec: 0, gainDb: 0},
      {clip: 'c02', startSec: 2.4, gainDb: 0},
    ]);
    expect(result.tracks).toHaveLength(2);
    expect(result.tracks[0]).toMatchObject({id: 'm1', file: 'musik.mp3', fromSec: 1, gainDb: 3, fadeInSec: 0.2, fadeOutSec: 0.5});
    expect(result.tracks[0].startSec).toBeCloseTo(2.9, 6);
    expect(result.tracks[0].durationSec).toBeCloseTo(1.5, 6);
    expect(result.tracks[1]).toEqual({id: 'h1', file: 'hupe.wav', startSec: 1, fromSec: 0, durationSec: 0.5, gainDb: 0, fadeInSec: 0, fadeOutSec: 0});
  });

  it('lässt eine Tonspur weg, die sich nicht spielen lässt: Ein Entwurf entsteht dann ohne sie', () => {
    const result = sound(
      list({
        audio: [
          {id: 'x1', clip: 'c01', offsetSec: 0, file: 'fehlt.mp3'},
          {id: 'h1', clip: 'c01', offsetSec: 1, file: 'hupe.wav'},
        ],
      }),
    )!;
    expect(result.tracks.map((track) => track.id)).toEqual(['h1']);
    expect(sound(list({audio: [{id: 'x1', clip: 'c01', offsetSec: 0, file: 'fehlt.mp3'}]}))).toBeNull();
  });
});
