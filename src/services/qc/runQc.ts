import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {exportReportSchema, type ExportReport} from '../../shared/exportReport';
import {OUTPUT_FORMAT} from '../../shared/format';
import {croppedFraction} from '../../shared/framing';
import type {MediaInfo} from '../../shared/media';
import {montageOverview, montagePropsSchema} from '../../shared/montageProps';
import {overallStatus, QC_CHECK_IDS, qcReportSchema, type QcCheck, type QcCheckId, type QcReport} from '../../shared/qc';
import {talkingHeadPropsSchema, type TalkingHeadProps} from '../../shared/renderProps';
import {run} from '../exec';
import {probeFile, probeFrameDurations} from '../ffmpeg/probe';
import {writeJsonAtomic} from '../files';
import {projectPaths, type ProjectPaths} from '../paths';
import {buildMeasureArgs, parseLoudnormReport} from '../render/loudness';
import {nextVersion, versionedName} from '../render/outputNames';
import {CODE_ROOT} from '../render/prepare';
import {verifyExport} from '../render/verify';
import {audioCheck, failedCheck, formatCheck, framingCheck, overlayCheck, pictureFaultCheck, runCheck} from './checks';
import {measureFrames} from './frameCheck';
import {effectShare, type FrameSource} from './frames';
import {detectPictureFaults, OUTPUT_FAULTS, plannedStills, SOURCE_FAULTS, unexplainedFaultsAcross, type PictureFault} from './picture';
import {captionWords, hearWords, syncCheck, syncStatistics, SyncUnavailableError} from './sync';

/**
 * Qualitätsprüfung eines fertigen Exports. Gemessen wird an der Datei in output/, verglichen wird mit dem, was der
 * Export zeigen sollte (Angaben zum Rendern, Exportbericht) und mit der Arbeitskopie. Alles wird nur gelesen,
 * geschrieben wird allein der Bericht analysis/<projekt>/<name>.qc.json. Ein erneuter Lauf ersetzt ihn.
 * Bei einer Montage stammt das Bild aus mehreren Arbeitskopien: Jeder Ausschnitt wird mit der Arbeitskopie und dem
 * Bildausschnitt seines eigenen Clips verglichen. Ob ein Export eine Montage ist, steht in seinem Exportbericht.
 */

export interface RunQcOptions {
  /** Nummer des Exports. Ohne Angabe der neueste. */
  exportVersion?: number;
  /** Ordner mit dem Python-Paket und der Umgebung `.venv`. Standard: der Ordner neben dem Programmcode. */
  pythonDir?: string;
  onProgress?: (percent: number) => void;
}

export interface RunQcResult {
  reportFile: string;
  report: QcReport;
}

const exists = (file: string) => fs.access(file).then(() => true, () => false);
const finiteOrNull = (value: number) => (Number.isFinite(value) ? value : null);
const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

/** Die Nummer des neuesten fertigen Videos oder null, wenn es noch keins gibt. */
async function latestExport(paths: ProjectPaths, slug: string): Promise<number | null> {
  const names = await fs.readdir(paths.outputDir).catch(() => [] as string[]);
  const highest = nextVersion(names.filter((name) => name.endsWith('.mp4')), slug) - 1;
  return highest > 0 ? highest : null;
}

/** Die Angaben, mit denen der Export gerendert wurde. Exporte aus der Zeit vor dem Schnittplan kennen noch keine Abschnitte. */
function readProps(raw: unknown): TalkingHeadProps {
  const value = raw as {durationInFrames?: unknown};
  return talkingHeadPropsSchema.parse({
    segments: [{fromFrame: 0, sourceFromFrame: 0, durationInFrames: value.durationInFrames}],
    review: null,
    ...(raw as object),
  });
}

/** Anteile des Gesamtlaufs je Schritt, nach gemessener Dauer am echten Material. Zusammen 100. */
const SHARE = {format: 5, ton: 10, bildfehler: 25, bilder: 30, untertitel: 30} as const;

