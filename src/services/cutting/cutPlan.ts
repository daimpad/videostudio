import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {analysisToPlan} from '../../shared/cutAnalysis';
import {
  addProposals,
  applyAnalysis,
  approvePlan,
  createCutPlan,
  cutPlanSchema,
  decideProposals,
  isOutdated,
  recordAnalysisFailure,
  replaceRuleProposals,
  setProposalRange,
  type CutPlan,
  type CutRuleSettings,
} from '../../shared/cutplan';
import {formatCutPlan, summarizeCutPlan, type CutPlanSummary} from '../../shared/cutReview';
import {checkCutRange, proposeRuleCuts, rangeContent} from '../../shared/cutRules';
import {OUTPUT_FORMAT} from '../../shared/format';
import {sourceFrameCount} from '../../shared/renderProps';
import {buildTimeline, type TimeRange} from '../../shared/timeline';
import type {Transcript} from '../../shared/transcript';
import {formatIssues} from '../../shared/validation';
import {probeFile} from '../ffmpeg/probe';
import {detectQuietRanges} from '../ffmpeg/silence';
import {finalizeFile, partialPath, writeJsonAtomic, writeTextAtomic} from '../files';
import {projectPaths, type ProjectPaths} from '../paths';
import {loadProject} from '../projects/store';
import {loadTranscript} from '../projects/transcript';
import {nextVersionIn, versionedName} from '../render/outputNames';
import {analyzeTranscript, type AnalysisResult, type ClaudeInvoke} from './claudeAnalysis';

/**
 * Der Schnittplan eines Projekts: vorschlagen, ansehen, entscheiden, Grenzen ändern, freigeben.
 * Hier wird nur der Plan geschrieben (projects/<projekt>/cutplan.json) und seine lesbare Ansicht (analysis/<projekt>/).
 * Die Arbeitskopie wird nur gelesen. Geschnitten wird erst beim Rendern und nur nach Freigabe.
 */

const FPS = OUTPUT_FORMAT.fps;

/** Dateinamen der abgelegten Stände in analysis/<projekt>/. */
const APPROVED_PREFIX = 'schnittplan-freigabe';
const OUTDATED_PREFIX = 'schnittplan-veraltet';

export interface CutPlanState {
  plan: CutPlan;
  transcript: Transcript;
  /** Länge der Arbeitskopie in Bildern. */
  sourceFrames: number;
  summary: CutPlanSummary;
  /** Der Plan als lesbarer Text, so wie er in analysis/<projekt>/schnittplan.txt steht. */
  text: string;
}

interface CutContext {
  slug: string;
  paths: ProjectPaths;
  transcript: Transcript;
  /**
   * Das Transkript mit dem letzten Bild der Arbeitskopie als Ende. Für die Regeln zählt, wo das Bild aufhört,
   * nicht die oft etwas längere Tonspur: Sonst bliebe nach einem Schnitt am Ende ein Rest stehen.
   */
  material: Transcript;
  sourceFrames: number;
}

export interface ChangeOptions {
  /** Zeitpunkt der Änderung. Nur in Tests gesetzt. */
  now?: string;
}

const timestamp = (options: ChangeOptions) => options.now ?? new Date().toISOString();

function ruleSettings(config: StudioConfig): CutRuleSettings {
  const {silenceThresholdDb, silenceMinSec, keepPauseSec, minCutSec} = config.cutting;
  return {silenceThresholdDb, silenceMinSec, keepPauseSec, minCutSec};
}

async function loadContext(root: string, config: StudioConfig, slug: string): Promise<CutContext> {
  await loadProject(root, slug);
  const paths = projectPaths(root, slug);
  const transcript = await loadTranscript(root, slug);
  if (transcript === null) {
    throw new Error(`Das Projekt "${slug}" ist noch nicht transkribiert. Der Schnittplan braucht das Transkript: studio transcribe ${slug}`);
  }
  try {
    await fs.access(paths.workingVideo);
  } catch {
    throw new Error(`Die Arbeitskopie von "${slug}" fehlt: ${paths.workingVideo}\nBitte das Video neu importieren.`);
  }
  const {info} = await probeFile(paths.workingVideo, config.tools.ffprobe);
  const sourceFrames = sourceFrameCount(info, FPS);
  return {slug, paths, transcript, material: {...transcript, durationSec: sourceFrames / FPS}, sourceFrames};
}

function stateOf(context: CutContext, plan: CutPlan): CutPlanState {
  return {
    plan,
    transcript: context.transcript,
    sourceFrames: context.sourceFrames,
    summary: summarizeCutPlan(plan, context.sourceFrames, FPS),
    text: formatCutPlan(plan, context.transcript, context.sourceFrames, FPS),
  };
}

