import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {designSchema} from '../../src/shared/design';
import {defaultEdit, type Edit} from '../../src/shared/edit';
import type {MediaInfo} from '../../src/shared/media';
import {buildRenderProps, sourceFrameCount, talkingHeadPropsSchema} from '../../src/shared/renderProps';
import type {Transcript} from '../../src/shared/transcript';

const repoRoot = path.resolve(__dirname, '..', '..');
const design = designSchema.parse(JSON.parse(fs.readFileSync(path.join(repoRoot, 'config', 'design.json'), 'utf8')));

const working: MediaInfo = {
  container: 'mov,mp4,m4a,3gp,3g2,mj2',
  durationSec: 10.075,
  sizeBytes: 1000,
  bitRate: 1000,
  video: {
    codec: 'h264',
    codedWidth: 1080,
    codedHeight: 1920,
    rotation: 0,
    displayWidth: 1080,
    displayHeight: 1920,
    orientation: 'portrait',
    nominalFps: 30,
    averageFps: 30,
    variableFrameRateSuspected: false,
    durationSec: 10,
    pixelFormat: 'yuv420p',
    colorSpace: 'bt709',
    colorTransfer: 'bt709',
    colorPrimaries: 'bt709',
    isHdr: false,
  },
  audio: {codec: 'aac', sampleRate: 48000, channels: 2},
};

const transcript: Transcript = {
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 10,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-07T00:00:00.000Z',
  timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
  words: [
    {index: 0, start: 1, end: 1.4, text: 'Hallo', probability: 1},
    {index: 1, start: 1.4, end: 2, text: 'zusammen.', probability: 1},
  ],
  sentences: [{id: 1, start: 1, end: 2, text: 'Hallo zusammen.', firstWord: 0, lastWord: 1}],
  segments: [],
};

const videoSrc = 'http://127.0.0.1:1234/abc/projects/test/media/working.mp4';
const build = (edit: Edit, withTranscript: Transcript | null = transcript) =>
  buildRenderProps({working, transcript: withTranscript, design, edit, videoSrc, fps: 30});

describe('sourceFrameCount', () => {
  it('zählt die Bilder der Bildspur und fällt sonst auf die Länge des Containers zurück', () => {
    expect(sourceFrameCount(working, 30)).toBe(300);
    expect(sourceFrameCount({...working, video: {...working.video!, durationSec: null}}, 30)).toBe(302);
  });

  it('liefert mindestens ein Bild', () => {
    expect(sourceFrameCount({...working, durationSec: 0, video: {...working.video!, durationSec: 0}}, 30)).toBe(1);
  });
});

