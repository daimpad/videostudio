import {describe, expect, it} from 'vitest';
import {createMontage, montageSchema, type Montage} from '../../src/shared/montage';
import {
  addAudioTrack,
  addClip,
  addImage,
  clipFromSentences,
  contentOf,
  moveClip,
  nextItemId,
  otherContent,
  patchClip,
  patchItem,
  removalNote,
  removeClip,
  removeItem,
  sentenceRange,
  usedSentenceIds,
  validated,
} from '../../src/ui/montageEditing';
import {sampleTranscript} from '../sampleTranscript';

// Das Beispiel-Transkript: "Lächerlich." 0 bis 0,4 s, "Wie macht ihr das den?" 1,4 bis 3,4 s, "Du musst runter zählen." 4,4 bis 6,0 s.
const transcript = sampleTranscript();
const SOURCE_SEC = 7;

const empty = createMontage({id: 'probe', name: 'Probe', now: '2026-12-09T10:00:00.000Z'});
const montage = (overrides: Partial<Montage> = {}): Montage =>
  montageSchema.parse({
    ...empty,
    clips: [
      {id: 'c01', project: 'clip-a', startSec: 1.3, endSec: 3.6, note: 'Frage'},
      {id: 'c02', project: 'clip-b', startSec: 0, endSec: 0.6, note: ''},
      {id: 'c03', project: 'clip-a', freezeAtSec: 5, durationSec: 1, note: 'Standbild'},
    ],
    ...overrides,
  });

describe('sentenceRange', () => {
  it('legt die Grenzen in die Pausen vor und nach den Sätzen', () => {
    expect(sentenceRange(transcript, 2, 2, SOURCE_SEC)).toEqual({startSec: 1.3, endSec: 3.6});
  });

  it('nimmt mehrere Sätze als ein Stück, egal in welcher Reihenfolge sie gewählt wurden', () => {
    expect(sentenceRange(transcript, 2, 3, SOURCE_SEC)).toEqual({startSec: 1.3, endSec: 6.2});
    expect(sentenceRange(transcript, 3, 2, SOURCE_SEC)).toEqual({startSec: 1.3, endSec: 6.2});
  });

  it('bleibt in der Arbeitskopie: Am Anfang und am Ende gibt es nur, was da ist', () => {
    expect(sentenceRange(transcript, 1, 1, SOURCE_SEC)).toEqual({startSec: 0, endSec: 0.6});
    expect(sentenceRange(transcript, 3, 3, 6.1)).toEqual({startSec: 4.3, endSec: 6.1});
  });

  it('nimmt in einer kurzen Pause höchstens die Hälfte, damit kein Wort des Nachbarsatzes angeschnitten wird', () => {
    const tight = sampleTranscript({pauseSec: 0.1});
    // Satz 2 läuft von 0,5 bis 2,5 s, davor und danach liegen 0,1 s Pause.
    expect(sentenceRange(tight, 2, 2, SOURCE_SEC)).toEqual({startSec: 0.45, endSec: 2.55});
  });

  it('kennt keine Sätze, die es nicht gibt', () => {
    expect(sentenceRange(transcript, 2, 9, SOURCE_SEC)).toBeNull();
  });
});

describe('nextItemId', () => {
  it('zählt zweistellig weiter und überspringt vergebene Kennungen', () => {
    expect(nextItemId('c', [])).toBe('c01');
    expect(nextItemId('c', [{id: 'c01'}, {id: 'c03'}])).toBe('c02');
    expect(nextItemId('c', [{id: 'c01'}, {id: 'c02'}, {id: 'intro'}])).toBe('c03');
  });
});

