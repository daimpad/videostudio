import {describe, expect, it} from 'vitest';
import {createMontage, montageSchema, type Montage} from '../../src/shared/montage';
import {checkMontage, wordEdgeToleranceSec, type MontageMaterialInfo, type MontageSourceInfo} from '../../src/shared/montageCheck';
import {sampleTranscript} from '../sampleTranscript';

// Prüfung der Schnittliste: Lässt sie sich zeigen, und liegt jede Grenze zwischen zwei Wörtern?

const FPS = 30;

// "Lächerlich." 0–0,4 | "Wie macht ihr das den?" 1,4–3,4 (je Wort 0,4 s) | "Du musst runter zählen." 4,4–6,0
const a = sampleTranscript();
const source = (rest: Partial<MontageSourceInfo> = {}): MontageSourceInfo => ({
  exists: true,
  sourceFrames: 210,
  transcript: {words: a.words, sentences: a.sentences},
  ...rest,
});

const list = (clips: unknown[], rest: Record<string, unknown> = {}): Montage =>
  montageSchema.parse({...createMontage({id: 'probe', name: 'Probe', now: '2026-12-08T12:00:00.000Z'}), clips, ...rest});

const clip = (id: string, startSec: number, endSec: number, project = 'a') => ({id, project, startSec, endSec, note: ''});
const sources = (entries: Record<string, MontageSourceInfo> = {a: source()}) => new Map(Object.entries(entries));
const codes = (check: ReturnType<typeof checkMontage>) => check.findings.map((finding) => `${finding.level}:${finding.code}`);

