import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {nextVersion, nextVersionIn, versionedName} from '../../src/services/render/outputNames';

describe('nextVersion', () => {
  it('beginnt bei 1', () => {
    expect(nextVersion([], 'mein-video')).toBe(1);
  });

  it('zählt nach der höchsten vorhandenen Nummer weiter, egal welche Dateiendung', () => {
    expect(nextVersion(['mein-video-v001.mp4', 'mein-video-v002.mp4', 'mein-video-v002.srt'], 'mein-video')).toBe(3);
  });

  it('füllt Lücken nicht auf, damit eine Nummer nie zweimal vergeben wird', () => {
    expect(nextVersion(['mein-video-v001.mp4', 'mein-video-v004.mp4'], 'mein-video')).toBe(5);
  });

  it('zählt Entwürfe und fertige Exporte getrennt', () => {
    const names = ['mein-video-entwurf-v005.mp4'];
    expect(nextVersion(names, 'mein-video')).toBe(1);
    expect(nextVersion(names, 'mein-video-entwurf')).toBe(6);
  });

  it('zählt liegen gebliebene Zwischendateien mit', () => {
    expect(nextVersion(['mein-video-v003.partial.mp4'], 'mein-video')).toBe(4);
  });

  it('beachtet fremde Dateien nicht', () => {
    expect(nextVersion(['anderes-v009.mp4', 'mein-video.mp4', 'mein-video-vorschau.mp4', 'notiz.txt'], 'mein-video')).toBe(1);
  });
});

describe('versionedName', () => {
  it('schreibt die Nummer dreistellig', () => {
    expect(versionedName('mein-video', 7, 'mp4')).toBe('mein-video-v007.mp4');
  });

  it('kürzt große Nummern nicht', () => {
    expect(versionedName('mein-video', 1234, 'mp4')).toBe('mein-video-v1234.mp4');
  });
});

describe('nextVersionIn', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio namen ü-'));
    await fs.mkdir(path.join(dir, 'output'));
    await fs.mkdir(path.join(dir, 'analysis'));
    await fs.writeFile(path.join(dir, 'output', 'mein-video-v001.mp4'), '');
    await fs.writeFile(path.join(dir, 'analysis', 'mein-video-v002.export.json'), '');
  });

  afterAll(async () => {
    await fs.rm(dir, {recursive: true, force: true});
  });

  it('berücksichtigt alle genannten Ordner, damit auch kein Bericht überschrieben wird', async () => {
    expect(await nextVersionIn([path.join(dir, 'output'), path.join(dir, 'analysis')], 'mein-video')).toBe(3);
  });

  it('kommt mit Ordnern zurecht, die es noch nicht gibt', async () => {
    expect(await nextVersionIn([path.join(dir, 'gibt-es-nicht')], 'mein-video')).toBe(1);
  });
});