describe('buildRenderProps', () => {
  it('liefert Angaben, die zum Schema der Komposition passen', () => {
    const {props} = build(defaultEdit());
    expect(talkingHeadPropsSchema.safeParse(props).success).toBe(true);
    expect(props.videoSrc).toBe(videoSrc);
    expect(props.source).toEqual({width: 1080, height: 1920});
  });

  it('richtet die Länge nach der Bildspur, nicht nach dem etwas längeren Container', () => {
    expect(build(defaultEdit()).props.durationInFrames).toBe(300);
  });

  it('nimmt die Länge des Containers, wenn die Bildspur keine nennt', () => {
    const withoutStreamDuration = {...working, video: {...working.video!, durationSec: null}};
    const {props} = buildRenderProps({working: withoutStreamDuration, transcript, design, edit: defaultEdit(), videoSrc, fps: 30});
    expect(props.durationInFrames).toBe(302);
  });

  it('bildet die Untertitel mit den Vorgaben aus der Gestaltung', () => {
    const {props, warnings} = build(defaultEdit());
    expect(props.captionPages).toHaveLength(1);
    expect(props.captionPages[0].lines.flat().map((word) => word.text)).toEqual(['Hallo', 'zusammen.']);
    expect(warnings).toEqual([]);
  });

  it('lässt die Untertitel weg, wenn sie im Projekt abgeschaltet sind', () => {
    const edit = defaultEdit();
    edit.captions.enabled = false;
    expect(build(edit).props.captionPages).toEqual([]);
  });

  it('warnt, wenn Untertitel gewünscht sind, das Projekt aber noch kein Transkript hat', () => {
    const {props, warnings} = build(defaultEdit(), null);
    expect(props.captionPages).toEqual([]);
    expect(warnings.join(' ')).toMatch(/transkribiert/);
  });

  it('übernimmt das Logo aus der Gestaltung und lässt es weg, wenn es im Projekt abgeschaltet ist', () => {
    expect(build(defaultEdit()).props.logoFile).toBe(design.logo.file);
    const edit = defaultEdit();
    edit.logo.enabled = false;
    expect(build(edit).props.logoFile).toBeNull();
  });

  it('wendet die Gestaltungsabweichungen des Projekts an', () => {
    const edit = defaultEdit();
    edit.designOverrides = {colors: {accent: '#FF0000'}, captions: {uppercase: true}};
    const {props} = build(edit);
    expect(props.design.colors.accent).toBe('#FF0000');
    expect(props.captionPages[0].lines.flat()[0].text).toBe('HALLO');
  });

  it('gibt Zooms ohne eigene Übergangszeit die Zeit aus der Gestaltung', () => {
    const edit = defaultEdit();
    edit.framing.zooms.push({id: 'z1', startSec: 1, endSec: 3, scale: 1.3, focusX: 0.5, focusY: 0.3});
    edit.framing.zooms.push({id: 'z2', startSec: 5, endSec: 6, scale: 1.3, focusX: 0.5, focusY: 0.3, easeSec: 0});
    const {props} = build(edit);
    expect(props.framing.zooms.map((zoom) => zoom.easeSec)).toEqual([design.zoom.easeSec, 0]);
  });

  it('kürzt eine Bauchbinde, die über das Ende des Videos hinausreicht', () => {
    const edit = defaultEdit();
    edit.lowerThirds.push({id: 'b1', title: 'Ada Lovelace', subtitle: 'Mathematikerin', startSec: 8, durationSec: 5});
    const {props, warnings} = build(edit);
    expect(props.lowerThirds).toEqual([{id: 'b1', title: 'Ada Lovelace', subtitle: 'Mathematikerin', startSec: 8, durationSec: 2}]);
    expect(warnings).toEqual([]);
  });

  it('übernimmt Texteinblendungen und kürzt sie am Ende des Videos', () => {
    const edit = defaultEdit();
    edit.textOverlays.push({id: 't1', text: 'Drei Schritte', startSec: 2, durationSec: 3}, {id: 't2', text: 'Fazit', startSec: 9, durationSec: 4});
    const {props, warnings} = build(edit);
    expect(props.textOverlays).toEqual([
      {id: 't1', text: 'Drei Schritte', startSec: 2, durationSec: 3},
      {id: 't2', text: 'Fazit', startSec: 9, durationSec: 1},
    ]);
    expect(warnings).toEqual([]);
    expect(talkingHeadPropsSchema.safeParse(props).success).toBe(true);
  });

  it('lässt eine Texteinblendung weg, die erst nach dem Ende des Videos beginnt, und warnt', () => {
    const edit = defaultEdit();
    edit.textOverlays.push({id: 't1', text: 'Zu spät', startSec: 11, durationSec: 2});
    const {props, warnings} = build(edit);
    expect(props.textOverlays).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/Texteinblendung "t1"/);
  });

  it('lässt Bauchbinden und Zooms weg, die erst nach dem Ende des Videos beginnen, und warnt', () => {
    const edit = defaultEdit();
    edit.lowerThirds.push({id: 'b1', title: 'Ada Lovelace', subtitle: '', startSec: 12, durationSec: 3});
    edit.framing.zooms.push({id: 'z1', startSec: 15, endSec: 18, scale: 1.3, focusX: 0.5, focusY: 0.3});
    const {props, warnings} = build(edit);
    expect(props.lowerThirds).toEqual([]);
    expect(props.framing.zooms).toEqual([]);
    expect(warnings).toHaveLength(2);
    expect(warnings.join(' ')).toMatch(/b1/);
    expect(warnings.join(' ')).toMatch(/z1/);
  });

  it('weigert sich bei einer Datei ohne Bildspur', () => {
    expect(() =>
      buildRenderProps({working: {...working, video: null}, transcript, design, edit: defaultEdit(), videoSrc, fps: 30}),
    ).toThrow(/Bildspur/);
  });

  it('zeigt ohne Schnitt die ganze Arbeitskopie als einen Abschnitt und kennzeichnet nichts', () => {
    const {props, timeline} = build(defaultEdit());
    expect(props.segments).toEqual([{fromFrame: 0, sourceFromFrame: 0, durationInFrames: 300}]);
    expect(props.review).toBeNull();
    expect(timeline.cuts).toEqual([]);
  });
});