describe('checkMontage', () => {
  it('findet an einer sauberen Schnittliste nichts', () => {
    const check = checkMontage(list([clip('c01', 1.2, 3.6), clip('c02', 4.2, 6.2)]), sources(), FPS);
    expect(check.findings).toEqual([]);
    expect(check).toMatchObject({errors: 0, hints: 0, renderable: true});
    expect(check.timeline?.durationInFrames).toBe(72 + 60);
    expect(check.clips.map((entry) => entry.text)).toEqual(['Wie macht ihr das den?', 'Du musst runter zählen.']);
    expect(check.clips[1]).toMatchObject({id: 'c02', fromFrame: 72, durationInFrames: 60});
  });

  it('meldet eine Grenze mitten in einem Wort als Fehler und nennt das Wort', () => {
    // 2,0 s liegt in "macht" (1,8–2,2).
    const check = checkMontage(list([clip('c01', 2.0, 3.6)]), sources(), FPS);
    const word = check.findings.find((finding) => finding.code === 'wort')!;
    expect(word).toMatchObject({level: 'fehler', clipId: 'c01'});
    expect(word.message).toContain('Anfang');
    expect(word.message).toContain('„macht“');
    expect(word.message).toContain('1,80');
    expect(word.message).toContain('2,20');
    expect(check.errors).toBe(1);
    // Zeigen lässt sich die Liste trotzdem, damit man die Stelle im Entwurf anhören kann.
    expect(check.renderable).toBe(true);
  });

  it('meldet auch ein Ende mitten im Wort', () => {
    const check = checkMontage(list([clip('c01', 1.2, 3.2)]), sources(), FPS);
    const word = check.findings.find((finding) => finding.code === 'wort')!;
    expect(word.message).toContain('Ende');
    expect(word.message).toContain('„den?“');
  });

  it('lässt eine Grenze genau zwischen zwei Wörtern zu, die ohne Pause aufeinander folgen', () => {
    // Zwischen "Wie" und "macht" bei 1,8 s liegt keine Pause.
    const check = checkMontage(list([clip('c01', 1.8, 3.4)]), sources(), FPS);
    expect(check.findings.filter((finding) => finding.code === 'wort')).toEqual([]);
  });

  it('rechnet mit dem gerundeten Bild: Eine Wortgrenze zwischen zwei Bildern ist kein Fehler', () => {
    // Mit 0,41 s je Wort liegt die Grenze zwischen "Wie" und "macht" bei 1,82 s, zwischen Bild 54 (1,800 s) und Bild 55 (1,833 s).
    const odd = sampleTranscript({wordSec: 0.41});
    const info = sources({a: source({transcript: {words: odd.words, sentences: odd.sentences}})});
    expect(odd.words[1].end).toBe(1.82);
    // 1,82 s wird Bild 55. Das liegt 13 ms in "macht", weniger als ein halbes Bild.
    expect(checkMontage(list([clip('c01', 1.82, 3.9)]), info, FPS).errors).toBe(0);
    // 1,80 s ist Bild 54 und liegt 20 ms vor dem Ende von "Wie": mehr als ein halbes Bild, also im Wort.
    const inside = checkMontage(list([clip('c01', 1.8, 3.9)]), info, FPS);
    expect(inside.findings.find((finding) => finding.code === 'wort')?.message).toContain('„Wie“');
    expect(wordEdgeToleranceSec(FPS)).toBeCloseTo(1 / 60, 4);
  });

  it('weist als Hinweis darauf hin, wenn ein Ausschnitt mitten im Satz beginnt oder endet', () => {
    const begins = checkMontage(list([clip('c01', 1.8, 3.6)]), sources(), FPS);
    expect(codes(begins)).toEqual(['hinweis:satz']);
    expect(begins.findings[0].message).toContain('Beginnt mitten im Satz');
    expect(begins.findings[0].message).toContain('„Wie macht ihr das den?“');

    const ends = checkMontage(list([clip('c01', 4.2, 5.2)]), sources(), FPS);
    expect(codes(ends)).toEqual(['hinweis:satz']);
    expect(ends.findings[0].message).toContain('Endet mitten im Satz');
    expect(ends.clips[0].text).toBe('Du musst');
    expect(ends.hints).toBe(1);
  });

  it('meldet eine leere Schnittliste', () => {
    const check = checkMontage(list([]), sources(), FPS);
    expect(codes(check)).toEqual(['fehler:leer']);
    expect(check).toMatchObject({renderable: false, timeline: null});
  });

  it('meldet ein unbekanntes Projekt und eine fehlende Arbeitskopie', () => {
    const check = checkMontage(
      list([clip('c01', 0, 1, 'gibt-es-nicht'), clip('c02', 0, 1, 'leer'), clip('c03', 1.2, 3.6)]),
      sources({a: source(), 'gibt-es-nicht': source({exists: false, sourceFrames: null, transcript: null}), leer: source({sourceFrames: null, transcript: null})}),
      FPS,
    );
    expect(codes(check)).toEqual(['fehler:projekt-fehlt', 'fehler:arbeitskopie-fehlt']);
    expect(check.findings[0]).toMatchObject({clipId: 'c01'});
    expect(check.findings[0].message).toContain('"gibt-es-nicht"');
    expect(check).toMatchObject({renderable: false, timeline: null});
    expect(check.clips[0]).toMatchObject({fromFrame: null, durationInFrames: null, text: null});
  });

  it('meldet einen Ausschnitt, der über das Ende der Arbeitskopie hinausreicht', () => {
    const late = checkMontage(list([clip('c01', 7.5, 8)]), sources(), FPS);
    expect(codes(late)).toEqual(['fehler:bereich']);
    expect(late.renderable).toBe(false);

    const long = checkMontage(list([clip('c01', 4.2, 9)]), sources(), FPS);
    expect(codes(long)).toEqual(['fehler:bereich']);
    expect(long.findings[0].message).toContain('7,00 s');
    // Der Rest lässt sich zeigen: Der Ausschnitt endet dann mit der Arbeitskopie.
    expect(long.renderable).toBe(true);
  });

  it('lässt ein Ende zu, das nur um die längere Tonspur über das letzte Bild hinausreicht', () => {
    expect(checkMontage(list([clip('c01', 4.2, 7.05)]), sources(), FPS).findings).toEqual([]);
  });

  it('weist einmal je Projekt darauf hin, dass ohne Transkript nichts geprüft werden kann', () => {
    const check = checkMontage(list([clip('c01', 0, 1), clip('c02', 2, 3)]), sources({a: source({transcript: null})}), FPS);
    expect(codes(check)).toEqual(['hinweis:kein-transkript']);
    expect(check.findings[0].message).toContain('studio transcribe a');
    expect(check.clips.map((entry) => entry.text)).toEqual([null, null]);
  });

  it('meldet eine Einblendung, die erst nach dem Ende ihres Ausschnitts beginnt', () => {
    const check = checkMontage(
      list([clip('c01', 1.2, 3.6)], {lowerThirds: [{id: 'name', clip: 'c01', offsetSec: 5, durationSec: 2, title: 'Erika Beispiel', subtitle: ''}]}),
      sources(),
      FPS,
    );
    expect(codes(check)).toEqual(['fehler:einblendung']);
    expect(check.findings[0].message).toContain('Bauchbinde "name"');
  });

  it('weist darauf hin, wenn eine Einblendung über das Ende des Videos hinausreicht', () => {
    const check = checkMontage(
      list([clip('c01', 1.2, 3.6)], {textOverlays: [{id: 'frage', clip: 'c01', offsetSec: 1, durationSec: 5, text: 'Wozu?'}]}),
      sources(),
      FPS,
    );
    expect(codes(check)).toEqual(['hinweis:einblendung']);
    expect(check.findings[0].message).toContain('Texteinblendung "frage"');
  });
});

