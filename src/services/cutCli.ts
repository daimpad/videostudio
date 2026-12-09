import {parseArgs} from 'node:util';
import type {StudioConfig} from '../shared/config';
import type {CutPlanSummary} from '../shared/cutReview';
import {claudeInvoker, type ClaudeInvoke} from './cutting/claudeAnalysis';
import {addManualCut, approveCutPlan, decideCuts, proposeCuts, readCutPlan, setCutRange, type CutPlanState} from './cutting/cutPlan';
import {projectPaths} from './paths';

/**
 * Die Befehle "studio cut …": Schnittplan vorschlagen, ansehen, entscheiden, ändern, freigeben.
 * Hier steht nur das Gespräch mit dem Nutzer (Eingaben lesen, Ergebnis verständlich ausgeben).
 * Die Arbeit selbst macht src/services/cutting/cutPlan.ts.
 */

export const CUT_USAGE = `  studio cut propose <projekt> [--claude]  Kürzungen vorschlagen und als Schnittplan speichern
                                         --claude: zusätzlich Claude fragen (nur der Text des Transkripts verlässt den Rechner)
  studio cut show <projekt>              Schnittplan mit allen Vorschlägen anzeigen
  studio cut remove <projekt> <nr> ...   Vorschläge zum Entfernen vormerken (--all: alle offenen)
  studio cut keep <projekt> <nr> ...     Vorschläge ablehnen, die Passage bleibt (--all: alle offenen)
  studio cut set <projekt> <nr> [--start <sek>] [--end <sek>]
                                         Anfang oder Ende eines Vorschlags ändern
  studio cut add <projekt> --start <sek> --end <sek> [--reason "Grund"]
                                         Eigenen Schnitt aufnehmen
  studio cut approve <projekt>           Schnittplan freigeben. Erst danach wird geschnitten gerendert.
`;

export interface CommandIo {
  log: (line: string) => void;
  error: (line: string) => void;
}

export interface CutCommandOptions {
  /** Baut den Aufruf von Claude Code. In Tests durch eine Attrappe ersetzt. */
  invoker?: (settings: StudioConfig['cutting']['claude']) => ClaudeInvoke;
}

interface Context {
  root: string;
  config: StudioConfig;
  io: CommandIo;
  options: CutCommandOptions;
}

const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');
const proposalCount = (count: number) => (count === 1 ? '1 Vorschlag' : `${count} Vorschläge`);
const summaryLine = (summary: CutPlanSummary) =>
  `${proposalCount(summary.total)} (${summary.open} offen, ${summary.remove} entfernen, ${summary.keep} behalten)`;

function lengthLine(summary: CutPlanSummary): string {
  const parts = [`${decimal(summary.sourceSec, 1)} s ungeschnitten`, `${decimal(summary.markedSec, 1)} s mit den vorgemerkten Schnitten`];
  if (summary.open > 0) parts.push(`${decimal(summary.previewSec, 1)} s, wenn auch alle offenen Vorschläge angewendet werden`);
  return parts.join(', ');
}

/** Sagt, was als Nächstes zu tun ist. Der Weg zur Freigabe soll nie geraten werden müssen. */
function nextSteps(slug: string, state: CutPlanState): string[] {
  const {summary, plan} = state;
  if (plan.approval.status === 'freigegeben') {
    return [`Der Plan ist freigegeben. Rendern: studio render ${slug} (Entwurf: --draft, ohne Schnitte: --uncut)`];
  }
  if (summary.total === 0) {
    return [`Es gibt nichts zu schneiden. Rendern: studio render ${slug}`];
  }
  if (summary.open > 0) {
    return [
      'Nächste Schritte:',
      `  Ansehen:      studio cut show ${slug}`,
      `  Vorschau:     studio render ${slug} --draft --cut-preview   (gekennzeichneter Entwurf mit allen offenen Vorschlägen)`,
      `  Entscheiden:  studio cut remove ${slug} <nr> ...   oder   studio cut keep ${slug} <nr> ...   (--all: alle offenen)`,
      `  Freigeben:    studio cut approve ${slug}   (erst wenn alles entschieden ist)`,
    ];
  }
  return [`Alles ist entschieden. Freigeben: studio cut approve ${slug}   (vorher ansehen: studio render ${slug} --draft --cut-preview)`];
}

function printState(context: Context, slug: string, state: CutPlanState): void {
  context.io.log(`  Stand:   ${summaryLine(state.summary)}`);
  context.io.log(`  Länge:   ${lengthLine(state.summary)}`);
  for (const line of nextSteps(slug, state)) context.io.log(line);
}

function usageError(context: Context, message: string): number {
  context.io.error(`${message}\n\n${CUT_USAGE}`);
  return 2;
}

