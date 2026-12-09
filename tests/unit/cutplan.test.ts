import {describe, expect, it} from 'vitest';
import {
  addProposals,
  applyAnalysis,
  approvePlan,
  createCutPlan,
  cutPlanSchema,
  decideProposals,
  isOutdated,
  replaceRuleProposals,
  resolveCuts,
  setProposalRange,
  type CutDraft,
  type CutPlan,
} from '../../src/shared/cutplan';
import type {Transcript} from '../../src/shared/transcript';

const NOW = '2026-12-07T10:00:00.000Z';
const LATER = '2026-12-07T11:00:00.000Z';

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
    {index: 0, start: 1, end: 1.5, text: 'Hallo.', probability: 1},
    {index: 1, start: 6, end: 6.5, text: 'Weiter.', probability: 1},
  ],
  sentences: [
    {id: 1, start: 1, end: 1.5, text: 'Hallo.', firstWord: 0, lastWord: 0},
    {id: 2, start: 6, end: 6.5, text: 'Weiter.', firstWord: 1, lastWord: 1},
  ],
  segments: [],
};

const settings = {silenceThresholdDb: -30, silenceMinSec: 0.3, keepPauseSec: 0.4, minCutSec: 0.4};

const pause: CutDraft = {kind: 'pause', source: 'regel', startSec: 1.7, endSec: 5.8, reason: 'Stille Sprechpause.', text: '', sentenceIds: []};
const sentence: CutDraft = {kind: 'unnoetig', source: 'claude', startSec: 5.8, endSec: 6.7, reason: 'Trägt nichts bei.', text: 'Weiter.', sentenceIds: [2]};

const newPlan = (drafts: CutDraft[] = [pause, sentence]): CutPlan => createCutPlan({project: 'test', transcript, settings, drafts, now: NOW});

describe('createCutPlan', () => {
  it('legt jeden Vorschlag mit Nummer und offenem Status an', () => {
    const plan = newPlan();
    expect(plan.proposals.map((proposal) => [proposal.id, proposal.decision])).toEqual([
      ['s01', 'vorgeschlagen'],
      ['s02', 'vorgeschlagen'],
    ]);
    expect(plan.approval).toEqual({status: 'offen', approvedAt: null});
    expect(plan.basis).toEqual({transcriptCreatedAt: transcript.createdAt, wordCount: 2, durationSec: 20});
    expect(cutPlanSchema.parse(plan)).toEqual(plan);
  });

  it('ordnet die Vorschläge nach ihrer Zeit im Video', () => {
    expect(newPlan([sentence, pause]).proposals.map((proposal) => proposal.kind)).toEqual(['pause', 'unnoetig']);
  });
});

describe('cutPlanSchema', () => {
  it('lehnt unbekannte Felder ab', () => {
    expect(cutPlanSchema.safeParse({...newPlan(), extra: true}).success).toBe(false);
  });

  it('lehnt einen Schnitt ab, dessen Ende vor dem Anfang liegt', () => {
    const plan = newPlan();
    plan.proposals[0] = {...plan.proposals[0], startSec: 5, endSec: 4};
    expect(cutPlanSchema.safeParse(plan).success).toBe(false);
  });

  it('lehnt doppelte Nummern ab', () => {
    const plan = newPlan();
    plan.proposals[1] = {...plan.proposals[1], id: 's01'};
    expect(cutPlanSchema.safeParse(plan).success).toBe(false);
  });

  it('lehnt eine Freigabe mit offenen Vorschlägen ab', () => {
    const plan = newPlan();
    expect(cutPlanSchema.safeParse({...plan, approval: {status: 'freigegeben', approvedAt: NOW}}).success).toBe(false);
  });
});

describe('decideProposals', () => {
  it('merkt einzelne Vorschläge zum Entfernen oder Behalten vor', () => {
    const plan = decideProposals(decideProposals(newPlan(), ['s01'], 'entfernt', LATER), ['s02'], 'behalten', LATER);
    expect(plan.proposals.map((proposal) => proposal.decision)).toEqual(['entfernt', 'behalten']);
    expect(plan.updatedAt).toBe(LATER);
  });

  it('entscheidet mit "alle" nur die noch offenen Vorschläge', () => {
    const first = decideProposals(newPlan(), ['s02'], 'behalten', LATER);
    expect(decideProposals(first, 'alle', 'entfernt', LATER).proposals.map((proposal) => proposal.decision)).toEqual(['entfernt', 'behalten']);
  });

  it('meldet unbekannte Nummern und ändert dann nichts', () => {
    expect(() => decideProposals(newPlan(), ['s01', 's09'], 'entfernt', LATER)).toThrow(/s09/);
  });

  it('nimmt eine erteilte Freigabe zurück, sobald sich eine Entscheidung ändert', () => {
    const approved = approvePlan(decideProposals(newPlan(), 'alle', 'entfernt', NOW), NOW);
    const changed = decideProposals(approved, ['s01'], 'behalten', LATER);
    expect(changed.approval).toEqual({status: 'offen', approvedAt: null});
  });
});

