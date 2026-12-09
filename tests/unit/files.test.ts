import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {finalizeFile, fingerprintFile, partialPath, writeJsonAtomic, writeTextAtomic} from '../../src/services/files';

let dir: string;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio files ü-'));
});

afterAll(async () => {
  await fs.rm(dir, {recursive: true, force: true});
});

describe('partialPath', () => {
  it('fügt .partial vor der Dateiendung ein, damit FFmpeg das Format weiter erkennt', () => {
    expect(partialPath(path.join('media', 'working.mp4'))).toBe(path.join('media', 'working.partial.mp4'));
    expect(partialPath('audio_16k.wav')).toBe('audio_16k.partial.wav');
  });
});

describe('fingerprintFile', () => {
  it('liefert Größe und SHA-256 des Inhalts', async () => {
    const file = path.join(dir, 'abc.txt');
    await fs.writeFile(file, 'abc');
    const print = await fingerprintFile(file);
    expect(print.sizeBytes).toBe(3);
    expect(print.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('ändert sich, wenn sich der Inhalt ändert', async () => {
    const file = path.join(dir, 'wechsel.txt');
    await fs.writeFile(file, 'eins');
    const before = await fingerprintFile(file);
    await fs.writeFile(file, 'zwei');
    expect((await fingerprintFile(file)).sha256).not.toBe(before.sha256);
  });
});

describe('finalizeFile', () => {
  it('macht aus der Zwischendatei die Zieldatei', async () => {
    const partial = path.join(dir, 'export.partial.mp4');
    const target = path.join(dir, 'export.mp4');
    await fs.writeFile(partial, 'neu');
    await finalizeFile(partial, target);
    expect(await fs.readFile(target, 'utf8')).toBe('neu');
    await expect(fs.access(partial)).rejects.toThrow();
  });

  it('überschreibt nie eine vorhandene Datei', async () => {
    const partial = path.join(dir, 'zweiter.partial.mp4');
    const target = path.join(dir, 'vorhanden.mp4');
    await fs.writeFile(partial, 'neu');
    await fs.writeFile(target, 'alt');
    await expect(finalizeFile(partial, target)).rejects.toThrow(/existiert bereits/);
    expect(await fs.readFile(target, 'utf8')).toBe('alt');
    expect(await fs.readFile(partial, 'utf8')).toBe('neu');
  });
});

describe('writeTextAtomic', () => {
  it('schreibt Text mit Umlauten, legt den Ordner an und hinterlässt keine Zwischendatei', async () => {
    const file = path.join(dir, 'texte', 'schnittplan.txt');
    await writeTextAtomic(file, 'Brücke ✂');
    await writeTextAtomic(file, 'Brücke ✂ zwei');
    expect(await fs.readFile(file, 'utf8')).toBe('Brücke ✂ zwei');
    expect(await fs.readdir(path.dirname(file))).toEqual(['schnittplan.txt']);
  });
});

describe('writeJsonAtomic', () => {
  it('schreibt lesbares JSON mit Umlauten und hinterlässt keine Zwischendatei', async () => {
    const file = path.join(dir, 'unterordner', 'daten.json');
    await writeJsonAtomic(file, {name: 'Brücke'});
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({name: 'Brücke'});
    expect(await fs.readdir(path.dirname(file))).toEqual(['daten.json']);
  });
});
