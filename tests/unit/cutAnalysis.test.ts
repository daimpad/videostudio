import {describe, expect, it} from 'vitest';
import {ANALYSIS_JSON_SCHEMA, analysisToPlan, buildAnalysisPrompt, parseAnalysisResponse} from '../../src/shared/cutAnalysis';
import type {Transcript} from '../../src/shared/transcript';

const settings = {silenceThresholdDb: -30, silenceMinSec: 0.3, keepPauseSec: 0.4, minCutSec: 0.4};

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
    {index: 0, start: 1.234, end: 2, text: 'Hallo.', probability: 1},
    {index: 1, start: 4, end: 5, text: 'Moment.', probability: 1},
    {index: 2, start: 7, end: 8, text: 'Nochmal.', probability: 1},
    {index: 3, start: 10, end: 11, text: 'Kernaussage.', probability: 1},
    {index: 4, start: 13, end: 14, text: 'Tschüss.', probability: 1},
  ],
  sentences: [
    {id: 1, start: 1.234, end: 2, text: 'Hallo.', firstWord: 0, lastWord: 0},
    {id: 2, start: 4, end: 5, text: 'Moment.', firstWord: 1, lastWord: 1},
    {id: 3, start: 7, end: 8, text: 'Nochmal.', firstWord: 2, lastWord: 2},
    {id: 4, start: 10, end: 11, text: 'Kernaussage.', firstWord: 3, lastWord: 3},
    {id: 5, start: 13, end: 14, text: 'Tschüss.', firstWord: 4, lastWord: 4},
  ],
  segments: [],
};

const answer = {
  unnoetig: [{saetze: [2, 3], grund: 'Regieanweisung'}],
  staerkste: [{satz: 4, grund: 'Bringt es auf den Punkt.'}],
  dramaturgie: 'Einstieg, Kern, Abschied.',
  einblendungen: [{satz: 4, text: 'Die Kernaussage', grund: 'Verstärkt den Kern.'}],
};

/** So antwortet Claude Code mit --output-format json. */
const envelope = (fields: Record<string, unknown>) => JSON.stringify({type: 'result', subtype: 'success', is_error: false, ...fields});

describe('buildAnalysisPrompt', () => {
  it('nennt jeden Satz mit seiner Nummer', () => {
    const prompt = buildAnalysisPrompt(transcript.sentences);
    expect(prompt).toContain('1: Hallo.');
    expect(prompt).toContain('5: Tschüss.');
  });

  it('gibt nur Text weiter, keine Zeiten', () => {
    expect(buildAnalysisPrompt(transcript.sentences)).not.toMatch(/1[.,]234/);
  });
});

describe('ANALYSIS_JSON_SCHEMA', () => {
  it('verlangt alle vier Teile der Antwort und lässt keine weiteren zu', () => {
    expect(ANALYSIS_JSON_SCHEMA.required).toEqual(['unnoetig', 'staerkste', 'dramaturgie', 'einblendungen']);
    expect(ANALYSIS_JSON_SCHEMA.additionalProperties).toBe(false);
  });
});