describe('approvePlan', () => {
  it('gibt den Plan frei, wenn jeder Vorschlag entschieden ist', () => {
    const plan = approvePlan(decideProposals(newPlan(), 'alle', 'entfernt', NOW), LATER);
    expect(plan.approval).toEqual({status: 'freigegeben', approvedAt: LATER});
  });

  it('verweigert die Freigabe, solange Vorschläge offen sind, und nennt sie', () => {
    const plan = decideProposals(newPlan(), ['s01'], 'entfernt', NOW);
    expect(() => approvePlan(plan, LATER)).toThrow(/s02/);
  });

  it('gibt auch einen Plan ohne Schnitte frei', () => {
    expect(approvePlan(newPlan([]), LATER).approval.status).toBe('freigegeben');
  });
});

describe('addProposals', () => {
  it('vergibt fortlaufende Nummern und nimmt die Freigabe zurück', () => {
    const approved = approvePlan(decideProposals(newPlan(), 'alle', 'behalten', NOW), NOW);
    const manual: CutDraft = {kind: 'manuell', source: 'nutzer', startSec: 10, endSec: 12, reason: 'Versprecher', text: '', sentenceIds: []};
    const plan = addProposals(approved, [manual], 'entfernt', LATER);
    expect(plan.proposals.map((proposal) => proposal.id)).toEqual(['s01', 's02', 's03']);
    expect(plan.proposals[2]).toMatchObject({kind: 'manuell', decision: 'entfernt'});
    expect(plan.approval.status).toBe('offen');
  });

  it('vergibt eine Nummer nie zweimal, auch wenn ein Vorschlag fehlt', () => {
    const plan = newPlan();
    plan.proposals.splice(0, 1);
    const added = addProposals(plan, [pause], 'vorgeschlagen', LATER);
    expect(added.proposals.map((proposal) => proposal.id).sort()).toEqual(['s02', 's03']);
  });
});

describe('replaceRuleProposals', () => {
  it('behält Entscheidungen zu unveränderten Vorschlägen und alles, was nicht von den Regeln stammt', () => {
    const decided = decideProposals(newPlan(), ['s01'], 'entfernt', NOW);
    const newPause: CutDraft = {...pause, startSec: 12, endSec: 14};
    const plan = replaceRuleProposals(decided, [pause, newPause], settings, LATER);
    expect(plan.proposals.map((proposal) => [proposal.id, proposal.source, proposal.decision])).toEqual([
      ['s01', 'regel', 'entfernt'],
      ['s02', 'claude', 'vorgeschlagen'],
      ['s03', 'regel', 'vorgeschlagen'],
    ]);
  });

  it('entfernt Regelvorschläge, die es nicht mehr gibt', () => {
    const plan = replaceRuleProposals(newPlan(), [], settings, LATER);
    expect(plan.proposals.map((proposal) => proposal.id)).toEqual(['s02']);
  });

  it('lässt die Freigabe bestehen, wenn ein erneuter Lauf dieselben Vorschläge liefert', () => {
    const approved = approvePlan(decideProposals(newPlan(), 'alle', 'entfernt', NOW), NOW);
    const plan = replaceRuleProposals(approved, [pause], settings, LATER);
    expect(plan.approval).toEqual({status: 'freigegeben', approvedAt: NOW});
    expect(plan.proposals).toEqual(approved.proposals);
  });

  it('erkennt unveränderte Vorschläge auch an einem Plan, der aus der Datei geladen wurde', () => {
    // Beim Laden stehen die Felder in der Reihenfolge des Schemas, nicht in der, in der sie entstanden sind.
    const approved = cutPlanSchema.parse(JSON.parse(JSON.stringify(approvePlan(decideProposals(newPlan(), 'alle', 'entfernt', NOW), NOW))));
    expect(replaceRuleProposals(approved, [pause], settings, LATER).approval.status).toBe('freigegeben');
  });

  it('nimmt die Freigabe zurück, wenn ein erneuter Lauf andere Vorschläge liefert', () => {
    const approved = approvePlan(decideProposals(newPlan(), 'alle', 'entfernt', NOW), NOW);
    expect(replaceRuleProposals(approved, [], settings, LATER).approval.status).toBe('offen');
  });
});

