import {z} from 'zod';
import type {Transcript} from './transcript';

/**
 * Der Schnittplan eines Projekts, gespeichert als projects/<projekt>/cutplan.json.
 * Er ist eine Liste von Vorschlägen, welche Bereiche der Arbeitskopie wegfallen sollen.
 * Die Arbeitskopie selbst bleibt unangetastet: Geschnitten wird erst beim Rendern, und nur nach Freigabe.
 * Alle Zeiten sind Sekunden in der Arbeitskopie.
 */

export const CUT_KINDS = ['pause', 'fuellwort', 'abbruch', 'wiederholung', 'unnoetig', 'manuell'] as const;
export type CutKind = (typeof CUT_KINDS)[number];

export const CUT_KIND_LABELS: Record<CutKind, string> = {
  pause: 'Pause',
  fuellwort: 'Füllwort',
  abbruch: 'Abgebrochener Satz',
  wiederholung: 'Wiederholung',
  unnoetig: 'Unnötige Passage',
  manuell: 'Eigener Schnitt',
};

/** Woher ein Vorschlag stammt: lokale Regel, Claude-Analyse oder vom Nutzer selbst. */
export const CUT_SOURCES = ['regel', 'claude', 'nutzer'] as const;
export type CutSource = (typeof CUT_SOURCES)[number];

export const CUT_SOURCE_LABELS: Record<CutSource, string> = {regel: 'Regel', claude: 'Claude', nutzer: 'Nutzer'};

/** Einstellungen der lokalen Regeln. Sie stehen im Plan, damit nachvollziehbar bleibt, womit er entstand. */
export const cutRuleSettingsSchema = z.strictObject({
  /** Leiser als dieser Pegel gilt als Stille. */
  silenceThresholdDb: z.number().min(-90).max(-10),
  /** Kürzere Stille zählt nicht. */
  silenceMinSec: z.number().min(0.05).max(5),
  /** So viel Pause bleibt an einer gekürzten Stelle stehen, je zur Hälfte vor und nach dem Schnitt. */
  keepPauseSec: z.number().min(0.1).max(3),
  /** Kürzere Pausen-Schnitte werden nicht vorgeschlagen. */
  minCutSec: z.number().min(0.1).max(10),
});

export type CutRuleSettings = z.infer<typeof cutRuleSettingsSchema>;

export const cutProposalSchema = z
  .strictObject({
    /** Laufende Nummer des Vorschlags, zum Beispiel "s03". Sie wird nie ein zweites Mal vergeben. */
    id: z.string().regex(/^s\d{2,}$/),
    kind: z.enum(CUT_KINDS),
    source: z.enum(CUT_SOURCES),
    /** Dieser Bereich der Arbeitskopie fällt weg. */
    startSec: z.number().nonnegative(),
    endSec: z.number().positive(),
    reason: z.string().min(1),
    /** Wortlaut, der wegfällt. Leer bei reinen Pausen. */
    text: z.string(),
    /** Nummern der Sätze, die ganz wegfallen. Leer bei Pausen. */
    sentenceIds: z.array(z.number().int().positive()),
    decision: z.enum(['vorgeschlagen', 'entfernt', 'behalten']),
  })
  .refine((proposal) => proposal.endSec > proposal.startSec, {message: 'Das Ende des Schnitts liegt nicht nach dem Anfang.'});

export type CutProposal = z.infer<typeof cutProposalSchema>;
export type CutDecision = CutProposal['decision'];
/** Ein Vorschlag, bevor er Nummer und Status bekommt. */
export type CutDraft = Omit<CutProposal, 'id' | 'decision'>;

const analysisSchema = z.strictObject({
  status: z.enum(['nicht-angefragt', 'ok', 'fehlgeschlagen']),
  at: z.string().nullable(),
  /** Fehlermeldung, wenn die Analyse nicht gelang. */
  message: z.string().nullable(),
  /** Einschätzung zum Aufbau des Videos. */
  dramaturgy: z.string().nullable(),
  /** Die stärksten Aussagen. */
  highlights: z.array(z.strictObject({sentenceId: z.number().int().positive(), reason: z.string()})),
  /** Ideen für Texteinblendungen. Sie werden nur vorgeschlagen, nicht von selbst eingeblendet. */
  overlays: z.array(
    z.strictObject({
      sentenceId: z.number().int().positive(),
      text: z.string().min(1),
      startSec: z.number().nonnegative(),
      durationSec: z.number().positive(),
      reason: z.string(),
    }),
  ),
});

export type CutAnalysis = z.infer<typeof analysisSchema>;

