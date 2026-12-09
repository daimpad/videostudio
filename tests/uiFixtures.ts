import fs from 'node:fs';
import path from 'node:path';
import type {CutPlanInfo, ProjectBundle} from '../src/shared/api';
import {createCutPlan, isOutdated, type CutDraft, type CutPlan} from '../src/shared/cutplan';
import {summarizeCutPlan} from '../src/shared/cutReview';
import {designSchema} from '../src/shared/design';
import {defaultEdit} from '../src/shared/edit';
import type {MediaInfo} from '../src/shared/media';
import {sourceFrameCount} from '../src/shared/renderProps';
import type {Transcript} from '../src/shared/transcript';
import {sampleTranscript} from './sampleTranscript';

/** Ein Projekt, wie es der Server an die Oberfläche liefert, für die Tests der Oberflächenlogik. */

export const FPS = 30;
export const NOW = '2026-12-07T10:00:00.000Z';
export const RULE_SETTINGS = {silenceThresholdDb: -30, silenceMinSec: 0.3, keepPauseSec: 0.4, minCutSec: 0.4};

const repoRoot = path.resolve(__dirname, '..');
export const sampleDesign = designSchema.parse(JSON.parse(fs.readFileSync(path.join(repoRoot, 'config', 'design.json'), 'utf8')));

/** Arbeitskopie von 6 Sekunden, hochkant, passend zu sampleTranscript(). */
export const sampleWorking: MediaInfo = {
  container: 'mov,mp4,m4a,3gp,3g2,mj2',
  durationSec: 6,
  sizeBytes: 1_000_000,
  bitRate: 1_000_000,
  video: {
    codec: 'h264',
    codedWidth: 1080,
    codedHeight: 1920,
    rotation: 0,
    displayWidth: 1080,
    displayHeight: 1920,
    orientation: 'portrait',
    nominalFps: 30,
    averageFps: 30,
    variableFrameRateSuspected: false,
    durationSec: 6,
    pixelFormat: 'yuv420p',
    colorSpace: 'bt709',
    colorTransfer: 'bt709',
    colorPrimaries: 'bt709',
    isHdr: false,
  },
  audio: {codec: 'aac', sampleRate: 48000, channels: 2},
};

/** Pause zwischen dem ersten und zweiten Satz von sampleTranscript(). */
export const pauseDraft: CutDraft = {kind: 'pause', source: 'regel', startSec: 0.6, endSec: 1.2, reason: 'Stille Sprechpause', text: '', sentenceIds: []};
/** Das Wort "macht" im zweiten Satz. */
export const wordDraft: CutDraft = {kind: 'fuellwort', source: 'regel', startSec: 1.8, endSec: 2.2, reason: 'Füllwort', text: 'macht', sentenceIds: []};
/** Der ganze dritte Satz. */
export const sentenceDraft: CutDraft = {
  kind: 'unnoetig',
  source: 'claude',
  startSec: 4.2,
  endSec: 6,
  reason: 'Wiederholt den Anfang',
  text: 'Du musst runter zählen.',
  sentenceIds: [3],
};

export function samplePlan(transcript: Transcript, drafts: CutDraft[] = [pauseDraft, wordDraft, sentenceDraft]): CutPlan {
  return createCutPlan({project: 'beispiel', transcript, settings: RULE_SETTINGS, drafts, now: NOW});
}

export function planInfo(plan: CutPlan, transcript: Transcript, working: MediaInfo = sampleWorking): CutPlanInfo {
  return {plan, summary: summarizeCutPlan(plan, sourceFrameCount(working, FPS), FPS), outdated: isOutdated(plan, transcript)};
}

export function sampleBundle(overrides: Partial<ProjectBundle> = {}): ProjectBundle {
  const transcript = overrides.transcript === undefined ? sampleTranscript() : overrides.transcript;
  return {
    project: {
      version: 1,
      id: 'beispiel',
      name: 'Beispiel',
      createdAt: NOW,
      source: {path: 'C:/Videos/beispiel.mp4', fileName: 'beispiel.mp4', sizeBytes: 2_000_000, modifiedMs: 0, sha256: 'a'.repeat(64)},
      sourceInfo: sampleWorking,
      workingInfo: sampleWorking,
      warnings: [],
      steps: {import: {status: 'done'}, transcribe: {status: transcript === null ? 'pending' : 'done'}},
    },
    working: sampleWorking,
    videoUrl: 'http://127.0.0.1:1/schluessel/projects/beispiel/media/working.mp4',
    transcript,
    corrections: [],
    edit: defaultEdit(),
    design: sampleDesign,
    cutPlan: null,
    outputs: [],
    missingAssets: [],
    ...overrides,
  };
}
