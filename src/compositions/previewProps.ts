import designJson from '../../config/design.json';
import {buildCaptionPages} from '../shared/captions';
import {designSchema} from '../shared/design';
import explainerDesignJson from '../../config/design-erklaerfilm.json';
import {explainerDesignSchema} from '../shared/explainerDesign';
import type {FilmProbeProps} from '../shared/explainerProps';
import {EXPLAINER_FORMAT, OUTPUT_FORMAT} from '../shared/format';
import {buildExplainerProps, type ExplainerProps} from '../shared/explainer';
import type {MontageProps} from '../shared/montageProps';
import type {TalkingHeadProps} from '../shared/renderProps';

/**
 * Angaben für die Gestaltungsvorschau im Remotion Studio, wenn kein Projekt geladen ist (npm run studio).
 * Zeigt Untertitel, Bauchbinde, Texteinblendung und Logo aus config/design.json auf neutralem Hintergrund.
 * Mit einem echten Video startet die Vorschau über: studio preview <projekt>
 */
const design = designSchema.parse(designJson);

const SAMPLE_TEXT = 'So sehen die Untertitel aus. Das gesprochene Wort wird hervorgehoben.';
const WORD_SEC = 0.32;

const words = SAMPLE_TEXT.split(' ').map((text, index) => ({
  index,
  start: 0.4 + index * WORD_SEC,
  end: 0.4 + (index + 1) * WORD_SEC,
  text,
  probability: 1,
}));

/** Ein Satz endet an jedem Wort mit Punkt, so wie im echten Transkript. */
const sentences = words.reduce<{id: number; start: number; end: number; text: string; firstWord: number; lastWord: number}[]>(
  (list, word, index) => {
    const startsSentence = index === 0 || words[index - 1].text.endsWith('.');
    if (startsSentence) {
      list.push({id: list.length + 1, start: word.start, end: word.end, text: word.text, firstWord: index, lastWord: index});
    } else {
      const current = list[list.length - 1];
      current.end = word.end;
      current.text += ` ${word.text}`;
      current.lastWord = index;
    }
    return list;
  },
  [],
);

export const previewProps: TalkingHeadProps = {
  videoSrc: null,
  source: {width: OUTPUT_FORMAT.width, height: OUTPUT_FORMAT.height},
  durationInFrames: OUTPUT_FORMAT.fps * 5,
  segments: [{fromFrame: 0, sourceFromFrame: 0, durationInFrames: OUTPUT_FORMAT.fps * 5}],
  review: null,
  design,
  framing: {scale: 1, focusX: 0.5, focusY: 0.5, zooms: []},
  captionPages: buildCaptionPages(words, sentences, {
    maxCharsPerLine: design.captions.maxCharsPerLine,
    maxLines: design.captions.maxLines,
    maxPauseSec: design.captions.maxPauseSec,
    lingerSec: design.captions.lingerSec,
    uppercase: design.captions.uppercase,
  }),
  lowerThirds: [{id: 'beispiel', title: 'Vorname Nachname', subtitle: 'Funktion · Organisation', startSec: 0.5, durationSec: 4}],
  textOverlays: [{id: 'beispiel-text', text: 'Texteinblendung', startSec: 1, durationSec: 3}],
  logoFile: design.logo.file,
};

const CLIP_FRAMES = previewProps.durationInFrames / 3;

/** Dieselbe Gestaltungsvorschau für die Komposition Montage: drei Ausschnitte ohne Video, an denen der Wechsel zu sehen ist. */
export const montagePreviewProps: MontageProps = {
  durationInFrames: previewProps.durationInFrames,
  clips: [0, 1, 2].map((index) => ({
    id: `c0${index + 1}`,
    project: 'beispiel',
    videoSrc: null,
    source: previewProps.source,
    fromFrame: index * CLIP_FRAMES,
    sourceFromFrame: 0,
    durationInFrames: CLIP_FRAMES,
    framing: {scale: 1, focusX: 0.5, focusY: 0.5},
  })),
  audio: [],
  review: null,
  design,
  captionPages: previewProps.captionPages,
  lowerThirds: previewProps.lowerThirds,
  textOverlays: previewProps.textOverlays,
  logoFile: previewProps.logoFile,
};

/** Zwei erfundene Szenen für die Gestaltungsvorschau des Erklärfilms im Remotion Studio. */
export const explainerPreviewProps: ExplainerProps = buildExplainerProps('Gestaltungsvorschau', [
  {
    id: '1',
    section: 'Einstieg',
    durationSec: 6,
    picture: 'Fluss-Brücke im Morgenlicht, Erika Beispiel am Geländer',
    animation: 'Die Brücke zeichnet sich von links nach rechts, die Figur tritt ein',
    content: 'Erika Beispiel prüft jeden Morgen den Pegel an der Fluss-Brücke.',
    text: 'Jeden Morgen liest Erika Beispiel den Pegel an der Fluss-Brücke ab. Sie notiert den Wert in einer Liste.',
  },
  {
    id: '2',
    section: 'Abspann',
    durationSec: 3,
    picture: 'Kennung der Reihe',
    animation: 'Kennung erscheint, Abblende',
    content: 'Abspann',
    text: '',
  },
]);

/** Gestaltungsprobe und Bausteinseite des Erklärfilms aus config/design-erklaerfilm.json, drei Sekunden lang. */
export const filmProbePreviewProps: FilmProbeProps = {
  design: explainerDesignSchema.parse(explainerDesignJson),
  durationInFrames: 3 * EXPLAINER_FORMAT.fps,
  probe: {
    label: 'Gestaltungsprobe',
    title: 'Überschrift in der Display-Schrift.',
    body: 'Fließtext steht auf einer weißen Fläche. Der Grund bleibt Papier, die Linie Tinte, und das Grün markiert genau eine Stelle.',
  },
};
