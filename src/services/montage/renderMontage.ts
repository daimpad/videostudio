import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import type {ExportReport} from '../../shared/exportReport';
import {MONTAGE_COMPOSITION_ID} from '../../shared/format';
import {montageCutPoints} from '../../shared/montageTimeline';
import {buildSrtCues, toSrt} from '../../shared/srt';
import {finalizeFile, writeJsonAtomic} from '../files';
import {projectPaths} from '../paths';
import {runQc} from '../qc/runQc';
import {versionedName} from '../render/outputNames';
import {openInStudio, type PreviewOptions} from '../render/preview';
import {exportReportBase, renderComposition, type RenderStage} from '../render/renderCore';
import type {RenderProjectResult} from '../render/renderProject';
import {assertStillTimes, renderStillFrames} from '../render/renderStills';
import {prepareMontage} from './prepareMontage';

/**
 * Vorschau, Standbild, Entwurf und Export einer Montage. Der Weg ist derselbe wie bei einem einzelnen Video
 * (renderCore, renderStills, preview), gerendert wird die Komposition Montage.
 * Die Arbeitskopien der Clips und das Tonmaterial werden nur gelesen. Geschrieben wird in den Ordner der Montage,
 * nach analysis/<name>/ und output/<name>/.
 */

export interface RenderMontageOptions {
  /**
   * Schneller, verkleinerter Entwurf in projects/<name>/renders statt des fertigen Videos in output/.
   * Ein Entwurf entsteht auch ohne Freigabe und ist dann im Bild gekennzeichnet. Das fertige Video verlangt die Freigabe.
   */
  draft?: boolean;
  /** Ordner mit dem Python-Paket und der Umgebung `.venv`, für den Gleichlauf der Untertitel in der Qualitätsprüfung. */
  pythonDir?: string;
  onProgress?: (stage: RenderStage, percent: number) => void;
}

/** Ein Pfad so, wie er in Berichten steht: unter der Projektwurzel, mit Schrägstrichen. */
const relativePath = (root: string, file: string) => path.relative(root, file).split(path.sep).join('/');
const workingPath = (root: string, project: string) => relativePath(root, projectPaths(root, project).workingVideo);

