import {describe, expect, it} from 'vitest';
import {MAX_INLINE_FILTER_CHARS} from '../../src/services/render/cutFades';
import {buildSoundMixArgs, soundMixGraph, type SoundMixRequest} from '../../src/services/render/soundMix';

// Die Mischung aus Originalton, Musik und Geräuschen als Aufruf von FFmpeg.

const music = {file: 'C:/Studio ü/projects/probe/material/musik.mp3', channels: 2, startSec: 2.9, fromSec: 1, durationSec: 1.5, gainDb: 3, fadeInSec: 0.2, fadeOutSec: 0.5};
const horn = {file: 'C:/Studio ü/projects/probe/material/hupe.wav', channels: 2, startSec: 0, fromSec: 0, durationSec: 0.85, gainDb: 0, fadeInSec: 0, fadeOutSec: 0};

const request = (rest: Partial<SoundMixRequest> = {}): SoundMixRequest => ({
  base: 'C:/tmp/ton.wav',
  durationSec: 4.4,
  clipGains: [],
  tracks: [music],
  output: 'C:/tmp/ton-mischung.wav',
  draft: false,
  ...rest,
});

const BASE = '[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';

describe('soundMixGraph', () => {
  it('schneidet jede Tonspur zu, blendet, stellt die Lautstärke ein und legt sie auf den Abtastwert genau an ihre Stelle', () => {
    expect(soundMixGraph(request())).toBe(
      `${BASE}[base];` +
        '[1:a]atrim=start=1:duration=1.5,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,' +
        'afade=t=in:st=0:d=0.2,afade=t=out:st=1:d=0.5,volume=3dB,adelay=139200S:all=1[t1];' +
        '[base][t1]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[out]',
    );
  });

  it('lässt weg, was nichts tut: keine Blende, keine Lautstärke, keine Verzögerung', () => {
    expect(soundMixGraph(request({tracks: [horn]}))).toBe(
      `${BASE}[base];` +
        '[1:a]atrim=start=0:duration=0.85,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[t1];' +
        '[base][t1]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[out]',
    );
  });

  it('mischt mehrere Tonspuren in einem Durchgang, ohne die Pegel herunterzuteilen', () => {
    const graph = soundMixGraph(request({tracks: [music, horn, {...horn, startSec: 3.5, gainDb: -12}]}));
    expect(graph).toContain('[3:a]atrim=start=0:duration=0.85');
    expect(graph).toContain('volume=-12dB,adelay=168000S:all=1[t3]');
    expect(graph).toContain('[base][t1][t2][t3]amix=inputs=4:duration=first:dropout_transition=0:normalize=0[out]');
  });

  it('stellt die Lautstärke des Originaltons je Ausschnitt ein, auf den Abtastwert genau am Schnitt', () => {
    const graph = soundMixGraph(
      request({
        clipGains: [
          {startSec: 0, gainDb: -6},
          {startSec: 2.4, gainDb: 0},
          {startSec: 3.4, gainDb: 6},
        ],
      }),
    );
    // Verglichen wird die Nummer des Abtastwerts, nicht die Zeit: 2,4 s sind bei 48 kHz genau der Abtastwert 115200.
    expect(graph.startsWith(`${BASE},aeval='val(ch)*if(lt(n,163200),if(lt(n,115200),0.501187,1),1.995262)':c=same[base];`)).toBe(true);
  });

  it('gibt eine Mono-Datei in voller Lautstärke auf beide Kanäle', () => {
    const graph = soundMixGraph(request({tracks: [{...horn, channels: 1}]}));
    expect(graph).toContain('[1:a]atrim=start=0:duration=0.85,asetpts=PTS-STARTPTS,pan=stereo|c0=c0|c1=c0,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[t1]');
    expect(soundMixGraph(request({tracks: [horn]}))).not.toContain('pan=');
  });

  it('fasst benachbarte Ausschnitte mit derselben Lautstärke zusammen und rechnet nichts, wenn alle unverändert bleiben', () => {
    const same = soundMixGraph(
      request({
        clipGains: [
          {startSec: 0, gainDb: -6},
          {startSec: 1, gainDb: -6},
          {startSec: 2.4, gainDb: 0},
        ],
      }),
    );
    expect(same).toContain("aeval='val(ch)*if(lt(n,115200),0.501187,1)':c=same[base]");

    const untouched = soundMixGraph(request({clipGains: [{startSec: 0, gainDb: 0}, {startSec: 2.4, gainDb: 0}]}));
    expect(untouched).not.toContain('aeval');

    const all = soundMixGraph(request({clipGains: [{startSec: 0, gainDb: -6}, {startSec: 2.4, gainDb: -6}]}));
    expect(all).toContain("aeval='val(ch)*0.501187':c=same[base]");
  });

  it('kommt ohne Tonspuren aus, wenn nur die Lautstärke der Ausschnitte geändert wird', () => {
    expect(soundMixGraph(request({tracks: [], clipGains: [{startSec: 0, gainDb: -6}]}))).toBe(`${BASE},aeval='val(ch)*0.501187':c=same[base];[base]anull[out]`);
  });

  it('begrenzt im Entwurf die Spitzen, weil dort keine Lautheit eingestellt wird', () => {
    expect(soundMixGraph(request({draft: true}))).toMatch(/amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=1:level=false:latency=true\[out\]$/);
    expect(soundMixGraph(request({draft: false}))).not.toContain('alimiter');
  });
});

