import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {designSchema} from '../../src/shared/design';
import {defaultEdit, type Edit} from '../../src/shared/edit';
import type {MediaInfo} from '../../src/shared/media';
import {createMontage, montageSchema, type Montage} from '../../src/shared/montage';
import {
  buildMontageProps,
  MONTAGE_REVIEW_LABEL,
  montageOverview,
  montagePropsSchema,
  withoutSound,
  type MontageClipSource,
  type MontageTrackSource,
} from '../../src/shared/montageProps';
import {checkMontage, type MontageMaterialInfo, type MontageSourceInfo} from '../../src/shared/montageCheck';
import {buildMontageTimeline} from '../../src/shared/montageTimeline';
import {talkingHeadPropsSchema} from '../../src/shared/renderProps';
import {sampleTranscript} from '../sampleTranscript';

// Die Angaben für die Komposition Montage: Ausschnitte mit ihrem Video, Untertitel und Einblendungen in der Zeit des fertigen Videos.

const repoRoot = path.resolve(__dirname, '..', '..');
const design = designSchema.parse(JSON.parse(fs.readFileSync(path.join(repoRoot, 'config', 'design.json'), 'utf8')));
const FPS = 30;

const media = (width: number, height: number, durationSec: number): MediaInfo => ({
  container: 'mov,mp4,m4a,3gp,3g2,mj2',
  durationSec,
  sizeBytes: 1000,
  bitRate: 1000,
  video: {
    codec: 'h264',
    codedWidth: width,
    codedHeight: height,
    rotation: 0,
    displayWidth: width,
    displayHeight: height,
    orientation: 'portrait',
    nominalFps: 30,
    averageFps: 30,
    variableFrameRateSuspected: false,
    durationSec,
    pixelFormat: 'yuv420p',
    colorSpace: 'bt709',
    colorTransfer: 'bt709',
    colorPrimaries: 'bt709',
    isHdr: false,
  },
  audio: {codec: 'aac', sampleRate: 48000, channels: 2},
});

// a: "Lächerlich." 0–0,4 | "Wie macht ihr das den?" 1,4–3,4 | "Du musst runter zählen." 4,4–6,0
const a = sampleTranscript();
// b: "Hallo zusammen." 0–0,8 | "Das war's." 1,8–2,6
const b = sampleTranscript({sentences: [['Hallo', 'zusammen.'], ['Das', "war's."]]});

const sources = new Map<string, MontageClipSource>([
  ['a', {videoSrc: 'http://127.0.0.1:1/t/projects/a/media/working.mp4', working: media(1080, 1920, 7), sourceFrames: 210, transcript: {words: a.words, sentences: a.sentences}}],
  ['b', {videoSrc: 'http://127.0.0.1:1/t/projects/b/media/working.mp4', working: media(720, 1280, 6), sourceFrames: 180, transcript: {words: b.words, sentences: b.sentences}}],
]);

const list = (rest: Record<string, unknown> = {}): Montage =>
  montageSchema.parse({
    ...createMontage({id: 'probe', name: 'Probe', now: '2026-12-08T12:00:00.000Z'}),
    clips: [
      {id: 'c01', project: 'a', startSec: 4.2, endSec: 6.2, note: ''},
      {id: 'c02', project: 'b', startSec: 0, endSec: 1, note: '', framing: {scale: 1.5, focusX: 0.5, focusY: 0.2}},
      {id: 'c03', project: 'a', startSec: 1.2, endSec: 3.6, note: ''},
    ],
    ...rest,
  });

const build = (montage: Montage, options: {edit?: Edit; review?: boolean; with?: Map<string, MontageClipSource>; audio?: MontageTrackSource[]} = {}) => {
  const given = options.with ?? sources;
  const timeline = buildMontageTimeline(montage.clips, FPS, new Map([...given].map(([project, source]) => [project, source.sourceFrames])));
  return buildMontageProps({
    montage,
    timeline,
    sources: given,
    design,
    edit: options.edit ?? defaultEdit(),
    fps: FPS,
    review: options.review ?? false,
    audio: options.audio,
  });
};

