import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {loadStudioConfig} from '../../src/services/config';
import {renderLibraryImages, type SceneDrawer} from '../../src/services/library/images';
import {readLibrary} from '../../src/services/library/library';
import {libraryImageFile} from '../../src/services/library/paths';
import {EPISODE, writeLibraryFolder} from '../integration/libraryHelpers';
import {average, isDark, readRegion} from './helpers';

const repoRoot = path.resolve(__dirname, '..', '..');
const frame = (x: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="#FFFEE5"/><rect x="${x}" y="300" width="200" height="200" fill="#000"/></svg>`;

let base: string;
beforeAll(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio szenenbilder ü-'));
});
afterAll(() => fs.rm(base, {recursive: true, force: true}));

describe('Szenenbilder der Bibliothek', () => {
  it('rendert das genannte Bild jeder Szene und die Tafel, merkt sich Fehler und rechnet nichts doppelt', async () => {
    const root = path.join(base, 'studio');
    const folder = path.join(base, 'erklaervideos');
    await writeLibraryFolder(folder);
    await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});
    await fs.cp(path.join(repoRoot, 'config'), path.join(root, 'config'), {recursive: true});
    // Das Quadrat steht nur im zweiten Bild rechts. Genau dieses Bild nennt das Zeichenwerkzeug.
    const draw: SceneDrawer = async (_folder, descriptions, target) => {
      await fs.mkdir(target, {recursive: true});
      const file = path.join(target, 's01a.szene.json');
      await fs.writeFile(file, JSON.stringify({scene: 's01a', fps: 30, width: 1920, height: 1080, frames: [frame(200), frame(1200), frame(200)], sounds: []}));
      expect(descriptions.map((description) => path.basename(description))).toEqual(['s01a.json', 's01b.json']);
      return {drawn: new Map([['s01a', {file, frame: 1}]]), errors: new Map([['s01b', 'Der Anker fehlt.']]), missing: []};
    };
    const render = async () => renderLibraryImages({root, config: await loadStudioConfig(root), folder, episodes: await readLibrary(root, folder), draw});

    expect(await render()).toEqual({rendered: 2, failed: 1, missing: []});
    const image = libraryImageFile(root, EPISODE, 's01a');
    // Das Bild hat die halbe Größe des Films.
    expect(isDark(average(await readRegion(image, {x: 620, y: 170, width: 60, height: 60})))).toBe(true);
    expect(average(await readRegion(image, {x: 120, y: 170, width: 60, height: 60})).r).toBeGreaterThan(240);
    expect((await fs.stat(libraryImageFile(root, EPISODE, 'tafel-T'))).size).toBeGreaterThan(1000);
    const [title, drawn, failed] = (await readLibrary(root, folder))[0].scenes;
    expect(title.image.url).not.toBeNull();
    expect(drawn.image.url).not.toBeNull();
    expect(failed.image.error).toBe('Der Anker fehlt.');
    expect(await render()).toEqual({rendered: 0, failed: 0, missing: []});
  });

  it('bricht ab, ohne die Szenen als fehlerhaft zu merken', async () => {
    const root = path.join(base, 'abbruch');
    const folder = path.join(base, 'erklaervideos-abbruch');
    await writeLibraryFolder(folder);
    await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});
    await fs.cp(path.join(repoRoot, 'config'), path.join(root, 'config'), {recursive: true});
    const stop = new AbortController();
    const draw: SceneDrawer = async (_folder, _descriptions, _target, signal) => {
      stop.abort();
      throw new Error(signal?.aborted ? 'beendet' : 'Der Abbruch kam nicht an.');
    };
    const episodes = await readLibrary(root, folder);
    await expect(renderLibraryImages({root, config: await loadStudioConfig(root), folder, episodes, draw, signal: stop.signal})).rejects.toThrow('Der Lauf wurde abgebrochen.');
    expect((await readLibrary(root, folder))[0].scenes.filter((scene) => scene.kind === 'gezeichnet').map((scene) => scene.image.error)).toEqual([null, null]);
  });
});