describe('buildSoundMixArgs', () => {
  it('gibt jede Datei als eigenen Eingang an und schreibt das fertige Video in 32 Bit, damit nichts übersteuert', () => {
    const {args, script} = buildSoundMixArgs(request({tracks: [music, horn]}), 'C:/tmp/mix.txt');
    expect(script).toBeNull();
    expect(args).toEqual([
      '-hide_banner', '-nostdin', '-nostats', '-y',
      '-i', 'C:/tmp/ton.wav',
      '-i', music.file,
      '-i', horn.file,
      '-filter_complex', soundMixGraph(request({tracks: [music, horn]})),
      '-map', '[out]',
      '-c:a', 'pcm_f32le',
      '-ar', '48000',
      'C:/tmp/ton-mischung.wav',
    ]);
  });

  it('schreibt auch den Entwurf in Gleitkomma, weil FFmpeg 16-Bit-WAV-Dateien auf S/PDIF-Daten prüft', () => {
    const {args} = buildSoundMixArgs(request({draft: true}), 'C:/tmp/mix.txt');
    expect(args.slice(args.indexOf('-c:a'), args.indexOf('-c:a') + 2)).toEqual(['-c:a', 'pcm_f32le']);
  });

  it('nimmt Stille in der Länge des Videos als Grundlage, wenn kein Clip Ton hat', () => {
    const {args} = buildSoundMixArgs(request({base: null}), 'C:/tmp/mix.txt');
    expect(args.slice(4, 10)).toEqual(['-f', 'lavfi', '-t', '4.4', '-i', 'anullsrc=r=48000:cl=stereo']);
    expect(args[10]).toBe('-i');
    expect(args[11]).toBe(music.file);
  });

  it('gibt eine sehr lange Mischung über eine Datei an FFmpeg', () => {
    const many = Array.from({length: 80}, (_, index) => ({...music, startSec: index * 0.5}));
    const {args, script} = buildSoundMixArgs(request({tracks: many}), 'C:/tmp/mix.txt');
    expect(script).toBe(soundMixGraph(request({tracks: many})));
    expect(script!.length).toBeGreaterThan(MAX_INLINE_FILTER_CHARS);
    expect(args).toContain('-/filter_complex');
    expect(args[args.indexOf('-/filter_complex') + 1]).toBe('C:/tmp/mix.txt');
    expect(args).not.toContain('-filter_complex');
  });
});
