import {describe, expect, it} from 'vitest';
import {decideProposals, type CutDraft} from '../../src/shared/cutplan';
import type {Transcript} from '../../src/shared/transcript';
import {buildPaperEdit, placeProposals, sentenceCutState, type PaperItem} from '../../src/ui/paperEdit';
import {sampleTranscript} from '../sampleTranscript';
import {NOW, pauseDraft, samplePlan, sentenceDraft, wordDraft} from '../uiFixtures';

const transcript = sampleTranscript();
const plan = samplePlan(transcript);

/** Kurzschrift für den Vergleich: Sätze als Wortfolge, gestrichene Wörter in eckigen Klammern mit der Nummer des Vorschlags. */
function sketch(items: PaperItem[]): string[] {
  return items.map((item) => {
    if (item.type === 'pause') return `<${item.proposal.id}>`;
    return item.tokens
      .map((token) => {
        if (token.type === 'pause') return `<${token.proposal.id}>`;
        return token.mark === null ? token.word.text : `[${token.word.text}|${token.mark.id}]`;
      })
      .join(' ');
  });
}

describe('buildPaperEdit', () => {
  it('gibt ohne Vorschläge das Transkript Satz für Satz wieder', () => {
    expect(sketch(buildPaperEdit(transcript, []))).toEqual(['Lächerlich.', 'Wie macht ihr das den?', 'Du musst runter zählen.']);
  });

  it('streicht Wörter, deren Mitte in einem Vorschlag liegt, und setzt Pausen zwischen die Sätze', () => {
    expect(sketch(buildPaperEdit(transcript, plan.proposals))).toEqual([
      'Lächerlich.',
      '<s01>',
      'Wie [macht|s02] ihr das den?',
      '[Du|s03] [musst|s03] [runter|s03] [zählen.|s03]',
    ]);
  });

  it('merkt sich zu jeder Streichung Art und Entscheidung', () => {
    const decided = decideProposals(plan, ['s02'], 'behalten', NOW);
    const sentence = buildPaperEdit(transcript, decided.proposals)[2];
    if (sentence.type !== 'satz') throw new Error('Satz erwartet');
    const token = sentence.tokens[1];
    if (token.type !== 'wort') throw new Error('Wort erwartet');
    expect(token.mark).toEqual({id: 's02', kind: 'fuellwort', decision: 'behalten'});
  });

  it('setzt eine Pause mitten im Satz zwischen die Wörter', () => {
    const spaced: Transcript = {
      ...transcript,
      words: [
        {index: 0, start: 0, end: 0.5, text: 'Also', probability: 1},
        {index: 1, start: 2, end: 2.5, text: 'gut.', probability: 1},
      ],
      sentences: [{id: 1, start: 0, end: 2.5, text: 'Also gut.', firstWord: 0, lastWord: 1}],
    };
    const inner: CutDraft = {...pauseDraft, startSec: 0.7, endSec: 1.8};
    expect(sketch(buildPaperEdit(spaced, samplePlan(spaced, [inner]).proposals))).toEqual(['Also <s01> gut.']);
  });

  it('setzt Pausen vor dem ersten und nach dem letzten Wort an den Rand', () => {
    const late = sampleTranscript({sentences: [['Hallo.']]});
    const shifted: Transcript = {...late, words: [{...late.words[0], start: 2, end: 2.4}], sentences: [{...late.sentences[0], start: 2, end: 2.4}]};
    const before: CutDraft = {...pauseDraft, startSec: 0.2, endSec: 1.6};
    const after: CutDraft = {...pauseDraft, startSec: 2.8, endSec: 3.4};
    expect(sketch(buildPaperEdit(shifted, samplePlan(shifted, [before, after]).proposals))).toEqual(['<s01>', 'Hallo.', '<s02>']);
  });

  it('zeigt bei überlappenden Vorschlägen den, der am stärksten wirkt', () => {
    const overlapping = samplePlan(transcript, [wordDraft, {...sentenceDraft, startSec: 1.3, endSec: 3.5, text: 'Wie macht ihr das den?', sentenceIds: [2]}]);
    // s01 ist der ganze Satz (beginnt früher), s02 das einzelne Wort.
    const decided = decideProposals(decideProposals(overlapping, ['s01'], 'behalten', NOW), ['s02'], 'entfernt', NOW);
    expect(sketch(buildPaperEdit(transcript, decided.proposals))[1]).toBe('[Wie|s01] [macht|s02] [ihr|s01] [das|s01] [den?|s01]');
  });
});

