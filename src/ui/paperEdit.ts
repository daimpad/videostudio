import type {CutDecision, CutKind, CutProposal} from '../shared/cutplan';
import type {Sentence, Transcript, Word} from '../shared/transcript';

/**
 * Der Papierschnitt: das Transkript als Text, in dem steht, was nach dem Schnittplan wegfällt.
 * Wörter gelten wie beim Rendern als entfernt, wenn ihre Mitte in einem Schnitt liegt (siehe remapTranscript).
 * Vorschläge, die kein Wort treffen, sind Pausen und stehen als Marke zwischen den Wörtern oder Sätzen.
 */

export interface PaperMark {
  /** Nummer des Vorschlags. */
  id: string;
  kind: CutKind;
  decision: CutDecision;
}

export type PaperToken = {type: 'wort'; word: Word; mark: PaperMark | null} | {type: 'pause'; proposal: CutProposal};

export type PaperItem = {type: 'satz'; sentence: Sentence; tokens: PaperToken[]} | {type: 'pause'; proposal: CutProposal};

/** Bei überlappenden Vorschlägen zählt der, der am stärksten wirkt: entfernt vor offen vor behalten. */
const STRENGTH: Record<CutDecision, number> = {entfernt: 2, vorgeschlagen: 1, behalten: 0};

const middle = (word: Word) => (word.start + word.end) / 2;
const covers = (proposal: CutProposal, timeSec: number) => timeSec >= proposal.startSec && timeSec < proposal.endSec;

export function buildPaperEdit(transcript: Transcript, proposals: CutProposal[]): PaperItem[] {
  const {words, sentences} = transcript;

  const marks: (PaperMark | null)[] = words.map((word) => {
    let best: CutProposal | null = null;
    for (const proposal of proposals) {
      if (covers(proposal, middle(word)) && (best === null || STRENGTH[proposal.decision] > STRENGTH[best.decision])) best = proposal;
    }
    return best === null ? null : {id: best.id, kind: best.kind, decision: best.decision};
  });

  // Pausen stehen vor dem ersten Wort, das nach ihnen kommt. Gibt es keines, stehen sie ganz am Ende.
  const pausesBefore = new Map<number, CutProposal[]>();
  const pausesAtEnd: CutProposal[] = [];
  const wordless = proposals.filter((proposal) => !words.some((word) => covers(proposal, middle(word)))).sort((a, b) => a.startSec - b.startSec);
  for (const proposal of wordless) {
    const next = words.findIndex((word) => middle(word) >= proposal.startSec);
    if (next === -1) pausesAtEnd.push(proposal);
    else pausesBefore.set(next, [...(pausesBefore.get(next) ?? []), proposal]);
  }

  const items: PaperItem[] = [];
  for (const sentence of sentences) {
    const tokens: PaperToken[] = [];
    for (let position = sentence.firstWord; position <= sentence.lastWord; position++) {
      for (const proposal of pausesBefore.get(position) ?? []) {
        // Vor dem ersten Wort eines Satzes liegt die Pause zwischen den Sätzen, nicht im Satz.
        if (position === sentence.firstWord) items.push({type: 'pause', proposal});
        else tokens.push({type: 'pause', proposal});
      }
      tokens.push({type: 'wort', word: words[position], mark: marks[position]});
    }
    items.push({type: 'satz', sentence, tokens});
  }
  for (const proposal of pausesAtEnd) items.push({type: 'pause', proposal});
  return items;
}

/**
 * Ordnet jeden Vorschlag einer Stelle im Papierschnitt zu, damit er dort als Randnotiz stehen kann:
 * einer Pausenmarke oder dem ersten Satz, in dem er etwas streicht. `byItem` läuft parallel zu `items`.
 * Vorschläge, die im Text nirgends zu sehen sind, weil ein stärkerer sie verdeckt, stehen in `rest`.
 */
export function placeProposals(items: PaperItem[], proposals: CutProposal[]): {byItem: CutProposal[][]; rest: CutProposal[]} {
  const byId = new Map(proposals.map((proposal) => [proposal.id, proposal]));
  const placed = new Set<string>();
  const take = (id: string): CutProposal[] => {
    const proposal = byId.get(id);
    if (proposal === undefined || placed.has(id)) return [];
    placed.add(id);
    return [proposal];
  };
  const byItem = items.map((item) => {
    if (item.type === 'pause') return take(item.proposal.id);
    return item.tokens.flatMap((token) => (token.type === 'pause' ? take(token.proposal.id) : token.mark === null ? [] : take(token.mark.id)));
  });
  return {byItem, rest: proposals.filter((proposal) => !placed.has(proposal.id))};
}

/** Ob ein Satz nach jetzigem Stand bleibt, teilweise wegfällt oder ganz. Behaltene Vorschläge streichen nichts. */
export function sentenceCutState(item: Extract<PaperItem, {type: 'satz'}>): 'bleibt' | 'teilweise' | 'entfaellt' {
  const words = item.tokens.filter((token) => token.type === 'wort');
  const struck = words.filter((token) => token.mark !== null && token.mark.decision !== 'behalten').length;
  if (struck === 0) return 'bleibt';
  return struck === words.length ? 'entfaellt' : 'teilweise';
}
