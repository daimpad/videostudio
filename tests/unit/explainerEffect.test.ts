import {describe, expect, it} from 'vitest';
import {buildExplainerProps, DEFAULT_EXPLAINER_DESIGN, parseSceneFile, type ExplainerFilmSource, type ExplainerScene} from '../../src/shared/explainer';
import {effectIssues, rasterFrame, type EffectSceneInfo} from '../../src/shared/explainerEffect';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">';
const sceneFile = (frames: number, effect: unknown) => ({
  scene: 'bruecke',
  fps: 30,
  width: 1920,
  height: 1080,
  frames: Array.from({length: frames}, () => `${SVG}<rect width="9" height="9"/></svg>`),
  sounds: [],
  effect,
});

describe('Szenendatei mit Spezialeffekt', () => {
  it('nennt Name und Bilder des Effekts', () => {
    expect(parseSceneFile(sceneFile(120, {name: 'schwarzes-loch', from: 30, to: 87, next: 'ufer'}), 'a.szene.json').effect).toEqual({name: 'schwarzes-loch', from: 30, to: 87, next: 'ufer'});
    expect(parseSceneFile({...sceneFile(3, undefined)}, 'still.szene.json').effect).toBeUndefined();
  });

  it('weist einen Effekt ohne Länge und über das Ende der Szene hinaus ab', () => {
    expect(() => parseSceneFile(sceneFile(120, {name: 'beben', from: 30, to: 30}), 'a.szene.json')).toThrow(/a\.szene\.json.*endet nicht nach seinem Beginn/);
    expect(() => parseSceneFile(sceneFile(60, {name: 'beben', from: 30, to: 61}), 'b.szene.json')).toThrow(/Der Spezialeffekt beben reicht bis Bild 61, die Szene hat aber nur 60 Bilder/);
  });
});

describe('effectIssues', () => {
  const at = (id: string, more: Partial<EffectSceneInfo> = {}): EffectSceneInfo => ({id, scene: `s${id}`, transition: false, chapter: false, ...more});
  const beben = {name: 'beben', from: 30, to: 90};

  it('lässt einen Effekt je Film zu', () => {
    expect(effectIssues([at('1'), at('2', {effect: beben}), at('3')])).toEqual([]);
    expect(effectIssues([at('1'), at('2')])).toEqual([]);
  });

  it('nennt jeden weiteren Effekt mit dem ersten', () => {
    const issues = effectIssues([at('1', {effect: beben}), at('2'), at('3', {effect: {...beben, name: 'glut'}})]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/Szene 3: Höchstens 1 Spezialeffekt je Film\. glut käme zu beben in Szene 1 dazu/);
  });

  it('verlangt den harten Schnitt vor und nach der Szene', () => {
    expect(effectIssues([at('1'), at('2', {effect: beben, transition: true}), at('3', {transition: true}), at('4', {transition: true})])).toEqual([
      expect.stringMatching(/^Szene 2: Vor einer Szene mit Spezialeffekt \(beben\) steht kein Übergang/),
      expect.stringMatching(/^Szene 3: Nach einer Szene mit Spezialeffekt \(beben\) steht kein Übergang/),
    ]);
  });

  it('verlangt nach einem Szenenwechsel genau die Szene, in die er mündet', () => {
    const wechsel = at('1', {effect: {...beben, name: 'schere', next: 's2'}});
    expect(effectIssues([wechsel, at('2')])).toEqual([]);
    expect(effectIssues([wechsel, at('3')])[0]).toMatch(/Szene 1: Der Spezialeffekt schere endet auf dem ersten Bild der Szene „s2“\. Sie muss direkt folgen\./);
    expect(effectIssues([wechsel, at('2', {chapter: true})])[0]).toMatch(/ohne Kapitelkarte dazwischen/);
    expect(effectIssues([wechsel])).toHaveLength(1);
  });
});

describe('buildExplainerProps mit Spezialeffekt', () => {
  const scene = (id: string, file: string): ExplainerScene => ({id, section: 'Ufer', durationSec: 2, picture: '', animation: '', content: '', text: '', sceneFile: file});
  const film = (name: string, effect?: ExplainerFilmSource['effect']): [string, ExplainerFilmSource] => [name, {src: `http://127.0.0.1:1/${name}`, frames: 60, scene: name, ...(effect ? {effect} : {})}];

  it('baut den Film mit einem Effekt und bricht beim zweiten ab', () => {
    const films = new Map([film('a', {name: 'beben', from: 10, to: 40}), film('b'), film('c', {name: 'glut', from: 0, to: 60})]);
    const build = (...files: string[]) => buildExplainerProps('Probe', files.map((file, index) => scene(String(index + 1), file)), DEFAULT_EXPLAINER_DESIGN, 30, films);
    expect(build('a', 'b').scenes[0].film).toEqual({src: 'http://127.0.0.1:1/a', frames: 60});
    expect(() => build('a', 'b', 'c')).toThrow(/Szene 3: Höchstens 1 Spezialeffekt je Film/);
    expect(() => build('a', 'b', 'a')).toThrow(/Szene 3: Höchstens 1 Spezialeffekt je Film/);
  });
});

describe('rasterFrame', () => {
  it('findet das Rasterbild eines Effekts auf der Zeichenfläche', () => {
    expect(rasterFrame(`${SVG}<image width="1920" height="1080" href="data:image/webp;base64,UklGRg=="/></svg>`)).toBe('data:image/webp;base64,UklGRg==');
  });

  it('lässt gezeichnete Bilder und Bilder mit weiteren Formen in Ruhe', () => {
    expect(rasterFrame(`${SVG}<rect width="9" height="9"/></svg>`)).toBeNull();
    expect(rasterFrame(`${SVG}<image width="9" height="9" href="data:image/webp;base64,UklGRg=="/><rect width="9" height="9"/></svg>`)).toBeNull();
    expect(rasterFrame(`${SVG}<image width="9" height="9" href="https://beispiel.test/bild.webp"/></svg>`)).toBeNull();
  });
});