const MISSING_PROJECT = 'Bitte eine Projektkennung angeben (siehe "studio list").';

/** "3", "03", "s3" und "S03" meinen alle den Vorschlag s03. */
function proposalId(value: string): string | null {
  const match = /^s?(\d{1,4})$/i.exec(value.trim());
  return match ? `s${String(Number(match[1])).padStart(2, '0')}` : null;
}

/** Sekunden mit Punkt oder Komma. undefined: nicht angegeben, null: keine gültige Zahl. */
function seconds(value: string | undefined): number | null | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value.trim().replace(',', '.'));
  return value.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

async function propose(context: Context, args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({args, options: {claude: {type: 'boolean'}}, allowPositionals: true});
  if (positionals.length !== 1) return usageError(context, MISSING_PROJECT);
  const [slug] = positionals;
  const {root, config, io} = context;

  let analyze: ClaudeInvoke | undefined;
  if (values.claude) {
    io.log('Frage zusätzlich Claude. Dabei verlässt nur der Text des Transkripts mit Satznummern den Rechner, kein Bild und kein Ton.');
    analyze = (context.options.invoker ?? claudeInvoker)(config.cutting.claude);
  }
  const result = await proposeCuts(root, config, slug, {analyze});
  const paths = projectPaths(root, slug);

  io.log(`Schnittplan für "${slug}" ${result.created ? 'angelegt' : 'aktualisiert'}: ${summaryLine(result.summary)}`);
  if (result.archivedTo !== null) {
    io.log(`  Der bisherige Plan gehörte zu einem älteren Transkript und liegt jetzt hier: ${result.archivedTo}`);
  }
  io.log(`  Stille:          ${result.quiet.length === 1 ? '1 Stelle' : `${result.quiet.length} Stellen`} im Ton gemessen (${paths.quietJson})`);
  if (result.analysis === null) {
    io.log('  Claude-Analyse:  nicht angefragt, nur lokale Regeln (anfragen mit --claude)');
  } else if (result.analysis.ok) {
    const fromClaude = result.plan.proposals.filter((proposal) => proposal.source === 'claude').length;
    const {highlights, overlays} = result.plan.analysis;
    io.log(
      `  Claude-Analyse:  ${proposalCount(fromClaude)}, dazu ${highlights.length} starke ${highlights.length === 1 ? 'Aussage' : 'Aussagen'} ` +
        `und ${overlays.length} ${overlays.length === 1 ? 'Idee' : 'Ideen'} für Texteinblendungen${result.analysis.attempts > 1 ? ' (im zweiten Anlauf)' : ''}`,
    );
  } else {
    io.log(`  Claude-Analyse:  fehlgeschlagen, es bleibt bei den lokalen Regeln. Grund: ${result.analysis.message}`);
  }
  io.log(`  Länge:           ${lengthLine(result.summary)}`);
  io.log(`  Plan:            ${paths.cutPlanFile}`);
  io.log(`  Prüfansicht:     ${paths.cutReviewFile}`);
  for (const line of nextSteps(slug, result)) io.log(line);
  return 0;
}

async function show(context: Context, args: string[]): Promise<number> {
  const {positionals} = parseArgs({args, allowPositionals: true});
  if (positionals.length !== 1) return usageError(context, MISSING_PROJECT);
  const [slug] = positionals;
  const state = await readCutPlan(context.root, context.config, slug);
  if (state.outdated) {
    context.io.log(
      `Achtung: Dieser Schnittplan gehört zu einem älteren Transkript. Er wird nicht mehr angewendet. Neu anlegen mit: studio cut propose ${slug}\n`,
    );
  }
  context.io.log(state.text);
  context.io.log('');
  for (const line of state.outdated ? [] : nextSteps(slug, state)) context.io.log(line);
  return 0;
}

const decide = (decision: 'entfernt' | 'behalten') => async (context: Context, args: string[]): Promise<number> => {
  const {values, positionals} = parseArgs({args, options: {all: {type: 'boolean'}}, allowPositionals: true});
  if (positionals.length === 0) return usageError(context, MISSING_PROJECT);
  const [slug, ...numbers] = positionals;
  if (numbers.length === 0 && !values.all) {
    return usageError(context, 'Bitte die Nummern der Vorschläge angeben (zum Beispiel s01 s03) oder --all für alle offenen.');
  }
  const ids = numbers.map(proposalId);
  const invalid = numbers.filter((_, position) => ids[position] === null);
  if (invalid.length > 0) {
    return usageError(context, `Das ist keine Nummer eines Vorschlags: ${invalid.join(', ')}. Erwartet wird zum Beispiel s01 oder 1.`);
  }
  // Mit --all und Nummern zusammen gelten die Nummern und zusätzlich alle noch offenen.
  let state = numbers.length > 0 ? await decideCuts(context.root, context.config, slug, ids as string[], decision) : null;
  if (values.all) state = await decideCuts(context.root, context.config, slug, 'alle', decision);
  context.io.log(decision === 'entfernt' ? 'Zum Entfernen vorgemerkt.' : 'Abgelehnt, die Passage bleibt im Video.');
  printState(context, slug, state!);
  return 0;
};