describe('buildMontageProps', () => {
  it('nennt je Ausschnitt Video, Bildgröße, Stelle und Bildausschnitt', () => {
    const edit: Edit = {...defaultEdit(), framing: {scale: 1.2, focusX: 0.4, focusY: 0.5, zooms: []}};
    const {props} = build(list(), {edit});
    expect(montagePropsSchema.parse(props)).toEqual(props);
    expect(props.durationInFrames).toBe(60 + 30 + 72);
    expect(props.clips).toEqual([
      {id: 'c01', project: 'a', videoSrc: sources.get('a')!.videoSrc, source: {width: 1080, height: 1920}, fromFrame: 0, sourceFromFrame: 126, durationInFrames: 60, framing: {scale: 1.2, focusX: 0.4, focusY: 0.5}},
      // Der eigene Bildausschnitt eines Ausschnitts geht vor.
      {id: 'c02', project: 'b', videoSrc: sources.get('b')!.videoSrc, source: {width: 720, height: 1280}, fromFrame: 60, sourceFromFrame: 0, durationInFrames: 30, framing: {scale: 1.5, focusX: 0.5, focusY: 0.2}},
      {id: 'c03', project: 'a', videoSrc: sources.get('a')!.videoSrc, source: {width: 1080, height: 1920}, fromFrame: 90, sourceFromFrame: 36, durationInFrames: 72, framing: {scale: 1.2, focusX: 0.4, focusY: 0.5}},
    ]);
  });

  it('baut die Untertitel aus den Transkripten der Clips, in der Zeit des fertigen Videos', () => {
    const {props, transcript} = build(list());
    expect(transcript!.sentences.map((sentence) => sentence.text)).toEqual(['Du musst runter zählen.', 'Hallo zusammen.', 'Wie macht ihr das den?']);
    const texts = props.captionPages.map((page) => page.lines.flat().map((word) => word.text).join(' '));
    expect(texts.join(' ').toLowerCase()).toBe('du musst runter zählen. hallo zusammen. wie macht ihr das den?');
    // Kein Untertitel reicht über einen Schnitt: Jede Seite beginnt und endet im selben Ausschnitt.
    for (const page of props.captionPages) {
      const clipOf = (sec: number) => props.clips.findIndex((clip) => sec * FPS >= clip.fromFrame - 0.001 && sec * FPS < clip.fromFrame + clip.durationInFrames - 0.001);
      const words = page.lines.flat();
      expect(clipOf(words[0].startSec)).toBe(clipOf(words[words.length - 1].startSec));
    }
    // "Hallo" beginnt mit dem zweiten Ausschnitt bei 2 s.
    expect(props.captionPages.find((page) => page.lines.flat()[0].text.toLowerCase() === 'hallo')!.startSec).toBeCloseTo(2, 6);
  });

  it('lässt die Untertitel weg, wenn sie abgeschaltet sind, und weist darauf hin, wenn kein Clip transkribiert ist', () => {
    expect(build(list(), {edit: {...defaultEdit(), captions: {enabled: false}}}).props.captionPages).toEqual([]);
    const silent = new Map([...sources].map(([project, source]) => [project, {...source, transcript: null}]));
    const {props, warnings, transcript} = build(list(), {with: silent});
    expect(props.captionPages).toEqual([]);
    expect(transcript).toBeNull();
    expect(warnings.join('\n')).toContain('Keine Untertitel');
  });

  it('setzt Einblendungen an ihren Ausschnitt, auch wenn davor gekürzt wird', () => {
    const overlays = {
      lowerThirds: [{id: 'name', clip: 'c02', offsetSec: 0.2, durationSec: 0.6, title: 'Erika Beispiel', subtitle: 'Anwohner'}],
      textOverlays: [{id: 'frage', clip: 'c03', offsetSec: 0.5, durationSec: 1, text: 'Wozu?'}],
    };
    const {props} = build(list(overlays));
    expect(props.lowerThirds).toEqual([{id: 'name', title: 'Erika Beispiel', subtitle: 'Anwohner', startSec: 2.2, durationSec: 0.6}]);
    expect(props.textOverlays).toEqual([{id: 'frage', text: 'Wozu?', startSec: 3.5, durationSec: 1}]);

    // Der erste Ausschnitt wird eine Sekunde kürzer: Beide Einblendungen wandern mit ihrem Ausschnitt nach vorn.
    const shorter = list({...overlays, clips: list().clips.map((clip) => (clip.id === 'c01' ? {...clip, endSec: 5.2} : clip))});
    const moved = build(shorter).props;
    expect(moved.lowerThirds[0].startSec).toBeCloseTo(1.2, 9);
    expect(moved.textOverlays[0].startSec).toBeCloseTo(2.5, 9);
  });

  it('kürzt eine Einblendung am Ende des Videos und lässt eine weg, die nach ihrem Ausschnitt beginnt', () => {
    const {props, warnings} = build(
      list({
        textOverlays: [
          {id: 'lang', clip: 'c03', offsetSec: 2, durationSec: 5, text: 'Bis zum Schluss'},
          {id: 'spaet', clip: 'c02', offsetSec: 4, durationSec: 1, text: 'Zu spät'},
        ],
      }),
    );
    expect(props.textOverlays).toHaveLength(1);
    expect(props.textOverlays[0]).toMatchObject({id: 'lang', startSec: 5});
    expect(props.textOverlays[0].durationSec).toBeCloseTo(0.4, 9);
    expect(warnings.join('\n')).toContain('"spaet"');
  });

  it('kennzeichnet einen Entwurf ohne Freigabe im Bild', () => {
    expect(build(list()).props.review).toBeNull();
    expect(build(list(), {review: true}).props.review).toEqual({label: MONTAGE_REVIEW_LABEL});
    expect(MONTAGE_REVIEW_LABEL).toContain('nicht freigegeben');
  });

  it('nimmt Logo und Gestaltung wie bei einem einzelnen Video', () => {
    expect(build(list()).props.logoFile).toBe(design.logo.file);
    expect(build(list(), {edit: {...defaultEdit(), logo: {enabled: false}}}).props.logoFile).toBeNull();
    const colored = build(list(), {edit: {...defaultEdit(), designOverrides: {captions: {uppercase: true}}}}).props;
    expect(colored.design.captions.uppercase).toBe(true);
  });

  it('weist darauf hin, dass Einblendungen und Zooms aus edit.json in einer Montage nicht gelten', () => {
    const edit: Edit = {...defaultEdit(), lowerThirds: [{id: 'alt', title: 'Alt', subtitle: '', startSec: 1, durationSec: 2}]};
    const {props, warnings} = build(list(), {edit});
    expect(props.lowerThirds).toEqual([]);
    expect(warnings.join('\n')).toContain('edit.json');
  });
});