describe('checkMontage: Musik und Geräusche', () => {
  // c01 ist 2,4 s lang und liegt im Video bei 0 s, c02 ist 2,0 s lang und liegt bei 2,4 s. Das Video dauert 4,4 s.
  const twoClips = [clip('c01', 1.2, 3.6), clip('c02', 4.2, 6.2)];
  const material = (entries: Record<string, MontageMaterialInfo> = {}) =>
    new Map<string, MontageMaterialInfo>(Object.entries({'musik.mp3': {exists: true, durationSec: 8}, 'hupe.wav': {exists: true, durationSec: 0.9}, ...entries}));
  const withAudio = (audio: unknown[], given = material()) => checkMontage(list(twoClips, {audio}), sources(), FPS, given);

  it('legt eine Tonspur an die Stelle ihres Ausschnitts im fertigen Video', () => {
    const check = withAudio([{id: 'm1', clip: 'c02', offsetSec: 0.5, file: 'musik.mp3', gainDb: -2, fadeOutSec: 0.3, note: 'Musik'}]);
    expect(check.findings).toEqual([]);
    expect(check.audio).toHaveLength(1);
    expect(check.audio[0]).toMatchObject({id: 'm1', clip: 'c02', file: 'musik.mp3', note: 'Musik', offsetSec: 0.5, fromSec: 0, gainDb: -2, fadeInSec: 0, fadeOutSec: 0.3, findings: []});
    expect(check.audio[0].startSec).toBeCloseTo(2.9, 6);
    // Ohne eigene Länge läuft die Spur bis zum Ende der Datei, höchstens bis zum Ende des Videos.
    expect(check.audio[0].durationSec).toBeCloseTo(1.5, 6);
  });

  it('spielt den verlangten Teil der Datei', () => {
    const check = withAudio([{id: 'h1', clip: 'c01', offsetSec: 1, file: 'hupe.wav', fromSec: 0.2, durationSec: 0.5}]);
    expect(check.findings).toEqual([]);
    expect(check.audio[0]).toMatchObject({startSec: 1, fromSec: 0.2, durationSec: 0.5});
  });

  it('läuft über das Ende ihres Ausschnitts und über Schnitte hinweg', () => {
    const check = withAudio([{id: 'm1', clip: 'c01', offsetSec: 0, file: 'musik.mp3', durationSec: 4}]);
    expect(check.findings).toEqual([]);
    expect(check.audio[0]).toMatchObject({startSec: 0, durationSec: 4});
  });

  it('weist darauf hin, wenn die Datei kürzer ist als verlangt', () => {
    const check = withAudio([{id: 'h1', clip: 'c01', offsetSec: 0, file: 'hupe.wav', durationSec: 2}]);
    expect(codes(check)).toEqual(['hinweis:ton']);
    expect(check.findings[0].message).toContain('"h1"');
    expect(check.findings[0].message).toContain('0,90 s');
    expect(check.audio[0].durationSec).toBeCloseTo(0.9, 6);
    expect(check.audio[0].findings).toEqual(check.findings);
  });

  it('weist darauf hin, wenn eine verlangte Länge über das Ende des Videos hinausreicht', () => {
    const check = withAudio([{id: 'm1', clip: 'c02', offsetSec: 1, file: 'musik.mp3', durationSec: 5}]);
    expect(codes(check)).toEqual(['hinweis:ton']);
    expect(check.findings[0].message).toContain('Ende des Videos');
    expect(check.audio[0].durationSec).toBeCloseTo(1, 6);
  });

  it('meldet eine fehlende Tondatei als Fehler und sagt, wie sie ins Projekt kommt', () => {
    const check = withAudio([{id: 'm1', clip: 'c01', offsetSec: 0, file: 'fehlt.mp3'}]);
    expect(codes(check)).toEqual(['fehler:ton']);
    expect(check.findings[0].message).toContain('fehlt.mp3');
    expect(check.findings[0].message).toContain('studio montage material probe');
    expect(check.audio[0]).toMatchObject({startSec: null, durationSec: null});
    // Das Bild lässt sich trotzdem zeigen: Ein Entwurf entsteht ohne diese Spur.
    expect(check.renderable).toBe(true);
    expect(check.errors).toBe(1);
  });

  it('meldet eine Datei, die sich nicht als Ton lesen lässt', () => {
    const check = withAudio([{id: 'm1', clip: 'c01', offsetSec: 0, file: 'kaputt.mp3'}], material({'kaputt.mp3': {exists: true, durationSec: null}}));
    expect(codes(check)).toEqual(['fehler:ton']);
    expect(check.findings[0].message).toContain('kaputt.mp3');
    expect(check.audio[0].startSec).toBeNull();
  });

  it('meldet einen Beginn hinter dem Ende der Datei', () => {
    const check = withAudio([{id: 'h1', clip: 'c01', offsetSec: 0, file: 'hupe.wav', fromSec: 1.2}]);
    expect(codes(check)).toEqual(['fehler:ton']);
    expect(check.findings[0].message).toContain('0,90 s');
    expect(check.audio[0].startSec).toBeNull();
  });

  it('meldet eine Tonspur, die erst nach dem Ende ihres Ausschnitts beginnt', () => {
    const check = withAudio([{id: 'h1', clip: 'c02', offsetSec: 2, file: 'hupe.wav'}]);
    expect(codes(check)).toEqual(['fehler:ton']);
    expect(check.findings[0]).toMatchObject({clipId: 'c02'});
    expect(check.findings[0].message).toContain('2,00 s');
    expect(check.audio[0].startSec).toBeNull();
  });

  it('kürzt Blenden, die zusammen länger sind als die Spur, und weist darauf hin', () => {
    const check = withAudio([{id: 'h1', clip: 'c01', offsetSec: 0, file: 'hupe.wav', fadeInSec: 0.6, fadeOutSec: 0.6}]);
    expect(codes(check)).toEqual(['hinweis:ton']);
    expect(check.findings[0].message).toContain('Blenden');
    expect(check.audio[0].fadeInSec).toBeCloseTo(0.6, 6);
    expect(check.audio[0].fadeOutSec).toBeCloseTo(0.3, 6);
  });

  it('meldet fehlendes Material auch, wenn sich die Schnittliste nicht zeigen lässt', () => {
    const check = checkMontage(
      list([clip('c01', 1.2, 3.6, 'gibt-es-nicht')], {audio: [{id: 'm1', clip: 'c01', offsetSec: 0, file: 'fehlt.mp3'}]}),
      sources(),
      FPS,
      material(),
    );
    expect(check.renderable).toBe(false);
    expect(codes(check)).toEqual(['fehler:projekt-fehlt', 'fehler:ton']);
    expect(check.audio[0]).toMatchObject({id: 'm1', startSec: null});
  });

  it('hat ohne Tonspuren nichts zu melden', () => {
    expect(checkMontage(list(twoClips), sources(), FPS).audio).toEqual([]);
  });
});