async function set(context: Context, args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({args, options: {start: {type: 'string'}, end: {type: 'string'}}, allowPositionals: true});
  if (positionals.length === 0) return usageError(context, MISSING_PROJECT);
  const [slug, number, ...extra] = positionals;
  const id = number === undefined ? null : proposalId(number);
  if (id === null || extra.length > 0) {
    return usageError(context, 'Bitte genau eine Nummer eines Vorschlags angeben, zum Beispiel: studio cut set mein-video s02 --start 12,4');
  }
  const start = seconds(values.start);
  const end = seconds(values.end);
  if (start === null || end === null || (start === undefined && end === undefined)) {
    return usageError(context, 'Bitte --start und/oder --end in Sekunden angeben, zum Beispiel --start 12,4 --end 13,1.');
  }
  const current = (await readCutPlan(context.root, context.config, slug)).plan.proposals.find((proposal) => proposal.id === id);
  if (current === undefined) throw new Error(`Diesen Vorschlag gibt es im Schnittplan nicht: ${id}`);

  const range = {startSec: start ?? current.startSec, endSec: end ?? current.endSec};
  const state = await setCutRange(context.root, context.config, slug, id, range);
  context.io.log(`${id} reicht jetzt von ${decimal(range.startSec, 2)} s bis ${decimal(range.endSec, 2)} s (${decimal(range.endSec - range.startSec, 1)} s).`);
  for (const warning of state.warnings) context.io.log(`  Hinweis: ${warning}`);
  printState(context, slug, state);
  return 0;
}

async function add(context: Context, args: string[]): Promise<number> {
  const {values, positionals} = parseArgs({
    args,
    options: {start: {type: 'string'}, end: {type: 'string'}, reason: {type: 'string'}},
    allowPositionals: true,
  });
  if (positionals.length !== 1) return usageError(context, MISSING_PROJECT);
  const [slug] = positionals;
  const start = seconds(values.start);
  const end = seconds(values.end);
  if (start === undefined || start === null || end === undefined || end === null) {
    return usageError(context, 'Ein eigener Schnitt braucht --start und --end in Sekunden, zum Beispiel --start 12,4 --end 13,1.');
  }
  const state = await addManualCut(context.root, context.config, slug, {startSec: start, endSec: end, reason: values.reason ?? ''});
  context.io.log(`Eigener Schnitt ${state.id} aufgenommen: ${decimal(start, 2)} s bis ${decimal(end, 2)} s, zum Entfernen vorgemerkt.`);
  for (const warning of state.warnings) context.io.log(`  Hinweis: ${warning}`);
  printState(context, slug, state);
  return 0;
}

async function approve(context: Context, args: string[]): Promise<number> {
  const {positionals} = parseArgs({args, allowPositionals: true});
  if (positionals.length !== 1) return usageError(context, MISSING_PROJECT);
  const [slug] = positionals;
  const state = await approveCutPlan(context.root, context.config, slug);
  context.io.log(`Schnittplan von "${slug}" freigegeben: ${summaryLine(state.summary)}`);
  context.io.log(`  Länge:           ${decimal(state.summary.sourceSec, 1)} s ungeschnitten, ${decimal(state.summary.markedSec, 1)} s geschnitten`);
  context.io.log(`  Freigabestand:   ${state.snapshot}`);
  context.io.log('  Jede spätere Änderung am Plan nimmt die Freigabe wieder zurück.');
  for (const line of nextSteps(slug, state)) context.io.log(line);
  return 0;
}

const COMMANDS: Record<string, (context: Context, args: string[]) => Promise<number>> = {
  propose,
  show,
  remove: decide('entfernt'),
  keep: decide('behalten'),
  set,
  add,
  approve,
};

export async function runCutCommand(
  root: string,
  config: StudioConfig,
  args: string[],
  io: CommandIo,
  options: CutCommandOptions = {},
): Promise<number> {
  const [subcommand, ...rest] = args;
  const command = subcommand === undefined ? undefined : COMMANDS[subcommand];
  const context: Context = {root, config, io, options};
  if (command === undefined) {
    return usageError(context, subcommand === undefined ? 'Bitte einen Befehl für den Schnittplan angeben.' : `Unbekannter Befehl: cut ${subcommand}`);
  }
  return command(context, rest);
}