describe('Ausschnitte', () => {
  it('hängt einen Ausschnitt aus Sätzen eines Clips an und notiert, was gesagt wird', () => {
    const result = clipFromSentences(montage(), 'clip-b', transcript, 2, 2, SOURCE_SEC)!;
    expect(result.clipId).toBe('c04');
    expect(result.montage.clips.at(-1)).toEqual({id: 'c04', project: 'clip-b', startSec: 1.3, endSec: 3.6, note: 'Wie macht ihr das den?'});
    expect(result.montage.clips).toHaveLength(4);
    expect(clipFromSentences(montage(), 'clip-b', transcript, 7, 7, SOURCE_SEC)).toBeNull();
  });

  it('kürzt eine lange Notiz', () => {
    const long = sampleTranscript({sentences: [Array.from({length: 40}, (_, index) => `Wort${index}`)]});
    const note = clipFromSentences(empty, 'clip-a', long, 1, 1, 30)!.montage.clips[0].note;
    expect(note.length).toBeLessThanOrEqual(80);
    expect(note.endsWith('…')).toBe(true);
  });

  it('fügt einen fertigen Ausschnitt hinter einem anderen ein', () => {
    const clip = {id: 'c04', project: 'clip-b', startSec: 1, endSec: 2, note: ''};
    expect(addClip(montage(), clip, 'c01').clips.map((entry) => entry.id)).toEqual(['c01', 'c04', 'c02', 'c03']);
    expect(addClip(montage(), clip).clips.map((entry) => entry.id)).toEqual(['c01', 'c02', 'c03', 'c04']);
  });

  it('ändert die Reihenfolge um einen Platz und lässt die Enden, wo sie sind', () => {
    const start = montage();
    expect(moveClip(start, 'c02', -1).clips.map((clip) => clip.id)).toEqual(['c02', 'c01', 'c03']);
    expect(moveClip(start, 'c02', 1).clips.map((clip) => clip.id)).toEqual(['c01', 'c03', 'c02']);
    expect(moveClip(start, 'c01', -1)).toBe(start);
    expect(moveClip(start, 'c03', 1)).toBe(start);
    expect(moveClip(start, 'gibt-es-nicht', 1)).toBe(start);
  });

  it('ändert einzelne Angaben eines Ausschnitts und entfernt, was auf die Vorgabe zurückgeht', () => {
    const slow = patchClip(montage(), 'c01', {speed: 0.5, gainDb: -6, note: 'langsam'});
    expect(slow.clips[0]).toEqual({id: 'c01', project: 'clip-a', startSec: 1.3, endSec: 3.6, note: 'langsam', speed: 0.5, gainDb: -6});
    const back = patchClip(slow, 'c01', {speed: undefined, gainDb: undefined});
    expect(back.clips[0]).toEqual({id: 'c01', project: 'clip-a', startSec: 1.3, endSec: 3.6, note: 'langsam'});
    expect(Object.keys(back.clips[0])).not.toContain('speed');
    expect(patchClip(montage(), 'c03', {durationSec: 2}).clips[2]).toMatchObject({freezeAtSec: 5, durationSec: 2});
  });

  it('entfernt mit einem Ausschnitt alles, was an ihm hängt', () => {
    const full = montage({
      lowerThirds: [{id: 'l1', clip: 'c02', offsetSec: 0, durationSec: 0.5, title: 'Name', subtitle: ''}],
      textOverlays: [{id: 't1', clip: 'c01', offsetSec: 0, durationSec: 1, text: 'Bleibt'}],
      audio: [
        {id: 'a1', clip: 'c02', offsetSec: 0, file: 'musik.mp3', fromSec: 0, gainDb: 0, fadeInSec: 0, fadeOutSec: 0, note: ''},
        {id: 'a2', clip: 'c01', offsetSec: 0, file: 'musik.mp3', fromSec: 0, gainDb: 0, fadeInSec: 0, fadeOutSec: 0, note: ''},
      ],
      effects: [{id: 'e1', kind: 'schwarzweiss', clip: 'c02', offsetSec: 0}],
      images: [{id: 'b1', clip: 'c02', offsetSec: 0, file: 'bild.png', width: 300, centerX: 540, centerY: 960, motion: 'keine', borderPx: 0, withZoom: false, note: ''}],
      captions: {
        style: 'schlagzeile',
        maxWords: 3,
        maxChars: 16,
        colors: ['#FFFFFF'],
        keywords: [
          {words: ['brücke'], color: '#FFE600', clips: ['c02']},
          {words: ['fluss'], color: '#FFE600', clips: ['c01', 'c02']},
          {words: ['immer'], color: '#FFE600'},
        ],
        clipColors: [
          {clip: 'c02', colors: ['#FF0000']},
          {clip: 'c01', colors: ['#00FF00']},
        ],
      },
    });
    expect(removalNote(full, 'c02')).toBe('An diesem Ausschnitt hängen 1 Bauchbinde, 1 Tonspur, 1 Effekt und 1 Bild. Sie werden mit ihm entfernt.');
    expect(removalNote(full, 'c03')).toBeNull();

    const without = removeClip(full, 'c02');
    expect(without.clips.map((clip) => clip.id)).toEqual(['c01', 'c03']);
    expect(without.lowerThirds).toEqual([]);
    expect(without.textOverlays.map((item) => item.id)).toEqual(['t1']);
    expect(without.audio.map((item) => item.id)).toEqual(['a2']);
    expect(without.effects).toEqual([]);
    expect(without.images).toEqual([]);
    expect(without.captions!.keywords).toEqual([
      {words: ['fluss'], color: '#FFE600', clips: ['c01']},
      {words: ['immer'], color: '#FFE600'},
    ]);
    expect(without.captions!.clipColors).toEqual([{clip: 'c01', colors: ['#00FF00']}]);
    // Was übrig bleibt, ist wieder eine gültige Schnittliste.
    expect(validated(without)).toMatchObject({ok: true});
  });

  it('weiß, welche Sätze eines Clips schon in der Schnittliste stehen', () => {
    expect([...usedSentenceIds(montage(), 'clip-a', transcript)]).toEqual([2]);
    expect([...usedSentenceIds(montage(), 'clip-b', transcript)]).toEqual([1]);
    expect([...usedSentenceIds(montage(), 'clip-c', transcript)]).toEqual([]);
  });
});