describe('checkMontage: Zeitlupe und Standbild', () => {
  it('rechnet die Länge einer Zeitlupe und prüft ihre Grenzen wie bei jedem Ausschnitt', () => {
    const check = checkMontage(list([{...clip('c01', 4.2, 6.2), speed: 0.5}, clip('c02', 1.2, 3.6)]), sources(), FPS);
    expect(check.findings).toEqual([]);
    expect(check.clips[0]).toMatchObject({speed: 0.5, fromFrame: 0, durationInFrames: 120, text: 'Du musst runter zählen.'});
    expect(check.clips[1]).toMatchObject({fromFrame: 120});
    expect(check.clips[1]).not.toHaveProperty('speed');

    // 2,0 s liegt in "macht": Auch in der Zeitlupe ist das ein Schnitt im Wort.
    expect(codes(checkMontage(list([{...clip('c01', 2.0, 3.6), speed: 0.5}]), sources(), FPS))).toContain('fehler:wort');
  });

  it('nimmt ein Standbild an, auch wenn dort gerade gesprochen wird: Es hat keinen Ton', () => {
    const check = checkMontage(list([{id: 's1', project: 'a', freezeAtSec: 2.0, durationSec: 1.5}, clip('c02', 4.2, 6.2)]), sources(), FPS);
    expect(check.findings).toEqual([]);
    expect(check.clips[0]).toMatchObject({id: 's1', still: true, startSec: 2, endSec: 2, fromFrame: 0, durationInFrames: 45, text: ''});
    expect(check.timeline?.segments[0]).toMatchObject({still: true, sourceFromFrame: 60});
    expect(check.clips[1]).toMatchObject({fromFrame: 45});
  });

  it('meldet ein Standbild hinter dem Ende der Arbeitskopie', () => {
    // Die Arbeitskopie ist 7 s lang.
    const check = checkMontage(list([{id: 's1', project: 'a', freezeAtSec: 9, durationSec: 1}]), sources(), FPS);
    expect(codes(check)).toEqual(['fehler:bereich']);
    expect(check.findings[0].message).toContain('9,00 s');
    expect(check.findings[0].message).toContain('7,00 s');
    // Knapp hinter dem Ende steht das letzte Bild, wie bei einem Ausschnitt, der etwas zu weit reicht.
    const close = checkMontage(list([{id: 's1', project: 'a', freezeAtSec: 7.05, durationSec: 1}]), sources(), FPS);
    expect(close.findings).toEqual([]);
    expect(close.timeline?.segments[0]).toMatchObject({sourceFromFrame: 209});
  });

  it('verlangt für ein Standbild kein Transkript', () => {
    const check = checkMontage(list([{id: 's1', project: 'a', freezeAtSec: 2, durationSec: 1}]), sources({a: source({transcript: null})}), FPS);
    expect(check.findings).toEqual([]);
  });

  it('meldet auch bei einem Standbild ein fehlendes Projekt', () => {
    const check = checkMontage(list([{id: 's1', project: 'fehlt', freezeAtSec: 2, durationSec: 1}]), sources(), FPS);
    expect(codes(check)).toEqual(['fehler:projekt-fehlt']);
    expect(check.renderable).toBe(false);
  });
});

