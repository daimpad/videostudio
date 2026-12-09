import {CUT_KIND_LABELS, CUT_SOURCE_LABELS, type CutPlan, type CutProposal} from './cutplan';
import {buildTimeline} from './timeline';
import type {Transcript} from './transcript';

/**
 * Der Schnittplan als lesbarer Text: zum Prüfen in der Kommandozeile und als Datei in analysis/<projekt>/.
 * Zeigt jeden Vorschlag mit Grund und das Transkript mit allem, was nach jetzigem Stand wegfiele.
 */

export interface CutPlanSummary {
  total: number;
  open: number;
  remove: number;
  keep: number;
  /** Länge der Arbeitskopie. */
  sourceSec: number;
  /** Länge, wenn nur die zum Entfernen vorgemerkten Vorschläge angewendet werden. */
  markedSec: number;
  /** Länge, wenn zusätzlich alle noch offenen Vorschläge angewendet werden. So zeigt es die Schnittvorschau. */
  previewSec: number;
}

function lengthAfter(proposals: CutProposal[], sourceDurationInFrames: number, fps: number): number {
  try {
    return buildTimeline(sourceDurationInFrames, fps, proposals).durationInFrames / fps;
  } catch {
    // Die Vorschläge decken zusammen das ganze Video ab. Die Ansicht soll das zeigen, nicht daran scheitern.
    return 0;
  }
}

export function summarizeCutPlan(plan: CutPlan, sourceDurationInFrames: number, fps: number): CutPlanSummary {
  const count = (decision: CutProposal['decision']) => plan.proposals.filter((proposal) => proposal.decision === decision).length;
  return {
    total: plan.proposals.length,
    open: count('vorgeschlagen'),
    remove: count('entfernt'),
    keep: count('behalten'),
    sourceSec: sourceDurationInFrames / fps,
    markedSec: lengthAfter(plan.proposals.filter((proposal) => proposal.decision === 'entfernt'), sourceDurationInFrames, fps),
    previewSec: lengthAfter(plan.proposals.filter((proposal) => proposal.decision !== 'behalten'), sourceDurationInFrames, fps),
  };
}

const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');
const time = (value: number) => `${decimal(value, 2)} s`;
const duration = (value: number) => `${decimal(value, 1)} s`;
const dateTime = (iso: string) => new Date(iso).toLocaleString('de-DE', {dateStyle: 'medium', timeStyle: 'short'});

/** Wird ein Vorschlag nach jetzigem Stand angewendet? Offene zählen mit, damit die Ansicht zur Schnittvorschau passt. */
const wouldCut = (proposal: CutProposal) => proposal.decision !== 'behalten';