describe('Ton und Bilder', () => {
  it('legt eine Tonspur an den Anfang eines Ausschnitts', () => {
    const next = addAudioTrack(montage(), 'musik.mp3', 'c02');
    expect(next.audio).toEqual([{id: 't01', clip: 'c02', offsetSec: 0, file: 'musik.mp3', fromSec: 0, gainDb: 0, fadeInSec: 0, fadeOutSec: 0, note: ''}]);
    expect(addAudioTrack(next, 'klang.wav', 'c01').audio.map((track) => track.id)).toEqual(['t01', 't02']);
  });

  it('legt ein Bild in die Bildmitte, nicht breiter als das Video', () => {
    expect(addImage(montage(), 'bild.png', 'c01', {width: 300, height: 200}).images).toEqual([
      {id: 'b01', clip: 'c01', offsetSec: 0, file: 'bild.png', width: 300, centerX: 540, centerY: 960, motion: 'keine', borderPx: 0, withZoom: false, note: ''},
    ]);
    expect(addImage(montage(), 'gross.png', 'c01', {width: 4000, height: 3000}).images[0].width).toBe(1080);
    expect(addImage(montage(), 'unlesbar.png', 'c01', null).images[0].width).toBe(540);
  });

  it('ändert und entfernt Einträge einer Liste über ihre Kennung', () => {
    const tracks = addAudioTrack(addAudioTrack(montage(), 'musik.mp3', 'c01'), 'klang.wav', 'c02').audio;
    expect(patchItem(tracks, 't02', {gainDb: -12}).map((track) => track.gainDb)).toEqual([0, -12]);
    expect(patchItem(tracks, 't01', {durationSec: undefined})[0]).not.toHaveProperty('durationSec');
    expect(removeItem(tracks, 't01').map((track) => track.id)).toEqual(['t02']);
  });
});

describe('otherContent', () => {
  it('nennt, was in der Schnittliste steht und sich nur in der Datei ändern lässt', () => {
    expect(otherContent(montage())).toEqual([]);
    const full = montage({
      clips: [{id: 'c01', project: 'clip-a', startSec: 0, endSec: 1, note: '', framing: {scale: 1.2, focusX: 0.5, focusY: 0.4}}],
      lowerThirds: [{id: 'l1', clip: 'c01', offsetSec: 0, durationSec: 0.5, title: 'Name', subtitle: ''}],
      textOverlays: [
        {id: 't1', clip: 'c01', offsetSec: 0, durationSec: 0.5, text: 'Eins'},
        {id: 't2', clip: 'c01', offsetSec: 0.5, durationSec: 0.5, text: 'Zwei'},
      ],
      effects: [{id: 'e1', kind: 'schwarzweiss', clip: 'c01', offsetSec: 0}],
      captions: {style: 'schlagzeile', maxWords: 3, maxChars: 16, colors: ['#FFFFFF'], keywords: [], clipColors: []},
    });
    expect(otherContent(full)).toEqual(['1 Bauchbinde', '2 Texteinblendungen', '1 Effekt', 'Untertitel im Schlagzeilen-Stil', 'eigener Bildausschnitt an 1 Ausschnitt']);
  });
});

describe('validated', () => {
  it('lässt nur durch, was das Format der Schnittliste einhält, und sagt sonst, woran es liegt', () => {
    expect(validated(montage())).toMatchObject({ok: true});
    const backwards = validated(patchClip(montage(), 'c01', {startSec: 4}));
    expect(backwards.ok).toBe(false);
    expect(!backwards.ok && backwards.message).toMatch(/muss nach seinem Beginn enden/);
    const tooSlow = validated(patchClip(montage(), 'c01', {speed: 0.1}));
    expect(!tooSlow.ok && tooSlow.message).toMatch(/Langsamer als 0.25/);
  });
});

describe('contentOf', () => {
  it('nimmt den Inhalt der Schnittliste, ohne Kennung, Name und Freigabe', () => {
    const content = contentOf(montage());
    expect(Object.keys(content).sort()).toEqual(['audio', 'clips', 'effects', 'images', 'lowerThirds', 'textOverlays']);
    const withCaptions = contentOf(montage({captions: {style: 'schlagzeile', maxWords: 3, maxChars: 16, colors: ['#FFFFFF'], keywords: [], clipColors: []}}));
    expect(withCaptions.captions?.style).toBe('schlagzeile');
  });
});
