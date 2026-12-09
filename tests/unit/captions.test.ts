import {describe, expect, it} from 'vitest';
import {
  activeWordIndex,
  buildCaptionPages,
  pageAtFrame,
  pageFrames,
  type CaptionOptions,
  type CaptionPage,
} from '../../src/shared/captions';
import type {Sentence, Word} from '../../src/shared/transcript';

const options: CaptionOptions = {maxCharsPerLine: 18, maxLines: 2, maxPauseSec: 0.6, lingerSec: 0.25, uppercase: false};

/** Baut Wörter und Sätze aus Text. Jedes Wort dauert 0,3 s, "|" beginnt einen neuen Satz, "(1.5)" ist eine Pause. */
function speech(text: string): {words: Word[]; sentences: Sentence[]} {
  const words: Word[] = [];
  const sentences: Sentence[] = [];
  let time = 0;
  for (const part of text.split('|')) {
    const firstWord = words.length;
    for (const token of part.trim().split(/\s+/)) {
      const pause = /^\((\d+(?:\.\d+)?)\)$/.exec(token);
      if (pause) {
        time += Number(pause[1]);
        continue;
      }
      words.push({index: words.length, start: round(time), end: round(time + 0.3), text: token, probability: 1});
      time += 0.3;
    }
    const own = words.slice(firstWord);
    sentences.push({
      id: sentences.length + 1,
      start: own[0].start,
      end: own[own.length - 1].end,
      text: own.map((word) => word.text).join(' '),
      firstWord,
      lastWord: words.length - 1,
    });
  }
  return {words, sentences};
}

const round = (value: number) => Math.round(value * 1000) / 1000;
const lineTexts = (page: CaptionPage) => page.lines.map((line) => line.map((word) => word.text).join(' '));
const pagesOf = (text: string, custom: Partial<CaptionOptions> = {}) => {
  const {words, sentences} = speech(text);
  return buildCaptionPages(words, sentences, {...options, ...custom});
};

describe('buildCaptionPages: Aufteilung', () => {
  it('liefert ohne Wörter keine Untertitel', () => {
    expect(buildCaptionPages([], [], options)).toEqual([]);
  });

  it('zeigt einen kurzen Satz als einen einzeiligen Untertitel', () => {
    const pages = pagesOf('Wie geht es dir?');
    expect(pages.map(lineTexts)).toEqual([['Wie geht es dir?']]);
  });

  it('beginnt mit jedem Satz einen neuen Untertitel, auch wenn noch Platz wäre', () => {
    const pages = pagesOf('Hallo. | Wie geht es?');
    expect(pages.map(lineTexts)).toEqual([['Hallo.'], ['Wie geht es?']]);
  });

  it('verteilt zwei Zeilen möglichst gleichmäßig', () => {
    const pages = pagesOf('Wie macht ihr das denn heute');
    expect(pages.map(lineTexts)).toEqual([['Wie macht ihr', 'das denn heute']]);
  });

  it('teilt einen langen Satz auf mehrere Untertitel und überschreitet weder Zeilenlänge noch Zeilenzahl', () => {
    const pages = pagesOf('Heute zeigen wir euch wie man eine Brücke baut die wirklich lange hält und nicht einstürzt');
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      expect(page.lines.length).toBeLessThanOrEqual(2);
      for (const text of lineTexts(page)) expect(text.length, text).toBeLessThanOrEqual(18);
    }
  });

  it('behält alle Wörter genau einmal und in der gesprochenen Reihenfolge', () => {
    const text = 'Heute zeigen wir euch wie man eine Brücke baut. | Das ist gar nicht so schwer wie viele denken (2) oder?';
    const spoken = speech(text).words.map((word) => word.text);
    const shown = pagesOf(text).flatMap((page) => page.lines.flat().map((word) => word.text));
    expect(shown).toEqual(spoken);
  });

  it('beginnt nach einer langen Sprechpause einen neuen Untertitel', () => {
    const pages = pagesOf('Ja genau (1.5) so ist das');
    expect(pages.map(lineTexts)).toEqual([['Ja genau'], ['so ist das']]);
  });

  it('lässt kein einzelnes Restwort allein stehen', () => {
    // Ohne Ausgleich: "Ja nochmal ein / bisschen mehr so ein" und danach allein "bisschen."
    const pages = pagesOf('Ja nochmal ein bisschen mehr so ein bisschen.');
    const last = pages[pages.length - 1];
    expect(last.lines.flat().length).toBeGreaterThan(1);
  });

  it('zieht für den Ausgleich keine Wörter über eine Sprechpause hinweg', () => {
    const pages = pagesOf('Das war wirklich sehr sehr gut gemacht (1.5) oder?');
    expect(lineTexts(pages[pages.length - 1])).toEqual(['oder?']);
  });

  it('verkleinert einen Untertitel, wenn ein einzelnes Wort länger als eine Zeile ist', () => {
    const pages = pagesOf('Das Bundesverfassungsgerichtsurteil kommt');
    const long = pages.find((page) => lineTexts(page).some((text) => text.includes('Bundesverfassungsgerichtsurteil')))!;
    const longest = Math.max(...lineTexts(long).map((text) => text.length));
    expect(long.scale).toBeCloseTo(18 / longest, 5);
    expect(long.scale).toBeLessThan(1);
  });

  it('lässt normale Untertitel in voller Größe', () => {
    for (const page of pagesOf('Wie macht ihr das denn heute')) expect(page.scale).toBe(1);
  });

  it('schreibt auf Wunsch alles groß und rechnet die Zeilenlänge mit dem großgeschriebenen Text', () => {
    const pages = pagesOf('Das ist große Klasse', {uppercase: true});
    expect(pages.flatMap(lineTexts).join(' ')).toBe('DAS IST GROSSE KLASSE');
  });
});