describe('buildRenderProps mit Schnitten', () => {
  // Drei Sätze: bei 1 s, bei 5 s und bei 7 s. Der Schnitt von 4,5 bis 6,5 s entfernt den mittleren.
  const spoken: Transcript = {
    ...transcript,
    words: [
      ...transcript.words,
      {index: 2, start: 5, end: 5.5, text: 'Moment.', probability: 1},
      {index: 3, start: 7, end: 8, text: 'Ende.', probability: 1},
    ],
    sentences: [
      ...transcript.sentences,
      {id: 2, start: 5, end: 5.5, text: 'Moment.', firstWord: 2, lastWord: 2},
      {id: 3, start: 7, end: 8, text: 'Ende.', firstWord: 3, lastWord: 3},
    ],
  };
  const middle = {id: 's02', kind: 'unnoetig' as const, startSec: 4.5, endSec: 6.5};
  const buildCut = (edit: Edit = defaultEdit(), review = false) =>
    buildRenderProps({working, transcript: spoken, design, edit, videoSrc, fps: 30, cuts: {cuts: [middle], review}});

  it('kürzt die Länge und reiht die verbleibenden Abschnitte aneinander', () => {
    const {props} = buildCut();
    expect(props.durationInFrames).toBe(240);
    expect(props.segments).toEqual([
      {fromFrame: 0, sourceFromFrame: 0, durationInFrames: 135},
      {fromFrame: 135, sourceFromFrame: 195, durationInFrames: 105},
    ]);
    expect(talkingHeadPropsSchema.safeParse(props).success).toBe(true);
  });

  it('lässt entfernte Wörter aus den Untertiteln weg und verschiebt die Wörter danach', () => {
    const words = buildCut().props.captionPages.flatMap((page) => page.lines.flat());
    expect(words.map((word) => word.text)).toEqual(['Hallo', 'zusammen.', 'Ende.']);
    expect(words[2].startSec).toBeCloseTo(5, 6);
    expect(words[2].endSec).toBeCloseTo(6, 6);
  });

  it('verschiebt Bauchbinden und Zooms, die hinter dem Schnitt liegen', () => {
    const edit = defaultEdit();
    edit.lowerThirds.push({id: 'b1', title: 'Ada Lovelace', subtitle: '', startSec: 7, durationSec: 2});
    edit.framing.zooms.push({id: 'z1', startSec: 7, endSec: 8, scale: 1.3, focusX: 0.5, focusY: 0.3});
    const {props, warnings} = buildCut(edit);
    expect(props.lowerThirds[0].startSec).toBeCloseTo(5, 6);
    expect(props.lowerThirds[0].durationSec).toBeCloseTo(2, 6);
    expect(props.framing.zooms[0].startSec).toBeCloseTo(5, 6);
    expect(props.framing.zooms[0].endSec).toBeCloseTo(6, 6);
    expect(warnings).toEqual([]);
  });

  it('kürzt eine Bauchbinde, über die ein Schnitt läuft, um die entfernte Zeit', () => {
    const edit = defaultEdit();
    edit.lowerThirds.push({id: 'b1', title: 'Ada Lovelace', subtitle: '', startSec: 4, durationSec: 4});
    const {props} = buildCut(edit);
    expect(props.lowerThirds[0].startSec).toBeCloseTo(4, 6);
    expect(props.lowerThirds[0].durationSec).toBeCloseTo(2, 6);
  });

  it('lässt eine Bauchbinde am Schnitt beginnen, wenn ihr Anfang entfernt wurde, und weist darauf hin', () => {
    const edit = defaultEdit();
    edit.lowerThirds.push({id: 'b1', title: 'Ada Lovelace', subtitle: '', startSec: 5, durationSec: 3});
    const {props, warnings} = buildCut(edit);
    expect(props.lowerThirds[0].startSec).toBeCloseTo(4.5, 6);
    expect(props.lowerThirds[0].durationSec).toBeCloseTo(1.5, 6);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/b1.*entfernt/);
  });

  it('lässt Bauchbinden und Zooms weg, die ganz in einem entfernten Abschnitt liegen, und warnt', () => {
    const edit = defaultEdit();
    edit.lowerThirds.push({id: 'b1', title: 'Ada Lovelace', subtitle: '', startSec: 5, durationSec: 1});
    edit.framing.zooms.push({id: 'z1', startSec: 5, endSec: 6, scale: 1.3, focusX: 0.5, focusY: 0.3});
    const {props, warnings} = buildCut(edit);
    expect(props.lowerThirds).toEqual([]);
    expect(props.framing.zooms).toEqual([]);
    expect(warnings).toHaveLength(2);
    expect(warnings.join(' ')).toMatch(/b1/);
    expect(warnings.join(' ')).toMatch(/z1/);
  });

  it('verschiebt Texteinblendungen hinter dem Schnitt und lässt entfernte weg', () => {
    const edit = defaultEdit();
    edit.textOverlays.push(
      {id: 'davor', text: 'Anfang', startSec: 1, durationSec: 2},
      {id: 'weg', text: 'Fällt weg', startSec: 5, durationSec: 1},
      {id: 'danach', text: 'Ende', startSec: 7, durationSec: 2},
    );
    const {props, warnings} = buildCut(edit);
    expect(props.textOverlays.map((overlay) => overlay.id)).toEqual(['davor', 'danach']);
    expect(props.textOverlays[0]).toMatchObject({startSec: 1, durationSec: 2});
    expect(props.textOverlays[1].startSec).toBeCloseTo(5, 6);
    expect(props.textOverlays[1].durationSec).toBeCloseTo(2, 6);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/Texteinblendung "weg".*entfernten Abschnitt/);
  });

  it('kennzeichnet die Schnittvorschau und nennt jede Schnittstelle mit ihren Vorschlägen', () => {
    const {props} = buildCut(defaultEdit(), true);
    expect(props.review).toEqual({
      label: 'SCHNITTVORSCHAU · nicht freigegeben',
      cuts: [{atFrame: 135, ids: ['s02'], removedFrames: 60}],
    });
    expect(buildCut().props.review).toBeNull();
  });

  it('liefert die Zeitleiste und das Transkript des geschnittenen Videos für Bericht und Untertiteldatei', () => {
    const {timeline, transcript: cutTranscript} = buildCut();
    expect(timeline.durationInFrames).toBe(240);
    expect(timeline.cuts).toEqual([{atFrame: 135, sourceFromFrame: 135, durationInFrames: 60, ids: ['s02']}]);
    expect(cutTranscript!.sentences.map((sentence) => sentence.id)).toEqual([1, 3]);
    expect(cutTranscript!.words.map((word) => word.text)).toEqual(['Hallo', 'zusammen.', 'Ende.']);
  });

  it('gibt ohne Schnitt das Transkript unverändert zurück', () => {
    expect(build(defaultEdit()).transcript).toEqual({words: transcript.words, sentences: transcript.sentences});
  });
});
