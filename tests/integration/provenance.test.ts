import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {ffmpegVersion, libraryWarnings, repositoryStates} from '../../src/services/provenance';

let workDir: string;
const git = (dir: string, ...args: string[]) =>
  run('git', ['-C', dir, '-c', 'user.name=Erika Beispiel', '-c', 'user.email=erika@example.org', '-c', 'commit.gpgsign=false', ...args]);

async function repository(name: string): Promise<{dir: string; file: string; commit: string}> {
  const dir = path.join(workDir, name);
  const file = path.join(dir, 'szenen', 'bruecke.json');
  await fs.mkdir(path.dirname(file), {recursive: true});
  await fs.writeFile(file, '{}', 'utf8');
  await run('git', ['init', '-q', dir]);
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-q', '-m', 'Stand');
  return {dir, file, commit: (await git(dir, 'rev-parse', 'HEAD')).stdout.trim()};
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio stand ü-'));
});

afterAll(() => fs.rm(workDir, {recursive: true, force: true}));

describe('repositoryStates', () => {
  it('nennt jedes Repository einmal mit Ordnername und Commit', async () => {
    const series = await repository('serie');
    const library = await repository('bibliothek');
    const second = path.join(series.dir, 'liste.tsv');
    expect(await repositoryStates([series.file, second, library.file])).toEqual([
      {name: 'bibliothek', commit: library.commit, changed: false},
      {name: 'serie', commit: series.commit, changed: false},
    ]);
  });

  it('erkennt nicht eingetragene Änderungen, neue Dateien ohne Eintrag zählen nicht', async () => {
    const {dir, file} = await repository('geaendert');
    await fs.writeFile(path.join(dir, 'neu.txt'), 'neu', 'utf8');
    expect((await repositoryStates([file]))[0].changed).toBe(false);
    await fs.writeFile(file, '{"scene": "b"}', 'utf8');
    expect((await repositoryStates([file]))[0].changed).toBe(true);
  });

  it('lässt Dateien außerhalb eines Repositorys und fehlende Ordner aus', async () => {
    expect(await repositoryStates([path.join(workDir, 'lose.tsv'), path.join(workDir, 'fehlt', 'x.tsv')])).toEqual([]);
  });
});

describe('ffmpegVersion', () => {
  it('liest die Fassung und verträgt ein fehlendes Programm', async () => {
    expect(await ffmpegVersion('ffmpeg')).toMatch(/^\S+$/);
    expect(await ffmpegVersion(path.join(workDir, 'gibt-es-nicht'))).toBeNull();
  });
});

describe('libraryWarnings', () => {
  const library = (digit: string, changed = false) => ({commit: digit.repeat(40), changed});

  it('schweigt bei einem gemeinsamen Stand und bei Szenen ohne Angabe', () => {
    expect(libraryWarnings([{file: 'a', library: library('a')}, {file: 'b', library: library('a')}, {file: 'c', library: null}])).toEqual([]);
  });

  it('meldet verschiedene Stände und nicht eingetragene Änderungen', () => {
    const warnings = libraryWarnings([{file: 'a', library: library('a')}, {file: 'b', library: library('b', true)}]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('2 verschiedenen Ständen der Bibliothek gezeichnet (aaaaaaa, bbbbbbb)');
    expect(warnings[1]).toMatch(/^Eine Szene ist mit nicht eingetragenen Änderungen/);
  });
});
