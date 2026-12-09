import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {assertInside, projectPaths} from '../../src/services/paths';

const root = path.join(os.tmpdir(), 'studio root ü');

describe('assertInside', () => {
  it('akzeptiert Pfade innerhalb des Ordners', () => {
    expect(() => assertInside(root, path.join(root, 'projects', 'demo', 'media', 'working.mp4'))).not.toThrow();
  });

  it('lehnt Pfade ab, die den Ordner über .. verlassen', () => {
    expect(() => assertInside(root, path.join(root, 'projects', '..', '..', 'fremd.mp4'))).toThrow(/außerhalb/);
  });

  it('lässt sich nicht von gleich beginnenden Nachbarordnern täuschen', () => {
    expect(() => assertInside(root, root + '-kopie' + path.sep + 'x.mp4')).toThrow(/außerhalb/);
  });

  it('lehnt den Ordner selbst als Zieldatei ab', () => {
    expect(() => assertInside(root, root)).toThrow(/außerhalb/);
  });
});

describe('projectPaths', () => {
  it('legt alle Projektdateien unter dem Projektordner ab', () => {
    const p = projectPaths(root, 'demo');
    expect(p.dir).toBe(path.join(root, 'projects', 'demo'));
    expect(p.workingVideo).toBe(path.join(root, 'projects', 'demo', 'media', 'working.mp4'));
    expect(p.audio16k).toBe(path.join(root, 'projects', 'demo', 'media', 'audio_16k.wav'));
    expect(p.transcriptJson).toBe(path.join(root, 'projects', 'demo', 'transcript.json'));
    expect(p.probeJson).toBe(path.join(root, 'analysis', 'demo', 'probe.json'));
    expect(p.outputDir).toBe(path.join(root, 'output', 'demo'));
  });

  it('legt den Schnittplan ins Projekt und die Messungen dazu in die Analyse', () => {
    const p = projectPaths(root, 'demo');
    expect(p.cutPlanFile).toBe(path.join(root, 'projects', 'demo', 'cutplan.json'));
    expect(p.quietJson).toBe(path.join(root, 'analysis', 'demo', 'stille.json'));
    expect(p.cutReviewFile).toBe(path.join(root, 'analysis', 'demo', 'schnittplan.txt'));
  });

  it('legt die Schnittliste einer Montage ins Projekt und ihre lesbare Ansicht in die Analyse', () => {
    const p = projectPaths(root, 'demo');
    expect(p.montageFile).toBe(path.join(root, 'projects', 'demo', 'montage.json'));
    expect(p.montageReviewFile).toBe(path.join(root, 'analysis', 'demo', 'schnittliste.txt'));
  });

  it('lehnt Projektkennungen ab, die keine bereinigten Namen sind', () => {
    expect(() => projectPaths(root, '../evil')).toThrow(/Projektkennung/);
    expect(() => projectPaths(root, 'Mit Leerzeichen')).toThrow(/Projektkennung/);
    expect(() => projectPaths(root, '')).toThrow(/Projektkennung/);
  });
});