export const cutPlanSchema = z
  .strictObject({
    version: z.literal(1),
    project: z.string().min(1),
    createdAt: z.string(),
    updatedAt: z.string(),
    /** Das Transkript, auf das sich der Plan bezieht. Wird neu transkribiert, gilt der Plan nicht mehr. */
    basis: z.strictObject({
      transcriptCreatedAt: z.string(),
      wordCount: z.number().int().nonnegative(),
      durationSec: z.number().nonnegative(),
    }),
    settings: cutRuleSettingsSchema,
    /** Die nächste freie Nummer für einen Vorschlag. */
    nextNumber: z.number().int().positive(),
    proposals: z.array(cutProposalSchema),
    analysis: analysisSchema,
    approval: z.strictObject({
      status: z.enum(['offen', 'freigegeben']),
      approvedAt: z.string().nullable(),
    }),
  })
  .superRefine((plan, context) => {
    const seen = new Set<string>();
    plan.proposals.forEach((proposal, position) => {
      if (seen.has(proposal.id)) {
        context.addIssue({code: 'custom', path: ['proposals', position, 'id'], message: `Die Nummer ${proposal.id} ist doppelt vergeben.`});
      }
      seen.add(proposal.id);
    });
    if (plan.approval.status === 'freigegeben' && plan.proposals.some((proposal) => proposal.decision === 'vorgeschlagen')) {
      context.addIssue({code: 'custom', path: ['approval'], message: 'Ein Plan mit offenen Vorschlägen kann nicht freigegeben sein.'});
    }
  });

export type CutPlan = z.infer<typeof cutPlanSchema>;

const NOT_APPROVED: CutPlan['approval'] = {status: 'offen', approvedAt: null};

const byTime = (a: CutProposal, b: CutProposal) => a.startSec - b.startSec || a.endSec - b.endSec || a.id.localeCompare(b.id);

/** Woran ein Vorschlag wiedererkannt wird, wenn die Regeln oder die Analyse erneut laufen. */
const draftKey = (draft: CutDraft) => `${draft.source}|${draft.kind}|${draft.startSec.toFixed(3)}|${draft.endSec.toFixed(3)}`;

/** Feld für Feld verglichen: Die Reihenfolge der Felder hängt davon ab, ob ein Vorschlag neu ist oder aus der Datei kommt. */
const sameProposal = (a: CutProposal, b: CutProposal) =>
  a.id === b.id &&
  a.kind === b.kind &&
  a.source === b.source &&
  a.startSec === b.startSec &&
  a.endSec === b.endSec &&
  a.reason === b.reason &&
  a.text === b.text &&
  a.decision === b.decision &&
  a.sentenceIds.length === b.sentenceIds.length &&
  a.sentenceIds.every((id, position) => id === b.sentenceIds[position]);

function numbered(drafts: CutDraft[], firstNumber: number, decision: CutDecision): CutProposal[] {
  return drafts.map((draft, position) => ({...draft, id: `s${String(firstNumber + position).padStart(2, '0')}`, decision}));
}

/** Jede Änderung am Plan nimmt eine erteilte Freigabe zurück: Freigegeben ist immer genau der Stand, den der Nutzer gesehen hat. */
function changed(plan: CutPlan, proposals: CutProposal[], now: string, rest: Partial<CutPlan> = {}): CutPlan {
  return {...plan, ...rest, proposals: [...proposals].sort(byTime), updatedAt: now, approval: NOT_APPROVED};
}

export function planBasis(transcript: Transcript): CutPlan['basis'] {
  return {transcriptCreatedAt: transcript.createdAt, wordCount: transcript.words.length, durationSec: transcript.durationSec};
}

/** Gehört der Plan zu einem älteren Transkript? Dann stimmen Satznummern und Zeiten nicht mehr sicher. */
export function isOutdated(plan: CutPlan, transcript: Transcript): boolean {
  const basis = planBasis(transcript);
  return plan.basis.transcriptCreatedAt !== basis.transcriptCreatedAt || plan.basis.wordCount !== basis.wordCount;
}

export interface NewCutPlan {
  project: string;
  transcript: Transcript;
  settings: CutRuleSettings;
  drafts: CutDraft[];
  now: string;
}

export function createCutPlan({project, transcript, settings, drafts, now}: NewCutPlan): CutPlan {
  const ordered = [...drafts].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  return {
    version: 1,
    project,
    createdAt: now,
    updatedAt: now,
    basis: planBasis(transcript),
    settings,
    nextNumber: ordered.length + 1,
    proposals: numbered(ordered, 1, 'vorgeschlagen'),
    analysis: {status: 'nicht-angefragt', at: null, message: null, dramaturgy: null, highlights: [], overlays: []},
    approval: NOT_APPROVED,
  };
}

