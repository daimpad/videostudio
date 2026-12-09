import {describe, expect, it} from 'vitest';
import {approvalContent, approvalState, approveMontage, createMontage, montageSchema, type Montage} from '../../src/shared/montage';
import {checkMontage, type MontageMaterialInfo, type MontageSourceInfo} from '../../src/shared/montageCheck';
import {formatMontage} from '../../src/shared/montageReview';
import {sampleTranscript} from '../sampleTranscript';

// Die Schnittliste als lesbarer Text: Was steht wo, was wird gesprochen, was ist zu beanstanden?

const FPS = 30;
const a = sampleTranscript();
const sources = new Map<string, MontageSourceInfo>([
  ['a', {exists: true, sourceFrames: 210, transcript: {words: a.words, sentences: a.sentences}}],
  ['stumm', {exists: true, sourceFrames: 90, transcript: null}],
]);

const list = (clips: unknown[], rest: Record<string, unknown> = {}): Montage =>
  montageSchema.parse({...createMontage({id: 'probe', name: 'Probe Brücke', now: '2026-12-08T12:00:00.000Z'}), clips, ...rest});

const text = (montage: Montage) => {
  const current = {fingerprint: approvalContent(montage), basis: [], material: []};
  return formatMontage(montage, checkMontage(montage, sources, FPS), approvalState(montage, current), FPS);
};

