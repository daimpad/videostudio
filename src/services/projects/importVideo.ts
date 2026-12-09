import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import type {MediaInfo} from '../../shared/media';
import type {Project} from '../../shared/project';
import {extractAudio16k} from '../ffmpeg/audio';
import {collectImportWarnings, normalizeVideo} from '../ffmpeg/normalize';
import {probeFile} from '../ffmpeg/probe';
import {fingerprintFile, partialPath, writeJsonAtomic} from '../files';
import {assertInside, isInside, projectPaths} from '../paths';
import {saveProject, uniqueSlug} from './store';

export type ImportStage = 'analyse' | 'arbeitskopie' | 'ton' | 'pruefung';

export interface ImportRequest {
  sourcePath: string;
  /** Frei gewählter Projektname. Ohne Angabe wird der Dateiname verwendet. */
  name?: string;
  onProgress?: (stage: ImportStage, percent: number) => void;
}

const even = (value: number) => Math.floor(value / 2) * 2;

function verifyWorkingCopy(source: MediaInfo, working: MediaInfo, fps: number): void {
  const problems: string[] = [];
  const video = working.video;
  if (!video || !source.video) {
    throw new Error('Die Arbeitskopie enthält keine Videospur.');
  }
  const expectedWidth = even(source.video.displayWidth);
  const expectedHeight = even(source.video.displayHeight);
  if (video.rotation !== 0) problems.push('die Dreh-Markierung wurde nicht angewandt');
  if (video.displayWidth !== expectedWidth || video.displayHeight !== expectedHeight) {
    problems.push(`Bildgröße ${video.displayWidth}x${video.displayHeight} statt ${expectedWidth}x${expectedHeight}`);
  }
  if (video.nominalFps !== fps || video.variableFrameRateSuspected) {
    problems.push(`Bildrate ist nicht konstant ${fps} fps (Nennrate ${video.nominalFps}, Durchschnitt ${video.averageFps})`);
  }
  if (source.audio && !working.audio) problems.push('die Tonspur fehlt');
  if (problems.length > 0) {
    throw new Error(`Die Arbeitskopie entspricht nicht den Vorgaben: ${problems.join('; ')}.`);
  }
}

/**
 * Legt aus einem Originalvideo ein Projekt an: Analyse, Arbeitskopie mit konstanter Bildrate,
 * Ton für die Spracherkennung. Das Original wird ausschließlich gelesen.
 */
export async function importVideo(root: string, config: StudioConfig, request: ImportRequest): Promise<Project> {
  const started = Date.now();
  const sourcePath = path.resolve(request.sourcePath);

  const stat = await fs.stat(sourcePath).catch(() => null);
  if (!stat || !stat.isFile()) {
    throw new Error(`Quelldatei nicht gefunden: ${sourcePath}`);
  }
  if (isInside(path.join(root, 'projects'), sourcePath)) {
    throw new Error(`Diese Datei ist eine Arbeitsdatei des Studios und kann nicht als Quelle dienen: ${sourcePath}`);
  }

  request.onProgress?.('analyse', 0);
  const fingerprint = await fingerprintFile(sourcePath);
  const sourceProbe = await probeFile(sourcePath, config.tools.ffprobe);
  if (!sourceProbe.info.video) {
    throw new Error(`Die Datei enthält keine Videospur: ${sourcePath}`);
  }

  const name = request.name?.trim() || path.basename(sourcePath, path.extname(sourcePath));
  const id = await uniqueSlug(root, name);
  const paths = projectPaths(root, id);
  assertInside(root, paths.dir);
  assertInside(root, paths.analysisDir);

  try {
    await fs.mkdir(paths.mediaDir, {recursive: true});
    await writeJsonAtomic(paths.probeJson, sourceProbe.raw);

    const workingPartial = partialPath(paths.workingVideo);
    await normalizeVideo({
      ffmpegPath: config.tools.ffmpeg,
      input: sourcePath,
      output: workingPartial,
      info: sourceProbe.info,
      options: config.normalize,
      onProgress: (percent) => request.onProgress?.('arbeitskopie', percent),
    });
    await fs.rename(workingPartial, paths.workingVideo);

    request.onProgress?.('pruefung', 0);
    const working = await probeFile(paths.workingVideo, config.tools.ffprobe);
    verifyWorkingCopy(sourceProbe.info, working.info, config.normalize.fps);

    if (working.info.audio) {
      request.onProgress?.('ton', 0);
      const audioPartial = partialPath(paths.audio16k);
      await extractAudio16k(config.tools.ffmpeg, paths.workingVideo, audioPartial);
      await fs.rename(audioPartial, paths.audio16k);
    }

    const after = await fingerprintFile(sourcePath);
    if (after.sha256 !== fingerprint.sha256 || after.sizeBytes !== fingerprint.sizeBytes) {
      throw new Error(`Die Quelldatei hat sich während des Imports verändert: ${sourcePath}`);
    }

    const project: Project = {
      version: 1,
      id,
      name,
      createdAt: new Date(started).toISOString(),
      source: {path: sourcePath, fileName: path.basename(sourcePath), ...fingerprint},
      sourceInfo: sourceProbe.info,
      workingInfo: working.info,
      warnings: collectImportWarnings(sourceProbe.info),
      steps: {
        import: {status: 'done', finishedAt: new Date().toISOString(), durationMs: Date.now() - started},
        transcribe: {status: 'pending'},
      },
    };
    await saveProject(root, project);
    request.onProgress?.('pruefung', 100);
    return project;
  } catch (error) {
    // Kein halbfertiges Projekt zurücklassen. Gelöscht wird nur, was dieser Aufruf selbst angelegt hat.
    await fs.rm(paths.dir, {recursive: true, force: true});
    await fs.rm(paths.analysisDir, {recursive: true, force: true});
    throw error;
  }
}