/** Hängt neue Vorschläge an, zum Beispiel einen eigenen Schnitt des Nutzers. */
export function addProposals(plan: CutPlan, drafts: CutDraft[], decision: CutDecision, now: string): CutPlan {
  const added = numbered(drafts, plan.nextNumber, decision);
  return changed(plan, [...plan.proposals, ...added], now, {nextNumber: plan.nextNumber + added.length});
}

/**
 * Ersetzt alle Vorschläge einer Herkunft durch einen neuen Satz.
 * Unveränderte Vorschläge behalten Nummer und Entscheidung, damit ein erneuter Lauf keine Prüfarbeit verwirft.
 * Ändert sich dabei gar nichts, bleibt auch die Freigabe bestehen.
 */
function replaceBySource(plan: CutPlan, source: CutSource, drafts: CutDraft[], now: string, rest: Partial<CutPlan> = {}): CutPlan {
  const known = new Map(plan.proposals.filter((proposal) => proposal.source === source).map((proposal) => [draftKey(proposal), proposal]));
  const kept: CutProposal[] = [];
  const fresh: CutDraft[] = [];
  for (const draft of [...drafts].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)) {
    const existing = known.get(draftKey(draft));
    if (existing) kept.push({...draft, id: existing.id, decision: existing.decision});
    else fresh.push(draft);
  }
  const others = plan.proposals.filter((proposal) => proposal.source !== source);
  const added = numbered(fresh, plan.nextNumber, 'vorgeschlagen');
  const proposals = [...others, ...kept, ...added].sort(byTime);
  const before = [...plan.proposals].sort(byTime);
  if (proposals.length === before.length && proposals.every((proposal, position) => sameProposal(proposal, before[position]))) {
    // Derselbe Schnitt wie zuvor: Eine erteilte Freigabe gilt weiter.
    return {...plan, ...rest, proposals, updatedAt: now};
  }
  return changed(plan, proposals, now, {...rest, nextNumber: plan.nextNumber + added.length});
}

/** Lässt die lokalen Regeln neu vorschlagen. Vorschläge von Claude und eigene Schnitte bleiben stehen. */
export function replaceRuleProposals(plan: CutPlan, drafts: CutDraft[], settings: CutRuleSettings, now: string): CutPlan {
  return replaceBySource(plan, 'regel', drafts, now, {settings});
}

/** Trägt das Ergebnis der Claude-Analyse ein. Vorschläge der Regeln und eigene Schnitte bleiben stehen. */
export function applyAnalysis(plan: CutPlan, drafts: CutDraft[], analysis: CutAnalysis, now: string): CutPlan {
  return replaceBySource(plan, 'claude', drafts, now, {analysis});
}

/** Hält fest, dass die Claude-Analyse nicht gelang. Am Schnitt ändert das nichts, die Freigabe bleibt deshalb bestehen. */
export function recordAnalysisFailure(plan: CutPlan, message: string, now: string): CutPlan {
  return {...plan, updatedAt: now, analysis: {...plan.analysis, status: 'fehlgeschlagen', at: now, message}};
}

/** Merkt Vorschläge zum Entfernen oder Behalten vor. "alle" meint alle, die noch nicht entschieden sind. */
export function decideProposals(plan: CutPlan, ids: string[] | 'alle', decision: Exclude<CutDecision, 'vorgeschlagen'>, now: string): CutPlan {
  if (ids !== 'alle') {
    const unknown = ids.filter((id) => !plan.proposals.some((proposal) => proposal.id === id));
    if (unknown.length > 0) {
      throw new Error(`Diese Vorschläge gibt es im Schnittplan nicht: ${unknown.join(', ')}`);
    }
  }
  const selected = (proposal: CutProposal) => (ids === 'alle' ? proposal.decision === 'vorgeschlagen' : ids.includes(proposal.id));
  return changed(
    plan,
    plan.proposals.map((proposal) => (selected(proposal) ? {...proposal, decision} : proposal)),
    now,
  );
}

/**
 * Ändert Anfang und Ende eines Vorschlags. Ob die neuen Grenzen in Sprechpausen liegen, prüft der Aufrufer vorher.
 * `content` nennt, was mit den neuen Grenzen wegfällt, damit Wortlaut und Satznummern zum Bereich passen.
 */
