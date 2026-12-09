import {describe, expect, it} from 'vitest';
import {
  approvalContent,
  approvalState,
  approveMontage,
  createMontage,
  isFreezeClip,
  isMaterialFileName,
  materialKind,
  MONTAGE_EFFECT_KINDS,
  montageSchema,
  usedProjects,
  type Montage,
  type MontageBasis,
  type MontageMaterial,
  type MontagePlayClip,
} from '../../src/shared/montage';
import {formatIssues} from '../../src/shared/validation';

// Format der Schnittliste (projects/<name>/montage.json) und ihre Freigabe.

const NOW = '2026-12-08T12:00:00.000Z';
const LATER = '2026-12-08T13:00:00.000Z';

const montage = (rest: Partial<Montage> = {}): Montage =>
  montageSchema.parse({
    ...createMontage({id: 'bruecke-montage', name: 'Brücke', now: NOW}),
    clips: [
      {id: 'c01', project: 'bruecke-1', startSec: 1.5, endSec: 4.8, note: 'Zwei gehen aufeinander zu'},
      {id: 'c02', project: 'bruecke-3', startSec: 14.15, endSec: 23.1, note: ''},
      {id: 'c03', project: 'bruecke-1', startSec: 4.8, endSec: 6.1, note: ''},
    ],
    ...rest,
  });

const basis: MontageBasis[] = [
  {project: 'bruecke-1', projectCreatedAt: '2026-12-08T10:00:00.000Z', transcriptCreatedAt: '2026-12-08T10:16:13+00:00', wordCount: 1},
  {project: 'bruecke-3', projectCreatedAt: '2026-12-08T10:01:00.000Z', transcriptCreatedAt: '2026-12-08T10:16:51+00:00', wordCount: 110},
];

const current = (value: Montage, rest: Partial<{fingerprint: string; basis: MontageBasis[]; material: MontageMaterial[]}> = {}) => ({
  // Im Dienst ist der Fingerabdruck eine Prüfsumme über genau diesen Text. Für die Übergänge genügt der Text selbst.
  fingerprint: approvalContent(value),
  basis,
  material: [] as MontageMaterial[],
  ...rest,
});

const music: MontageMaterial = {file: 'musik.mp3', sizeBytes: 128000, sha256: 'a'.repeat(64)};