describe('applyAnalysis', () => {
  const analysis = {status: 'ok' as const, at: LATER, message: null, dramaturgy: 'Einstieg, Kern.', highlights: [], overlays: []};

  it('ersetzt die Vorschläge von Claude und trägt das Ergebnis der Analyse ein', () => {
    const other: CutDraft = {...sentence, startSec: 0.8, endSec: 1.7, text: 'Hallo.', sentenceIds: [1]};
    const plan = applyAnalysis(newPlan(), [other], analysis, LATER);
    expect(plan.proposals.map((proposal) => [proposal.id, proposal.source])).toEqual([['s03', 'claude'], ['s01', 'regel']]);
    expect(plan.analysis.dramaturgy).toBe('Einstieg, Kern.');
  });

  it('lässt die Freigabe bestehen, wenn Claude dieselben Kürzungen nennt', () => {
    const approved = approvePlan(decideProposals(newPlan(), 'alle', 'entfernt', NOW), NOW);
    const plan = applyAnalysis(approved, [sentence], analysis, LATER);
    expect(plan.approval.status).toBe('freigegeben');
    expect(plan.analysis.status).toBe('ok');
  });
});

describe('setProposalRange', () => {
  it('ändert Anfang und Ende eines Vorschlags und nimmt die Freigabe zurück', () => {
    const approved = approvePlan(decideProposals(newPlan(), 'alle', 'entfernt', NOW), NOW);
    const plan = setProposalRange(approved, 's01', {startSec: 2, endSec: 5}, LATER);
    expect(plan.proposals[0]).toMatchObject({startSec: 2, endSec: 5});
    expect(plan.approval.status).toBe('offen');
  });

  it('meldet eine unbekannte Nummer', () => {
    expect(() => setProposalRange(newPlan(), 's09', {startSec: 2, endSec: 5}, LATER)).toThrow(/s09/);
  });

  it('übernimmt den Wortlaut und die Sätze, die mit den neuen Grenzen wegfallen', () => {
    const plan = setProposalRange(newPlan(), 's01', {startSec: 0.8, endSec: 5.8}, LATER, {text: 'Hallo.', sentenceIds: [1]});
    expect(plan.proposals[0]).toMatchObject({id: 's01', startSec: 0.8, text: 'Hallo.', sentenceIds: [1]});
  });
});

describe('isOutdated', () => {
  it('erkennt, wenn das Transkript seit dem Plan neu erstellt wurde', () => {
    expect(isOutdated(newPlan(), transcript)).toBe(false);
    expect(isOutdated(newPlan(), {...transcript, createdAt: LATER})).toBe(true);
  });
});

describe('resolveCuts', () => {
  const decided = decideProposals(decideProposals(newPlan(), ['s01'], 'entfernt', NOW), ['s02'], 'behalten', NOW);
  const approved = approvePlan(decided, NOW);

  it('schneidet ohne Schnittplan nichts', () => {
    expect(resolveCuts(null, 'freigegeben', {strict: true})).toEqual({mode: 'ohne', cuts: [], review: false, notice: null});
  });

  it('wendet bei freigegebenem Plan nur die zum Entfernen bestimmten Vorschläge an', () => {
    const resolved = resolveCuts(approved, 'freigegeben', {strict: true});
    expect(resolved.mode).toBe('freigegeben');
    expect(resolved.review).toBe(false);
    expect(resolved.cuts).toEqual([{id: 's01', kind: 'pause', startSec: 1.7, endSec: 5.8}]);
  });

  it('rendert ohne Freigabe nichts Geschnittenes und sagt, was zu tun ist', () => {
    expect(() => resolveCuts(decided, 'freigegeben', {strict: true})).toThrow(/nicht freigegeben/);
  });

  it('zeigt Vorschau und Standbild ohne Freigabe ungeschnitten und weist darauf hin', () => {
    const resolved = resolveCuts(decided, 'freigegeben', {strict: false});
    expect(resolved.cuts).toEqual([]);
    expect(resolved.mode).toBe('ohne');
    expect(resolved.notice).toMatch(/nicht freigegeben/);
  });

  it('verlangt keine Freigabe, wenn der Plan nichts entfernen würde', () => {
    const keepAll = decideProposals(newPlan(), 'alle', 'behalten', NOW);
    expect(resolveCuts(keepAll, 'freigegeben', {strict: true}).cuts).toEqual([]);
  });

  it('zeigt in der Schnittvorschau alles, was nicht ausdrücklich behalten wird, und kennzeichnet sie', () => {
    const open = decideProposals(newPlan(), ['s02'], 'behalten', NOW);
    const resolved = resolveCuts(open, 'vorschau', {strict: true});
    expect(resolved.mode).toBe('vorschau');
    expect(resolved.review).toBe(true);
    expect(resolved.cuts.map((cut) => cut.id)).toEqual(['s01']);
  });

  it('meldet eine Schnittvorschau ohne Schnittplan', () => {
    expect(() => resolveCuts(null, 'vorschau', {strict: true})).toThrow(/keinen Schnittplan/);
  });

  it('lässt mit "ohne" jeden Schnittplan außer Acht', () => {
    expect(resolveCuts(approved, 'ohne', {strict: true})).toEqual({mode: 'ohne', cuts: [], review: false, notice: null});
  });
});