export async function renderMontage(root: string, config: StudioConfig, slug: string, options: RenderMontageOptions = {}): Promise<RenderProjectResult> {
  const started = Date.now();
  const draft = options.draft ?? false;
  options.onProgress?.('vorbereiten', 0);
  const prepared = await prepareMontage(root, config, slug, {strict: !draft});
  const {state, props, timeline} = prepared;
  const {paths, montage} = state;
  const cutPoints = montageCutPoints(timeline);
  const warnings = [...prepared.warnings];
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-montage-'));
  let result: RenderProjectResult;

  try {
    const prefix = draft ? `${slug}-entwurf` : slug;
    const targetDir = draft ? paths.rendersDir : paths.outputDir;
    const core = await renderComposition({
      root,
      config,
      compositionId: MONTAGE_COMPOSITION_ID,
      // Gerendert wird der unveränderte Originalton. Musik, Geräusche und Lautstärken mischt danach FFmpeg.
      inputProps: props,
      audio: prepared.audio,
      sound:
        prepared.sound === null
          ? null
          : {
              base: prepared.clipAudio,
              clipGains: prepared.sound.clipGains,
              tracks: prepared.sound.tracks.map(({path: file, channels, startSec, fromSec, durationSec, gainDb, fadeInSec, fadeOutSec}) => ({
                file,
                channels,
                startSec,
                fromSec,
                durationSec,
                gainDb,
                fadeInSec,
                fadeOutSec,
              })),
            },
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

    // Die Untertitel entstehen aus den Transkripten der Clips mit den Zeiten des fertigen Videos.
    let subtitles: string | null = null;
    if (!draft && prepared.transcript !== null && prepared.transcript.words.length > 0) {
      const candidate = path.join(targetDir, versionedName(prefix, core.exportVersion, 'srt'));
      const temporary = path.join(tempDir, 'untertitel.srt');
      await fs.writeFile(temporary, toSrt(buildSrtCues(prepared.transcript.words, prepared.transcript.sentences)), 'utf8');
      await finalizeFile(temporary, candidate);
      subtitles = candidate;
    }

    // Die Adressen der Videos und Bilder gelten nur während des Laufs. Im Bericht steht stattdessen, welche Dateien gemeint waren.
    const materialPath = (file: string) => relativePath(root, path.join(paths.materialDir, file));
    await writeJsonAtomic(core.propsFile, {
      ...props,
      clips: props.clips.map((clip) => ({
        ...clip,
        videoSrc: workingPath(root, clip.project),
        ...(clip.images === undefined ? {} : {images: clip.images.map((image) => ({...image, src: materialPath(image.file)}))}),
      })),
    });
    const shownEffects = state.check.effects.flatMap(({id, kind, clip, startSec, durationSec}) =>
      startSec === null || durationSec === null ? [] : [{id, kind, clip, startSec, durationSec}],
    );
    const shownImages = state.check.images.flatMap(({id, clip, file, startSec, durationSec}) =>
      startSec === null || durationSec === null ? [] : [{id, clip, file: materialPath(file), startSec, durationSec}],
    );
    const report: ExportReport = {
      ...exportReportBase(core, {project: slug, draft, subtitles, warnings, started}),
      montage: {
        approved: prepared.approved,
        approvedAt: state.approval.approved ? state.approval.approvedAt : null,
        fingerprint: state.current.fingerprint,
        clips: timeline.segments.map((segment, position) => ({
          id: segment.clipId,
          project: segment.project,
          startSec: state.check.clips[position].startSec,
          endSec: state.check.clips[position].endSec,
          fromFrame: segment.fromFrame,
          sourceFromFrame: segment.sourceFromFrame,
          durationInFrames: segment.durationInFrames,
          ...(segment.speed === undefined ? {} : {speed: segment.speed}),
          ...(segment.still ? {still: true} : {}),
        })),
        cutPointsSec: cutPoints,
        fadeMs: core.fadeMs,
        ...(shownEffects.length === 0 ? {} : {effects: shownEffects}),
        ...(shownImages.length === 0 ? {} : {images: shownImages}),
        ...(montage.captions === undefined ? {} : {captions: montage.captions.style}),
        ...(prepared.sound === null
          ? {}
          : {
              sound: {
                clipGains: prepared.sound.clipGains,
                tracks: prepared.sound.tracks.map(({id, path: file, startSec, fromSec, durationSec, gainDb, fadeInSec, fadeOutSec}) => ({
                  id,
                  file: relativePath(root, file),
                  startSec,
                  fromSec,
                  durationSec,
                  gainDb,
                  fadeInSec,
                  fadeOutSec,
                })),
              },
            }),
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

export interface MontageStillsOptions {
  /** Bekommt die Hinweise aus der Vorbereitung, zum Beispiel auf die fehlende Freigabe. */
  onWarnings?: (warnings: string[]) => void;
}

/**
 * Rendert einzelne Bilder der Montage als PNG nach projects/<name>/renders. Die Zeiten sind Sekunden im fertigen Video.
 * Ohne Freigabe ist das Bild gekennzeichnet.
 */
export async function renderMontageStills(
  root: string,
  config: StudioConfig,
  slug: string,
  timesSec: number[],
  options: MontageStillsOptions = {},
): Promise<string[]> {
  assertStillTimes(timesSec);
  const prepared = await prepareMontage(root, config, slug);
  options.onWarnings?.(prepared.warnings);
  try {
    return await renderStillFrames(
      {
        root,
        config,
        compositionId: MONTAGE_COMPOSITION_ID,
        inputProps: prepared.props,
        rendersDir: prepared.state.paths.rendersDir,
        prefixFor: (timeSec) => `${slug}-bild-${timeSec.toFixed(2)}s`,
      },
      timesSec,
    );
  } finally {
    await prepared.server.close();
  }
}

/**
 * Öffnet die Montage im Remotion Studio: dasselbe Bild wie beim Export, mit Zeitleiste zum Durchsehen.
 * Läuft, bis das Studio beendet wird (Strg+C). Änderungen an der Schnittliste brauchen einen Neustart.
 */
export async function runMontagePreview(
  root: string,
  config: StudioConfig,
  slug: string,
  options: Pick<PreviewOptions, 'open' | 'port' | 'onLine' | 'onReady'> = {},
): Promise<void> {
  const prepared = await prepareMontage(root, config, slug);
  try {
    // Die Vorschau bekommt die Angaben mit Musik, Geräuschen und Lautstärken: Dort spielt die Komposition den Ton selbst.
    await openInStudio(root, prepared.state.paths.rendersDir, {props: prepared.previewProps, warnings: prepared.warnings}, options);
  } finally {
    await prepared.server.close();
  }
}
