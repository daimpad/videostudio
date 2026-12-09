import {describe, expect, it} from 'vitest';
import {buildSilenceArgs, parseSilenceReport} from '../../src/services/ffmpeg/silence';

describe('buildSilenceArgs', () => {
  it('misst nur den Ton und schreibt keine Datei', () => {
    const args = buildSilenceArgs('C:\\Ordner mit ü\\working.mp4', {thresholdDb: -30, minSec: 0.3});
    expect(args).toContain('C:\\Ordner mit ü\\working.mp4');
    expect(args).toContain('-vn');
    expect(args[args.indexOf('-af') + 1]).toBe('silencedetect=noise=-30dB:d=0.3');
    expect(args.slice(-3)).toEqual(['-f', 'null', '-']);
  });
});

describe('parseSilenceReport', () => {
  it('liest die stillen Bereiche aus der Ausgabe von FFmpeg', () => {
    const stderr = [
      '[Parsed_silencedetect_0 @ 0000012bd67b0b80] silence_start: 21.818125',
      'frame= 1 fps=0.0 q=-0.0 size=N/A',
      '[Parsed_silencedetect_0 @ 0000012bd67b0b80] silence_end: 22.581021 | silence_duration: 0.762896',
      '[Parsed_silencedetect_0 @ 0000012bd67b0b80] silence_start: 49.932646',
      '[Parsed_silencedetect_0 @ 0000012bd67b0b80] silence_end: 53.111958 | silence_duration: 3.179312',
    ].join('\r\n');
    expect(parseSilenceReport(stderr, 56.96)).toEqual([
      {startSec: 21.818, endSec: 22.581},
      {startSec: 49.933, endSec: 53.112},
    ]);
  });

  it('lässt Stille, die bis zum Ende reicht, am Ende der Datei aufhören', () => {
    expect(parseSilenceReport('[silencedetect @ 1] silence_start: 8.5\n', 10)).toEqual([{startSec: 8.5, endSec: 10}]);
  });

  it('beginnt nie vor null und endet nie nach der Datei', () => {
    const stderr = '[silencedetect @ 1] silence_start: -0.0213\n[silencedetect @ 1] silence_end: 10.02 | silence_duration: 10.04\n';
    expect(parseSilenceReport(stderr, 10)).toEqual([{startSec: 0, endSec: 10}]);
  });

  it('liefert ohne Stille eine leere Liste', () => {
    expect(parseSilenceReport('size=N/A time=00:00:10.00 bitrate=N/A speed= 500x', 10)).toEqual([]);
  });
});
