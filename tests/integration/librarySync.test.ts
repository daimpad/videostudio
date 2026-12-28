import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {libraryEpisodeFile} from '../../src/services/library/paths';
import {readSyncState, saveChanges, updateStudio} from '../../src/services/library/sync';

const EPISODE = 'fluss-bruecke/clips/clip-01';
const LIST = `${EPISODE}/szenenliste.tsv`;
const SCENE = `${EPISODE}/szenen/s01a ü.json`;
let base: string;
let root: string;
let folder: string;
let remote: string;

const git = async (dir: string, ...args: string[]) => (await run('git', ['-c', 'user.name=Erika Beispiel', '-c', 'user.email=erika@example.org', '-C', dir, ...args])).stdout.trim();
const write = async (dir: string, file: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(dir, file)), {recursive: true});
  await fs.writeFile(path.join(dir, file), text);
};
const read = (dir: string, file: string) => fs.readFile(path.join(dir, file), 'utf8');

/** Ein Repository mit Gegenstück, wie es ein Klon von GitHub hat. */
async function clone(name: string, files: Record<string, string>): Promise<string> {
  const origin = path.join(base, `${name}.git`);
  const dir = path.join(base, name);
  await run('git', ['init', '--quiet', '--bare', '--initial-branch=main', origin]);
  await run('git', ['clone', '--quiet', origin, dir]);
  await git(dir, 'checkout', '--quiet', '-B', 'main');
  for (const [file, text] of Object.entries(files)) await write(dir, file, text);
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '--quiet', '-m', 'Start');
  await git(dir, 'push', '--quiet', '-u', 'origin', 'main');
  return dir;
}

/** Jemand anders ändert den gemeinsamen Stand. */
async function changeElsewhere(name: string, files: Record<string, string>): Promise<void> {
  const other = await fs.mkdtemp(path.join(base, 'anderswo-'));
  await run('git', ['clone', '--quiet', path.join(base, `${name}.git`), other]);
  for (const [file, text] of Object.entries(files)) await write(other, file, text);
  await git(other, 'add', '-A');
  await git(other, 'commit', '--quiet', '-m', 'Neues');
  await git(other, 'push', '--quiet', 'origin', 'HEAD:main');
}

/** Was der Editor geschrieben hat, steht auch im Verlauf. */
async function edit(file: string, text: string): Promise<void> {
  const history = libraryEpisodeFile(root, 'verlauf', EPISODE);
  const entries = JSON.parse(await fs.readFile(history, 'utf8').catch(() => '{"entries": []}')).entries;
  const before = await read(folder, file);
  await fs.mkdir(path.dirname(history), {recursive: true});
  await fs.writeFile(history, JSON.stringify({version: 1, entries: [...entries, {at: '2026-12-28T10:00:00Z', scene: '01a', label: 'Text', files: [{file, before, after: text}]}]}));
  await write(folder, file, text);
}

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio stand ü-'));
  root = path.join(base, 'studio');
  folder = await clone('filme', {[LIST]: 'szene\n01a\n', [SCENE]: '{"text": "alt"}\n', 'notiz.md': 'alt\n'});
  remote = path.join(base, 'filme.git');
});
afterEach(() => fs.rm(base, {recursive: true, force: true}));