describe('Ton in den Angaben der Montage', () => {
  const track: MontageTrackSource = {
    id: 'm1',
    file: 'musik.mp3',
    src: 'http://127.0.0.1:1/t/projects/probe/material/musik.mp3',
    startSec: 2.5,
    fromSec: 1,
    durationSec: 2,
    gainDb: -6,
    fadeInSec: 0.2,
    fadeOutSec: 0.5,
  };

  it('hat ohne Tongestaltung keine Tonspuren und lässt die Ausschnitte, wie sie sind', () => {
    const {props} = build(list());
    expect(props.audio).toEqual([]);
    for (const clip of props.clips) expect(clip).not.toHaveProperty('volume');
  });

  it('nennt jede Tonspur für die Vorschau mit Adresse, Stelle und Pegel als Faktor', () => {
    const {props} = build(list(), {audio: [track]});
    expect(montagePropsSchema.parse(props)).toEqual(props);
    expect(props.audio).toHaveLength(1);
    expect(props.audio[0]).toMatchObject({id: 'm1', src: track.src, startSec: 2.5, fromSec: 1, durationSec: 2, fadeInSec: 0.2, fadeOutSec: 0.5});
    expect(props.audio[0].volume).toBeCloseTo(0.501187, 6);
  });

  it('gibt einem Ausschnitt die Lautstärke seines Originaltons als Faktor mit', () => {
    const quiet = list({clips: list().clips.map((clip) => (clip.id === 'c02' ? {...clip, gainDb: -20} : clip))});
    const {props} = build(quiet);
    expect(props.clips[1].volume).toBeCloseTo(0.1, 9);
    expect(props.clips[0]).not.toHaveProperty('volume');
  });

  it('liest Angaben aus der Zeit vor dem Ton', () => {
    const {audio: _audio, ...old} = build(list()).props;
    expect(montagePropsSchema.parse(old).audio).toEqual([]);
  });

  it('nimmt fürs Rendern den Ton heraus: Dort mischt FFmpeg, die Komposition liefert nur den Originalton', () => {
    const quiet = list({clips: list().clips.map((clip) => (clip.id === 'c02' ? {...clip, gainDb: -20} : clip))});
    const {props} = build(quiet, {audio: [track]});
    const plain = withoutSound(props);
    expect(plain.audio).toEqual([]);
    for (const clip of plain.clips) expect(clip).not.toHaveProperty('volume');
    // Am Bild ändert sich nichts.
    expect(plain).toEqual(build(list()).props);
  });
});

