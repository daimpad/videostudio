import {describe, expect, it} from 'vitest';
import {analyzeTranscript, buildClaudeArgs} from '../../src/services/cutting/claudeAnalysis';
import type {Transcript} from '../../src/shared/transcript';
import {testConfig} from '../testConfig';

const transcript: Transcript = {
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 10,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-07T09:00:00.000Z',
  timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
  words: [
    {index: 0, start: 1, end: 2, text: 'Hallo.', probability: 1},
    {index: 1, start: 4, end: 5, text: 'Tschüss.', probability: 1},
  ],
  sentences: [
    {id: 1, start: 1, end: 2, text: 'Hallo.', firstWord: 0, lastWord: 0},
    {id: 2, start: 4, end: 5, text: 'Tschüss.', firstWord: 1, lastWord: 1},
  ],
  segments: [],
};

const valid = {unnoetig: [{saetze: [1], grund: 'Leerlauf'}], staerkste: [], dramaturgie: 'Kurz.', einblendungen: []};
const envelope = (output: unknown) => JSON.stringify({type: 'result', subtype: 'success', is_error: false, result: '', structured_output: output});

/** Antwortet der Reihe nach mit den vorgegebenen Ausgaben und merkt sich die Anfragen. */
function fakeClaude(...outputs: (string | Error)[]) {
  const prompts: string[] = [];
  const invoke = async (prompt: string) => {
    prompts.push(prompt);
    const output = outputs[prompts.length - 1];
    if (output instanceof Error) throw output;
    return output;
  };
  return {invoke, prompts};
}

describe('analyzeTranscript', () => {
  it('liefert die Antwort, wenn sie auf Anhieb passt', async () => {
    const claude = fakeClaude(envelope(valid));
    const result = await analyzeTranscript(transcript, claude.invoke);
    expect(result).toEqual({ok: true, response: valid, attempts: 1});
    expect(claude.prompts[0]).toContain('1: Hallo.');
  });

  it('versucht es genau einmal erneut und nennt dabei, was am ersten Versuch falsch war', async () => {
    const claude = fakeClaude(envelope({...valid, unnoetig: [{saetze: [7], grund: 'x'}]}), envelope(valid));
    const result = await analyzeTranscript(transcript, claude.invoke);
    expect(result).toEqual({ok: true, response: valid, attempts: 2});
    expect(claude.prompts).toHaveLength(2);
    expect(claude.prompts[1]).toMatch(/7/);
  });

  it('gibt nach zwei unbrauchbaren Antworten auf', async () => {
    const claude = fakeClaude('kein JSON', 'wieder kein JSON');
    const result = await analyzeTranscript(transcript, claude.invoke);
    expect(result.ok).toBe(false);
    expect(result.attempts).toBe(2);
    expect(claude.prompts).toHaveLength(2);
  });

  it('meldet einen gescheiterten Aufruf, ohne ihn zu wiederholen', async () => {
    const claude = fakeClaude(new Error('Programm nicht gefunden: claude'));
    const result = await analyzeTranscript(transcript, claude.invoke);
    expect(result).toMatchObject({ok: false, attempts: 1});
    expect(result.ok === false && result.message).toMatch(/Programm nicht gefunden/);
  });

  it('fragt bei einem Transkript ohne Sätze gar nicht erst an', async () => {
    const claude = fakeClaude(envelope(valid));
    const result = await analyzeTranscript({...transcript, words: [], sentences: []}, claude.invoke);
    expect(result.ok).toBe(false);
    expect(claude.prompts).toHaveLength(0);
  });
});

describe('buildClaudeArgs', () => {
  it('ruft Claude Code ohne Werkzeuge, ohne Projektwissen und mit festem Antwortformat auf', () => {
    const args = buildClaudeArgs(testConfig.cutting.claude);
    expect(args[0]).toBe('-p');
    expect(args[args.indexOf('--output-format') + 1]).toBe('json');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--no-session-persistence');
    expect(JSON.parse(args[args.indexOf('--json-schema') + 1])).toHaveProperty('required');
    expect(args).not.toContain('--model');
  });

  it('nennt das Modell nur, wenn eines eingestellt ist', () => {
    const args = buildClaudeArgs({...testConfig.cutting.claude, model: 'sonnet'});
    expect(args[args.indexOf('--model') + 1]).toBe('sonnet');
  });
});
