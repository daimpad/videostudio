import {describe, expect, it} from 'vitest';
import {applyAnalysis, approvePlan, createCutPlan, decideProposals, recordAnalysisFailure, type CutDraft} from '../../src/shared/cutplan';
import {formatCutPlan, summarizeCutPlan} from '../../src/shared/cutReview';
import type {Transcript} from '../../src/shared/transcript';

const NOW = '2026-12-07T10:00:00.000Z';
const FPS = 30;
const SOURCE_FRAMES = 600;

const transcript: Transcript = {
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 20,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-07T09:00:00.000Z',
  timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
  words: [
    {index: 0, start: 1, end: 2, text: 'Hallo.', probability: 1},
    {index: 1, start: 8, end: 9, text: 'Moment.', probability: 1},
    {index: 2, start: 12, end: 13, text: 'Kernaussage.', probability: 1},
  ],
  sentences: [
    {id: 1, start: 1, end: 2, text: 'Hallo.', firstWord: 0, lastWord: 0},
    {id: 2, start: 8, end: 9, text: 'Moment.', firstWord: 1, lastWord: 1},
    {id: 3, start: 12, end: 13, text: 'Kernaussage.', firstWord: 2, lastWord: 2},
  ],
  segments: [],
};

const settings = {silenceThresholdDb: -30, silenceMinSec: 0.3, keepPauseSec: 0.4, minCutSec: 0.4};
const pause: CutDraft = {kind: 'pause', source: 'regel', startSec: 3, endSec: 7, reason: 'Stille Sprechpause nach „Hallo.“', text: '', sentenceIds: []};
const sentence: CutDraft = {kind: 'unnoetig', source: 'claude', startSec: 7.8, endSec: 9.8, reason: 'Regieanweisung', text: 'Moment.', sentenceIds: [2]};
const tail: CutDraft = {kind: 'pause', source: 'regel', startSec: 14, endSec: 20, reason: 'Stille nach dem letzten Wort', text: '', sentenceIds: []};

const plan = createCutPlan({project: 'test', transcript, settings, drafts: [pause, sentence, tail], now: NOW});
const format = (candidate = plan) => formatCutPlan(candidate, transcript, SOURCE_FRAMES, FPS);

describe('summarizeCutPlan', () => {
  it('zählt die Entscheidungen und rechnet die Länge für beide Fälle aus', () => {
    const decided = decideProposals(decideProposals(plan, ['s01'], 'entfernt', NOW), ['s03'], 'behalten', NOW);
    expect(summarizeCutPlan(decided, SOURCE_FRAMES, FPS)).toEqual({
      total: 3,
      open: 1,
      remove: 1,
      keep: 1,
      sourceSec: 20,
      // Nur s01 (4 s) entfernt.
      markedSec: 16,
      // s01 und der noch offene s02 (2 s) entfernt.
      previewSec: 14,
    });
  });

  it('zählt überlappende Vorschläge nicht doppelt', () => {
    const overlapping = createCutPlan({project: 'test', transcript, settings, drafts: [pause, {...pause, startSec: 5, endSec: 7.5}], now: NOW});
    expect(summarizeCutPlan(overlapping, SOURCE_FRAMES, FPS).previewSec).toBe(15.5);
  });

  it('rechnet mit null Sekunden, wenn die Vorschläge zusammen das ganze Video entfernen würden', () => {
    const everything = createCutPlan({project: 'test', transcript, settings, drafts: [{...pause, startSec: 0, endSec: 20}], now: NOW});
    expect(summarizeCutPlan(everything, SOURCE_FRAMES, FPS)).toMatchObject({markedSec: 20, previewSec: 0});
  });
});

describe('formatCutPlan', () => {
  it('nennt Projekt, Freigabestand und jeden Vorschlag mit Art, Herkunft, Entscheidung und Grund', () => {
    const text = format();
    expect(text).toContain('Schnittplan "test"');
    expect(text).toMatch(/nicht freigegeben/);
    for (const expected of ['s01', 's02', 's03', 'Pause', 'Unnötige Passage', 'Regel', 'Claude', 'vorgeschlagen', 'Regieanweisung']) {
      expect(text).toContain(expected);
    }
  });

  it('schreibt Zeiten mit Komma', () => {
    expect(format()).toContain('7,80 s');
  });

  it('zeigt die Länge vor und nach den Schnitten', () => {
    const text = format();
    expect(text).toContain('20,0 s');
    expect(text).toContain('8,0 s');
  });

  it('markiert im Transkript, welche Sätze wegfallen, und lässt behaltene unmarkiert', () => {
    const lines = format().split('\n');
    expect(lines.find((line) => line.includes('Moment.') && line.includes('✂'))).toBeDefined();
    expect(lines.find((line) => line.includes('Kernaussage.') && line.includes('✂'))).toBeUndefined();

    const kept = format(decideProposals(plan, ['s02'], 'behalten', NOW)).split('\n');
    const transcriptPart = kept.slice(kept.findIndex((line) => line.startsWith('Transkript')));
    expect(transcriptPart.find((line) => line.includes('Moment.') && line.includes('✂'))).toBeUndefined();
  });

  it('zeigt Pausen im Transkript an ihrer Stelle zwischen den Sätzen', () => {
    const lines = format().split('\n');
    const start = lines.findIndex((line) => line.startsWith('Transkript'));
    const hello = lines.findIndex((line, index) => index > start && line.includes('Hallo.'));
    const pauseLine = lines.findIndex((line, index) => index > start && line.includes('s01'));
    const moment = lines.findIndex((line, index) => index > start && line.includes('Moment.'));
    expect(hello).toBeLessThan(pauseLine);
    expect(pauseLine).toBeLessThan(moment);
  });

  it('zeigt die Freigabe mit Zeitpunkt', () => {
    const approved = approvePlan(decideProposals(plan, 'alle', 'entfernt', NOW), NOW);
    expect(format(approved)).toMatch(/freigegeben am 07\.12\.2026/);
  });

  it('zeigt Dramaturgie, stärkste Aussagen und Ideen für Texteinblendungen der Claude-Analyse', () => {
    const analyzed = applyAnalysis(
      plan,
      [sentence],
      {
        status: 'ok',
        at: NOW,
        message: null,
        dramaturgy: 'Einstieg, Kern, Abschied.',
        highlights: [{sentenceId: 3, reason: 'Bringt es auf den Punkt.'}],
        overlays: [{sentenceId: 3, text: 'Die Kernaussage', startSec: 12, durationSec: 2, reason: 'Verstärkt den Kern.'}],
      },
      NOW,
    );
    const text = format(analyzed);
    for (const expected of ['Einstieg, Kern, Abschied.', 'Bringt es auf den Punkt.', 'Die Kernaussage', 'Verstärkt den Kern.']) {
      expect(text).toContain(expected);
    }
  });

  it('sagt, wenn die Claude-Analyse nicht angefragt wurde oder scheiterte', () => {
    expect(format()).toMatch(/Claude-Analyse: nicht angefragt/);
    expect(format(recordAnalysisFailure(plan, 'Zeitlimit überschritten', NOW))).toMatch(/fehlgeschlagen.*Zeitlimit überschritten/s);
  });
});
