import {describe, expect, it} from 'vitest';
import {
  buildFinalizeArgs,
  buildMeasureArgs,
  isSilent,
  loudnormFilter,
  nextPeakCeiling,
  normalizationLabel,
  parseLoudnormReport,
  type LoudnessMeasurement,
} from '../../src/services/render/loudness';

const target = {targetLufs: -14, truePeakDb: -1, rangeLu: 11};

const block = (inputI: string, outputI = '-14.04') => `[Parsed_loudnorm_0 @ 0000021c8a7b1c40]
{
	"input_i" : "${inputI}",
	"input_tp" : "-7.96",
	"input_lra" : "1.90",
	"input_thresh" : "-33.72",
	"output_i" : "${outputI}",
	"output_tp" : "-1.00",
	"output_lra" : "1.50",
	"output_thresh" : "-24.20",
	"normalization_type" : "dynamic",
	"target_offset" : "0.04"
}
`;

const hasPair = (args: string[], flag: string, value: string) => args.some((arg, index) => arg === flag && args[index + 1] === value);

describe('parseLoudnormReport', () => {
  it('liest die Messwerte aus der Ausgabe von FFmpeg', () => {
    const measured = parseLoudnormReport(`size=N/A time=00:00:56.94 bitrate=N/A speed= 141x\n${block('-23.54')}`);
    expect(measured).toEqual({
      inputI: -23.54,
      inputTp: -7.96,
      inputLra: 1.9,
      inputThresh: -33.72,
      outputI: -14.04,
      outputTp: -1,
      outputLra: 1.5,
      targetOffset: 0.04,
      normalizationType: 'dynamic',
    });
  });

  it('nimmt den letzten Bericht, wenn die Ausgabe mehrere enthält', () => {
    expect(parseLoudnormReport(block('-30.00') + block('-20.00'))!.inputI).toBe(-20);
  });

  it('liefert null, wenn die Ausgabe keinen Bericht enthält', () => {
    expect(parseLoudnormReport('Conversion failed!')).toBeNull();
  });

  it('erkennt Stille an der Angabe -inf', () => {
    const measured = parseLoudnormReport(block('-inf', '-inf'))!;
    expect(measured.inputI).toBe(-Infinity);
    expect(isSilent(measured)).toBe(true);
    expect(isSilent(parseLoudnormReport(block('-23.54'))!)).toBe(false);
  });
});

describe('normalizationLabel', () => {
  it('erklärt die gleichmäßige Anpassung', () => {
    expect(normalizationLabel('linear')).toBe('gleichmäßig angepasst');
  });

  it('erklärt, warum FFmpeg die Spitzen begrenzt hat', () => {
    expect(normalizationLabel('dynamic')).toBe('dynamisch angepasst, weil die Spitzen sonst über der Grenze lägen');
  });

  it('gibt unbekannte Angaben unverändert weiter', () => {
    expect(normalizationLabel('übersprungen, weil der Ton still ist')).toBe('übersprungen, weil der Ton still ist');
  });
});

describe('loudnormFilter', () => {
  it('misst im ersten Durchgang nur', () => {
    expect(loudnormFilter(target)).toBe('loudnorm=I=-14:TP=-1:LRA=11:print_format=json');
  });

  it('übergibt im zweiten Durchgang die Messwerte, damit gleichmäßig statt pumpend geregelt wird', () => {
    const measured = parseLoudnormReport(block('-23.54')) as LoudnessMeasurement;
    expect(loudnormFilter(target, measured)).toBe(
      'loudnorm=I=-14:TP=-1:LRA=11:measured_I=-23.54:measured_TP=-7.96:measured_LRA=1.9:measured_thresh=-33.72:offset=0.04:linear=true:print_format=json',
    );
  });
});