describe('buildCaptionPages: Zeiten', () => {
  it('blendet einen Untertitel mit seinem ersten Wort ein', () => {
    const pages = pagesOf('(2) Hallo zusammen');
    expect(pages[0].startSec).toBe(2);
  });

  it('lässt einen Untertitel nach dem letzten Wort kurz stehen', () => {
    const pages = pagesOf('Hallo zusammen');
    expect(pages[0].endSec).toBeCloseTo(0.6 + 0.25, 5);
  });

  it('blendet einen Untertitel spätestens aus, wenn der nächste beginnt', () => {
    const pages = pagesOf('Hallo. | Wie geht es?');
    expect(pages[0].endSec).toBe(pages[1].startSec);
  });

  it('erzeugt nie überlappende oder leere Untertitel', () => {
    const pages = pagesOf('Eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf. | Und (1) weiter geht es mit dem nächsten Satz.');
    for (let index = 0; index < pages.length; index++) {
      expect(pages[index].endSec).toBeGreaterThan(pages[index].startSec);
      if (index > 0) expect(pages[index].startSec).toBeGreaterThanOrEqual(pages[index - 1].endSec);
    }
  });

  it('nummeriert die Untertitel fortlaufend', () => {
    const pages = pagesOf('Hallo. | Wie geht es? | Gut.');
    expect(pages.map((page) => page.index)).toEqual([0, 1, 2]);
  });
});

describe('activeWordIndex', () => {
  const [page] = pagesOf('Wie (0.4) geht es');
  // Wortanfänge: Wie 0,0 · geht 0,7 · es 1,0

  it('hebt ab dem Wortanfang das gesprochene Wort hervor', () => {
    expect(activeWordIndex(page, 0)).toBe(0);
    expect(activeWordIndex(page, 0.7)).toBe(1);
    expect(activeWordIndex(page, 1.05)).toBe(2);
  });

  it('bleibt in einer kurzen Lücke beim zuletzt gesprochenen Wort', () => {
    expect(activeWordIndex(page, 0.5)).toBe(0);
  });

  it('bleibt nach dem letzten Wort beim letzten Wort', () => {
    expect(activeWordIndex(page, 1.5)).toBe(2);
  });

  it('hebt vor dem ersten Wort nichts hervor', () => {
    expect(activeWordIndex(pagesOf('(2) Hallo')[0], 1.9)).toBe(-1);
  });
});

describe('pageFrames', () => {
  it('rechnet Sekunden in Bilder um', () => {
    const [page] = pagesOf('(2) Hallo zusammen');
    expect(pageFrames(page, 30)).toEqual({from: 60, durationInFrames: Math.round(2.85 * 30) - 60});
  });

  it('zeigt jeden Untertitel mindestens ein Bild lang', () => {
    const page: CaptionPage = {index: 0, startSec: 1, endSec: 1.001, lines: [], scale: 1};
    expect(pageFrames(page, 30).durationInFrames).toBe(1);
  });

  it('lässt aufeinanderfolgende Untertitel auch nach dem Runden nicht überlappen', () => {
    const pages = pagesOf('Eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn.');
    for (let index = 1; index < pages.length; index++) {
      const previous = pageFrames(pages[index - 1], 30);
      expect(pageFrames(pages[index], 30).from).toBeGreaterThanOrEqual(previous.from + previous.durationInFrames);
    }
  });
});

describe('pageAtFrame', () => {
  // Seite 0: Bilder 60 bis 85 ("Hallo zusammen" ab 2,0 s), danach Pause, Seite 1 ab 5,6 s = Bild 168.
  const pages = pagesOf('(2) Hallo zusammen. | (3) Weiter geht es.');

  it('findet den Untertitel zu einem Bild und zählt die Bilder seit seinem Beginn', () => {
    expect(pageAtFrame(pages, 60, 30)).toEqual({page: pages[0], localFrame: 0});
    expect(pageAtFrame(pages, 70, 30)).toEqual({page: pages[0], localFrame: 10});
    expect(pageAtFrame(pages, 168, 30)).toEqual({page: pages[1], localFrame: 0});
  });

  it('zeigt vor dem ersten, zwischen zwei und nach dem letzten Untertitel nichts', () => {
    expect(pageAtFrame(pages, 59, 30)).toBeNull();
    expect(pageAtFrame(pages, 120, 30)).toBeNull();
    expect(pageAtFrame(pages, 5000, 30)).toBeNull();
  });

  it('zeigt bei einer Überschneidung durch Rundung den späteren Untertitel', () => {
    const overlapping: CaptionPage[] = [
      {index: 0, startSec: 1, endSec: 1.001, lines: [], scale: 1},
      {index: 1, startSec: 1.001, endSec: 2, lines: [], scale: 1},
    ];
    expect(pageAtFrame(overlapping, 30, 30)?.page.index).toBe(1);
  });

  it('kommt mit einer leeren Liste zurecht', () => {
    expect(pageAtFrame([], 10, 30)).toBeNull();
  });
});
