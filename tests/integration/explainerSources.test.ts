import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {readExplainerSources} from '../../src/services/render/renderExplainer';

const HEAD = 'szene\tabschnitt\tdauer_geplant_s\tbild\tanimation\tinhalt\tdatei_vertonung';

describe('Spalte datei_vertonung', () => {
  let folder: string;
  beforeEach(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-quellen-'));
  });
  afterEach(() => fs.rm(folder, {recursive: true, force: true}));

  it('nimmt den Inhalt einer Aufnahme nicht als Sprechertext, hält aber ihre Prüfsumme fest', async () => {
    await fs.writeFile(path.join(folder, 's01.mp3'), Buffer.alloc(4096, 0x41));
    await fs.writeFile(path.join(folder, 's02.txt'), 'Das Wasser steigt.');
    await fs.writeFile(path.join(folder, 'szenenliste.tsv'), `${HEAD}\n01\tUfer\t4\t\t\tAm Ufer\ts01.mp3\n02\tFluss\t4\t\t\tAm Fluss\ts02.txt\n`);

    const {scenes, files} = await readExplainerSources(path.join(folder, 'szenenliste.tsv'));

    expect(scenes.map((scene) => scene.text)).toEqual(['', 'Das Wasser steigt.']);
    expect(files.map(({file}) => path.basename(file))).toContain('s01.mp3');
  });
});