export async function runQc(root: string, config: StudioConfig, slug: string, options: RunQcOptions = {}): Promise<RunQcResult> {
  const started = Date.now();
  const paths = projectPaths(root, slug);
  const exportVersion = options.exportVersion ?? (await latestExport(paths, slug));
  if (exportVersion === null) {
    throw new Error(`Zu "${slug}" gibt es noch kein fertiges Video. Erst exportieren: studio render ${slug}`);
  }
  const exportFile = versionedName(slug, exportVersion, 'mp4');
  const output = path.join(paths.outputDir, exportFile);
  if (!(await exists(output))) {
    throw new Error(`Den Export Nummer ${exportVersion} gibt es nicht: ${output}`);
  }
  const exportReportFile = path.join(paths.analysisDir, versionedName(slug, exportVersion, 'export.json'));
  const propsFile = path.join(paths.analysisDir, versionedName(slug, exportVersion, 'props.json'));
  if (!(await exists(exportReportFile))) {
    throw new Error(`Zu ${exportFile} fehlt der Exportbericht (${exportReportFile}). Ohne ihn steht nicht fest, was das Video zeigen soll.`);
  }
  if (!(await exists(propsFile))) {
    throw new Error(`Zu ${exportFile} fehlen die Angaben zum Rendern (${propsFile}). Ohne sie steht nicht fest, was das Video zeigen soll.`);
  }
  const exportReport: ExportReport = exportReportSchema.parse(await readJson(exportReportFile));
  const rawProps = await readJson(propsFile);
  /** Die Angaben einer Montage. null bei einem einzelnen Video. */
  const montageProps = exportReport.montage === undefined ? null : montagePropsSchema.parse(rawProps);
  // Kontrollbilder und Einblendungen werden bei beiden aus derselben Form geplant.
  const props = montageProps === null ? readProps(rawProps) : montageOverview(montageProps);
  /** Die Arbeitskopien, aus denen das Video stammt: eine beim einzelnen Video, je Clip-Projekt eine bei der Montage. */
  const workingFiles = new Map<string, string>();
  if (montageProps === null) {
    workingFiles.set(slug, paths.workingVideo);
  } else {
    for (const clip of montageProps.clips) workingFiles.set(clip.project, projectPaths(root, clip.project).workingVideo);
  }
  for (const [project, file] of workingFiles) {
    if (await exists(file)) continue;
    throw new Error(
      montageProps === null
        ? `Die Arbeitskopie des Projekts fehlt (${file}). Ohne sie lässt sich das Bild nicht vergleichen.`
        : `Die Arbeitskopie des Clips "${project}" fehlt (${file}). Ohne sie lässt sich das Bild nicht vergleichen.`,
    );
  }
  const {ffmpeg, ffprobe} = config.tools;
  const fps = exportReport.settings.fps;

  let done = 0;
  const advance = (share: number, part = 100) => options.onProgress?.(Math.min(100, Math.round(done + (share * part) / 100)));
  const finish = (share: number) => {
    done += share;
    options.onProgress?.(Math.min(100, Math.round(done)));
  };
  options.onProgress?.(0);

  const checks = new Map<QcCheckId, QcCheck>();
  /** Führt einen Prüfschritt aus. Scheitert er, steht das im Bericht, und die übrigen Schritte laufen weiter. */
  const step = async (ids: QcCheckId[], share: number, work: () => Promise<QcCheck[]>) => {
    try {
      for (const check of await work()) checks.set(check.id, check);
    } catch (error) {
      for (const id of ids) checks.set(id, failedCheck(id, error));
    }
    finish(share);
  };

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-qc-'));
  try {
    const {info} = await probeFile(output, ffprobe);
    const workingInfo = new Map<string, MediaInfo>();
    for (const [project, file] of workingFiles) workingInfo.set(project, (await probeFile(file, ffprobe)).info);
    const durationSec = info.video?.durationSec ?? info.durationSec;
    /** Montage: woher jeder Ausschnitt stammt, mit Tempo, Standbild, Effekten und Bildern. */
    const clipSources: FrameSource[] | undefined = montageProps?.clips.map(
      ({fromFrame, sourceFromFrame, durationInFrames, project, source, framing, speed, still, effects, images}) => ({
        fromFrame,
        sourceFromFrame,
        durationInFrames,
        working: workingFiles.get(project)!,
        source,
        framing,
        speed,
        still,
        effects,
        images,
      }),
    );
    // Eine Montage hat Ton, sobald einer ihrer Clips Ton hat.
    const audioExpected = [...workingInfo.values()].some((working) => working.audio !== null);

    await step(['format'], SHARE.format, async () => {
      const problems = verifyExport(
        info,
        {width: exportReport.settings.width, height: exportReport.settings.height, fps, durationInFrames: exportReport.settings.durationInFrames, audio: audioExpected},
        await probeFrameDurations(output, ffprobe),
      );
      return [
        formatCheck(problems, {
          width: info.video?.displayWidth ?? 0,
          height: info.video?.displayHeight ?? 0,
          fps: info.video?.nominalFps ?? 0,
          durationSec,
          videoCodec: info.video?.codec ?? 'unbekannt',
          audioCodec: info.audio?.codec ?? null,
        }),
      ];
    });

    await step(['ton'], SHARE.ton, async () => {
      const loudness = exportReport.loudness;
      // Ohne Zielwert im Exportbericht wurde die Lautheit bei diesem Export nicht angepasst (abgeschaltet oder stiller Ton).
      const adjusted = loudness !== null && loudness.outputLufs !== null;
      const target = adjusted ? {targetLufs: loudness.targetLufs, truePeakDb: loudness.truePeakLimitDb ?? config.export.loudness.truePeakDb} : null;
      if (!audioExpected || info.audio === null) return [audioCheck({expected: audioExpected, levels: null, target, toleranceLu: config.qc.loudnessToleranceLu})];
      const measurement = parseLoudnormReport((await run(ffmpeg, buildMeasureArgs(output, config.export.loudness))).stderr);
      if (!measurement) throw new Error('FFmpeg hat keinen Messbericht zur Lautheit geliefert.');
      const levels = {
        integratedLufs: finiteOrNull(measurement.inputI),
        truePeakDb: finiteOrNull(measurement.inputTp),
        rangeLu: finiteOrNull(measurement.inputLra),
      };
      return [audioCheck({expected: true, levels, target, toleranceLu: config.qc.loudnessToleranceLu})];
    });

    await step(['bildfehler'], SHARE.bildfehler, async () => {
      const found = await detectPictureFaults(output, OUTPUT_FAULTS, durationSec, ffmpeg);
      // Die Arbeitskopien werden nur durchsucht, wenn es etwas zu erklären gibt.
      const sourceFaults = new Map<string, PictureFault[]>();
      if (found.length > 0) {
        for (const [project, file] of workingFiles) {
          const working = workingInfo.get(project)!;
          // In einer Zeitlupe steht das Bild im fertigen Video länger still als im Clip: Dort zählen schon entsprechend kürzere Stellen.
          const slowest = Math.min(1, ...(montageProps?.clips ?? []).filter((clip) => clip.project === project).map((clip) => clip.speed ?? 1));
          const settings = {...SOURCE_FAULTS, freezeMinSec: SOURCE_FAULTS.freezeMinSec * slowest};
          sourceFaults.set(project, await detectPictureFaults(file, settings, working.video?.durationSec ?? working.durationSec, ffmpeg));
        }
      }
      // Jeder gezeigte Abschnitt wird mit den Befunden seiner eigenen Arbeitskopie erklärt.
      const shown =
        montageProps === null
          ? props.segments.map((segment) => ({...segment, faults: sourceFaults.get(slug) ?? []}))
          : montageProps.clips.map(({fromFrame, sourceFromFrame, durationInFrames, project, speed, still}) => ({
              fromFrame,
              sourceFromFrame,
              durationInFrames,
              speed,
              still,
              faults: sourceFaults.get(project) ?? [],
            }));
      return [pictureFaultCheck({found, unexplained: unexplainedFaultsAcross(found, shown, fps), planned: plannedStills(found, shown, fps)})];
    });

    await step(['bildausschnitt', 'einblendungen'], SHARE.bilder, async () => {
      const {frames, effectFrames, unverifiableProbes} = await measureFrames({
        ffmpeg,
        output,
        working: paths.workingVideo,
        props,
        clips: clipSources,
        fps,
        format: OUTPUT_FORMAT,
        tempDir,
        controlFrames: config.qc.controlFrames,
        maxCaptionPages: config.qc.maxCaptionPages,
        onProgress: (percent) => advance(SHARE.bilder, percent),
      });
      // Einzelnes Video: der Grundausschnitt und der stärkste Zoom. Montage: der kleinste und der größte Beschnitt unter den Ausschnitten.
      const scales = [props.framing.scale, ...props.framing.zooms.map((zoom) => zoom.scale)];
      const shares =
        montageProps === null
          ? [croppedFraction(props.source, OUTPUT_FORMAT, props.framing.scale), croppedFraction(props.source, OUTPUT_FORMAT, Math.max(...scales))]
          : montageProps.clips.map((clip) => croppedFraction(clip.source, OUTPUT_FORMAT, clip.framing.scale));
      return [
        framingCheck({
          frames,
          croppedShare: round4(montageProps === null ? shares[0] : Math.min(...shares)),
          maxCroppedShare: round4(Math.max(...shares)),
          perClip: montageProps !== null,
          effects: clipSources === undefined ? undefined : {share: round4(effectShare(clipSources, fps, OUTPUT_FORMAT)), frames: effectFrames},
        }),
        overlayCheck({frames, captionPages: props.captionPages.length, unverifiable: unverifiableProbes}),
      ];
    });

    await step(['untertitel'], SHARE.untertitel, async () => {
      const settings = {toleranceSec: config.qc.sync.toleranceSec};
      if (!config.qc.sync.enabled) return [syncCheck(null, settings)];
      const expected = captionWords(props.captionPages);
      const cutPoints = exportReport.cuts?.cutPointsSec ?? exportReport.montage?.cutPointsSec ?? [];
      if (expected.length === 0) return [syncCheck(syncStatistics([], [], cutPoints, durationSec), settings)];
      if (info.audio === null) return [syncCheck(null, settings, 'Das Video hat keinen Ton, der sich mit den Untertiteln vergleichen ließe.')];
      try {
        const heard = await hearWords(output, {
          ffmpeg,
          pythonDir: options.pythonDir ?? path.join(CODE_ROOT, 'python'),
          whisper: config.whisper,
          model: config.qc.sync.model,
          tempDir,
        });
        return [syncCheck(syncStatistics(expected, heard, cutPoints, durationSec), settings)];
      } catch (error) {
        if (error instanceof SyncUnavailableError) return [syncCheck(null, settings, error.message)];
        throw error;
      }
    });

    checks.set('ablauf', runCheck({verification: exportReport.verification, warnings: exportReport.warnings, totalMs: exportReport.timing.totalMs}));
  } finally {
    await fs.rm(tempDir, {recursive: true, force: true});
  }

  const ordered = QC_CHECK_IDS.map((id) => checks.get(id) ?? failedCheck(id, new Error('Die Prüfung wurde nicht ausgeführt.')));
  const report: QcReport = qcReportSchema.parse({
    version: 1,
    project: slug,
    exportFile,
    exportVersion,
    createdAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    status: overallStatus(ordered),
    checks: ordered,
  });
  const reportFile = path.join(paths.analysisDir, versionedName(slug, exportVersion, 'qc.json'));
  await writeJsonAtomic(reportFile, report);
  options.onProgress?.(100);
  return {reportFile, report};
}
