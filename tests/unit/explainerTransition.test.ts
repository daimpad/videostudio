import {describe, expect, it} from 'vitest';
import {
  explainerTransitionSchema,
  parseTransitionPoint,
  prefixSvgIds,
  TRANSITION,
  TRANSITION_KINDS,
  TRANSITION_SPEC,
  transitionIssues,
  transitionState,
  type ExplainerTransition,
} from '../../src/shared/explainerTransition';

const linear = (t: number) => t;
const zoom: ExplainerTransition = {kind: 'zoom-durch', out: [969, 456], in: [970, 400]};

describe('Übergänge mit Zweck', () => {
  it('nennt neun Übergänge mit Länge und Zweck wie VIDEO.json des CI', () => {
    expect(TRANSITION_KINDS).toHaveLength(9);
    expect(TRANSITION_SPEC['blatt-zurueck'].frames).toBe(30);
    expect(TRANSITION_SPEC['blatt-vor'].frames).toBe(30);
    expect(TRANSITION_SPEC['zoom-durch'].frames).toBe(69);
    expect(TRANSITION_SPEC['blende-eckig'].frames).toBe(57);
    expect(TRANSITION_SPEC.vorhang.frames).toBe(39);
    expect(TRANSITION_SPEC.wischen.frames).toBe(24);
    expect(TRANSITION_SPEC.schieben.frames).toBe(30);
  });

  it('verlangt das Ziel bei Zoom und Blenden und weist es sonst ab', () => {
    expect(explainerTransitionSchema.safeParse({kind: 'blende-rund'}).success).toBe(false);
    expect(explainerTransitionSchema.safeParse(zoom).success).toBe(true);
    expect(explainerTransitionSchema.safeParse({kind: 'vorhang', out: [1, 1], in: [1, 1]}).success).toBe(false);
    expect(explainerTransitionSchema.safeParse({kind: 'aufloesen'}).success).toBe(false);
  });

  it('liest Punkte als x,y', () => {
    expect(parseTransitionPoint('969,456')).toEqual([969, 456]);
    expect(parseTransitionPoint('969 456')).toEqual([969, 456]);
    expect(parseTransitionPoint('')).toBeUndefined();
    expect(() => parseTransitionPoint('mitte')).toThrow('kein Punkt');
  });

  it('fährt beim Zoom ins Ziel der alten Szene und aus dem Ziel der neuen auf', () => {
    expect(transitionState(zoom, 0, linear)).toMatchObject({mode: 'welt', view: [0, 0, 1920, 1080], sheets: [{scene: 'A'}]});
    const tief = transitionState(zoom, 30, linear);
    if (tief.mode !== 'welt') throw new Error('welt erwartet');
    expect(tief.view[2]).toBeCloseTo(1920 / TRANSITION.zoom);
    expect(tief.view[0] + tief.view[2] / 2).toBeCloseTo(969);
    const neu = transitionState(zoom, 39, linear);
    if (neu.mode !== 'welt') throw new Error('welt erwartet');
    expect(neu.sheets[0].scene).toBe('B');
    expect(neu.view[1] + neu.view[3] / 2).toBeCloseTo(400);
    expect(transitionState(zoom, 69, linear)).toMatchObject({view: [0, 0, 1920, 1080]});
  });

  it('zeigt in der Übersicht beide Szenen als gerahmte Blätter und endet auf der neuen', () => {
    const mitte = transitionState({kind: 'uebersicht'}, 35, linear);
    expect(mitte).toMatchObject({mode: 'welt', framed: true});
    if (mitte.mode !== 'welt') throw new Error('welt erwartet');
    expect(mitte.sheets.map((s) => s.scene)).toEqual(['A', 'B']);
    expect(mitte.view[2]).toBe(2 * 1920 + 3 * TRANSITION.gap);
    expect(transitionState({kind: 'uebersicht'}, 69, linear)).toMatchObject({view: [1920 + TRANSITION.gap, 0, 1920, 1080]});
  });

  it('schließt die eckige Blende auf das Ziel, hält es im Fenster und öffnet am neuen Ziel', () => {
    const blende: ExplainerTransition = {kind: 'blende-eckig', out: [100, 200], in: [300, 400]};
    expect(transitionState(blende, 20, linear)).toEqual({mode: 'flach', base: 'A', iris: {round: false, cx: 100, cy: 200, r: TRANSITION.window / 2}});
    expect(transitionState(blende, 38, linear)).toMatchObject({base: 'B', iris: {r: 0, cx: 300}});
    const offen = transitionState(blende, 57, linear);
    if (offen.mode !== 'flach' || !offen.iris) throw new Error('Blende erwartet');
    expect(offen.iris.r).toBeGreaterThan(Math.hypot(1920, 1080) - 1);
  });

  it('schließt den Vorhang zur Mitte, steht schwarz und öffnet über der neuen Szene', () => {
    expect(transitionState({kind: 'vorhang'}, 15, linear)).toEqual({mode: 'flach', base: 'B', curtain: 960});
    expect(transitionState({kind: 'vorhang'}, 39, linear)).toEqual({mode: 'flach', base: 'B', curtain: 0});
  });

  it('wischt mit einem schwarzen Band, links davon steht schon die neue Szene', () => {
    const halb = transitionState({kind: 'wischen'}, 12, linear);
    if (halb.mode !== 'flach' || !halb.wipe) throw new Error('Wischen erwartet');
    expect(halb.wipe.band[2]).toBe(TRANSITION.band);
    expect(halb.wipe.reveal).toBe(halb.wipe.band[0]);
  });

  it('schiebt die neue Szene mit schwarzem Steg herein', () => {
    expect(transitionState({kind: 'schieben'}, 30, linear)).toMatchObject({view: [1920 + TRANSITION.web, 0, 1920, 1080], black: [[1920, -1080, 64, 3240]]});
  });

  it('schiebt für die Rückblende das Frühere als Blatt von links über das Bild und zieht es am Ende wieder weg', () => {
    // Das Blatt ist die Szene mit Kante (3 px) und hartem Schatten (12 px) an ihrer rechten Seite: Am Anfang liegt es
    // samt Kante und Schatten links außerhalb, am Ende deckt es das Bild, Kante und Schatten liegen rechts außerhalb.
    const out = 1920 + TRANSITION.edge + TRANSITION.leafShadow;
    expect(out).toBe(1935);
    expect(transitionState({kind: 'blatt-zurueck'}, 0, linear)).toEqual({mode: 'flach', base: 'A', leaf: {scene: 'B', x: -1935}});
    expect(transitionState({kind: 'blatt-zurueck'}, 15, linear)).toEqual({mode: 'flach', base: 'A', leaf: {scene: 'B', x: -967.5}});
    expect(transitionState({kind: 'blatt-zurueck'}, 30, linear)).toEqual({mode: 'flach', base: 'A', leaf: {scene: 'B', x: 0}});
    // Zurück in die Gegenwart: Das Frühere (die Szene davor) wird nach links weggezogen, darunter steht die neue Szene.
    expect(transitionState({kind: 'blatt-vor'}, 0, linear)).toEqual({mode: 'flach', base: 'B', leaf: {scene: 'A', x: 0}});
    expect(transitionState({kind: 'blatt-vor'}, 30, linear)).toEqual({mode: 'flach', base: 'B', leaf: {scene: 'A', x: -1935}});
    expect(explainerTransitionSchema.safeParse({kind: 'blatt-zurueck', out: [1, 1], in: [1, 1]}).success).toBe(false);
  });

  it('zählt die Rückblende mit ihrem Ende als einen Übergang und verlangt beide im selben Teil', () => {
    const s = (id: string, kind?: ExplainerTransition['kind'], chapter = false) => ({id, drawn: true, chapter, ...(kind ? {transition: {kind} as ExplainerTransition} : {})});
    expect(transitionIssues([s('1'), s('2', 'blatt-zurueck'), s('3', 'blatt-vor')])).toEqual([]);
    // Drei Rückblenden mit Ende in drei Teilen sind drei Übergänge, nicht sechs.
    expect(transitionIssues([0, 1, 2].flatMap((n) => [s(`${n}a`, undefined, true), s(`${n}b`, 'blatt-zurueck'), s(`${n}c`, 'blatt-vor')]))).toEqual([]);
    expect(transitionIssues([s('1'), s('2', 'blatt-vor')])[0]).toContain('Szene 2: blatt-vor beendet eine Rückblende');
    expect(transitionIssues([s('1'), s('2', 'blatt-zurueck'), s('3')])[0]).toContain('Szene 2: Die Rückblende endet mit blatt-vor');
    expect(transitionIssues([s('1'), s('2', 'blatt-zurueck'), s('3', undefined, true), s('4', 'blatt-vor')])[0]).toContain('Szene 2: Die Rückblende endet mit blatt-vor in ihrem Teil');
    expect(transitionIssues([s('1'), s('2', 'blatt-zurueck'), s('3', 'blatt-zurueck'), s('4', 'blatt-vor')]).join(' ')).toContain('Szene 3: In einer Rückblende beginnt keine zweite');
    // Ein anderer Übergang im selben Teil bleibt einer zu viel.
    expect(transitionIssues([s('1'), s('2', 'blatt-zurueck'), s('3', 'blatt-vor'), s('4', 'wischen')])).toEqual(['Szene 4: Höchstens 1 Übergang je Teil. Sonst bleibt es beim harten Schnitt.']);
  });

  it('gibt Kennungen und Verweise eines SVG ein Präfix', () => {
    const svg = '<pattern id="b-raster"/><rect fill="url(#b-raster)"/><use href="#b-raster"/>';
    expect(prefixSvgIds(svg, 'A-')).toBe('<pattern id="A-b-raster"/><rect fill="url(#A-b-raster)"/><use href="#A-b-raster"/>');
  });

  it('erlaubt Übergänge nur zwischen gezeichneten Szenen, nicht am Anfang und nicht an einer Kapitelkarte', () => {
    const s = (id: string, extra: Partial<{drawn: boolean; chapter: boolean; transition: ExplainerTransition}> = {}) => ({id, drawn: true, chapter: false, ...extra});
    expect(transitionIssues([s('1'), s('2', {transition: {kind: 'vorhang'}})])).toEqual([]);
    expect(transitionIssues([s('1', {transition: {kind: 'vorhang'}})])[0]).toContain('erste Szene');
    expect(transitionIssues([s('1'), s('2', {chapter: true, transition: {kind: 'wischen'}})])[0]).toContain('Kapitelkarte');
    expect(transitionIssues([s('1', {drawn: false}), s('2', {transition: {kind: 'wischen'}})])[0]).toContain('gezeichneten');
  });

  it('erlaubt höchstens einen Übergang je Teil und drei je Film', () => {
    const t = {kind: 'wischen' as const};
    const teil = [{id: '1', drawn: true, chapter: false}, {id: '2', drawn: true, chapter: false, transition: t}, {id: '3', drawn: true, chapter: false, transition: t}];
    expect(transitionIssues(teil)).toEqual(['Szene 3: Höchstens 1 Übergang je Teil. Sonst bleibt es beim harten Schnitt.']);
    const film = [0, 1, 2, 3].flatMap((teilNr) => [
      {id: `${teilNr}a`, drawn: true, chapter: true},
      {id: `${teilNr}b`, drawn: true, chapter: false, transition: t},
    ]);
    expect(transitionIssues(film)).toEqual(['Szene 3b: Höchstens 3 Übergänge je Film. Sonst bleibt es beim harten Schnitt.']);
  });
});
