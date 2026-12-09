import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {cachedProbe, parseFrameDurations, parseProbeOutput, type ProbeResult} from '../../src/services/ffmpeg/probe';
import {constantRateProbe, phoneClipProbe} from './fixtures';

describe('parseProbeOutput', () => {
  it('liest Dauer, Größe und Bitrate aus dem Container', () => {
    const info = parseProbeOutput(phoneClipProbe);
    expect(info.durationSec).toBeCloseTo(56.9, 3);
    expect(info.sizeBytes).toBe(144632096);
    expect(info.bitRate).toBe(20334000);
  });

  it('berechnet bei Dreh-Markierung die tatsächlich angezeigte Bildgröße', () => {
    const video = parseProbeOutput(phoneClipProbe).video!;
    expect(video.codedWidth).toBe(1920);
    expect(video.codedHeight).toBe(1080);
    expect(video.rotation).toBe(270);
    expect(video.displayWidth).toBe(1080);
    expect(video.displayHeight).toBe(1920);
    expect(video.orientation).toBe('portrait');
  });

  it('versteht die ältere Dreh-Angabe in den Stream-Tags', () => {
    const legacy = structuredClone(phoneClipProbe) as any;
    delete legacy.streams[0].side_data_list;
    legacy.streams[0].tags = {rotate: '90'};
    const video = parseProbeOutput(legacy).video!;
    expect(video.rotation).toBe(90);
    expect(video.displayWidth).toBe(1080);
    expect(video.displayHeight).toBe(1920);
  });

  it('meldet Verdacht auf variable Bildrate, wenn Nenn- und Durchschnittsrate abweichen', () => {
    const video = parseProbeOutput(phoneClipProbe).video!;
    expect(video.nominalFps).toBe(30);
    expect(video.averageFps).toBeCloseTo(30.003, 2);
    expect(video.variableFrameRateSuspected).toBe(true);
  });

  it('erkennt konstante Bildrate', () => {
    const video = parseProbeOutput(constantRateProbe).video!;
    expect(video.variableFrameRateSuspected).toBe(false);
    expect(video.rotation).toBe(0);
    expect(video.displayWidth).toBe(1080);
    expect(video.displayHeight).toBe(1920);
  });

  it('liest die Länge der Bildspur, die kürzer als der Container sein kann', () => {
    const clip = structuredClone(constantRateProbe) as any;
    clip.streams[0].duration = '23.200000';
    const info = parseProbeOutput(clip);
    expect(info.durationSec).toBeCloseTo(23.3, 3);
    expect(info.video!.durationSec).toBeCloseTo(23.2, 3);
  });

  it('liefert für die Länge der Bildspur null, wenn die Datei sie nicht nennt', () => {
    expect(parseProbeOutput(constantRateProbe).video!.durationSec).toBeNull();
  });

  it('liest die Tonspur', () => {
    expect(parseProbeOutput(phoneClipProbe).audio).toEqual({codec: 'aac', sampleRate: 48000, channels: 2});
  });

  it('liefert audio null, wenn keine Tonspur vorhanden ist', () => {
    const silent = structuredClone(phoneClipProbe);
    silent.streams = silent.streams.filter((s) => s.codec_type !== 'audio');
    expect(parseProbeOutput(silent).audio).toBeNull();
  });

  it('liefert video null bei reinen Audiodateien', () => {
    const audioOnly = structuredClone(phoneClipProbe);
    audioOnly.streams = audioOnly.streams.filter((s) => s.codec_type !== 'video');
    expect(parseProbeOutput(audioOnly).video).toBeNull();
  });

  it('erkennt HDR-Material an der Übertragungskennlinie', () => {
    const hdr = structuredClone(phoneClipProbe);
    hdr.streams[0].color_transfer = 'arib-std-b67';
    expect(parseProbeOutput(hdr).video!.isHdr).toBe(true);
    expect(parseProbeOutput(phoneClipProbe).video!.isHdr).toBe(false);
  });

  it('wirft einen verständlichen Fehler bei unbrauchbarer ffprobe-Ausgabe', () => {
    expect(() => parseProbeOutput({})).toThrow(/ffprobe/);
  });
});

describe('parseFrameDurations', () => {
  it('liefert bei gleichmäßigen Bildabständen genau einen Wert', () => {
    expect(parseFrameDurations('512\n512\n512\n')).toEqual([512]);
  });

  it('liefert jeden vorkommenden Abstand einmal, aufsteigend sortiert', () => {
    expect(parseFrameDurations('544\r\n528\r\n544\r\n528\r\n')).toEqual([528, 544]);
  });

  it('übergeht Leerzeilen, fehlende Angaben und angehängte Felder', () => {
    expect(parseFrameDurations('512,\n\nN/A\n512,K_\n')).toEqual([512]);
  });
});

describe('cachedProbe', () => {
  let dir: string;
  const result = (label: string) => ({raw: label, info: parseProbeOutput(phoneClipProbe)}) satisfies ProbeResult;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio messung ü-'));
  });
  afterAll(async () => {
    await fs.rm(dir, {recursive: true, force: true});
  });

  it('misst eine unveränderte Datei nur einmal', async () => {
    const file = path.join(dir, 'gleich.bin');
    await fs.writeFile(file, 'eins');
    const calls: string[] = [];
    const probe = cachedProbe(async (target, ffprobe) => {
      calls.push(`${path.basename(target)} mit ${ffprobe}`);
      return result(`Messung ${calls.length}`);
    });
    expect((await probe(file, 'ffprobe')).raw).toBe('Messung 1');
    expect((await probe(file, 'ffprobe')).raw).toBe('Messung 1');
    expect(calls).toEqual(['gleich.bin mit ffprobe']);
  });

  it('misst neu, sobald die Datei eine andere ist', async () => {
    const file = path.join(dir, 'anders.bin');
    await fs.writeFile(file, 'eins');
    let count = 0;
    const probe = cachedProbe(async () => result(`Messung ${++count}`));
    await probe(file);
    await fs.writeFile(file, 'eine längere Datei');
    expect((await probe(file)).raw).toBe('Messung 2');
    // Gleiche Größe, aber später geschrieben: auch das ist eine andere Datei.
    await fs.writeFile(file, 'eine kürzere Datei');
    await fs.utimes(file, new Date(), new Date(Date.now() + 5000));
    expect((await probe(file)).raw).toBe('Messung 3');
    expect((await probe(file)).raw).toBe('Messung 3');
  });

  it('merkt sich keine gescheiterte Messung', async () => {
    const file = path.join(dir, 'spaeter.bin');
    await fs.writeFile(file, 'eins');
    let count = 0;
    const probe = cachedProbe(async () => {
      if (++count === 1) throw new Error('nicht lesbar');
      return result('gelungen');
    });
    await expect(probe(file)).rejects.toThrow('nicht lesbar');
    expect((await probe(file)).raw).toBe('gelungen');
    expect(count).toBe(2);
  });

  it('überlässt eine fehlende Datei jedes Mal der Messung selbst', async () => {
    let count = 0;
    const probe = cachedProbe(async (target) => {
      count++;
      throw new Error(`nicht gefunden: ${path.basename(target)}`);
    });
    const missing = path.join(dir, 'fehlt.bin');
    await expect(probe(missing)).rejects.toThrow('nicht gefunden: fehlt.bin');
    await expect(probe(missing)).rejects.toThrow('nicht gefunden: fehlt.bin');
    expect(count).toBe(2);
  });
});