describe('sentenceCutState', () => {
  const items = buildPaperEdit(transcript, plan.proposals);
  const state = (position: number) => {
    const item = items[position];
    if (item.type !== 'satz') throw new Error('Satz erwartet');
    return sentenceCutState(item);
  };

  it('unterscheidet Sätze, die bleiben, teilweise wegfallen oder ganz wegfallen', () => {
    expect(state(0)).toBe('bleibt');
    expect(state(2)).toBe('teilweise');
    expect(state(3)).toBe('entfaellt');
  });

  it('zählt behaltene Vorschläge nicht als Streichung', () => {
    const kept = buildPaperEdit(transcript, decideProposals(plan, ['s03'], 'behalten', NOW).proposals)[3];
    if (kept.type !== 'satz') throw new Error('Satz erwartet');
    expect(sentenceCutState(kept)).toBe('bleibt');
  });
});

describe('placeProposals', () => {
  const ids = (proposals: {id: string}[][]) => proposals.map((list) => list.map((proposal) => proposal.id));

  it('stellt jeden Vorschlag an die Stelle, an der er im Text wirkt', () => {
    const placed = placeProposals(buildPaperEdit(transcript, plan.proposals), plan.proposals);
    // Satz 1, die Pause s01, Satz 2 mit dem Füllwort, Satz 3 ganz.
    expect(ids(placed.byItem)).toEqual([[], ['s01'], ['s02'], ['s03']]);
    expect(placed.rest).toEqual([]);
  });

  it('nennt einen Vorschlag über mehrere Sätze nur beim ersten', () => {
    const wide = samplePlan(transcript, [{...sentenceDraft, startSec: 1.3, endSec: 6, text: 'Wie macht ihr das den? Du musst runter zählen.', sentenceIds: [2, 3]}]);
    expect(ids(placeProposals(buildPaperEdit(transcript, wide.proposals), wide.proposals).byItem)).toEqual([[], ['s01'], []]);
  });

  it('nennt eine Pause mitten im Satz bei diesem Satz', () => {
    const spaced: Transcript = {
      ...transcript,
      words: [
        {index: 0, start: 0, end: 0.5, text: 'Also', probability: 1},
        {index: 1, start: 2, end: 2.5, text: 'gut.', probability: 1},
      ],
      sentences: [{id: 1, start: 0, end: 2.5, text: 'Also gut.', firstWord: 0, lastWord: 1}],
    };
    const inner = samplePlan(spaced, [{...pauseDraft, startSec: 0.7, endSec: 1.8}]);
    expect(ids(placeProposals(buildPaperEdit(spaced, inner.proposals), inner.proposals).byItem)).toEqual([['s01']]);
  });

  it('verliert keinen Vorschlag, den ein stärkerer im Text verdeckt', () => {
    const doubled = samplePlan(transcript, [wordDraft, {...wordDraft, source: 'claude'}]);
    const decided = decideProposals(doubled, ['s01'], 'entfernt', NOW);
    const placed = placeProposals(buildPaperEdit(transcript, decided.proposals), decided.proposals);
    expect(ids(placed.byItem)).toEqual([[], ['s01'], []]);
    expect(placed.rest.map((proposal) => proposal.id)).toEqual(['s02']);
  });
});
