import {describe, expect, it} from 'vitest';
import {buildHeadlinePages, textWidthEm, type CaptionPage, type HeadlineOptions} from '../../src/shared/captions';
import {createMontage, montageSchema, type MontageCaptions} from '../../src/shared/montage';
import {colorHeadlines} from '../../src/shared/montageCaptions';
import {buildMontageTimeline, montageTranscript, type MontageSpokenSource} from '../../src/shared/montageTimeline';
import {sampleTranscript} from '../sampleTranscript';

// Untertitel im Schlagzeilen-Stil: kurze Blöcke in einer Zeile, jeder in einer Farbe.

const FPS = 30;
const options = (rest: Partial<HeadlineOptions> = {}): HeadlineOptions => ({
  maxWords: 3,
  maxChars: 16,
  fitEm: 12,
  maxPauseSec: 0.7,
  lingerSec: 0.25,
  uppercase: true,
  ...rest,
});
const text = (page: CaptionPage) => page.lines.map((line) => line.map((word) => word.text).join(' ')).join(' | ');

describe('buildHeadlinePages', () => {
  // "Wir bauen die richtige Brücke für alle." Jedes Wort dauert 0,4 s.
  const spoken = sampleTranscript({sentences: [['Wir', 'bauen', 'die', 'richtige', 'Brücke', 'für', 'alle.'], ['Ja!', 'Und', 'zwar', 'gleich.']]});
  const pages = (rest: Partial<HeadlineOptions> = {}) => buildHeadlinePages(spoken.words, spoken.sentences, options(rest));

  it('bildet kurze Blöcke in einer Zeile: höchstens drei Wörter und höchstens so viele Zeichen wie erlaubt', () => {
    expect(pages().map(text)).toEqual(['WIR BAUEN DIE', 'RICHTIGE BRÜCKE', 'FÜR ALLE.', 'JA!', 'UND ZWAR GLEICH.']);
    for (const page of pages()) expect(page.lines).toHaveLength(1);
  });

  it('beginnt nach einem Satzzeichen und an jedem Satzende einen neuen Block', () => {
    expect(pages({maxWords: 6, maxChars: 40}).map(text)).toEqual(['WIR BAUEN DIE RICHTIGE BRÜCKE FÜR', 'ALLE.', 'JA!', 'UND ZWAR GLEICH.']);
  });

  it('richtet sich nach der Zahl der Wörter und der Zeichen', () => {
    expect(pages({maxWords: 2}).map(text).slice(0, 4)).toEqual(['WIR BAUEN', 'DIE RICHTIGE', 'BRÜCKE FÜR', 'ALLE.']);
    expect(pages({maxChars: 9}).map(text).slice(0, 5)).toEqual(['WIR BAUEN', 'DIE', 'RICHTIGE', 'BRÜCKE', 'FÜR ALLE.']);
  });

  it('lässt die Schreibung, wenn Großbuchstaben nicht verlangt sind', () => {
    expect(pages({uppercase: false}).map(text)[1]).toBe('richtige Brücke');
  });

  it('zeigt jeden Block ab seinem ersten Wort und lässt ihn kurz stehen, höchstens bis zum nächsten', () => {
    const [first, second] = pages();
    expect(first).toMatchObject({index: 0, startSec: 0, scale: 1});
    // "die" endet bei 1,2 s, "richtige" beginnt ohne Pause.
    expect(first.endSec).toBeCloseTo(1.2, 9);
    expect(second.startSec).toBeCloseTo(1.2, 9);
    const last = pages().at(-1)!;
    // "gleich." endet bei 5,4 s und bleibt 0,25 s stehen.
    expect(last.endSec).toBeCloseTo(5.4 + 0.25, 9);
  });

  it('beginnt nach einer langen Sprechpause einen neuen Block', () => {
    const paused = sampleTranscript({sentences: [['Eins', 'zwei']]});
    const words = [paused.words[0], {...paused.words[1], start: 2, end: 2.4}];
    expect(buildHeadlinePages(words, paused.sentences, options()).map(text)).toEqual(['EINS', 'ZWEI']);
  });

  it('verkleinert einen Block, der nicht in die Zeile passt', () => {
    const long = sampleTranscript({sentences: [['Donaudampfschifffahrtsgesellschaft', 'kurz']]});
    const [wide, short] = buildHeadlinePages(long.words, long.sentences, options({fitEm: 10}));
    expect(text(wide)).toBe('DONAUDAMPFSCHIFFFAHRTSGESELLSCHAFT');
    expect(wide.scale).toBeCloseTo(10 / textWidthEm('DONAUDAMPFSCHIFFFAHRTSGESELLSCHAFT'), 9);
    expect(wide.scale).toBeLessThan(0.5);
    expect(short.scale).toBe(1);
    // Ist die Zeile nur acht Schriftgrößen breit, wird auch ein erlaubter Block mit 15 Zeichen kleiner.
    const narrow = buildHeadlinePages(spoken.words, spoken.sentences, options({fitEm: 8}));
    expect(text(narrow[1])).toBe('RICHTIGE BRÜCKE');
    expect(narrow[1].scale).toBeCloseTo(8 / textWidthEm('RICHTIGE BRÜCKE'), 9);
    expect(narrow[0].scale).toBe(1);
  });

  it('richtet sich nach der Breite der Buchstaben, nicht nach ihrer Zahl', () => {
    // Beide Blöcke haben 14 Zeichen. Der mit den schmalen Buchstaben passt, der mit den breiten nicht.
    const slim = sampleTranscript({sentences: [['Ist', 'die', 'Lilie!']]});
    const broad = sampleTranscript({sentences: [['Was', 'wollen', 'wir']]});
    const fit = {fitEm: 8.5};
    expect(buildHeadlinePages(slim.words, slim.sentences, options(fit))[0]).toMatchObject({scale: 1});
    expect(buildHeadlinePages(broad.words, broad.sentences, options(fit))[0].scale).toBeLessThan(0.95);
  });
});

