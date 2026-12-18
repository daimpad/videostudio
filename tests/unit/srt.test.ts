import {describe, expect, it} from 'vitest';
import {buildSrtCues, formatSrtTimestamp, formatVttTimestamp, toSrt, toWebVtt} from '../../src/shared/srt';
import type {Sentence, Word} from '../../src/shared/transcript';

// Dieselben Fälle wie tests/python/test_srt.py: Die Untertiteldatei eines geschnittenen Videos entsteht hier,
// die eines ungeschnittenen in Python. Beide müssen gleich aussehen.

/** Wörter in gleichmäßigem Abstand. Ein Satz endet an jedem Wort mit Satzzeichen am Schluss. */
function evenly(texts: string[], step = 0.4, length = 0.3): {words: Word[]; sentences: Sentence[]} {
  const words = texts.map((text, index) => ({index, start: index * step, end: index * step + length, text, probability: 1}));
  const sentences: Sentence[] = [];
  let first = 0;
  words.forEach((word, index) => {
    if (/[.!?]$/.test(word.text) || index === words.length - 1) {
      sentences.push({
        id: sentences.length + 1,
        start: words[first].start,
        end: word.end,
        text: words.slice(first, index + 1).map((entry) => entry.text).join(' '),
        firstWord: first,
        lastWord: index,
      });
      first = index + 1;
    }
  });
  return {words, sentences};
}

const LONG = (
  'Heute zeige ich euch Schritt für Schritt wie man mit ganz einfachen Mitteln ein ' +
  'wirklich überzeugendes Video für die sozialen Medien aufnimmt schneidet und veröffentlicht.'
).split(' ');

const cuesOf = (texts: string[], step?: number, length?: number) => {
  const {words, sentences} = evenly(texts, step, length);
  return buildSrtCues(words, sentences);
};

describe('formatSrtTimestamp', () => {
  it('schreibt Zeitmarken im SRT-Format', () => {
    expect(formatSrtTimestamp(0)).toBe('00:00:00,000');
    expect(formatSrtTimestamp(3661.5)).toBe('01:01:01,500');
  });

  it('rundet mit Übertrag', () => {
    expect(formatSrtTimestamp(59.9996)).toBe('00:01:00,000');
  });

  it('setzt negative Zeiten auf null', () => {
    expect(formatSrtTimestamp(-0.2)).toBe('00:00:00,000');
  });
});

describe('buildSrtCues', () => {
  it('beginnt mit jedem Satz einen neuen Untertitel', () => {
    const {words, sentences} = evenly(['Hallo', 'zusammen.', 'Wie', 'geht', 'es', 'dir?']);
    const cues = buildSrtCues(words, sentences);
    expect(cues.map((cue) => cue.lines)).toEqual([['Hallo zusammen.'], ['Wie geht es dir?']]);
    expect(cues[0].start).toBe(words[0].start);
    expect(cues[0].end).toBe(words[1].end);
  });

  it('hält Zeilenlänge und Zeilenzahl ein', () => {
    const cues = cuesOf(LONG);
    expect(cues.length).toBeGreaterThan(1);
    for (const cue of cues) {
      expect(cue.lines.length).toBeGreaterThanOrEqual(1);
      expect(cue.lines.length).toBeLessThanOrEqual(2);
      for (const line of cue.lines) expect(line.length).toBeLessThanOrEqual(42);
    }
  });

  it('nennt jedes Wort genau einmal und in der gesprochenen Reihenfolge', () => {
    expect(cuesOf(LONG).map((cue) => cue.lines.join(' ')).join(' ')).toBe(LONG.join(' '));
  });

  it('lässt Untertitel nicht überlappen', () => {
    // Die Wortenden ragen in das nächste Wort.
    const cues = cuesOf(LONG, 0.2, 0.3);
    cues.slice(1).forEach((following, position) => {
      expect(cues[position].end).toBeLessThanOrEqual(following.start);
      expect(cues[position].start).toBeLessThan(cues[position].end);
    });
  });

  it('gibt einem einzelnen Restwort keinen eigenen Untertitel', () => {
    const texts = 'Ja, nochmal ein bisschen mehr, so ein bisschen mit Gewalt nochmal so ein bisschen.'.split(' ');
    const cues = cuesOf(texts);
    expect(cues).toHaveLength(2);
    for (const cue of cues) {
      expect(cue.lines.join(' ').split(' ').length).toBeGreaterThanOrEqual(3);
      for (const line of cue.lines) expect(line.length).toBeLessThanOrEqual(42);
    }
    expect(cues.map((cue) => cue.lines.join(' ')).join(' ')).toBe(texts.join(' '));
  });

  it('bricht zwei Zeilen ausgewogen um', () => {
    const [cue] = cuesOf('Das hier ist ein Satz der genau zwei Zeilen braucht okay.'.split(' '));
    expect(cue.lines).toHaveLength(2);
    expect(Math.abs(cue.lines[0].length - cue.lines[1].length)).toBeLessThanOrEqual(12);
  });
});

describe('toSrt', () => {
  it('schreibt Nummer, Zeitzeile, Text und Leerzeile', () => {
    const cues = [
      {start: 0, end: 0.9, lines: ['Hallo zusammen.']},
      {start: 1, end: 2.5, lines: ['Wie geht', 'es dir?']},
    ];
    expect(toSrt(cues)).toBe('1\n00:00:00,000 --> 00:00:00,900\nHallo zusammen.\n\n2\n00:00:01,000 --> 00:00:02,500\nWie geht\nes dir?\n');
  });

  it('liefert ohne Untertitel eine leere Datei', () => {
    expect(toSrt([])).toBe('');
  });
});

describe('toWebVtt', () => {
  it('schreibt Kopf, Zeitzeile mit Punkt vor den Millisekunden, Text und Leerzeile', () => {
    const cues = [
      {start: 0, end: 0.9, lines: ['Hallo zusammen.']},
      {start: 1, end: 2.5, lines: ['Wie geht', 'es dir?']},
    ];
    expect(toWebVtt(cues)).toBe('WEBVTT\n\n00:00:00.000 --> 00:00:00.900\nHallo zusammen.\n\n00:00:01.000 --> 00:00:02.500\nWie geht\nes dir?\n');
  });

  it('maskiert die Zeichen, die WebVTT als Auszeichnung liest', () => {
    // Ein Pfeil im Text würde sonst als neue Zeitzeile gelesen, < als Anfang eines Tags.
    expect(toWebVtt([{start: 0, end: 1, lines: ['Daten & Regeln: a <b> c --> d']}])).toBe(
      'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nDaten &amp; Regeln: a &lt;b&gt; c --&gt; d\n',
    );
  });

  it('liefert ohne Untertitel nur den Kopf', () => {
    expect(toWebVtt([])).toBe('WEBVTT\n');
  });

  it('rundet die Zeitmarke wie SRT auf Millisekunden', () => {
    expect(formatVttTimestamp(3661.5)).toBe('01:01:01.500');
    expect(formatVttTimestamp(59.9996)).toBe('00:01:00.000');
    expect(formatVttTimestamp(-0.2)).toBe('00:00:00.000');
  });
});
