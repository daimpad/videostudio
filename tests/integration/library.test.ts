import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {findLibraryFolder, saveLibraryFolder} from '../../src/services/library/folder';
import {readDrawLines, scenesToRender} from '../../src/services/library/images';
import {readLibrary} from '../../src/services/library/library';
import {loadLibraryNotes, updateLibraryNotes} from '../../src/services/library/notes';
import {libraryImageFile, libraryImageStateFile, libraryNotesFile} from '../../src/services/library/paths';
import {writeJsonAtomic} from '../../src/services/files';
import {addNote} from '../../src/shared/library';
import {EPISODE, writeFilm, writeLibraryFolder} from './libraryHelpers';

let base: string;
let root: string;
let folder: string;

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio bibliothek ü-'));
  root = path.join(base, 'studio');
  folder = path.join(base, 'erklaervideos');
  await fs.mkdir(root);
});
afterEach(() => fs.rm(base, {recursive: true, force: true}));

describe('Ordner der Erklärfilme', () => {
  it('findet den Ordner neben dem Studio, der eingetragene geht vor', async () => {
    const search = {env: {}, home: path.join(base, 'zuhause')};
    expect(await findLibraryFolder(root, search)).toBeNull();
    await writeLibraryFolder(folder);
    expect(await findLibraryFolder(root, search)).toBe(folder);
    const other = path.join(base, 'anderswo');
    await writeLibraryFolder(other);
    await saveLibraryFolder(root, `"${other}"`);
    expect(await findLibraryFolder(root, search)).toBe(other);
  });

  it('nimmt nur einen vorhandenen Ordner mit Folgen an', async () => {
    await expect(saveLibraryFolder(root, 'filme')).rejects.toThrow('vollständigen Pfad');
    await expect(saveLibraryFolder(root, path.join(base, 'fehlt'))).rejects.toThrow('gibt es nicht');
    await expect(saveLibraryFolder(root, root)).rejects.toThrow('keine Folge');
  });
});