describe('montageSchema', () => {
  it('legt eine leere, nicht freigegebene Schnittliste an', () => {
    const fresh = createMontage({id: 'neu', name: 'Neu', now: NOW});
    expect(montageSchema.parse(fresh)).toEqual(fresh);
    expect(fresh.clips).toEqual([]);
    expect(fresh.audio).toEqual([]);
    expect(fresh.approval).toEqual({status: 'offen', approvedAt: null, fingerprint: null, basis: [], material: []});
  });

  it('nimmt eine von Hand geschriebene Schnittliste ohne die freiwilligen Felder an', () => {
    const parsed = montageSchema.parse({
      version: 1,
      id: 'kurz',
      name: 'Kurz',
      createdAt: NOW,
      clips: [{id: '1', project: 'bruecke-1', startSec: 0, endSec: 2}],
      approval: {status: 'offen'},
    });
    expect(parsed.clips[0].note).toBe('');
    expect(parsed.lowerThirds).toEqual([]);
    expect(parsed.textOverlays).toEqual([]);
    expect(parsed.audio).toEqual([]);
    expect(parsed.clips[0]).not.toHaveProperty('gainDb');
    expect(parsed.approval).toEqual({status: 'offen', approvedAt: null, fingerprint: null, basis: [], material: []});
  });

  it('weist unbekannte Felder zurück', () => {
    expect(montageSchema.safeParse({...montage(), bilder: []}).success).toBe(false);
    expect(montageSchema.safeParse({...montage(), clips: [{id: 'c01', project: 'a', startSec: 0, endSec: 1, note: '', slow: 1.5}]}).success).toBe(false);
  });

  it('weist einen Ausschnitt zurück, der nicht nach seinem Beginn endet', () => {
    const result = montageSchema.safeParse({...montage(), clips: [{id: 'c01', project: 'a', startSec: 3, endSec: 3, note: ''}]});
    expect(result.success).toBe(false);
  });

  it('weist doppelte Kennungen zurück', () => {
    const result = montageSchema.safeParse({
      ...montage(),
      clips: [
        {id: 'c01', project: 'a', startSec: 0, endSec: 1, note: ''},
        {id: 'c01', project: 'b', startSec: 0, endSec: 1, note: ''},
      ],
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('c01');
  });

  it('weist eine Einblendung zurück, die an einem unbekannten Ausschnitt hängt', () => {
    const result = montageSchema.safeParse({
      ...montage(),
      lowerThirds: [{id: 'name', clip: 'c09', offsetSec: 0.5, durationSec: 3, title: 'Erika Beispiel', subtitle: ''}],
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('c09');
  });

  it('nimmt Bildausschnitt je Ausschnitt und Einblendungen an', () => {
    const parsed = montage({
      clips: [{id: 'c01', project: 'bruecke-1', startSec: 0, endSec: 2, note: '', framing: {scale: 1.4, focusX: 0.5, focusY: 0.3}}],
      lowerThirds: [{id: 'name', clip: 'c01', offsetSec: 0.5, durationSec: 3, title: 'Erika Beispiel', subtitle: 'Anwohner'}],
      textOverlays: [{id: 'frage', clip: 'c01', offsetSec: 0, durationSec: 1.5, text: 'Wozu?'}],
    });
    expect(parsed.clips[0].framing).toEqual({scale: 1.4, focusX: 0.5, focusY: 0.3});
    expect(parsed.lowerThirds[0].clip).toBe('c01');
  });
});

describe('Ton in der Schnittliste', () => {
  it('nimmt eine Tonspur mit den nötigsten Angaben an und ergänzt den Rest', () => {
    const parsed = montage({audio: [{id: 'm1', clip: 'c01', offsetSec: 0, file: '01_musik entspannt.mp3'}] as unknown as Montage['audio']});
    expect(parsed.audio).toEqual([
      {id: 'm1', clip: 'c01', offsetSec: 0, file: '01_musik entspannt.mp3', fromSec: 0, gainDb: 0, fadeInSec: 0, fadeOutSec: 0, note: ''},
    ]);
  });

  it('nimmt Beginn in der Datei, Länge, Lautstärke und Blenden an', () => {
    const track = {id: 'hupe', clip: 'c02', offsetSec: 1, file: 'Hupe.wav', fromSec: 0.2, durationSec: 0.85, gainDb: 14, fadeInSec: 0.05, fadeOutSec: 0.1, note: 'LKW'};
    expect(montage({audio: [track]}).audio).toEqual([track]);
  });

  it('nimmt die Lautstärke des Originaltons je Ausschnitt an', () => {
    const parsed = montage({clips: [{id: 'c01', project: 'bruecke-1', startSec: 0, endSec: 2, note: '', gainDb: -9}]});
    expect((parsed.clips[0] as MontagePlayClip).gainDb).toBe(-9);
  });

  it('weist eine Tondatei mit Ordner oder fremder Endung zurück: Material liegt immer im Ordner der Montage', () => {
    const withFile = (file: string) => montageSchema.safeParse({...montage(), audio: [{id: 'm1', clip: 'c01', offsetSec: 0, file}]});
    expect(withFile('musik.mp3').success).toBe(true);
    expect(withFile('Geräusch Tür.WAV').success).toBe(true);
    expect(withFile('../musik.mp3').success).toBe(false);
    expect(withFile('unter/musik.mp3').success).toBe(false);
    expect(withFile('C:\\Musik\\musik.mp3').success).toBe(false);
    expect(withFile('musik.exe').success).toBe(false);
    expect(withFile('.mp3').success).toBe(false);
  });

  it('weist Lautstärken außerhalb von -60 bis +24 dB zurück', () => {
    const withGain = (gainDb: number) => montageSchema.safeParse({...montage(), audio: [{id: 'm1', clip: 'c01', offsetSec: 0, file: 'musik.mp3', gainDb}]});
    expect(withGain(24).success).toBe(true);
    expect(withGain(25).success).toBe(false);
    expect(withGain(-61).success).toBe(false);
    expect(montageSchema.safeParse({...montage(), clips: [{id: 'c01', project: 'a', startSec: 0, endSec: 1, gainDb: 30}]}).success).toBe(false);
  });

  it('weist eine Tonspur zurück, die an einem unbekannten Ausschnitt hängt oder deren Kennung doppelt ist', () => {
    const unknown = montageSchema.safeParse({...montage(), audio: [{id: 'm1', clip: 'c09', offsetSec: 0, file: 'musik.mp3'}]});
    expect(unknown.success).toBe(false);
    expect(JSON.stringify(unknown.error?.issues)).toContain('c09');

    const twice = montageSchema.safeParse({
      ...montage(),
      audio: [
        {id: 'm1', clip: 'c01', offsetSec: 0, file: 'musik.mp3'},
        {id: 'm1', clip: 'c02', offsetSec: 0, file: 'hupe.mp3'},
      ],
    });
    expect(twice.success).toBe(false);
    expect(JSON.stringify(twice.error?.issues)).toContain('Tonspuren');
  });
});

describe('Zeitlupe und Standbild in der Schnittliste', () => {
  const withClips = (clips: unknown[]) => montageSchema.safeParse({...montage(), clips});

  it('nimmt einen Ausschnitt in Zeitlupe an', () => {
    const parsed = montage({clips: [{id: 'c01', project: 'bruecke-1', startSec: 4.8, endSec: 6.1, note: '', speed: 0.5}]});
    expect(parsed.clips[0]).toMatchObject({speed: 0.5});
    expect(isFreezeClip(parsed.clips[0])).toBe(false);
  });

  it('weist ein Tempo außerhalb von 0,25 bis 1 zurück: Schneller als normal gibt es nicht', () => {
    const withSpeed = (speed: number) => withClips([{id: 'c01', project: 'a', startSec: 0, endSec: 1, speed}]);
    expect(withSpeed(0.25).success).toBe(true);
    expect(withSpeed(1).success).toBe(true);
    expect(withSpeed(0.2).success).toBe(false);
    const fast = withSpeed(1.5);
    expect(fast.success).toBe(false);
    expect(formatIssues(fast.error!)).toContain('clips.0.speed');
  });

  it('nimmt ein Standbild an: ein Bild des Clips, das eine Zeit lang stehen bleibt', () => {
    const parsed = montageSchema.parse({...montage(), clips: [{id: 's1', project: 'bruecke-1', freezeAtSec: 6.2, durationSec: 4}]});
    expect(parsed.clips[0]).toEqual({id: 's1', project: 'bruecke-1', freezeAtSec: 6.2, durationSec: 4, note: ''});
    expect(isFreezeClip(parsed.clips[0])).toBe(true);
    expect(usedProjects(parsed)).toEqual(['bruecke-1']);
  });

  it('weist ein Standbild zurück, das zugleich Beginn, Ende, Tempo oder Lautstärke nennt, und nennt das Feld', () => {
    for (const extra of [{startSec: 1}, {endSec: 2}, {speed: 0.5}, {gainDb: -6}]) {
      const result = withClips([{id: 's1', project: 'a', freezeAtSec: 1, durationSec: 2, ...extra}]);
      expect(result.success).toBe(false);
      expect(formatIssues(result.error!)).toContain('clips.0');
      expect(formatIssues(result.error!)).toContain(Object.keys(extra)[0]);
    }
  });

  it('nennt bei einem Standbild ohne brauchbare Länge das betroffene Feld', () => {
    const none = withClips([{id: 's1', project: 'a', freezeAtSec: 1}]);
    expect(none.success).toBe(false);
    expect(formatIssues(none.error!)).toContain('clips.0.durationSec');
    const long = withClips([{id: 's1', project: 'a', freezeAtSec: 1, durationSec: 61}]);
    expect(long.success).toBe(false);
    expect(formatIssues(long.error!)).toContain('clips.0.durationSec');
  });

  it('prüft doppelte Kennungen auch zwischen Ausschnitt und Standbild', () => {
    const result = withClips([
      {id: 'c01', project: 'a', startSec: 0, endSec: 1},
      {id: 'c01', project: 'a', freezeAtSec: 1, durationSec: 2},
    ]);
    expect(result.success).toBe(false);
    expect(formatIssues(result.error!)).toContain('doppelt');
  });
});

describe('Effekte in der Schnittliste', () => {
  const withEffects = (effects: unknown[]) => montageSchema.safeParse({...montage(), effects});

  it('kennt genau die sieben Effekte der festen Liste', () => {
    expect([...MONTAGE_EFFECT_KINDS]).toEqual(['zoomfahrt', 'zoom-schlag', 'blitz', 'farbversatz', 'schwarzweiss', 'farbkraft', 'vignette']);
  });

  it('nimmt jeden Effekt mit den nötigsten Angaben an und ergänzt die Vorgaben', () => {
    const parsed = montageSchema.parse({
      ...montage(),
      effects: [
        {id: 'e1', clip: 'c01', kind: 'zoomfahrt', toScale: 1.16},
        {id: 'e2', clip: 'c01', kind: 'zoom-schlag', offsetSec: 0.5},
        {id: 'e3', clip: 'c02', kind: 'blitz'},
        {id: 'e4', clip: 'c02', kind: 'farbversatz'},
        {id: 'e5', clip: 'c03', kind: 'schwarzweiss'},
        {id: 'e6', clip: 'c03', kind: 'farbkraft', saturation: 1.3},
        {id: 'e7', clip: 'c03', kind: 'vignette'},
      ],
    });
    expect(parsed.effects).toEqual([
      {id: 'e1', clip: 'c01', kind: 'zoomfahrt', offsetSec: 0, fromScale: 1, toScale: 1.16, ease: 'linear', originX: 0.5, originY: 0.5},
      {id: 'e2', clip: 'c01', kind: 'zoom-schlag', offsetSec: 0.5, durationSec: 0.4, strength: 0.14, originX: 0.5, originY: 0.5},
      {id: 'e3', clip: 'c02', kind: 'blitz', offsetSec: 0, durationSec: 0.07, opacity: 0.85},
      {id: 'e4', clip: 'c02', kind: 'farbversatz', offsetSec: 0, durationSec: 0.16, shiftPx: 12},
      {id: 'e5', clip: 'c03', kind: 'schwarzweiss', offsetSec: 0},
      {id: 'e6', clip: 'c03', kind: 'farbkraft', offsetSec: 0, saturation: 1.3, contrast: 1, brightness: 1},
      {id: 'e7', clip: 'c03', kind: 'vignette', offsetSec: 0, strength: 0.5},
    ]);
  });

  it('weist einen Effekt zurück, den es nicht gibt, und nennt die Liste: kein Wackeln, kein Pulsieren', () => {
    for (const kind of ['wackeln', 'pulsieren', 'ueberblendung']) {
      const result = withEffects([{id: 'e1', clip: 'c01', kind}]);
      expect(result.success).toBe(false);
      expect(formatIssues(result.error!)).toMatch(/effects\.0.*zoomfahrt.*vignette/s);
    }
  });

  it('kennt beim Blitz nur Weiß und nur kurze Dauern', () => {
    expect(withEffects([{id: 'e1', clip: 'c01', kind: 'blitz', color: '#FF0000'}]).success).toBe(false);
    expect(withEffects([{id: 'e1', clip: 'c01', kind: 'blitz', durationSec: 0.5}]).success).toBe(true);
    expect(withEffects([{id: 'e1', clip: 'c01', kind: 'blitz', durationSec: 0.6}]).success).toBe(false);
  });

  it('weist Werte außerhalb der Grenzen zurück', () => {
    expect(withEffects([{id: 'e1', clip: 'c01', kind: 'zoomfahrt', toScale: 0.8}]).success).toBe(false);
    expect(withEffects([{id: 'e1', clip: 'c01', kind: 'zoomfahrt', toScale: 4.5}]).success).toBe(false);
    expect(withEffects([{id: 'e1', clip: 'c01', kind: 'zoomfahrt'}]).success).toBe(false);
    expect(withEffects([{id: 'e1', clip: 'c01', kind: 'farbversatz', shiftPx: 80}]).success).toBe(false);
    expect(withEffects([{id: 'e1', clip: 'c01', kind: 'farbkraft', saturation: 5}]).success).toBe(false);
    expect(withEffects([{id: 'e1', clip: 'c01', kind: 'vignette', strength: 2}]).success).toBe(false);
  });

  it('weist einen Effekt zurück, der an einem unbekannten Ausschnitt hängt oder dessen Kennung doppelt ist', () => {
    const unknown = withEffects([{id: 'e1', clip: 'c09', kind: 'blitz'}]);
    expect(unknown.success).toBe(false);
    expect(formatIssues(unknown.error!)).toContain('c09');
    const twice = withEffects([
      {id: 'e1', clip: 'c01', kind: 'blitz'},
      {id: 'e1', clip: 'c02', kind: 'vignette'},
    ]);
    expect(twice.success).toBe(false);
    expect(formatIssues(twice.error!)).toContain('Effekten');
  });
});

describe('Bilder in der Schnittliste', () => {
  const withImages = (images: unknown[]) => montageSchema.safeParse({...montage(), images});

  it('nimmt ein Bild mit den nötigsten Angaben an und ergänzt die Vorgaben', () => {
    const parsed = montageSchema.parse({...montage(), images: [{id: 'b1', clip: 'c01', file: 'Grabstein.png', width: 520}]});
    expect(parsed.images).toEqual([
      {id: 'b1', clip: 'c01', offsetSec: 0, file: 'Grabstein.png', width: 520, centerX: 540, centerY: 960, motion: 'keine', borderPx: 0, withZoom: false, note: ''},
    ]);
  });

  it('nimmt Beginn, Dauer, Lage, Bewegung, Rand und die Teilnahme am Zoom an', () => {
    const image = {
      id: 'lkw',
      clip: 'c03',
      offsetSec: 1.1,
      durationSec: 0.8,
      file: 'lkw.webp',
      width: 1700,
      centerX: 980,
      centerY: 900,
      motion: 'von-links',
      motionSec: 0.75,
      borderPx: 12,
      withZoom: true,
      note: 'Lkw fährt ins Bild',
    };
    expect(montageSchema.parse({...montage(), images: [image]}).images).toEqual([image]);
  });

  it('kennt nur die festen Bewegungen', () => {
    for (const motion of ['keine', 'erscheinen', 'fallen', 'von-links', 'von-rechts']) {
      expect(withImages([{id: 'b1', clip: 'c01', file: 'a.png', width: 100, motion}]).success).toBe(true);
    }
    expect(withImages([{id: 'b1', clip: 'c01', file: 'a.png', width: 100, motion: 'wackeln'}]).success).toBe(false);
  });

  it('weist eine Bilddatei mit Ordner oder fremder Endung zurück', () => {
    const withFile = (file: string) => withImages([{id: 'b1', clip: 'c01', file, width: 100}]);
    expect(withFile('bild.png').success).toBe(true);
    expect(withFile('Skizze Brücke.WEBP').success).toBe(true);
    expect(withFile('foto.jpg').success).toBe(true);
    expect(withFile('foto.jpeg').success).toBe(true);
    expect(withFile('../bild.png').success).toBe(false);
    expect(withFile('bild.gif').success).toBe(false);
    expect(withFile('musik.mp3').success).toBe(false);
    // Und umgekehrt: Ein Bild ist kein Ton.
    expect(montageSchema.safeParse({...montage(), audio: [{id: 'm1', clip: 'c01', offsetSec: 0, file: 'bild.png'}]}).success).toBe(false);
  });

  it('weist ein Bild zurück, das an einem unbekannten Ausschnitt hängt oder dessen Kennung doppelt ist', () => {
    const unknown = withImages([{id: 'b1', clip: 'c09', file: 'a.png', width: 100}]);
    expect(unknown.success).toBe(false);
    expect(formatIssues(unknown.error!)).toContain('c09');
    const twice = withImages([
      {id: 'b1', clip: 'c01', file: 'a.png', width: 100},
      {id: 'b1', clip: 'c02', file: 'b.png', width: 100},
    ]);
    expect(twice.success).toBe(false);
    expect(formatIssues(twice.error!)).toContain('Bildern');
  });

  it('unterscheidet Ton- und Bildmaterial am Dateinamen', () => {
    expect(materialKind('musik.MP3')).toBe('ton');
    expect(materialKind('bild.png')).toBe('bild');
    expect(materialKind('notiz.txt')).toBeNull();
    expect(materialKind('unter/bild.png')).toBeNull();
    expect(isMaterialFileName('bild.png')).toBe(true);
    expect(isMaterialFileName('musik.mp3')).toBe(true);
    expect(isMaterialFileName('notiz.txt')).toBe(false);
  });
});

describe('Schlagzeilen-Untertitel in der Schnittliste', () => {
  const withCaptions = (captions: unknown) => montageSchema.safeParse({...montage(), captions});

  it('hat ohne Angabe keinen eigenen Untertitel-Stil', () => {
    expect(montage().captions).toBeUndefined();
  });

  it('nimmt den Stil mit den nötigsten Angaben an und ergänzt die Vorgaben', () => {
    expect(montageSchema.parse({...montage(), captions: {style: 'schlagzeile'}}).captions).toEqual({
      style: 'schlagzeile',
      maxWords: 3,
      maxChars: 16,
      colors: ['#FFFFFF'],
      keywords: [],
      clipColors: [],
    });
  });

  it('nimmt Farbfolge, Stichwörter und Farben je Ausschnitt an', () => {
    const captions = {
      style: 'schlagzeile',
      maxWords: 2,
      maxChars: 14,
      colors: ['#FFE600', '#FFFFFF', '#00E5FF'],
      keywords: [
        {words: ['Stau', 'Lärm', 'Lkw'], color: '#FF2D2D'},
        {words: ['gefährlich'], color: '#FFE600', clips: ['c02']},
      ],
      clipColors: [{clip: 'c02', colors: ['#FFFFFF']}],
    };
    expect(montageSchema.parse({...montage(), captions}).captions).toEqual(captions);
  });

  it('weist unbekannte Stile, falsche Farben und unbekannte Ausschnitte zurück', () => {
    expect(withCaptions({style: 'karaoke'}).success).toBe(false);
    expect(withCaptions({style: 'schlagzeile', colors: ['gelb']}).success).toBe(false);
    expect(withCaptions({style: 'schlagzeile', colors: []}).success).toBe(false);
    const keyword = withCaptions({style: 'schlagzeile', keywords: [{words: ['Stau'], color: '#FF2D2D', clips: ['c09']}]});
    expect(keyword.success).toBe(false);
    expect(formatIssues(keyword.error!)).toContain('c09');
    const perClip = withCaptions({style: 'schlagzeile', clipColors: [{clip: 'c08', colors: ['#FFFFFF']}]});
    expect(perClip.success).toBe(false);
    expect(formatIssues(perClip.error!)).toContain('c08');
  });
});

describe('usedProjects', () => {
  it('nennt jedes Clip-Projekt einmal, in der Reihenfolge des ersten Auftritts', () => {
    expect(usedProjects(montage())).toEqual(['bruecke-1', 'bruecke-3']);
  });
});

describe('Freigabe der Schnittliste', () => {
  it('ist nach dem Anlegen offen', () => {
    const state = approvalState(montage(), current(montage()));
    expect(state).toMatchObject({approved: false, reason: 'offen'});
  });

  it('gilt nach der Freigabe für genau diesen Stand', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    expect(approved.approval).toEqual({status: 'freigegeben', approvedAt: LATER, fingerprint: approvalContent(montage()), basis, material: []});
    expect(approvalState(approved, current(approved))).toEqual({approved: true, approvedAt: LATER});
  });

  it('gilt nicht mehr, sobald ein Ausschnitt geändert wurde', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    const edited: Montage = {...approved, clips: approved.clips.map((clip) => (clip.id === 'c02' ? {...clip, endSec: 22.5} : clip))};
    const state = approvalState(edited, current(edited));
    expect(state).toMatchObject({approved: false, reason: 'geaendert'});
    expect(state.approved ? '' : state.message).toContain('geändert');
  });

  it('gilt nicht mehr, wenn die Reihenfolge der Ausschnitte geändert wurde', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    const reordered: Montage = {...approved, clips: [approved.clips[1], approved.clips[0], approved.clips[2]]};
    expect(approvalState(reordered, current(reordered))).toMatchObject({approved: false, reason: 'geaendert'});
  });

  it('gilt nicht mehr, wenn eine Einblendung dazukam', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    const edited = montageSchema.parse({...approved, textOverlays: [{id: 't1', clip: 'c01', offsetSec: 0, durationSec: 1, text: 'Neu'}]});
    expect(approvalState(edited, current(edited))).toMatchObject({approved: false, reason: 'geaendert'});
  });

  it('bleibt bestehen, wenn nur der Name der Montage geändert wurde', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    const renamed: Montage = {...approved, name: 'Brückenvideo kurz'};
    expect(approvalState(renamed, current(renamed))).toEqual({approved: true, approvedAt: LATER});
  });

  it('hängt nicht davon ab, in welcher Reihenfolge die Felder in der Datei stehen', () => {
    const a = montage();
    const b: Montage = {...a, clips: (a.clips as MontagePlayClip[]).map(({note, endSec, startSec, project, id}) => ({note, endSec, startSec, project, id}))};
    expect(approvalContent(b)).toBe(approvalContent(a));
  });

  it('gilt nicht mehr, wenn ein Clip neu transkribiert wurde', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    const retranscribed = basis.map((entry) => (entry.project === 'bruecke-3' ? {...entry, transcriptCreatedAt: '2026-12-09T08:00:00+00:00', wordCount: 111} : entry));
    const state = approvalState(approved, current(approved, {basis: retranscribed}));
    expect(state).toMatchObject({approved: false, reason: 'veraltet'});
    expect(state.approved ? '' : state.message).toContain('bruecke-3');
  });

  it('gilt nicht mehr, wenn ein Clip unter demselben Namen neu importiert wurde', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    const reimported = basis.map((entry) => (entry.project === 'bruecke-1' ? {...entry, projectCreatedAt: '2026-12-09T08:00:00.000Z'} : entry));
    expect(approvalState(approved, current(approved, {basis: reimported}))).toMatchObject({approved: false, reason: 'veraltet'});
  });

  it('hat ohne Ton denselben Fingerabdruck wie vor der Stufe mit Ton: Bestehende Freigaben bleiben gültig', () => {
    expect(approvalContent(montage())).toBe(
      '{"clips":[' +
        '{"endSec":4.8,"id":"c01","note":"Zwei gehen aufeinander zu","project":"bruecke-1","startSec":1.5},' +
        '{"endSec":23.1,"id":"c02","note":"","project":"bruecke-3","startSec":14.15},' +
        '{"endSec":6.1,"id":"c03","note":"","project":"bruecke-1","startSec":4.8}' +
        '],"lowerThirds":[],"textOverlays":[]}',
    );
  });

  it('gilt nicht mehr, wenn eine Tonspur dazukam oder sich änderte', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    const withMusic = montageSchema.parse({...approved, audio: [{id: 'm1', clip: 'c01', offsetSec: 0, file: 'musik.mp3'}]});
    expect(approvalState(withMusic, current(withMusic, {material: [music]}))).toMatchObject({approved: false, reason: 'geaendert'});

    const approvedWithMusic = approveMontage(withMusic, current(withMusic, {material: [music]}), LATER);
    expect(approvalState(approvedWithMusic, current(approvedWithMusic, {material: [music]}))).toEqual({approved: true, approvedAt: LATER});
    const louder = montageSchema.parse({...approvedWithMusic, audio: [{...approvedWithMusic.audio[0], gainDb: 3}]});
    expect(approvalState(louder, current(louder, {material: [music]}))).toMatchObject({approved: false, reason: 'geaendert'});
  });

  it('gilt nicht mehr, wenn die Lautstärke eines Ausschnitts geändert wurde', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    const quieter: Montage = {...approved, clips: approved.clips.map((clip) => (clip.id === 'c01' ? {...clip, gainDb: -6} : clip))};
    expect(approvalState(quieter, current(quieter))).toMatchObject({approved: false, reason: 'geaendert'});
  });

  it('hält fest, für welches Tonmaterial die Freigabe gilt, und gilt nicht mehr, wenn eine Datei ausgetauscht wurde', () => {
    const withMusic = montage({audio: montageSchema.parse({...montage(), audio: [{id: 'm1', clip: 'c01', offsetSec: 0, file: 'musik.mp3'}]}).audio});
    const approved = approveMontage(withMusic, current(withMusic, {material: [music]}), LATER);
    expect(approved.approval.material).toEqual([music]);

    const swapped = approvalState(approved, current(approved, {material: [{...music, sha256: 'b'.repeat(64)}]}));
    expect(swapped).toMatchObject({approved: false, reason: 'veraltet'});
    expect(swapped.approved ? '' : swapped.message).toContain('musik.mp3');

    const gone = approvalState(approved, current(approved, {material: []}));
    expect(gone).toMatchObject({approved: false, reason: 'veraltet'});
    expect(gone.approved ? '' : gone.message).toContain('musik.mp3');
  });

  it('gilt nicht mehr, wenn Tempo, Standbild, Effekt, Bild oder Untertitel-Stil dazukamen', () => {
    const approved = approveMontage(montage(), current(montage()), LATER);
    const changes: Record<string, unknown>[] = [
      {clips: approved.clips.map((clip) => (clip.id === 'c03' ? {...clip, speed: 0.5} : clip))},
      {clips: [...approved.clips, {id: 's1', project: 'bruecke-1', freezeAtSec: 6.2, durationSec: 4}]},
      {effects: [{id: 'e1', clip: 'c01', kind: 'blitz'}]},
      {images: [{id: 'b1', clip: 'c01', file: 'bild.png', width: 300}]},
      {captions: {style: 'schlagzeile'}},
    ];
    for (const change of changes) {
      const edited = montageSchema.parse({...approved, ...change});
      expect(approvalState(edited, current(edited))).toMatchObject({approved: false, reason: 'geaendert'});
    }
  });

  it('gilt nicht mehr, wenn sich an einem Effekt oder Bild etwas ändert', () => {
    const base = montageSchema.parse({
      ...montage(),
      effects: [{id: 'e1', clip: 'c01', kind: 'farbkraft', saturation: 1.3}],
      images: [{id: 'b1', clip: 'c01', file: 'bild.png', width: 300}],
    });
    const picture: MontageMaterial = {file: 'bild.png', sizeBytes: 2048, sha256: 'c'.repeat(64)};
    const approved = approveMontage(base, current(base, {material: [picture]}), LATER);
    expect(approvalState(approved, current(approved, {material: [picture]}))).toEqual({approved: true, approvedAt: LATER});

    const stronger = montageSchema.parse({...approved, effects: [{...approved.effects[0], saturation: 1.5}]});
    expect(approvalState(stronger, current(stronger, {material: [picture]}))).toMatchObject({approved: false, reason: 'geaendert'});
    const moved = montageSchema.parse({...approved, images: [{...approved.images[0], centerY: 400}]});
    expect(approvalState(moved, current(moved, {material: [picture]}))).toMatchObject({approved: false, reason: 'geaendert'});

    const swapped = approvalState(approved, current(approved, {material: [{...picture, sha256: 'd'.repeat(64)}]}));
    expect(swapped).toMatchObject({approved: false, reason: 'veraltet'});
    expect(swapped.approved ? '' : swapped.message).toMatch(/Bildmaterial.*bild.png/s);
  });

  it('gibt eine leere Schnittliste nicht frei', () => {
    const empty = createMontage({id: 'leer', name: 'Leer', now: NOW});
    expect(() => approveMontage(empty, current(empty, {basis: []}), LATER)).toThrow(/keinen Ausschnitt/);
  });

  it('weist eine Datei zurück, die sich als freigegeben ausgibt, aber keinen Fingerabdruck trägt', () => {
    const result = montageSchema.safeParse({...montage(), approval: {status: 'freigegeben', approvedAt: LATER}});
    expect(result.success).toBe(false);
  });
});