describe('parseAnalysisResponse', () => {
  it('liest die strukturierte Antwort', () => {
    const result = parseAnalysisResponse(envelope({result: '', structured_output: answer}), transcript.sentences);
    expect(result).toEqual({ok: true, response: answer});
  });

  it('liest die Antwort notfalls aus dem Antworttext, auch in einem Codeblock', () => {
    const text = '```json\n' + JSON.stringify(answer) + '\n```';
    expect(parseAnalysisResponse(envelope({result: text}), transcript.sentences)).toEqual({ok: true, response: answer});
  });

  it('meldet eine Fehlermeldung von Claude Code', () => {
    const result = parseAnalysisResponse(envelope({is_error: true, result: 'Not logged in'}), transcript.sentences);
    expect(result).toMatchObject({ok: false});
    expect(result.ok === false && result.error).toMatch(/Not logged in/);
  });

  it('meldet eine Ausgabe, die kein JSON ist', () => {
    expect(parseAnalysisResponse('Hier ist mein Vorschlag …', transcript.sentences).ok).toBe(false);
  });

  it('lehnt unbekannte Felder ab', () => {
    const result = parseAnalysisResponse(envelope({structured_output: {...answer, zeiten: [1, 2]}}), transcript.sentences);
    expect(result.ok).toBe(false);
  });

  it('lehnt Satznummern ab, die es nicht gibt, und nennt sie', () => {
    const invalid = {...answer, unnoetig: [{saetze: [2, 9], grund: 'x'}]};
    const result = parseAnalysisResponse(envelope({structured_output: invalid}), transcript.sentences);
    expect(result.ok === false && result.error).toMatch(/9/);
  });

  it('lehnt einen Vorschlag ab, der alle Sätze streicht', () => {
    const invalid = {...answer, unnoetig: [{saetze: [1, 2, 3, 4, 5], grund: 'alles weg'}]};
    const result = parseAnalysisResponse(envelope({structured_output: invalid}), transcript.sentences);
    expect(result.ok === false && result.error).toMatch(/alle Sätze/);
  });

  it('lehnt eine zu lange Texteinblendung ab', () => {
    const invalid = {...answer, einblendungen: [{satz: 4, text: 'x'.repeat(80), grund: 'zu lang'}]};
    expect(parseAnalysisResponse(envelope({structured_output: invalid}), transcript.sentences).ok).toBe(false);
  });
});

describe('analysisToPlan', () => {
  it('macht aus aufeinanderfolgenden Sätzen einen Schnitt und berechnet die Zeiten selbst', () => {
    const {drafts} = analysisToPlan(answer, transcript, [], settings);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({kind: 'unnoetig', source: 'claude', reason: 'Regieanweisung', text: 'Moment. Nochmal.', sentenceIds: [2, 3]});
    // Ohne gemessene Stille bleibt der Schnitt dicht an den entfernten Wörtern und zwischen den Nachbarsätzen.
    expect(drafts[0].startSec).toBeGreaterThan(2);
    expect(drafts[0].startSec).toBeLessThanOrEqual(4);
    expect(drafts[0].endSec).toBeGreaterThanOrEqual(8);
    expect(drafts[0].endSec).toBeLessThan(10);
  });

  it('nimmt angrenzende Stille mit, lässt aber die Restpause stehen', () => {
    const quiet = [{startSec: 2.1, endSec: 3.9}, {startSec: 8.1, endSec: 9.9}];
    const {drafts} = analysisToPlan(answer, transcript, quiet, settings);
    expect([drafts[0].startSec, drafts[0].endSec]).toEqual([2.2, 9.8]);
  });

  it('teilt nicht zusammenhängende Sätze in einzelne Schnitte', () => {
    const {drafts} = analysisToPlan({...answer, unnoetig: [{saetze: [5, 2], grund: 'Beiwerk'}]}, transcript, [], settings);
    expect(drafts.map((draft) => draft.sentenceIds)).toEqual([[2], [5]]);
  });

  it('übernimmt stärkste Aussagen und Dramaturgie', () => {
    const {analysis} = analysisToPlan(answer, transcript, [], settings);
    expect(analysis.highlights).toEqual([{sentenceId: 4, reason: 'Bringt es auf den Punkt.'}]);
    expect(analysis.dramaturgy).toBe('Einstieg, Kern, Abschied.');
  });

  it('legt Texteinblendungen an den Anfang ihres Satzes und zeigt sie mindestens zwei Sekunden', () => {
    const {analysis} = analysisToPlan(answer, transcript, [], settings);
    expect(analysis.overlays).toEqual([{sentenceId: 4, text: 'Die Kernaussage', startSec: 10, durationSec: 2, reason: 'Verstärkt den Kern.'}]);
  });
});