describe('textWidthEm', () => {
  // Gemessen im Browser an Inter 900 und 700 (analysis/montage-probe-7c/schriftbreite.json): Breite geteilt durch Schriftgröße.
  const MEASURED_900: [string, number][] = [
    ['ABER ANSTATT DIE', 9.659],
    ['LKW-BRÜCKE ÜBER', 9.895],
    ['RADWEGBRÜCKE', 8.767],
    ['WAS WOLLEN WIR', 9.194],
    ['DAS IST DER', 6.142],
    ['ALLTAG FÜR UNS', 8.463],
    ['3, 2, 1.', 3.266],
    ['BRÜCKE BAUEN!', 8.305],
    ['FUSS- UND', 5.525],
    ['Aber anstatt die', 8.041],
    ['Lkw-Brücke über', 8.602],
    ['Das ist der', 5.274],
    ['MMMMMMMMMMMMMMMM', 15.297],
    ['WWWWWWWWWWWWWWWW', 17.605],
  ];
  const MEASURED_700: [string, number][] = [
    ['ABER ANSTATT DIE', 9.484],
    ['FUSS- UND', 5.549],
    ['Was wollen wir', 7.333],
  ];

  it('trifft die gemessene Breite in der fettesten Schrift auf wenige Prozent und unterschätzt sie kaum', () => {
    for (const [block, measured] of MEASURED_900) {
      const error = textWidthEm(block) / measured - 1;
      expect(error, block).toBeGreaterThan(-0.01);
      expect(error, block).toBeLessThan(0.06);
    }
  });

  it('liegt bei einer leichteren Schrift auf der sicheren Seite', () => {
    for (const [block, measured] of MEASURED_700) {
      const error = textWidthEm(block) / measured - 1;
      expect(error, block).toBeGreaterThan(0);
      // Das W ist in Inter 700 um 4 % schmaler als in Inter 900: „Was wollen wir“ wird um 8 % zu breit geschätzt.
      expect(error, block).toBeLessThan(0.1);
    }
  });

  it('rechnet auch Zeichen, die es nicht kennt, und einen leeren Text', () => {
    expect(textWidthEm('')).toBe(0);
    expect(textWidthEm('Ł€')).toBeGreaterThan(1);
  });
});

