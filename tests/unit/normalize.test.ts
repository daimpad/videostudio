import {describe, expect, it} from 'vitest';
import {buildExtractAudioArgs} from '../../src/services/ffmpeg/audio';
import {buildNormalizeArgs, collectImportWarnings, type NormalizeOptions} from '../../src/services/ffmpeg/normalize';
import {parseProbeOutput} from '../../src/services/ffmpeg/probe';
import {constantRateProbe, phoneClipProbe} from './fixtures';

const options: NormalizeOptions = {fps: 30, crf: 16, preset: 'fast', audioBitrateKbps: 256, keyframeIntervalSec: 1};
const input = 'C:/Quelle mit Leerzeichen/video brücke/7.mp4';
const output = 'C:/Ziel ü/media/working.partial.mp4';
const phone = parseProbeOutput(phoneClipProbe);

const valueOf = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe('buildNormalizeArgs', () => {
  it('übergibt Quelle und Ziel als je ein unverändertes Argument', () => {
    const args = buildNormalizeArgs(input, output, phone, options);
    expect(valueOf(args, '-i')).toBe(input);
    expect(args.at(-1)).toBe(output);
  });

  it('erzwingt konstante Bildrate ab Zeitpunkt 0', () => {
    const args = buildNormalizeArgs(input, output, phone, options);
    expect(valueOf(args, '-vf')).toContain('fps=30:start_time=0');
    expect(valueOf(args, '-fps_mode')).toBe('cfr');
  });

  it('kodiert H.264 in yuv420p mit den eingestellten Qualitätswerten', () => {
    const args = buildNormalizeArgs(input, output, phone, {...options, crf: 20, preset: 'medium'});
    expect(valueOf(args, '-c:v')).toBe('libx264');
    expect(valueOf(args, '-pix_fmt')).toBe('yuv420p');
    expect(valueOf(args, '-crf')).toBe('20');
    expect(valueOf(args, '-preset')).toBe('medium');
  });

  it('setzt ein Schlüsselbild pro eingestelltem Intervall', () => {
    const args = buildNormalizeArgs(input, output, phone, {...options, fps: 25, keyframeIntervalSec: 2});
    expect(valueOf(args, '-vf')).toContain('fps=25:start_time=0');
    expect(valueOf(args, '-g')).toBe('50');
  });

  it('wandelt den Ton in AAC 48 kHz Stereo, der bei 0 beginnt', () => {
    const args = buildNormalizeArgs(input, output, phone, options);
    expect(valueOf(args, '-c:a')).toBe('aac');
    expect(valueOf(args, '-ar')).toBe('48000');
    expect(valueOf(args, '-ac')).toBe('2');
    expect(valueOf(args, '-b:a')).toBe('256k');
    expect(valueOf(args, '-af')).toContain('first_pts=0');
  });

  it('lässt die Tonspur weg, wenn die Quelle keine hat', () => {
    const args = buildNormalizeArgs(input, output, {...phone, audio: null}, options);
    expect(args).toContain('-an');
    expect(args).not.toContain('-c:a');
  });

  it('übernimmt keine Metadaten der Quelle in die Arbeitskopie', () => {
    const args = buildNormalizeArgs(input, output, phone, options);
    expect(valueOf(args, '-map_metadata')).toBe('-1');
  });
});

describe('buildExtractAudioArgs', () => {
  it('erzeugt 16-kHz-Mono-WAV für die Spracherkennung', () => {
    const args = buildExtractAudioArgs('C:/Ziel ü/media/working.mp4', 'C:/Ziel ü/media/audio_16k.partial.wav');
    expect(valueOf(args, '-i')).toBe('C:/Ziel ü/media/working.mp4');
    expect(args).toContain('-vn');
    expect(valueOf(args, '-ar')).toBe('16000');
    expect(valueOf(args, '-ac')).toBe('1');
    expect(valueOf(args, '-c:a')).toBe('pcm_s16le');
    expect(args.at(-1)).toBe('C:/Ziel ü/media/audio_16k.partial.wav');
  });
});

describe('collectImportWarnings', () => {
  const codes = (probe: unknown) => collectImportWarnings(parseProbeOutput(probe)).map((w) => w.code);

  it('weist auf variable Bildrate hin', () => {
    expect(codes(phoneClipProbe)).toEqual(['variable-frame-rate']);
  });

  it('bleibt bei unauffälligem Material leer', () => {
    expect(codes(constantRateProbe)).toEqual([]);
  });

  it('warnt bei fehlender Tonspur', () => {
    const silent = structuredClone(constantRateProbe);
    silent.streams = silent.streams.filter((s) => s.codec_type !== 'audio');
    expect(codes(silent)).toEqual(['no-audio']);
  });

  it('warnt bei HDR-Material', () => {
    const hdr = structuredClone(constantRateProbe);
    hdr.streams[0].color_transfer = 'smpte2084';
    expect(codes(hdr)).toEqual(['hdr']);
  });
});
