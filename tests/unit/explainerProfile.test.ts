import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {loadExplainerProfile} from '../../src/services/explainerProfile';
import {explainerDesignSchema, parseSceneFile} from '../../src/shared/explainer';
import {explainerProfileSchema, cssFamily, profileDesign, profileFiles, profileIssue} from '../../src/shared/explainerProfile';

// CI-Profil: ein anderes Erscheinungsbild für Karten, Einblendungen und Übergänge des Erklärfilms.
const raw = {
  id: 'fluss-verein',
  name: 'Fluss-Verein',
  farben: {grund: '#EEF3FB', flaeche: '#FFFFFF', tinte: '#14213D', akzent: '#FFB703', gedaempft: '#14213DB8'},
  schriften: {
    titel: {familie: 'Probe Titel', datei: 'schrift/titel.ttf'},
    text: {familie: 'Probe Text', datei: 'schrift/text.ttf', dateiFett: 'schrift/text-fett.ttf'},
    bezeichnung: {familie: 'Probe Schild', datei: 'schrift/schild.ttf', sperrungEm: 0.05},
  },
  karten: {schatten: 8, radius: 6},
  wortmarke: 'wortmarke.svg',
  claim: '',
};

describe('profileDesign', () => {
  it('macht aus dem Profil die Gestaltung des Films, mit Adressen für die Schriften', () => {
    const design = profileDesign(explainerProfileSchema.parse(raw), 42, (file) => `http://x/${file}`);
    expect(explainerDesignSchema.parse(design)).toEqual(design);
    expect(design.colors).toEqual({background: '#EEF3FB', sheet: '#FFFFFF', ink: '#14213D', marker: '#FFB703', muted: '#14213DB8'});
    expect(design.fonts).toEqual({display: 'Probe Titel', text: 'Probe Text', label: 'Probe Schild'});
    // Ohne Anführungszeichen verwirft der Browser einen Namen mit einem Wort aus Ziffern und nimmt eine Ersatzschrift
    expect(cssFamily('Probe Sans 3')).toBe('"Probe Sans 3"');
    expect(design.fontFiles.map(({family, file, url, weight}) => [family, file, url, weight])).toEqual([
      ['Probe Titel', 'titel.ttf', 'http://x/schrift/titel.ttf', '700'],
      ['Probe Schild', 'schild.ttf', 'http://x/schrift/schild.ttf', '700'],
      ['Probe Text', 'text.ttf', 'http://x/schrift/text.ttf', '400'],
      ['Probe Text', 'text-fett.ttf', 'http://x/schrift/text-fett.ttf', '600'],
    ]);
    expect([design.card, design.labelSpacingEm, design.claim, design.captionCharsPerLine]).toEqual([{shadow: 8, radius: 6}, 0.05, '', 42]);
  });

  it('meldet ein unbekanntes Feld und eine Farbe in anderer Schreibweise', () => {
    expect(explainerProfileSchema.safeParse({...raw, intro: 'intro.mp4'}).success).toBe(false);
    expect(explainerProfileSchema.safeParse({...raw, farben: {...raw.farben, tinte: 'black'}}).success).toBe(false);
  });
});

describe('profileIssue', () => {
  const mark = {id: 'fluss-verein', state: '0123456789abcdef'};

  it('erlaubt nur Szenen, die mit dem Profil des Films gezeichnet sind', () => {
    expect(profileIssue(undefined, undefined)).toBeNull();
    expect(profileIssue(mark, mark)).toBeNull();
    expect(profileIssue(mark, undefined)).toMatch(/--profil/);
    expect(profileIssue(undefined, mark)).toMatch(/ohne CI-Profil/);
    expect(profileIssue({...mark, id: 'anders'}, mark)).toMatch(/im CI-Profil anders/);
    expect(profileIssue({...mark, state: 'f'.repeat(16)}, mark)).toMatch(/anderen Stand/);
  });

  it('steht in der Szenendatei', () => {
    const scene = {scene: 'x', fps: 30, width: 1920, height: 1080, frames: ['<svg ></svg>'], sounds: []};
    expect(parseSceneFile({...scene, profile: mark}, 'x').profile).toEqual(mark);
    expect(parseSceneFile(scene, 'x').profile).toBeUndefined();
  });
});

describe('loadExplainerProfile', () => {
  let dir: string;
  let file: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio profil ü-'));
    await fs.mkdir(path.join(dir, 'schrift'));
    for (const name of profileFiles(explainerProfileSchema.parse(raw))) await fs.writeFile(path.join(dir, name), name);
    file = path.join(dir, 'profil.json');
    await fs.writeFile(file, JSON.stringify(raw), 'utf8');
  });
  afterAll(async () => {
    await fs.rm(dir, {recursive: true, force: true});
  });

  it('nennt Kennung und Stand, der sich mit jeder Datei des Profils ändert', async () => {
    const before = await loadExplainerProfile(file);
    expect(before.mark.id).toBe('fluss-verein');
    expect(before.resolve('wortmarke.svg')).toBe(path.join(dir, 'wortmarke.svg'));
    await fs.writeFile(path.join(dir, 'wortmarke.svg'), 'neu');
    expect((await loadExplainerProfile(file)).mark.state).not.toBe(before.mark.state);
  });

  it('sagt, welche Datei fehlt und welches Feld falsch ist', async () => {
    const write = async (name: string, data: unknown) => {
      await fs.writeFile(path.join(dir, name), JSON.stringify(data), 'utf8');
      return path.join(dir, name);
    };
    await expect(loadExplainerProfile(path.join(dir, 'gibt-es-nicht.json'))).rejects.toThrow(/gibt es nicht/);
    await expect(loadExplainerProfile(await write('a.json', {...raw, wortmarke: 'weg.svg'}))).rejects.toThrow(/weg\.svg/);
    await expect(loadExplainerProfile(await write('b.json', {...raw, karten: {schatten: 99, radius: 0}}))).rejects.toThrow(/karten\.schatten/);
  });
});