describe('formatMontage', () => {
  it('zeigt jeden Ausschnitt mit Clip, Zeiten, Stelle im Video, Notiz und Wortlaut', () => {
    const out = text(
      list([
        {id: 'c01', project: 'a', startSec: 4.2, endSec: 6.2, note: 'Der Schlusssatz zuerst'},
        {id: 'c02', project: 'stumm', startSec: 0, endSec: 1.5, note: ''},
        {id: 'c03', project: 'a', startSec: 1.2, endSec: 3.6, note: ''},
      ]),
    );
    expect(out).toContain('Schnittliste "Probe Brücke" (probe)');
    expect(out).toContain('nicht freigegeben');
    expect(out).toContain('3 Ausschnitte aus 2 Clips');
    expect(out).toContain('5,9 s');
    const lines = out.split('\n');
    const row = (id: string) => lines.find((line) => line.includes(` ${id} `))!;
    expect(row('c01')).toMatch(/1\s+c01\s+a\s+4,20 s\s+6,20 s\s+2,0 s\s+0,00 s/);
    expect(row('c02')).toMatch(/2\s+c02\s+stumm\s+0,00 s\s+1,50 s\s+1,5 s\s+2,00 s/);
    expect(row('c03')).toMatch(/3\s+c03\s+a\s+1,20 s\s+3,60 s\s+2,4 s\s+3,50 s/);
    expect(out).toContain('Notiz: Der Schlusssatz zuerst');
    expect(out).toContain('Gesprochen: „Du musst runter zählen.“');
    expect(out).toContain('Gesprochen: nicht transkribiert');
    expect(out).toContain('Gesprochen: „Wie macht ihr das den?“');
  });

  it('stellt Fehler und Hinweise zu ihrem Ausschnitt und zählt sie oben', () => {
    const out = text(list([{id: 'c01', project: 'a', startSec: 2, endSec: 3.6, note: ''}]));
    expect(out).toContain('1 Fehler, 1 Hinweis');
    expect(out).toMatch(/FEHLER: Der Anfang bei 2,00 s liegt mitten im Wort „macht“/);
    expect(out).toMatch(/Hinweis: Beginnt mitten im Satz/);
  });

  it('nennt die Einblendungen mit ihrem Ausschnitt', () => {
    const out = text(
      list([{id: 'c01', project: 'a', startSec: 1.2, endSec: 3.6, note: ''}], {
        lowerThirds: [{id: 'name', clip: 'c01', offsetSec: 0.5, durationSec: 1.5, title: 'Erika Beispiel', subtitle: 'Anwohner'}],
        textOverlays: [{id: 'frage', clip: 'c01', offsetSec: 0, durationSec: 1, text: 'Wozu?'}],
      }),
    );
    expect(out).toContain('Bauchbinde "name" an c01');
    expect(out).toContain('Erika Beispiel · Anwohner');
    expect(out).toContain('Texteinblendung "frage" an c01');
    expect(out).toContain('„Wozu?“');
  });

  it('nennt Musik und Geräusche mit Datei, Stelle im Video, Lautstärke und Blenden', () => {
    const material = new Map<string, MontageMaterialInfo>([['musik.mp3', {exists: true, durationSec: 8}]]);
    const montage = list(
      [
        {id: 'c01', project: 'a', startSec: 1.2, endSec: 3.6, note: '', gainDb: -9},
        {id: 'c02', project: 'a', startSec: 4.2, endSec: 6.2, note: ''},
      ],
      {
        audio: [
          {id: 'm1', clip: 'c02', offsetSec: 0.5, file: 'musik.mp3', fromSec: 1, gainDb: 3, fadeInSec: 0.2, fadeOutSec: 0.5, note: 'Musik zum Schluss'},
          {id: 'h1', clip: 'c01', offsetSec: 0, file: 'fehlt.wav'},
        ],
      },
    );
    const out = formatMontage(montage, checkMontage(montage, sources, FPS, material), approvalState(montage, {fingerprint: '', basis: [], material: []}), FPS);

    expect(out).toContain('Originalton: -9,0 dB');
    expect(out.split('\n').filter((line) => line.includes('Originalton'))).toHaveLength(1);
    expect(out).toContain('\nTon\n');
    expect(out).toContain('Tonspur "m1" an c02, 0,50 s nach dessen Beginn (im Video ab 2,90 s), 1,5 s lang: musik.mp3 ab 1,00 s, +3,0 dB, einblenden 0,2 s, ausblenden 0,5 s');
    expect(out).toContain('Notiz: Musik zum Schluss');
    expect(out).toContain('Tonspur "h1" an c01, 0,00 s nach dessen Beginn: fehlt.wav, 0,0 dB');
    expect(out).toMatch(/Tonspur "h1"[^\n]*\n\s+FEHLER: Die Tondatei "fehlt\.wav"/);
    expect(out).toContain('1 Fehler');
    // Befunde zum Ton stehen bei ihrer Spur und nicht noch einmal am Ende.
    expect(out).not.toContain('Weitere Befunde');
  });

  it('zeigt Zeitlupe und Standbild in der Liste der Ausschnitte', () => {
    const out = text(
      list([
        {id: 'c01', project: 'a', startSec: 4.2, endSec: 6.2, note: '', speed: 0.5},
        {id: 's1', project: 'a', freezeAtSec: 2, durationSec: 1.5, note: 'Grabstein'},
      ]),
    );
    const lines = out.split('\n');
    const row = (id: string) => lines.find((line) => line.includes(` ${id} `))!;
    // 2 s Material werden in halbem Tempo 4 s, danach steht das Bild von 2,00 s für 1,5 s.
    expect(row('c01')).toMatch(/1\s+c01\s+a\s+4,20 s\s+6,20 s\s+4,0 s\s+0,00 s/);
    expect(out).toContain('Zeitlupe: Tempo 0,50 (2,0 s Material werden 4,0 s)');
    expect(row('s1')).toMatch(/2\s+s1\s+a\s+2,00 s\s+Standbild\s+1,5 s\s+4,00 s/);
    expect(out).toContain('5,5 s');
    // Ein Standbild hat keinen Ton: Dort wird nichts gesprochen.
    expect(lines.filter((line) => line.includes('Gesprochen:'))).toHaveLength(1);
  });

  it('nennt Effekte und Bilder mit Ausschnitt, Stelle im Video und ihren Werten', () => {
    const material = new Map<string, MontageMaterialInfo>([['stein.png', {exists: true, durationSec: null, picture: {width: 400, height: 300}}]]);
    const montage = list(
      [
        {id: 'c01', project: 'a', startSec: 1.2, endSec: 3.6, note: ''},
        {id: 'c02', project: 'a', startSec: 4.2, endSec: 6.2, note: ''},
      ],
      {
        effects: [
          {id: 'z1', kind: 'zoomfahrt', clip: 'c01', toScale: 1.16, originY: 0.55},
          {id: 'z2', kind: 'zoom-schlag', clip: 'c02', offsetSec: 0.5},
          {id: 'f1', kind: 'blitz', clip: 'c02'},
          {id: 'v1', kind: 'farbversatz', clip: 'c02', shiftPx: 16},
          {id: 'sw', kind: 'schwarzweiss', clip: 'c02', durationSec: 1},
          {id: 'k1', kind: 'farbkraft', clip: 'c01', saturation: 1.25, contrast: 1.1},
          {id: 'g1', kind: 'vignette', clip: 'c01'},
          {id: 'spaet', kind: 'blitz', clip: 'c01', offsetSec: 9},
        ],
        images: [
          {id: 'b1', clip: 'c02', offsetSec: 0.5, file: 'stein.png', width: 520, centerX: 700, centerY: 958.5, motion: 'fallen', withZoom: true, note: 'Grabstein'},
          {id: 'b2', clip: 'c01', file: 'fehlt.png', width: 300},
        ],
      },
    );
    const out = formatMontage(montage, checkMontage(montage, sources, FPS, material), approvalState(montage, {fingerprint: '', basis: [], material: []}), FPS);

    expect(out).toContain('\nEffekte\n');
    expect(out).toContain('Zoomfahrt "z1" an c01, ab dessen Beginn (im Video ab 0,00 s), 2,4 s lang: von 1,00 auf 1,16, um die Stelle 50 % / 55 %');
    expect(out).toContain('Zoom-Schlag "z2" an c02, 0,50 s nach dessen Beginn (im Video ab 2,90 s), 0,40 s lang: Stärke 0,14');
    expect(out).toContain('Blitz "f1" an c02, ab dessen Beginn (im Video ab 2,40 s), 0,07 s lang: Deckkraft 0,85');
    // 0,16 s sind 4,8 Bilder: Gespielt werden fünf, und die Schnittliste nennt, was gespielt wird.
    expect(out).toContain('Farbversatz "v1" an c02, ab dessen Beginn (im Video ab 2,40 s), 0,17 s lang: 16 px');
    expect(out).toContain('Schwarzweiß "sw" an c02, ab dessen Beginn (im Video ab 2,40 s), 1,0 s lang');
    expect(out).toContain('Farbkraft "k1" an c01, ab dessen Beginn (im Video ab 0,00 s), 2,4 s lang: Sättigung 1,25, Kontrast 1,10');
    expect(out).toContain('Vignette "g1" an c01, ab dessen Beginn (im Video ab 0,00 s), 2,4 s lang: Stärke 0,50');
    expect(out).toMatch(/Blitz "spaet" an c01, 9,00 s nach dessen Beginn: Deckkraft 0,85\n\s+FEHLER: Der Effekt "spaet"/);

    expect(out).toContain('\nBilder\n');
    expect(out).toContain('Bild "b1" an c02, 0,50 s nach dessen Beginn (im Video ab 2,90 s), 1,5 s lang: stein.png, 520 × 390 px, Mitte bei 700 / 958,5, fällt von oben herein, macht den Zoom mit');
    expect(out).toContain('Notiz: Grabstein');
    expect(out).toMatch(/Bild "b2" an c01, ab dessen Beginn: fehlt\.png, 300 px breit\n\s+FEHLER: Die Bilddatei "fehlt\.png"/);
    expect(out).toContain('2 Fehler');
    // Befunde zu Effekten und Bildern stehen bei ihrem Eintrag und nicht noch einmal am Ende.
    expect(out).not.toContain('Weitere Befunde');
  });

  it('nennt den Schlagzeilen-Stil der Untertitel', () => {
    const out = text(
      list([{id: 'c01', project: 'a', startSec: 1.2, endSec: 3.6, note: ''}], {
        captions: {style: 'schlagzeile', maxWords: 3, maxChars: 16, colors: ['#FFE600', '#FFFFFF'], keywords: [{words: ['Stau', 'Lärm'], color: '#FF2D2D'}]},
      }),
    );
    expect(out).toContain('Untertitel:   Schlagzeilen, höchstens 3 Wörter und 16 Zeichen je Block, Farben #FFE600, #FFFFFF, 1 Stichwort-Regel');
    expect(text(list([{id: 'c01', project: 'a', startSec: 1.2, endSec: 3.6, note: ''}]))).not.toContain('Untertitel:');
  });

  it('zeigt die Freigabe und sagt, wenn sie nicht mehr gilt', () => {
    const montage = list([{id: 'c01', project: 'a', startSec: 1.2, endSec: 3.6, note: ''}]);
    const current = {fingerprint: approvalContent(montage), basis: [], material: []};
    const approved = approveMontage(montage, current, '2026-12-08T13:00:00.000Z');
    const check = checkMontage(approved, sources, FPS);
    expect(formatMontage(approved, check, approvalState(approved, current), FPS)).toMatch(/Freigabe:\s+freigegeben am /);

    const edited: Montage = {...approved, clips: [{...approved.clips[0], endSec: 3.4}]};
    const state = approvalState(edited, {fingerprint: approvalContent(edited), basis: [], material: []});
    const out = formatMontage(edited, checkMontage(edited, sources, FPS), state, FPS);
    expect(out).toMatch(/Freigabe:\s+nicht freigegeben/);
    expect(out).toContain('nach der Freigabe');
  });

  it('kommt mit einer leeren Schnittliste zurecht', () => {
    const out = text(list([]));
    expect(out).toContain('Die Schnittliste enthält noch keinen Ausschnitt.');
  });
});
