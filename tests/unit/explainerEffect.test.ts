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

  it('nimmt den Höhepunkt mit seiner Wucht und weist einen außerhalb des Effekts ab', () => {
    const effect = {name: 'beben', from: 30, to: 90, hit: {frame: 64, strength: 0.8}};
    expect(parseSceneFile(sceneFile(120, effect), 'a.szene.json').effect).toEqual(effect);
    expect(() => parseSceneFile(sceneFile(120, {...effect, hit: {frame: 90, strength: 0.8}}), 'a.szene.json')).toThrow(/Der Höhepunkt liegt nicht im Effekt/);
  });
});

describe('effectIssues', () => {
  const at = (id: string, more: Partial<EffectSceneInfo> = {}): EffectSceneInfo => ({id, scene: `s${id}`, chapter: false, frames: 120, ...more});
  const beben = {name: 'beben', from: 30, to: 90};
  /** Der Effekt zeichnet die ganze Szene, auch ihr erstes und ihr letztes Bild. */
  const brei = {name: 'brei', from: 0, to: 120};

  it('lässt so viele Effekte im Film zu, wie passen, auch hintereinander und zweimal denselben', () => {
    expect(effectIssues([at('1'), at('2')])).toEqual([]);
    expect(effectIssues([at('1', {effect: brei}), at('2', {effect: beben}), at('3'), at('4', {effect: {...beben, name: 'glut'}}), at('5', {effect: brei})])).toEqual([]);
  });

  it('lässt Übergänge vor und nach der Szene zu wie bei jeder anderen', () => {
    for (const transition of ['vorhang', 'wischen', 'schieben', 'blende-eckig', 'blende-rund', 'blatt-zurueck', 'blatt-vor'] as const) {
      expect(effectIssues([at('1'), at('2', {effect: brei, transition}), at('3', {transition})])).toEqual([]);
    }
  });

  it('lässt Zoom und Übersicht nur an Bildern zu, die kein Effekt gezeichnet hat', () => {
    // Beide schneiden die Zone der Untertitel ab, die ein Effekt nutzen darf. Das Beben gibt die Szene vorher zurück.
    expect(effectIssues([at('1'), at('2', {effect: beben, transition: 'uebersicht'}), at('3', {transition: 'zoom-durch'})])).toEqual([]);
    expect(effectIssues([at('1'), at('2', {effect: brei, transition: 'uebersicht'}), at('3', {transition: 'zoom-durch'})])).toEqual([
      expect.stringMatching(/^Szene 2: Der Übergang uebersicht schneidet die Zone der Untertitel ab, die der Spezialeffekt brei in Szene 2 nutzen darf/),
      expect.stringMatching(/^Szene 3: Der Übergang zoom-durch schneidet die Zone der Untertitel ab, die der Spezialeffekt brei in Szene 2 nutzen darf/),
    ]);
  });

  it('verlangt nach einem Szenenwechsel genau die Szene, in die er mündet, ohne Übergang und ohne Kapitelkarte', () => {
    const wechsel = at('1', {effect: {name: 'schere', from: 30, to: 120, next: 's2'}});
    expect(effectIssues([wechsel, at('2')])).toEqual([]);
    expect(effectIssues([wechsel, at('2', {effect: beben})])).toEqual([]);
    expect(effectIssues([wechsel, at('3')])[0]).toMatch(/Szene 1: Der Spezialeffekt schere endet auf dem ersten Bild der Szene „s2“\. Sie muss direkt folgen\./);
    expect(effectIssues([wechsel, at('2', {chapter: true})])[0]).toMatch(/ohne Übergang und ohne Kapitelkarte dazwischen/);
    expect(effectIssues([wechsel, at('2', {transition: 'vorhang'})])[0]).toMatch(/ohne Übergang und ohne Kapitelkarte dazwischen/);
    expect(effectIssues([wechsel])).toHaveLength(1);
  });
});

describe('buildExplainerProps mit Spezialeffekt', () => {
  const scene = (id: string, file: string, transition?: ExplainerScene['transition']): ExplainerScene => ({id, section: 'Ufer', durationSec: 2, picture: '', animation: '', content: '', text: '', sceneFile: file, ...(transition ? {transition} : {})});
  const film = (name: string, effect?: ExplainerFilmSource['effect']): [string, ExplainerFilmSource] => [name, {src: `http://127.0.0.1:1/${name}`, frames: 60, scene: name, ...(effect ? {effect} : {})}];
  const films = new Map([film('a', {name: 'beben', from: 10, to: 40}), film('b'), film('c', {name: 'brei', from: 0, to: 60}), film('d', {name: 'schere', from: 10, to: 60, next: 'b'})]);
  const build = (...scenes: ExplainerScene[]) => buildExplainerProps('Probe', scenes, DEFAULT_EXPLAINER_DESIGN, 30, films);

  it('baut einen Film mit mehreren Effekten', () => {
    const props = build(scene('1', 'a'), scene('2', 'c'), scene('3', 'd'), scene('4', 'b'), scene('5', 'a'));
    expect(props.scenes.map((s) => s.film?.src)).toEqual(['a', 'c', 'd', 'b', 'a'].map((name) => `http://127.0.0.1:1/${name}`));
    expect(() => build(scene('1', 'd'), scene('2', 'c'))).toThrow(/Szene 1: Der Spezialeffekt schere endet auf dem ersten Bild der Szene „b“/);
  });

  it('zeigt im Übergang die ganze Höhe, wenn ein Effekt eines der beiden Bilder gezeichnet hat', () => {
    const whole = (first: string, second: string) => build(scene('1', first), scene('2', second, {kind: 'schieben'})).scenes[1].transitionPiece?.whole;
    expect(whole('b', 'c')).toBe(true);
    expect(whole('c', 'b')).toBe(true);
    // Das Beben beginnt nach dem ersten Bild und gibt die Szene vor dem letzten zurück.
    expect(whole('a', 'b')).toBeUndefined();
    expect(whole('b', 'a')).toBeUndefined();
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