/** Speichert den Plan und seine lesbare Ansicht. Ein ungültiger Plan wird nicht geschrieben. */
async function save(context: CutContext, plan: CutPlan): Promise<CutPlanState> {
  const state = stateOf(context, cutPlanSchema.parse(plan));
  await writeJsonAtomic(context.paths.cutPlanFile, state.plan);
  await writeTextAtomic(context.paths.cutReviewFile, `${state.text}\n`);
  return state;
}

/** Legt einen Stand unter der nächsten freien Nummer in analysis/<projekt>/ ab. Vorhandene Dateien werden nie ersetzt. */
async function archive(context: CutContext, prefix: string, state: CutPlanState): Promise<string> {
  const dir = context.paths.analysisDir;
  await fs.mkdir(dir, {recursive: true});
  const version = await nextVersionIn([dir], prefix);
  const files: [string, string][] = [
    [path.join(dir, versionedName(prefix, version, 'json')), `${JSON.stringify(state.plan, null, 2)}\n`],
    [path.join(dir, versionedName(prefix, version, 'txt')), `${state.text}\n`],
  ];
  for (const [file, content] of files) {
    await fs.writeFile(partialPath(file), content, 'utf8');
    await finalizeFile(partialPath(file), file);
  }
  return files[0][0];
}

/** Der gespeicherte Schnittplan, oder null, wenn es noch keinen gibt. */
export async function loadCutPlan(root: string, slug: string): Promise<CutPlan | null> {
  let content: string;
  try {
    content = await fs.readFile(projectPaths(root, slug).cutPlanFile, 'utf8');
  } catch {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (error) {
    throw new Error(`cutplan.json von "${slug}" ist kein gültiges JSON: ${(error as Error).message}`);
  }
  const result = cutPlanSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`cutplan.json von "${slug}" ist ungültig:\n${formatIssues(result.error)}`);
  }
  return result.data;
}

async function requirePlan(root: string, slug: string): Promise<CutPlan> {
  const plan = await loadCutPlan(root, slug);
  if (plan === null) {
    throw new Error(`Für "${slug}" gibt es noch keinen Schnittplan. Anlegen mit: studio cut propose ${slug}`);
  }
  return plan;
}

/** Zum Ändern muss der Plan zum aktuellen Transkript gehören, sonst passen Satznummern und Zeiten nicht mehr sicher. */
async function loadForChange(root: string, config: StudioConfig, slug: string): Promise<{context: CutContext; plan: CutPlan}> {
  const context = await loadContext(root, config, slug);
  const plan = await requirePlan(root, slug);
  if (isOutdated(plan, context.transcript)) {
    throw new Error(
      `Der Schnittplan von "${slug}" gehört zu einem älteren Transkript und lässt sich nicht mehr ändern. Neu anlegen mit: studio cut propose ${slug}`,
    );
  }
  return {context, plan};
}

export interface ProposeOptions extends ChangeOptions {
  /** Aufruf von Claude Code für die Analyse. Ohne ihn laufen nur die lokalen Regeln. */
  analyze?: ClaudeInvoke;
}

export interface ProposeResult extends CutPlanState {
  /** Wurde ein neuer Plan angelegt (statt eines vorhandenen ergänzt)? */
  created: boolean;
  /** Wohin ein Plan zu einem älteren Transkript beiseitegelegt wurde. */
  archivedTo: string | null;
  /** Die gemessenen stillen Stellen im Ton. */
  quiet: TimeRange[];
  /** Ergebnis der Claude-Analyse, null wenn sie nicht verlangt war. */
  analysis: AnalysisResult | null;
}

/**
 * Lässt die lokalen Regeln und auf Wunsch Claude Kürzungen vorschlagen und speichert sie als Schnittplan.
 * Ein vorhandener Plan wird ergänzt: Unveränderte Vorschläge behalten Nummer und Entscheidung, eigene Schnitte bleiben stehen.
 * Scheitert die Claude-Analyse, bleibt es bei den lokalen Regeln, und der Grund steht im Plan.
 */
export async function proposeCuts(root: string, config: StudioConfig, slug: string, options: ProposeOptions = {}): Promise<ProposeResult> {
  const now = timestamp(options);
  const context = await loadContext(root, config, slug);
  const {paths, transcript, material} = context;
  const settings = ruleSettings(config);

  const quiet = await detectQuietRanges(
    paths.workingVideo,
    {thresholdDb: settings.silenceThresholdDb, minSec: settings.silenceMinSec},
    material.durationSec,
    config.tools.ffmpeg,
  );
  await writeJsonAtomic(paths.quietJson, {
    version: 1,
    project: slug,
    measuredAt: now,
    file: path.relative(root, paths.workingVideo).split(path.sep).join('/'),
    thresholdDb: settings.silenceThresholdDb,
    minSec: settings.silenceMinSec,
    durationSec: material.durationSec,
    ranges: quiet,
  });

  let existing = await loadCutPlan(root, slug);
  let archivedTo: string | null = null;
  if (existing !== null && isOutdated(existing, transcript)) {
    archivedTo = await archive(context, OUTDATED_PREFIX, stateOf(context, existing));
    existing = null;
  }

  const drafts = proposeRuleCuts(material, quiet, settings);
  let plan = existing === null ? createCutPlan({project: slug, transcript, settings, drafts, now}) : replaceRuleProposals(existing, drafts, settings, now);

  let analysis: AnalysisResult | null = null;
  if (options.analyze) {
    analysis = await analyzeTranscript(transcript, options.analyze);
    if (analysis.ok) {
      const converted = analysisToPlan(analysis.response, material, quiet, settings);
      plan = applyAnalysis(plan, converted.drafts, {status: 'ok', at: now, message: null, ...converted.analysis}, now);
    } else {
      plan = recordAnalysisFailure(plan, analysis.message, now);
    }
  }

  return {...(await save(context, plan)), created: existing === null, archivedTo, quiet, analysis};
}