describe('buildMeasureArgs', () => {
  it('liest nur den Ton und schreibt keine Datei', () => {
    const args = buildMeasureArgs('C:\\Ordner mit ü\\ton.wav', target);
    expect(hasPair(args, '-i', 'C:\\Ordner mit ü\\ton.wav')).toBe(true);
    expect(args).toContain('-vn');
    expect(hasPair(args, '-af', 'loudnorm=I=-14:TP=-1:LRA=11:print_format=json')).toBe(true);
    expect(args.slice(-3)).toEqual(['-f', 'null', '-']);
  });

  it('misst hinter einer Vorstufe, wenn eine angegeben ist', () => {
    const args = buildMeasureArgs('ton.wav', target, 'volume=-2.91dB,alimiter=limit=0.86');
    expect(hasPair(args, '-af', 'volume=-2.91dB,alimiter=limit=0.86,loudnorm=I=-14:TP=-1:LRA=11:print_format=json')).toBe(true);
  });
});

describe('buildFinalizeArgs', () => {
  const base = {video: 'bild.mp4', output: 'fertig.partial.mp4', audioBitrateKbps: 256};
  const inputs = (args: string[]) => args.filter((_, index) => args[index - 1] === '-i');

  it('kopiert das Bild unverändert und kodiert den Ton einmal als AAC mit 48 kHz', () => {
    const args = buildFinalizeArgs({...base, audio: 'ton.wav', filter: 'loudnorm=I=-14'});
    expect(hasPair(args, '-c:v', 'copy')).toBe(true);
    expect(hasPair(args, '-c:a', 'aac')).toBe(true);
    expect(hasPair(args, '-b:a', '256k')).toBe(true);
    expect(hasPair(args, '-ar', '48000')).toBe(true);
    expect(hasPair(args, '-af', 'loudnorm=I=-14')).toBe(true);
    expect(hasPair(args, '-movflags', '+faststart')).toBe(true);
    expect(args[args.length - 1]).toBe('fertig.partial.mp4');
  });

  it('nimmt das Bild aus dem gerenderten Video und den Ton aus der getrennten Tondatei', () => {
    const args = buildFinalizeArgs({...base, audio: 'ton.wav', filter: null});
    expect(inputs(args)).toEqual(['bild.mp4', 'ton.wav']);
    expect(hasPair(args, '-map', '0:v:0')).toBe(true);
    expect(hasPair(args, '-map', '1:a:0')).toBe(true);
  });

  it('lässt den Lautheitsfilter weg, wenn keiner angegeben ist', () => {
    const args = buildFinalizeArgs({...base, audio: 'ton.wav', filter: null});
    expect(args).not.toContain('-af');
    expect(hasPair(args, '-c:a', 'aac')).toBe(true);
  });

  it('schreibt ohne Tondatei ein Video ohne Ton', () => {
    const args = buildFinalizeArgs({...base, audio: null, filter: null});
    expect(inputs(args)).toEqual(['bild.mp4']);
    expect(args).toContain('-an');
    expect(args).not.toContain('-c:a');
  });
});

describe('nextPeakCeiling', () => {
  it('lässt die Grenze, wie sie ist, wenn die fertige Datei sie einhält', () => {
    expect(nextPeakCeiling(-1, -1.3, -1)).toBeNull();
    expect(nextPeakCeiling(-1, -1, -1)).toBeNull();
  });

  it('wertet eine Überschreitung innerhalb der Messgenauigkeit nicht', () => {
    expect(nextPeakCeiling(-1, -0.96, -1)).toBeNull();
  });

  it('senkt die Grenze um die Überschreitung und einen kleinen Zuschlag', () => {
    // Gemessen am echten Material: Die AAC-Kodierung hob die Spitze von -1 auf -0,82 dBTP.
    expect(nextPeakCeiling(-1, -0.82, -1)).toBeCloseTo(-1.28, 5);
  });

  it('senkt von der zuletzt benutzten Grenze aus weiter, wenn es noch nicht reicht', () => {
    expect(nextPeakCeiling(-1.28, -0.9, -1)).toBeCloseTo(-1.48, 5);
  });
});