describe('Zeitlupe, Standbild, Effekte und Bilder in den Angaben der Montage', () => {
  const material = new Map<string, MontageMaterialInfo>([['stein.png', {exists: true, durationSec: null, picture: {width: 800, height: 600}}]]);
  const info = new Map<string, MontageSourceInfo>([...sources].map(([project, source]) => [project, {exists: true, sourceFrames: source.sourceFrames, transcript: source.transcript}]));
  /** Wie im Dienst: Die Prüfung legt Effekte und Bilder in ihre Ausschnitte, daraus entstehen die Angaben. */
  const checked = (montage: Montage) => {
    const check = checkMontage(montage, info, FPS, material);
    return buildMontageProps({
      montage,
      timeline: check.timeline!,
      sources,
      design,
      edit: defaultEdit(),
      fps: FPS,
      review: false,
      effects: check.effects,
      images: check.images,
      imageSrc: (file) => `http://127.0.0.1:1/t/projects/probe/material/${file}`,
    });
  };

  it('gibt einem Ausschnitt in Zeitlupe Tempo und Länge mit und streckt die Untertitel', () => {
    const {props} = checked(list({clips: [{id: 'c01', project: 'a', startSec: 4.2, endSec: 6.2, speed: 0.5}]}));
    expect(montagePropsSchema.parse(props)).toEqual(props);
    expect(props.durationInFrames).toBe(120);
    expect(props.clips[0]).toMatchObject({speed: 0.5, sourceFromFrame: 126, durationInFrames: 120, sourceDurationInFrames: 60});
    // "Du" beginnt 0,2 s nach dem Anfang des Ausschnitts, in der Zeitlupe also nach 0,4 s.
    expect(props.captionPages[0].lines[0][0].startSec).toBeCloseTo(0.4, 9);
  });

  it('kennzeichnet ein Standbild: ein Bild, kein Ton', () => {
    const {props} = checked(list({clips: [{id: 's1', project: 'a', freezeAtSec: 2, durationSec: 1}, {id: 'c02', project: 'b', startSec: 0, endSec: 1}]}));
    expect(montagePropsSchema.parse(props)).toEqual(props);
    expect(props.clips[0]).toMatchObject({id: 's1', still: true, sourceFromFrame: 60, durationInFrames: 30});
    expect(props.clips[1]).not.toHaveProperty('still');
    expect(props.clips[1]).toMatchObject({fromFrame: 30});
  });

  it('hängt Effekte und Bilder an ihren Ausschnitt, mit den Zeiten ab dessen Beginn', () => {
    const {props} = checked(
      list({
        effects: [
          {id: 'e1', clip: 'c02', kind: 'farbkraft', saturation: 1.3},
          {id: 'e2', clip: 'c02', kind: 'blitz', offsetSec: 0.5},
        ],
        images: [{id: 'b1', clip: 'c03', offsetSec: 1, file: 'stein.png', width: 400, motion: 'fallen'}],
      }),
    );
    expect(montagePropsSchema.parse(props)).toEqual(props);
    expect(props.clips[0]).not.toHaveProperty('effects');
    expect(props.clips[0]).not.toHaveProperty('images');
    expect(props.clips[1].effects).toEqual([
      {id: 'e1', kind: 'farbkraft', startSec: 0, durationSec: 1, saturation: 1.3, contrast: 1, brightness: 1},
      {id: 'e2', kind: 'blitz', startSec: 0.5, durationSec: expect.closeTo(2 / 30, 9), opacity: 0.85},
    ]);
    expect(props.clips[2].images).toEqual([
      {
        id: 'b1',
        file: 'stein.png',
        src: 'http://127.0.0.1:1/t/projects/probe/material/stein.png',
        startSec: 1,
        durationSec: 1.4,
        width: 400,
        height: 300,
        centerX: 540,
        centerY: 960,
        motion: 'fallen',
        motionSec: 0.5,
        borderPx: 0,
        withZoom: false,
      },
    ]);
  });

  it('lässt weg, was die Prüfung nicht legen konnte', () => {
    const {props} = checked(
      list({
        effects: [{id: 'e1', clip: 'c02', kind: 'blitz', offsetSec: 3}],
        images: [{id: 'b1', clip: 'c03', file: 'fehlt.png', width: 400}],
      }),
    );
    expect(props.clips[1]).not.toHaveProperty('effects');
    expect(props.clips[2]).not.toHaveProperty('images');
  });

  it('behält Effekte und Bilder fürs Rendern: Nur der Ton wird dort herausgenommen', () => {
    const {props} = checked(list({effects: [{id: 'e1', clip: 'c02', kind: 'schwarzweiss'}]}));
    expect(withoutSound(props).clips[1].effects).toEqual(props.clips[1].effects);
  });

  it('baut Untertitel im Schlagzeilen-Stil: kurze Blöcke in einer Zeile, jeder mit seiner Farbe', () => {
    const {props} = checked(list({captions: {style: 'schlagzeile', maxWords: 2, colors: ['#FFE600', '#FFFFFF'], keywords: [{words: ['zählen'], color: '#FF2D2D'}]}}));
    expect(montagePropsSchema.parse(props)).toEqual(props);
    const blocks = props.captionPages.map((page) => `${page.lines.map((line) => line.map((word) => word.text).join(' ')).join(' | ')} ${page.color}`);
    expect(blocks).toEqual([
      'Du musst #FFE600',
      'runter zählen. #FF2D2D',
      'Hallo zusammen. #FFE600',
      'Wie macht #FFE600',
      'ihr das #FFFFFF',
      'den? #FFE600',
    ]);
  });

  it('lässt die Untertitel ohne eigenen Stil, wie sie bei einem einzelnen Video sind', () => {
    const {props} = checked(list());
    expect(props.captionPages.length).toBeGreaterThan(0);
    for (const page of props.captionPages) expect(page).not.toHaveProperty('color');
    expect(props.captionPages).toEqual(build(list()).props.captionPages);
  });
});

describe('montageOverview', () => {
  it('beschreibt die Montage so, wie die Qualitätsprüfung ein einzelnes Video sieht', () => {
    const {props} = build(list({textOverlays: [{id: 'frage', clip: 'c03', offsetSec: 0.5, durationSec: 1, text: 'Wozu?'}]}));
    const overview = talkingHeadPropsSchema.parse(montageOverview(props));
    expect(overview.durationInFrames).toBe(props.durationInFrames);
    expect(overview.segments).toEqual([
      {fromFrame: 0, sourceFromFrame: 126, durationInFrames: 60},
      {fromFrame: 60, sourceFromFrame: 0, durationInFrames: 30},
      {fromFrame: 90, sourceFromFrame: 36, durationInFrames: 72},
    ]);
    expect(overview.captionPages).toEqual(props.captionPages);
    expect(overview.textOverlays).toEqual(props.textOverlays);
    expect(overview.logoFile).toBe(props.logoFile);
  });
});