describe('checkMontage: Effekte', () => {
  // c01 ist 2,4 s lang und liegt im Video bei 0 s, c02 ist 2,0 s lang und liegt bei 2,4 s.
  const twoClips = [clip('c01', 1.2, 3.6), clip('c02', 4.2, 6.2)];
  const withEffects = (effects: unknown[]) => checkMontage(list(twoClips, {effects}), sources(), FPS);
  const flash = (id: string, clipId: string, offsetSec: number) => ({id, clip: clipId, kind: 'blitz', offsetSec});

  it('legt jeden Effekt in seinen Ausschnitt', () => {
    const check = withEffects([{id: 'e1', clip: 'c02', kind: 'farbkraft', saturation: 1.3}, flash('e2', 'c02', 0.5)]);
    expect(check.findings).toEqual([]);
    expect(check.effects).toHaveLength(2);
    expect(check.effects[0]).toMatchObject({id: 'e1', clip: 'c02', kind: 'farbkraft', startSec: 2.4, durationSec: 2, findings: []});
    expect(check.effects[0].placed).toMatchObject({kind: 'farbkraft', startSec: 0, durationSec: 2, saturation: 1.3});
    expect(check.effects[1].startSec).toBeCloseTo(2.9, 6);
    // Die Vorgabe von 0,07 s liegt auf ganzen Bildern: zwei Bilder.
    expect(check.effects[1].durationSec).toBeCloseTo(2 / 30, 6);
  });

  it('meldet einen Effekt, der erst nach dem Ende seines Ausschnitts beginnt', () => {
    const check = withEffects([flash('e1', 'c02', 2)]);
    expect(codes(check)).toEqual(['fehler:effekt']);
    expect(check.findings[0]).toMatchObject({clipId: 'c02'});
    expect(check.findings[0].message).toContain('"e1"');
    expect(check.findings[0].message).toContain('2,00 s');
    expect(check.effects[0]).toMatchObject({startSec: null, durationSec: null, placed: null});
    expect(check.effects[0].findings).toEqual(check.findings);
  });

  it('weist darauf hin, wenn ein Effekt länger dauern soll als sein Ausschnitt', () => {
    const check = withEffects([{id: 'e1', clip: 'c02', kind: 'farbversatz', offsetSec: 1.9, durationSec: 0.5}]);
    expect(codes(check)).toEqual(['hinweis:effekt']);
    expect(check.findings[0].message).toContain('endet');
    expect(check.effects[0].durationSec).toBeCloseTo(0.1, 6);
  });

  it('lässt drei Blitze in einer Sekunde zu', () => {
    expect(withEffects([flash('e1', 'c01', 0), flash('e2', 'c01', 0.3), flash('e3', 'c01', 0.6)]).findings).toEqual([]);
    // Der vierte beginnt genau eine Sekunde nach dem ersten: In keiner Sekunde liegen mehr als drei.
    expect(withEffects([flash('e1', 'c01', 0), flash('e2', 'c01', 0.3), flash('e3', 'c01', 0.6), flash('e4', 'c01', 1)]).findings).toEqual([]);
  });

  it('weist mehr als drei Blitze in einer Sekunde als Fehler zurück', () => {
    const check = withEffects([flash('e1', 'c01', 0), flash('e2', 'c01', 0.25), flash('e3', 'c01', 0.5), flash('e4', 'c01', 0.75)]);
    expect(codes(check)).toEqual(['fehler:effekt']);
    expect(check.findings[0].message).toContain('"e4"');
    expect(check.findings[0].message).toContain('drei Blitze');
    expect(check.errors).toBe(1);
    expect(check.effects[3].findings).toHaveLength(1);
  });

  it('zählt Blitze über Schnitte hinweg und unabhängig von ihrer Reihenfolge in der Liste', () => {
    // Im Video: 2,0 s, 2,3 s, 2,4 s und 2,6 s.
    const check = withEffects([flash('e3', 'c02', 0), flash('e4', 'c02', 0.2), flash('e1', 'c01', 2), flash('e2', 'c01', 2.3)]);
    expect(codes(check)).toEqual(['fehler:effekt']);
    expect(check.findings[0].message).toContain('"e4"');
  });

  it('hat ohne Effekte und Bilder nichts zu melden', () => {
    const check = checkMontage(list(twoClips), sources(), FPS);
    expect(check.effects).toEqual([]);
    expect(check.images).toEqual([]);
  });
});