export function setProposalRange(
  plan: CutPlan,
  id: string,
  range: {startSec: number; endSec: number},
  now: string,
  content?: Pick<CutProposal, 'text' | 'sentenceIds'>,
): CutPlan {
  if (!plan.proposals.some((proposal) => proposal.id === id)) {
    throw new Error(`Diesen Vorschlag gibt es im Schnittplan nicht: ${id}`);
  }
  if (!(range.endSec > range.startSec) || range.startSec < 0) {
    throw new Error('Das Ende des Schnitts muss nach dem Anfang liegen, und der Anfang darf nicht negativ sein.');
  }
  return changed(
    plan,
    plan.proposals.map((proposal) => (proposal.id === id ? {...proposal, ...content, startSec: range.startSec, endSec: range.endSec} : proposal)),
    now,
  );
}

/** Gibt den Plan frei. Das geht erst, wenn zu jedem Vorschlag entschieden ist, ob er entfernt oder behalten wird. */
export function approvePlan(plan: CutPlan, now: string): CutPlan {
  const open = plan.proposals.filter((proposal) => proposal.decision === 'vorgeschlagen');
  if (open.length > 0) {
    throw new Error(
      `Der Schnittplan kann noch nicht freigegeben werden: ${open.length === 1 ? 'Ein Vorschlag ist' : `${open.length} Vorschläge sind`} noch nicht entschieden (${open.map((proposal) => proposal.id).join(', ')}).`,
    );
  }
  return {...plan, updatedAt: now, approval: {status: 'freigegeben', approvedAt: now}};
}

/** Welche Schnitte ein Lauf anwenden soll: nur freigegebene, alle noch nicht abgelehnten zur Ansicht, oder keine. */
export type CutMode = 'freigegeben' | 'vorschau' | 'ohne';

export interface AppliedCut {
  id: string;
  kind: CutKind;
  startSec: number;
  endSec: number;
}

export interface ResolvedCuts {
  /** Was tatsächlich angewendet wird. */
  mode: CutMode;
  cuts: AppliedCut[];
  /** Schnittvorschau: Das Bild wird als nicht freigegeben gekennzeichnet. */
  review: boolean;
  notice: string | null;
}

const NO_CUTS: ResolvedCuts = {mode: 'ohne', cuts: [], review: false, notice: null};

const applied = (proposals: CutProposal[]): AppliedCut[] =>
  proposals.map(({id, kind, startSec, endSec}) => ({id, kind, startSec, endSec}));

/**
 * Entscheidet, welche Schnitte ein Lauf anwenden darf.
 * Ohne Freigabe entsteht nichts Geschnittenes, außer in der ausdrücklich verlangten und gekennzeichneten Schnittvorschau.
 * `strict` gilt für Exporte: Dort bricht ein nicht freigegebener Plan ab. Vorschau und Standbild zeigen dann ungeschnitten.
 */
export function resolveCuts(plan: CutPlan | null, mode: CutMode, options: {strict: boolean}): ResolvedCuts {
  if (mode === 'ohne') return NO_CUTS;
  if (plan === null) {
    if (mode === 'vorschau') {
      throw new Error('Für die Schnittvorschau gibt es noch keinen Schnittplan. Anlegen mit: studio cut propose <projekt>');
    }
    return NO_CUTS;
  }
  if (mode === 'vorschau') {
    return {mode: 'vorschau', cuts: applied(plan.proposals.filter((proposal) => proposal.decision !== 'behalten')), review: true, notice: null};
  }
  if (plan.approval.status === 'freigegeben') {
    return {mode: 'freigegeben', cuts: applied(plan.proposals.filter((proposal) => proposal.decision === 'entfernt')), review: false, notice: null};
  }
  const open = plan.proposals.filter((proposal) => proposal.decision === 'vorgeschlagen').length;
  const marked = plan.proposals.filter((proposal) => proposal.decision === 'entfernt').length;
  if (open + marked === 0) return NO_CUTS;
  const state = `Der Schnittplan von "${plan.project}" ist nicht freigegeben (${open} offen, ${marked} zum Entfernen vorgemerkt).`;
  if (options.strict) {
    throw new Error(
      `${state}\nOhne Freigabe wird nichts Geschnittenes gerendert.\n` +
        `- Prüfen und freigeben: studio cut show ${plan.project}, dann studio cut approve ${plan.project}\n` +
        `- Geplante Schnitte als gekennzeichneten Entwurf ansehen: studio render ${plan.project} --draft --cut-preview\n` +
        `- Ohne Schnitte rendern: --uncut`,
    );
  }
  return {...NO_CUTS, notice: `${state} Gezeigt wird das ungeschnittene Video.`};
}