describe('Bibliothek lesen', () => {
  it('liest Serie, Folgen und Szenen, auch die geplante Folge', async () => {
    await writeLibraryFolder(folder);
    const [first, second, ...rest] = await readLibrary(root, folder);
    expect(rest).toEqual([]);
    expect(first).toMatchObject({key: EPISODE, seriesName: 'Brückenbauen', label: 'Teil 1', title: 'Der *Fluss*.', description: 'Wie man an das andere Ufer kommt.', film: null, problem: null});
    expect(first.scenes.map(({id, kind, text}) => [id, kind, text])).toEqual([
      ['T', 'tafel', ''],
      ['01a', 'gezeichnet', 'Das Wasser steigt. Seit gestern.'],
      ['01b', 'gezeichnet', 'Das Boot fährt los.'],
    ]);
    expect(second).toMatchObject({key: 'fluss-bruecke/clips/clip-02', label: 'Folge 2', scenes: []});
  });

  it('nennt eine unlesbare Szenenliste, statt an ihr zu scheitern', async () => {
    const episode = await writeLibraryFolder(folder);
    await fs.writeFile(path.join(episode, 'szenenliste.tsv'), 'a\tb\n1\t2');
    expect((await readLibrary(root, folder))[0]).toMatchObject({problem: 'In der Szenenliste fehlt die Spalte szene.', scenes: []});
  });

  it('findet den neuesten Film samt Prüfung, auch von einem anderen Rechner', async () => {
    await writeLibraryFolder(folder);
    await writeFilm(root, 'v001', {createdAt: '2026-12-01T10:00:00.000Z'});
    await writeFilm(root, 'v002', {createdAt: '2026-12-02T10:00:00.000Z'});
    await writeFilm(root, 'v003', {createdAt: '2026-12-03T10:00:00.000Z', draft: true});
    await writeFilm(root, 'v004', {createdAt: '2026-12-04T10:00:00.000Z'});
    await fs.rm(path.join(root, 'output', 'fluss', 'fluss-vorschau-v004.mp4'));
    expect((await readLibrary(root, folder))[0].film).toEqual({
      url: '/api/library/film/fluss/fluss-vorschau-v003.mp4',
      durationSec: 11,
      createdAt: '2026-12-03T10:00:00.000Z',
      draft: true,
      starts: {T: 0, '01a': 3, '01b': 7},
      check: null,
    });
    await writeFilm(root, 'v005', {createdAt: '2026-12-05T10:00:00.000Z'});
    const check = {fehler: [{zeit: '0:04,5', text: 'Zwei grüne Stellen'}], hinweise: []};
    await writeJsonAtomic(path.join(root, 'analysis', 'fluss', 'fluss-vorschau-v005.pruefung.json'), check);
    expect((await readLibrary(root, folder))[0].film).toMatchObject({draft: false, check});
  });

  it('erkennt fehlende, gültige und überholte Bilder', async () => {
    const episode = await writeLibraryFolder(folder);
    const names = async (again = false) => scenesToRender((await readLibrary(root, folder))[0], again).map((scene) => scene.id);
    expect(await names()).toEqual(['T', '01a', '01b']);
    const scenes = (await readLibrary(root, folder))[0].scenes;
    await writeJsonAtomic(libraryImageStateFile(root, EPISODE), {
      'tafel-T': {state: scenes[0].state, error: null},
      s01a: {state: scenes[1].state, error: null},
      s01b: {state: scenes[2].state, error: 'Der Anker fehlt.'},
    });
    await fs.writeFile(libraryImageFile(root, EPISODE, 'tafel-T'), 'bild');
    await fs.writeFile(libraryImageFile(root, EPISODE, 's01a'), 'bild');
    // Woran eine Szene schon gescheitert ist, das versucht erst ein geänderter Stand oder ein ausdrücklicher Lauf wieder.
    expect(await names()).toEqual([]);
    expect(await names(true)).toEqual(['T', '01a', '01b']);
    await writeJsonAtomic(path.join(episode, 'szenen', 's01a.json'), {stimme: {saetze: [{text: 'Neu.'}]}});
    const [, changed, failed] = (await readLibrary(root, folder))[0].scenes;
    expect(changed.image).toMatchObject({outdated: true, error: null});
    expect(changed.image.url).toContain('name=s01a');
    expect(failed.image).toEqual({url: null, outdated: false, error: 'Der Anker fehlt.'});
    expect(await names()).toEqual(['01a']);
  });

  it('rechnet kein Bild zu einer Szene, deren Beschreibung noch nicht geschrieben ist', async () => {
    const episode = await writeLibraryFolder(folder);
    await fs.rm(path.join(episode, 'szenen', 's01b.json'));
    const [entry] = await readLibrary(root, folder);
    expect(entry.scenes.map((scene) => scene.drawable)).toEqual([true, true, false]);
    expect(scenesToRender(entry, true).map((scene) => scene.id)).toEqual(['T', '01a']);
  });

  it('lässt keinen Pfad aus dem Ordner der Bilder heraus', () => {
    expect(() => libraryImageFile(root, '../x', 's01a')).toThrow('Ungültige Folge');
    expect(() => libraryImageFile(root, EPISODE, '../s01a')).toThrow('Ungültige Szene');
  });
});

describe('Meldungen des Zeichenwerkzeugs', () => {
  it('liest Bilder, Fehler und fehlende Programme und übergeht fremde Zeilen', () => {
    const {drawn, errors, missing} = readDrawLines(['Hinweis', 'null', '{"szene":"s01a","datei":"/x/s01a.szene.json","bild":12}', '{"szene":"s01b","fehler":"Ort fehlt"}', '{"fehlt":"pip install beispiel"}']);
    expect([...drawn]).toEqual([['s01a', {file: '/x/s01a.szene.json', frame: 12}]]);
    expect([...errors]).toEqual([['s01b', 'Ort fehlt']]);
    expect(missing).toEqual(['pip install beispiel']);
  });
});

describe('Anmerkungen speichern', () => {
  const note = (text: string) => ({episode: EPISODE, scene: '01a', point: null, text});

  it('verliert keine von mehreren gleichzeitigen Änderungen', async () => {
    await Promise.all(['a', 'b', 'c'].map((text) => updateLibraryNotes(root, (state) => addNote(state, note(text), '2026-12-01T10:00:00.000Z'))));
    expect((await loadLibraryNotes(root)).notes.map(({number, text}) => `${number}${text}`)).toEqual(['1a', '2b', '3c']);
  });

  it('überschreibt eine beschädigte Datei nicht', async () => {
    await fs.mkdir(path.dirname(libraryNotesFile(root)), {recursive: true});
    await fs.writeFile(libraryNotesFile(root), '{kaputt');
    await expect(updateLibraryNotes(root, (state) => addNote(state, note('a'), '2026-12-01T10:00:00.000Z'))).rejects.toThrow('kein gültiges JSON');
    expect(await fs.readFile(libraryNotesFile(root), 'utf8')).toBe('{kaputt');
  });
});