describe('checkMontage: Bilder', () => {
  const twoClips = [clip('c01', 1.2, 3.6), clip('c02', 4.2, 6.2)];
  const material = new Map<string, MontageMaterialInfo>([
    ['stein.png', {exists: true, durationSec: null, picture: {width: 800, height: 600}}],
    ['kaputt.png', {exists: true, durationSec: null, picture: null}],
    ['musik.mp3', {exists: true, durationSec: 8}],
  ]);
  const withImages = (images: unknown[]) => checkMontage(list(twoClips, {images}), sources(), FPS, material);

  it('legt ein Bild in seinen Ausschnitt und rechnet seine Höhe aus', () => {
    const check = withImages([{id: 'b1', clip: 'c02', offsetSec: 0.5, file: 'stein.png', width: 400, motion: 'fallen', note: 'Grabstein'}]);
    expect(check.findings).toEqual([]);
    expect(check.images[0]).toMatchObject({id: 'b1', clip: 'c02', file: 'stein.png', note: 'Grabstein', findings: []});
    expect(check.images[0].startSec).toBeCloseTo(2.9, 6);
    expect(check.images[0].durationSec).toBeCloseTo(1.5, 6);
    expect(check.images[0].placed).toMatchObject({startSec: 0.5, width: 400, height: 300, motion: 'fallen', motionSec: 0.5});
  });

  it('meldet eine fehlende Bilddatei als Fehler und sagt, wie sie ins Projekt kommt', () => {
    const check = withImages([{id: 'b1', clip: 'c01', file: 'fehlt.png', width: 400}]);
    expect(codes(check)).toEqual(['fehler:bild']);
    expect(check.findings[0].message).toContain('fehlt.png');
    expect(check.findings[0].message).toContain('studio montage material probe');
    expect(check.images[0]).toMatchObject({startSec: null, placed: null});
    // Das Video lässt sich trotzdem zeigen: Ein Entwurf entsteht ohne dieses Bild.
    expect(check.renderable).toBe(true);
  });

  it('meldet eine Datei, die sich nicht als Bild lesen lässt', () => {
    const check = withImages([{id: 'b1', clip: 'c01', file: 'kaputt.png', width: 400}]);
    expect(codes(check)).toEqual(['fehler:bild']);
    expect(check.findings[0].message).toContain('kaputt.png');
    expect(check.images[0].placed).toBeNull();
  });

  it('meldet ein Bild, das erst nach dem Ende seines Ausschnitts beginnt', () => {
    const check = withImages([{id: 'b1', clip: 'c02', offsetSec: 2, file: 'stein.png', width: 400}]);
    expect(codes(check)).toEqual(['fehler:bild']);
    expect(check.findings[0].message).toContain('2,00 s');
    expect(check.images[0].placed).toBeNull();
  });

  it('weist darauf hin, wenn ein Bild länger stehen soll als sein Ausschnitt', () => {
    const check = withImages([{id: 'b1', clip: 'c02', offsetSec: 1, durationSec: 3, file: 'stein.png', width: 400}]);
    expect(codes(check)).toEqual(['hinweis:bild']);
    expect(check.images[0].durationSec).toBeCloseTo(1, 6);
  });

  it('weist auf ein stehendes Bild hin, das ganz außerhalb des Rahmens liegt', () => {
    const outside = withImages([{id: 'b1', clip: 'c01', file: 'stein.png', width: 400, centerX: 2000}]);
    expect(codes(outside)).toEqual(['hinweis:bild']);
    expect(outside.findings[0].message).toContain('außerhalb');
    // Ein Bild, das durchs Bild fährt, darf außerhalb ankommen.
    expect(withImages([{id: 'b1', clip: 'c01', file: 'stein.png', width: 400, centerX: 2000, motion: 'von-links'}]).findings).toEqual([]);
  });
});
