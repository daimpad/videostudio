import {constants} from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import type {CutMode} from '../../shared/cutplan';
import type {ExportReport} from '../../shared/exportReport';
import {COMPOSITION_ID} from '../../shared/format';
import {buildSrtCues, toSrt} from '../../shared/srt';
import {cutPointsSec, removedSec} from '../../shared/timeline';
import {finalizeFile, writeJsonAtomic} from '../files';
import {runQc, type RunQcResult} from '../qc/runQc';
import {versionedName} from './outputNames';
import {prepareRender} from './prepare';
import {exportReportBase, renderComposition, type RenderStage} from './renderCore';

export type {RenderStage} from './renderCore';

export interface RenderProjectOptions {
  /** Schneller, verkleinerter Entwurf in projects/<projekt>/renders statt des fertigen Videos in output/. */
  draft?: boolean;
  /**
   * Welche Schnitte gelten. Standard ist "freigegeben": Der freigegebene Schnittplan wird angewendet, ein nicht
   * freigegebener bricht den Lauf ab. "vorschau" zeigt die geplanten Schnitte gekennzeichnet und geht nur als Entwurf.
   * "ohne" rendert das ungeschnittene Video.
   */
  cuts?: CutMode;
  /** Ordner mit dem Python-Paket und der Umgebung `.venv`, für den Gleichlauf der Untertitel in der Qualitätsprüfung. */
  pythonDir?: string;
  onProgress?: (stage: RenderStage, percent: number) => void;
}

export interface RenderProjectResult {
  output: string;
  subtitles: string | null;
  reportFile: string;
  report: ExportReport;
  /** Die Qualitätsprüfung des fertigen Videos. null bei Entwürfen, wenn sie abgeschaltet ist oder nicht lief. */
  qc: RunQcResult | null;
  /** Warum die Qualitätsprüfung nicht lief. Der Export selbst ist dann trotzdem fertig. */
  qcError: string | null;
}

/**
 * Rendert ein Projekt als MP4 (H.264, AAC, 1080 x 1920, 30 fps).
 * Jeder Lauf bekommt eine neue Nummer, vorhandene Dateien werden nie überschrieben.
 * Die Arbeitskopie wird nur gelesen. Die fertige Datei wird mit ffprobe nachgemessen.
 * Geschnitten wird erst hier und nur nach Freigabe des Schnittplans. Die Schnittvorschau ist die einzige Ausnahme:
 * ein verkleinerter Entwurf im Projektordner, im Bild und im Dateinamen als nicht freigegeben gekennzeichnet.
 */
export async function renderProject(
  root: string,
  config: StudioConfig,
  slug: string,
  options: RenderProjectOptions = {},
): Promise<RenderProjectResult> {
  const started = Date.now();
  const draft = options.draft ?? false;
  const cutMode = options.cuts ?? 'freigegeben';
  if (cutMode === 'vorschau' && !draft) {
    throw new Error(`Die Schnittvorschau gibt es nur als Entwurf: studio render ${slug} --draft --cut-preview`);
  }
  options.onProgress?.('vorbereiten', 0);
  const prepared = await prepareRender(root, config, slug, {cuts: cutMode, strict: true});
  const {paths, props} = prepared;
  const cutPoints = cutPointsSec(prepared.timeline);
  const warnings = [...prepared.warnings];
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-export-'));
  let result: RenderProjectResult;

  try {
    const prefix = draft ? `${slug}-${prepared.cuts.review ? 'schnittvorschau' : 'entwurf'}` : slug;
    const targetDir = draft ? paths.rendersDir : paths.outputDir;
    const core = await renderComposition({
      root,
      config,
      compositionId: COMPOSITION_ID,
      inputProps: props,
      audio: prepared.working.audio !== null,
      draft,
      prefix,
      targetDir,
      analysisDir: paths.analysisDir,
      cutPoints,
      warnings,
      tempDir,
      started,
      onProgress: options.onProgress,
    });

    let subtitles: string | null = null;
    if (!draft) {
      const candidate = path.join(targetDir, versionedName(prefix, core.exportVersion, 'srt'));
      if (prepared.timeline.cuts.length > 0) {
        // Geschnittenes Video: Die Untertitel entstehen neu aus dem Transkript mit den Zeiten des fertigen Videos.
        if (prepared.transcript !== null) {
          const temporary = path.join(tempDir, 'untertitel.srt');
          await fs.writeFile(temporary, toSrt(buildSrtCues(prepared.transcript.words, prepared.transcript.sentences)), 'utf8');
          await finalizeFile(temporary, candidate);
          subtitles = candidate;
        }
      } else {
        try {
          await fs.copyFile(paths.transcriptSrt, candidate, constants.COPYFILE_EXCL);
          subtitles = candidate;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          // Ohne Transkript gibt es keine Untertiteldatei.
        }
      }
    }

    // Die Adresse des Videos gilt nur während des Laufs. Im Bericht steht stattdessen, welche Datei gemeint war.
    await writeJsonAtomic(core.propsFile, {...props, videoSrc: path.relative(root, paths.workingVideo).split(path.sep).join('/')});
    const report: ExportReport = {
      ...exportReportBase(core, {project: slug, draft, subtitles, warnings, started}),
      cuts: {
        mode: prepared.cuts.mode,
        approvedAt: prepared.approvedAt,
        applied: prepared.cuts.cuts,
        sourceDurationInFrames: prepared.timeline.sourceDurationInFrames,
        removedSec: removedSec(prepared.timeline),
        cutPointsSec: cutPoints,
        fadeMs: core.fadeMs,
      },
    };
    await writeJsonAtomic(core.reportFile, report);
    options.onProgress?.('pruefung', 100);
    result = {output: core.output, subtitles, reportFile: core.reportFile, report, qc: null, qcError: null};
  } finally {
    await prepared.server.close();
    await fs.rm(tempDir, {recursive: true, force: true});
  }

  // Die Qualitätsprüfung misst an der fertigen Datei. Scheitert sie selbst, bleibt der Export trotzdem gültig.
  if (!draft && config.qc.enabled) {
    try {
      result.qc = await runQc(root, config, slug, {
        exportVersion: result.report.exportVersion,
        pythonDir: options.pythonDir,
        onProgress: (percent) => options.onProgress?.('qualitaet', percent),
      });
    } catch (error) {
      result.qcError = (error as Error).message;
    }
  }
  return result;
}
