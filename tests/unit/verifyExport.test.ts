import {describe, expect, it} from 'vitest';
import {verifyExport, verifyLevels} from '../../src/services/render/verify';
import type {MediaInfo} from '../../src/shared/media';

const expected = {width: 1080, height: 1920, fps: 30, durationInFrames: 300, audio: true};

function exported(change: {video?: Partial<NonNullable<MediaInfo['video']>>; audio?: MediaInfo['audio']; container?: string} = {}): MediaInfo {
  return {
    container: change.container ?? 'mov,mp4,m4a,3gp,3g2,mj2',
    durationSec: 10.02,
    sizeBytes: 5_000_000,
    bitRate: 4_000_000,
    video: {
      codec: 'h264',
      codedWidth: 1080,
      codedHeight: 1920,
      rotation: 0,
      displayWidth: 1080,
      displayHeight: 1920,
      orientation: 'portrait',
      nominalFps: 30,
      averageFps: 30,
      variableFrameRateSuspected: false,
      durationSec: 10,
      pixelFormat: 'yuv420p',
      colorSpace: 'bt709',
      colorTransfer: 'bt709',
      colorPrimaries: 'bt709',
      isHdr: false,
      ...change.video,
    },
    audio: change.audio === undefined ? {codec: 'aac', sampleRate: 48000, channels: 2} : change.audio,
  };
}

// Alle Bilder gleich lang: So sieht die Bildspur eines Exports mit exakt konstanter Bildrate aus.
const evenFrames = [512];
const check = (info: MediaInfo, expectation = expected, frameDurations = evenFrames) =>
  verifyExport(info, expectation, frameDurations);

describe('verifyExport', () => {
  it('findet an einem Export im Zielformat nichts auszusetzen', () => {
    expect(check(exported(), expected)).toEqual([]);
  });

  it('meldet eine falsche Bildgröße mit beiden Werten', () => {
    const problems = check(exported({video: {displayWidth: 540, displayHeight: 960}}), expected);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/540 × 960/);
    expect(problems[0]).toMatch(/1080 × 1920/);
  });

  it('meldet einen falschen Codec', () => {
    expect(check(exported({video: {codec: 'hevc'}}), expected).join('\n')).toMatch(/hevc/);
  });

  it('meldet ein Pixelformat, das nicht überall abspielbar ist', () => {
    expect(check(exported({video: {pixelFormat: 'yuv444p'}}), expected).join('\n')).toMatch(/yuv444p/);
  });

  it('meldet eine falsche Bildrate', () => {
    expect(check(exported({video: {nominalFps: 25, averageFps: 25}}), expected).join('\n')).toMatch(/25/);
  });

  it('meldet eine schwankende Bildrate', () => {
    const problems = check(exported({video: {averageFps: 29.4, variableFrameRateSuspected: true}}), expected);
    expect(problems.join('\n')).toMatch(/konstant/);
  });

  it('meldet ungleich lange Bilder, auch wenn der Durchschnitt stimmt', () => {
    const problems = check(exported(), expected, [528, 544]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/konstant/);
    expect(problems[0]).toMatch(/2 verschiedene/);
  });

  it('meldet eine schwankende Bildrate nur einmal, auch wenn beide Messungen anschlagen', () => {
    const problems = check(exported({video: {averageFps: 29.9998, variableFrameRateSuspected: true}}), expected, [528, 544]);
    expect(problems).toHaveLength(1);
  });

  it('duldet ein Bild Abweichung in der Länge, aber nicht mehr', () => {
    expect(check(exported({video: {durationSec: 10 + 1 / 30}}), expected)).toEqual([]);
    expect(check(exported({video: {durationSec: 10 + 2.5 / 30}}), expected).join('\n')).toMatch(/Länge/);
    expect(check(exported({video: {durationSec: 9.5}}), expected).join('\n')).toMatch(/Länge/);
  });

  it('meldet eine fehlende Tonspur, wenn Ton erwartet wird', () => {
    expect(check(exported({audio: null}), expected).join('\n')).toMatch(/Tonspur/);
    expect(check(exported({audio: null}), {...expected, audio: false})).toEqual([]);
  });

  it('meldet Ton, der nicht AAC mit 48 kHz ist', () => {
    expect(check(exported({audio: {codec: 'mp3', sampleRate: 48000, channels: 2}}), expected).join('\n')).toMatch(/mp3/);
    expect(check(exported({audio: {codec: 'aac', sampleRate: 44100, channels: 2}}), expected).join('\n')).toMatch(/44100/);
  });

  it('meldet eine Datei ohne Bildspur', () => {
    const info = {...exported(), video: null};
    expect(check(info, expected).join('\n')).toMatch(/Bildspur/);
  });

  it('meldet einen Container, der kein MP4 ist', () => {
    expect(check(exported({container: 'matroska,webm'}), expected).join('\n')).toMatch(/MP4/);
  });
});

describe('verifyLevels', () => {
  it('findet an einem Ton unter der Spitzengrenze nichts auszusetzen', () => {
    expect(verifyLevels({integratedLufs: -14.1, truePeakDb: -1.2}, {truePeakLimitDb: -1})).toEqual([]);
  });

  it('duldet die Messungenauigkeit von wenigen Hundertstel Dezibel', () => {
    expect(verifyLevels({integratedLufs: -14, truePeakDb: -0.96}, {truePeakLimitDb: -1})).toEqual([]);
  });

  it('meldet einen Spitzenpegel über der Grenze mit beiden Werten', () => {
    const problems = verifyLevels({integratedLufs: -14, truePeakDb: -0.82}, {truePeakLimitDb: -1});
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/−0,82 dBTP/);
    expect(problems[0]).toMatch(/−1 dBTP/);
  });

  it('prüft ohne Grenze und bei stillem Ton nichts', () => {
    expect(verifyLevels({integratedLufs: -14, truePeakDb: 0.4}, {truePeakLimitDb: null})).toEqual([]);
    expect(verifyLevels({integratedLufs: null, truePeakDb: null}, {truePeakLimitDb: -1})).toEqual([]);
  });
});