describe('Änderungen sichern', () => {
  it('sichert nur, was die Oberfläche geschrieben hat, und lässt Zweig, Vormerkungen und Dateien, wie sie sind', async () => {
    expect(await readSyncState({root, folder})).toEqual({possible: true, unsaved: {episodes: [], profiles: []}, saved: null, restart: 'nein'});
    await edit(SCENE, '{"text": "neu"}\n');
    await write(folder, 'notiz.md', 'eigene Notiz\n');
    await write(folder, 'animationssystem/profile/schieferwiek/profil.json', '{}\n');
    await write(folder, 'animationssystem/profile/.neu-x/profil.json', '{}\n');
    const before = [await git(folder, 'status', '--porcelain'), await git(folder, 'rev-parse', 'HEAD')];
    const parts = {episodes: [EPISODE], profiles: ['schieferwiek']};
    expect((await readSyncState({root, folder})).unsaved).toEqual(parts);

    expect(await saveChanges({root, folder, now: new Date('2026-12-28T14:32:05Z')})).toEqual(parts);
    const branch = 'studio/aenderungen-20261228-143205';
    expect(await readSyncState({root, folder})).toEqual({possible: true, unsaved: {episodes: [], profiles: []}, saved: {at: '2026-12-28T14:32:05.000Z', branch}, restart: 'nein'});
    expect(await git(remote, 'show', `${branch}:${SCENE}`)).toBe('{"text": "neu"}');
    expect((await git(remote, '-c', 'core.quotepath=off', 'diff', '--name-only', 'main', branch)).split('\n')).toEqual(['animationssystem/profile/schieferwiek/profil.json', SCENE]);
    expect([await git(folder, 'status', '--porcelain'), await git(folder, 'rev-parse', 'HEAD')]).toEqual(before);
    expect(await git(remote, 'rev-parse', 'main')).toBe(before[1]);
  });

  it('hängt die nächste Sicherung an, auch wenn eine Änderung zurückgenommen wurde', async () => {
    await edit(SCENE, '{"text": "neu"}\n');
    await saveChanges({root, folder, now: new Date('2026-12-28T14:00:00Z')});
    await edit(SCENE, '{"text": "alt"}\n');
    expect((await readSyncState({root, folder})).unsaved.episodes).toEqual([EPISODE]);
    await saveChanges({root, folder, now: new Date('2026-12-28T15:00:00Z')});
    expect(await git(remote, 'branch', '--format=%(refname:short)')).toBe('main\nstudio/aenderungen-20261228-140000');
    expect(await git(remote, 'rev-list', '--count', 'main..studio/aenderungen-20261228-140000')).toBe('2');
    expect(await saveChanges({root, folder})).toEqual({episodes: [], profiles: []});
  });

  it('überschreibt nichts, was jemand im Zweig ergänzt hat', async () => {
    await edit(SCENE, '{"text": "neu"}\n');
    await saveChanges({root, folder, now: new Date('2026-12-28T14:00:00Z')});
    const first = 'studio/aenderungen-20261228-140000';
    const foreign = await git(remote, '-c', 'user.name=E', '-c', 'user.email=e@example.org', 'commit-tree', `${first}^{tree}`, '-p', first, '-m', 'Ergänzt');
    await git(remote, 'update-ref', `refs/heads/${first}`, foreign);
    await edit(SCENE, '{"text": "neuer"}\n');
    await saveChanges({root, folder, now: new Date('2026-12-28T15:00:00Z')});
    expect(await git(remote, 'rev-parse', first)).toBe(foreign);
    expect(await git(remote, 'show', `studio/aenderungen-20261228-150000:${SCENE}`)).toBe('{"text": "neuer"}');
  });

  it('sagt, dass auf dem Rechner alles da ist, wenn GitHub nicht antwortet', async () => {
    await edit(SCENE, '{"text": "neu"}\n');
    await fs.rm(remote, {recursive: true});
    await expect(saveChanges({root, folder})).rejects.toThrow(/nicht gesichert werden\. Auf diesem Rechner sind sie unverändert da\. .*fatal/);
    expect((await readSyncState({root, folder})).unsaved.episodes).toEqual([EPISODE]);
  });

  it('geht nur in einem Repository', async () => {
    const plain = path.join(base, 'ohne');
    await write(plain, LIST, 'szene\n');
    expect((await readSyncState({root, folder: plain})).possible).toBe(false);
    await expect(saveChanges({root, folder: plain})).rejects.toThrow('kein');
  });
});