/** Der Schnittplan zum Ansehen. `outdated` heißt: Er gehört zu einem älteren Transkript. */
export async function readCutPlan(root: string, config: StudioConfig, slug: string): Promise<CutPlanState & {outdated: boolean}> {
  const context = await loadContext(root, config, slug);
  const plan = await requirePlan(root, slug);
  return {...stateOf(context, plan), outdated: isOutdated(plan, context.transcript)};
}

/** Merkt Vorschläge zum Entfernen oder Behalten vor. "alle" meint alle, die noch nicht entschieden sind. */
export async function decideCuts(
  root: string,
  config: StudioConfig,
  slug: string,
  ids: string[] | 'alle',
  decision: 'entfernt' | 'behalten',
  options: ChangeOptions = {},
): Promise<CutPlanState> {
  const {context, plan} = await loadForChange(root, config, slug);
  return save(context, decideProposals(plan, ids, decision, timestamp(options)));
}

/** Bricht ab, wenn eine Grenze mitten in einem Wort oder außerhalb des Videos liegt. Liefert sonst die Hinweise. */
function checkedRange(context: CutContext, range: TimeRange): string[] {
  if (!(range.endSec > range.startSec)) {
    throw new Error('Das Ende des Schnitts muss nach dem Anfang liegen.');
  }
  const {errors, warnings} = checkCutRange(range, context.material);
  if (errors.length > 0) {
    throw new Error(`So lässt sich nicht schneiden:\n${errors.map((error) => `- ${error}`).join('\n')}`);
  }
  return warnings;
}

/** Ändert Anfang und Ende eines Vorschlags. Wortlaut und Satznummern werden an die neuen Grenzen angepasst. */
export async function setCutRange(
  root: string,
  config: StudioConfig,
  slug: string,
  id: string,
  range: TimeRange,
  options: ChangeOptions = {},
): Promise<CutPlanState & {warnings: string[]}> {
  const {context, plan} = await loadForChange(root, config, slug);
  const warnings = checkedRange(context, range);
  const next = setProposalRange(plan, id, range, timestamp(options), rangeContent(range, context.material));
  return {...(await save(context, next)), warnings};
}

/** Nimmt einen eigenen Schnitt auf. Er ist gleich zum Entfernen vorgemerkt, freigegeben werden muss er trotzdem. */
export async function addManualCut(
  root: string,
  config: StudioConfig,
  slug: string,
  cut: TimeRange & {reason: string},
  options: ChangeOptions = {},
): Promise<CutPlanState & {id: string; warnings: string[]}> {
  const {context, plan} = await loadForChange(root, config, slug);
  const range = {startSec: cut.startSec, endSec: cut.endSec};
  const warnings = checkedRange(context, range);
  const reason = cut.reason.trim() === '' ? 'Eigener Schnitt' : cut.reason.trim();
  const next = addProposals(
    plan,
    [{kind: 'manuell', source: 'nutzer', ...range, reason, ...rangeContent(range, context.material)}],
    'entfernt',
    timestamp(options),
  );
  return {...(await save(context, next)), id: `s${String(plan.nextNumber).padStart(2, '0')}`, warnings};
}

/**
 * Gibt den Schnittplan frei. Das geht erst, wenn jeder Vorschlag entschieden ist und vom Video etwas übrig bleibt.
 * Der freigegebene Stand wird zusätzlich nummeriert abgelegt, damit nachvollziehbar bleibt, was freigegeben wurde.
 */
export async function approveCutPlan(
  root: string,
  config: StudioConfig,
  slug: string,
  options: ChangeOptions = {},
): Promise<CutPlanState & {snapshot: string}> {
  const {context, plan} = await loadForChange(root, config, slug);
  const approved = approvePlan(plan, timestamp(options));
  // Wirft, wenn die Schnitte das ganze Video entfernen würden.
  buildTimeline(context.sourceFrames, FPS, approved.proposals.filter((proposal) => proposal.decision === 'entfernt'));
  const state = await save(context, approved);
  return {...state, snapshot: await archive(context, APPROVED_PREFIX, state)};
}