export function formatCutPlan(plan: CutPlan, transcript: Transcript, sourceDurationInFrames: number, fps: number): string {
  const summary = summarizeCutPlan(plan, sourceDurationInFrames, fps);
  const lines: string[] = [];

  lines.push(`Schnittplan "${plan.project}"`);
  lines.push(
    plan.approval.status === 'freigegeben'
      ? `Freigabe:    freigegeben am ${dateTime(plan.approval.approvedAt!)}`
      : 'Freigabe:    nicht freigegeben',
  );
  lines.push(`Vorschläge:  ${summary.total} (${summary.open} offen, ${summary.remove} entfernen, ${summary.keep} behalten)`);
  lines.push(`Länge:       ${duration(summary.sourceSec)} ungeschnitten`);
  lines.push(`             ${duration(summary.markedSec)} mit den zum Entfernen vorgemerkten Vorschlägen (${duration(summary.markedSec - summary.sourceSec)})`);
  if (summary.open > 0) {
    lines.push(`             ${duration(summary.previewSec)} zusätzlich mit allen noch offenen Vorschlägen (${duration(summary.previewSec - summary.sourceSec)})`);
  }

  lines.push('', 'Vorschläge');
  if (plan.proposals.length === 0) {
    lines.push('  Keine. Die Regeln haben nichts gefunden, was sich kürzen ließe.');
  } else {
    lines.push(`  ${'Nr'.padEnd(5)}${'Von'.padEnd(11)}${'Bis'.padEnd(11)}${'Dauer'.padEnd(8)}${'Art'.padEnd(20)}${'Herkunft'.padEnd(10)}Entscheidung`);
    for (const proposal of plan.proposals) {
      lines.push(
        `  ${proposal.id.padEnd(5)}${time(proposal.startSec).padEnd(11)}${time(proposal.endSec).padEnd(11)}` +
          `${duration(proposal.endSec - proposal.startSec).padEnd(8)}${CUT_KIND_LABELS[proposal.kind].padEnd(20)}` +
          `${CUT_SOURCE_LABELS[proposal.source].padEnd(10)}${proposal.decision}`,
      );
      lines.push(`       ${proposal.reason}`);
      if (proposal.text !== '') lines.push(`       Wortlaut: „${proposal.text}“`);
    }
  }

  lines.push('', 'Transkript (✂ = fällt nach jetzigem Stand weg, offene Vorschläge eingerechnet)');
  const sentenceCuts = new Map<number, CutProposal[]>();
  for (const proposal of plan.proposals) {
    for (const id of proposal.sentenceIds) sentenceCuts.set(id, [...(sentenceCuts.get(id) ?? []), proposal]);
  }
  type Entry = {atSec: number; order: number; line: string};
  const entries: Entry[] = transcript.sentences.map((sentence) => {
    const proposals = sentenceCuts.get(sentence.id) ?? [];
    const cut = proposals.some(wouldCut);
    const notes = proposals.map((proposal) => `${proposal.id} ${CUT_KIND_LABELS[proposal.kind]}, ${proposal.decision}`).join('; ');
    return {
      atSec: sentence.start,
      order: 1,
      line: `  ${cut ? '✂' : ' '} ${String(sentence.id).padStart(3)}  ${time(sentence.start).padStart(9)}  ${sentence.text}${notes === '' ? '' : `   [${notes}]`}`,
    };
  });
  for (const proposal of plan.proposals.filter((candidate) => candidate.sentenceIds.length === 0)) {
    const what = proposal.text === '' ? CUT_KIND_LABELS[proposal.kind] : `${CUT_KIND_LABELS[proposal.kind]} „${proposal.text}“`;
    entries.push({
      atSec: proposal.startSec,
      order: 0,
      line: `  ${wouldCut(proposal) ? '✂' : ' '}      ${time(proposal.startSec).padStart(9)}  ${proposal.id}: ${what}, ${duration(proposal.endSec - proposal.startSec)} (${proposal.decision})`,
    });
  }
  entries.sort((a, b) => a.atSec - b.atSec || a.order - b.order);
  lines.push(...entries.map((entry) => entry.line));

  lines.push('');
  const {analysis} = plan;
  if (analysis.status === 'nicht-angefragt') {
    lines.push('Claude-Analyse: nicht angefragt (nur lokale Regeln). Anfragen mit: studio cut propose <projekt> --claude');
  } else if (analysis.status === 'fehlgeschlagen') {
    lines.push(`Claude-Analyse: fehlgeschlagen am ${dateTime(analysis.at!)}. Die Vorschläge der lokalen Regeln gelten weiter.`);
    lines.push(`  ${analysis.message ?? ''}`);
  } else {
    lines.push(`Claude-Analyse vom ${dateTime(analysis.at!)}`);
    if (analysis.dramaturgy !== null) lines.push('  Aufbau:', `    ${analysis.dramaturgy}`);
    if (analysis.highlights.length > 0) {
      lines.push('  Stärkste Aussagen:');
      for (const highlight of analysis.highlights) lines.push(`    Satz ${highlight.sentenceId}: ${highlight.reason}`);
    }
    if (analysis.overlays.length > 0) {
      lines.push('  Ideen für Texteinblendungen (nur Vorschläge, nichts davon wird von selbst eingeblendet):');
      for (const overlay of analysis.overlays) {
        lines.push(`    „${overlay.text}“ bei Satz ${overlay.sentenceId} (${time(overlay.startSec)}, ${duration(overlay.durationSec)}): ${overlay.reason}`);
      }
    }
  }
  return lines.join('\n');
}