describe('Neuesten Stand holen', () => {
  const parts = () => [{name: 'Erklärfilme', dir: folder}];

  it('übernimmt Neues und lässt eigene Änderungen an anderen Dateien stehen', async () => {
    await edit(SCENE, '{"text": "neu"}\n');
    await changeElsewhere('filme', {'notiz.md': 'von anderswo\n'});
    expect(await updateStudio({parts: parts()})).toEqual({parts: [{name: 'Erklärfilme', news: 1}], restart: 'nein'});
    expect([await read(folder, 'notiz.md'), await read(folder, SCENE)]).toEqual(['von anderswo\n', '{"text": "neu"}\n']);
    expect((await readSyncState({root, folder})).unsaved.episodes).toEqual([EPISODE]);
    expect(await updateStudio({parts: parts()})).toEqual({parts: [{name: 'Erklärfilme', news: 0}], restart: 'nein'});
  });

  it('erkennt eine übernommene Sicherung wieder', async () => {
    await edit(SCENE, '{"text": "neu"}\n');
    await write(folder, 'animationssystem/profile/schieferwiek/profil.json', '{}\n');
    await saveChanges({root, folder});
    await changeElsewhere('filme', {[SCENE]: '{"text": "neu"}\n', 'animationssystem/profile/schieferwiek/profil.json': '{}\n'});
    await updateStudio({parts: parts()});
    expect(await git(folder, 'status', '--porcelain')).toBe('');
    expect((await readSyncState({root, folder})).unsaved).toEqual({episodes: [], profiles: []});
  });

  it('ändert in keinem Teil etwas, wenn dieselbe Datei verschieden geändert ist', async () => {
    const program = await clone('programm', {'src/a.ts': 'alt\n'});
    await changeElsewhere('programm', {'src/a.ts': 'neu\n'});
    await edit(SCENE, '{"text": "neu"}\n');
    await changeElsewhere('filme', {[SCENE]: '{"text": "anders"}\n'});
    await expect(updateStudio({parts: [{name: 'Programm', dir: program, program: true}, ...parts()]})).rejects.toThrow(/Erklärfilme: Diese Datei wurde hier und auf GitHub verschieden geändert: .*s01a ü\.json\. .*Änderungen sichern/);
    expect([await read(folder, SCENE), await read(program, 'src/a.ts')]).toEqual(['{"text": "neu"}\n', 'alt\n']);
  });

  it('hält eine nur berührte Datei nicht für geändert und führt eigene Commits nicht zusammen', async () => {
    await fs.utimes(path.join(folder, 'notiz.md'), new Date(), new Date(Date.now() + 60_000));
    await changeElsewhere('filme', {'notiz.md': 'von anderswo\n'});
    await updateStudio({parts: parts()});
    expect(await read(folder, 'notiz.md')).toBe('von anderswo\n');
    await git(folder, 'commit', '--quiet', '--allow-empty', '-m', 'Eigenes');
    await changeElsewhere('filme', {'notiz.md': 'noch neuer\n'});
    await expect(updateStudio({parts: parts()})).rejects.toThrow('Commits');
  });

  it('verlangt nach einem neuen Programm den Neustart, bei neuen Paketen auch die Einrichtung', async () => {
    const program = await clone('programm', {'src/a.ts': 'alt\n', 'package-lock.json': '{}\n'});
    const part = [{name: 'Programm', dir: program, program: true}, {name: 'Erscheinungsbild', dir: path.join(base, 'fehlt')}];
    await changeElsewhere('programm', {'src/a.ts': 'neu\n'});
    expect(await updateStudio({parts: part})).toEqual({parts: [{name: 'Programm', news: 1}], restart: 'neu starten'});
    await changeElsewhere('programm', {'package-lock.json': '{"neu": 1}\n'});
    expect((await updateStudio({parts: part})).restart).toBe('einrichten');
    expect((await readSyncState({root, folder})).restart).toBe('einrichten');
  });
});