describe('colorHeadlines', () => {
  // a: "Lächerlich." | "Wie macht ihr das den?" | "Du musst runter zählen."   b: "Hallo zusammen." | "Das war's."
  const a = sampleTranscript();
  const b = sampleTranscript({sentences: [['Hallo', 'zusammen.'], ['Das', "war's."]]});
  const sources = new Map<string, MontageSpokenSource>([
    ['a', {sourceFrames: 300, transcript: {words: a.words, sentences: a.sentences}}],
    ['b', {sourceFrames: 180, transcript: {words: b.words, sentences: b.sentences}}],
  ]);
  const clips = [
    {id: 'c01', project: 'a', startSec: 1.2, endSec: 6.2},
    {id: 's1', project: 'a', freezeAtSec: 3, durationSec: 1},
    {id: 'c02', project: 'b', startSec: 0, endSec: 3},
  ];
  const timeline = buildMontageTimeline(clips, FPS, new Map([['a', 300], ['b', 180]]));
  const spoken = montageTranscript(timeline, sources)!;
  const plain = buildHeadlinePages(spoken.words, spoken.sentences, options({maxWords: 2}));
  const captions = (rest: Record<string, unknown> = {}): MontageCaptions =>
    montageSchema.parse({
      ...createMontage({id: 'probe', name: 'Probe', now: '2026-12-08T12:00:00.000Z'}),
      clips,
      captions: {style: 'schlagzeile', ...rest},
    }).captions!;
  const colored = (rest: Record<string, unknown> = {}) => colorHeadlines(plain, timeline, captions(rest)).map((page) => `${text(page)} ${page.color}`);

  it('lässt Text, Beginn und Größe der Blöcke, wie sie sind, und gibt jedem eine Farbe', () => {
    expect(plain.map(text)).toEqual(['WIE MACHT', 'IHR DAS', 'DEN?', 'DU MUSST', 'RUNTER ZÄHLEN.', 'HALLO ZUSAMMEN.', "DAS WAR'S."]);
    const result = colorHeadlines(plain, timeline, captions());
    expect(result.map(({color: _color, endSec: _endSec, ...page}) => page)).toEqual(plain.map(({endSec: _endSec, ...page}) => page));
    expect(result.every((page) => page.color === '#FFFFFF')).toBe(true);
  });

  it('lässt keinen Block über das Ende seines Ausschnitts hinaus stehen', () => {
    const result = colorHeadlines(plain, timeline, captions());
    // "zählen." endet 0,2 s vor dem Ende von c01 und bliebe 0,25 s stehen. Bei 5,0 s beginnt aber schon das Standbild.
    expect(plain[4].endSec).toBeCloseTo(5.05, 9);
    expect(result[4].endSec).toBeCloseTo(5, 9);
    // Alle anderen Blöcke enden, wie sie gebildet wurden.
    const others = (pages: CaptionPage[]) => pages.filter((_, index) => index !== 4).map((page) => page.endSec);
    expect(others(result)).toEqual(others(plain));
  });

  it('gibt den Blöcken eines Ausschnitts die Farben der Reihe nach und beginnt in jedem Ausschnitt von vorn', () => {
    expect(colored({colors: ['#FFE600', '#FFFFFF', '#00E5FF']})).toEqual([
      'WIE MACHT #FFE600',
      'IHR DAS #FFFFFF',
      'DEN? #00E5FF',
      'DU MUSST #FFE600',
      'RUNTER ZÄHLEN. #FFFFFF',
      'HALLO ZUSAMMEN. #FFE600',
      "DAS WAR'S. #FFFFFF",
    ]);
  });

  it('färbt den ganzen Block, wenn er ein Stichwort enthält, ohne auf Groß- und Kleinschreibung zu achten', () => {
    const result = colored({keywords: [{words: ['zähl', 'Hallo'], color: '#FF2D2D'}]});
    expect(result[4]).toBe('RUNTER ZÄHLEN. #FF2D2D');
    expect(result[5]).toBe('HALLO ZUSAMMEN. #FF2D2D');
    expect(result[3]).toBe('DU MUSST #FFFFFF');
  });

  it('beschränkt ein Stichwort auf die genannten Ausschnitte, und das erste passende gewinnt', () => {
    const result = colored({
      keywords: [
        {words: ['das'], color: '#9CFF00', clips: ['c02']},
        {words: ['das', 'war'], color: '#FF2D2D'},
      ],
    });
    expect(result[1]).toBe('IHR DAS #FF2D2D');
    expect(result[6]).toBe("DAS WAR'S. #9CFF00");
  });

  it('nimmt für einzelne Ausschnitte eine eigene Farbfolge', () => {
    const result = colored({colors: ['#FFE600', '#00E5FF'], clipColors: [{clip: 'c02', colors: ['#FFFFFF']}]});
    expect(result.slice(0, 2)).toEqual(['WIE MACHT #FFE600', 'IHR DAS #00E5FF']);
    expect(result.slice(5)).toEqual(['HALLO ZUSAMMEN. #FFFFFF', "DAS WAR'S. #FFFFFF"]);
  });
});
