import {describe, expect, it} from 'vitest';
import {readingText, readingWords} from '../../src/shared/readingForm';

const plain = (text: string) => readingText(text).replace(/\u00a0/g, '_');

describe('readingText', () => {
  it('schreibt Jahre als Ziffern, auch am Satzanfang und vor einem Satzzeichen', () => {
    expect(plain('Zweitausenddreiundzwanzig endete die Frist.')).toBe('2023 endete die Frist.');
    expect(plain('Seit neunzehnhunderteinundachtzig, dann zweitausendacht und „zweitausendsiebzehn“.')).toBe('Seit 1981, dann 2008 und „2017“.');
    expect(plain('von zweitausendsechzehn bis zweitausendzwanzig')).toBe('von 2016 bis 2020');
    expect(plain('im Jahr zweitausendeins und zweitausendeinunddreißig')).toBe('im Jahr 2001 und 2031');
  });

  it('schreibt den Tag vor einem Monat als Ziffer und hält beide zusammen', () => {
    expect(plain('Seit dem zweiten Februar zweitausendfünfundzwanzig gilt sie.')).toBe('Seit dem 2._Februar 2025 gilt sie.');
    expect(plain('Am siebzehnten Juni, am ersten März und der dritte Mai')).toBe('Am 17._Juni, am 1._März und der 3._Mai');
    expect(plain('am einunddreißigsten Dezember')).toBe('am 31._Dezember');
  });

  it('lässt Mengen und andere Zahlen als Wörter stehen', () => {
    const text = 'Im zweiten Schritt antworten zweitausend Menschen, rund dreißig Vereine und dreitausendneunundsechzig Orte auf Artikel vier.';
    expect(plain(text)).toBe(text);
    expect(plain('Das kostet zweitausendzwanzig Euro.')).toBe('Das kostet zweitausendzwanzig Euro.');
    expect(plain('der zweite, April')).toBe('der zweite, April');
  });
});

describe('readingWords', () => {
  it('behält die Zeiten, Tag und Monat reichen vom ersten bis zum zweiten Wort', () => {
    const words = ['zweiten', 'Februar', 'zweitausendfünfundzwanzig.'].map((text, index) => ({text, startSec: index, endSec: index + 0.5}));
    expect(readingWords(words)).toEqual([
      {text: '2.\u00a0Februar', startSec: 0, endSec: 1.5},
      {text: '2025.', startSec: 2, endSec: 2.5},
    ]);
  });
});
