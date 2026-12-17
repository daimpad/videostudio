import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {renderMedia, selectComposition} from '@remotion/renderer';
import type {StudioConfig} from '../../shared/config';
import {
  buildExplainerProps,
  DEFAULT_EXPLAINER_DESIGN,
  EXPLAINER_COMPOSITION_ID,
  EXPLAINER_FORMAT,
  parseSceneFile,
  parseSceneList,
  placeExplainerSounds,
  type ExplainerFilm,
  type ExplainerScene,
  type ExplainerSceneFile,
  type PlacedExplainerSound,
} from '../../shared/explainer';
import {slugify} from '../../shared/slug';
import {run} from '../exec';
import {probeFile, probeFrameDurations} from '../ffmpeg/probe';
import {fingerprintFile, finalizeFile, writeJsonAtomic} from '../files';
import {startMediaServer, type MediaServer} from '../media/server';
import {buildFinalizeArgs, buildMeasureArgs, parseLoudnormReport} from './loudness';
import {nextVersionIn, versionedName} from './outputNames';
import {browserOptions, bundleComposition} from './prepare';
import {RENDER_RETRY, retryTransient} from './retry';
import {mixSound, type SoundMixTrack} from './soundMix';
import {verifyExport} from './verify';

export interface ExplainerRequest {
  root: string;
  config: StudioConfig;
  /** Szenenliste als TSV. Textdateien und Szenendateien werden relativ zu ihrem Ordner gelesen. */
  sceneList: string;
  /** Name des Films, Standard: Dateiname der Szenenliste ohne Endung. */
  name?: string;
  /** Halbe Auflösung, schneller. */
  draft?: boolean;
  onProgress?: (percent: number) => void;
}

export interface ExplainerResult {
  output: string;
  props: string;
  /** Bericht mit Szenen, Klängen (Datei, Prüfsumme, Pegel) und gemessener Lautheit. */
  report: string;
  durationSec: number;
  scenes: number;
  /** Davon gezeichnete Szenen. */
  drawnScenes: number;
  sounds: number;
}

/**
 * Pfad einer Datei aus der Szenenliste. Er muss im Ordner der Szenenliste bleiben,
 * damit eine Szenenliste keine Dateien von anderswo einliest.
 */
function insideSceneListFolder(base: string, file: string, kind: string): string {
  const resolved = path.resolve(base, file);
  const relative = path.relative(base, resolved);
  if (path.isAbsolute(file) || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`${kind} ${file} liegt außerhalb des Ordners der Szenenliste.`);
  }
  return resolved;
}

/** Pfad einer Textdatei aus der Spalte datei_vertonung, siehe insideSceneListFolder. */
export function sceneTextPath(base: string, file: string): string {
  return insideSceneListFolder(base, file, 'Die Textdatei');
}

/** Pfad einer Szenendatei aus der Spalte szenendatei, siehe insideSceneListFolder. */
export function sceneFilePath(base: string, file: string): string {
  return insideSceneListFolder(base, file, 'Die Szenendatei');
}

interface LoadedSceneFile {
  path: string;
  data: ExplainerSceneFile;
}

export interface ExplainerSources {
  scenes: ExplainerScene[];
  /** Szenendateien nach ihrem Namen in der Szenenliste. */
  sceneFiles: Map<string, LoadedSceneFile>;
}

/** Liest Szenenliste, Sprechertexte und Szenendateien. Alle Dateien werden nur gelesen. */
export async function readExplainerSources(sceneList: string): Promise<ExplainerSources> {
  const tsv = await fs.readFile(sceneList, 'utf8');
  const base = path.dirname(path.resolve(sceneList));
  const lines = tsv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const column = lines[0].split('\t').map((name) => name.trim()).indexOf('datei_vertonung');
  const texts = new Map<string, string | null>();
  if (column >= 0) {
    for (const line of lines.slice(1)) {
      const file = (line.split('\t')[column] ?? '').trim();
      if (!file || texts.has(file)) continue;
      texts.set(file, await fs.readFile(sceneTextPath(base, file), 'utf8').catch(() => null));
    }
  }
  const scenes = parseSceneList(tsv, (file) => texts.get(file) ?? null);
  const sceneFiles = new Map<string, LoadedSceneFile>();
  for (const scene of scenes) {
    if (scene.sceneFile === undefined || sceneFiles.has(scene.sceneFile)) continue;
    const file = sceneFilePath(base, scene.sceneFile);
    const raw = await fs.readFile(file, 'utf8').catch(() => null);
    if (raw === null) throw new Error(`Szene ${scene.id}: Die Szenendatei ${scene.sceneFile} fehlt.`);
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`Szene ${scene.id}: Die Szenendatei ${scene.sceneFile} ist kein gültiges JSON.`);
    }
    sceneFiles.set(scene.sceneFile, {path: file, data: parseSceneFile(data, scene.sceneFile)});
  }
  return {scenes, sceneFiles};
}

/** Was über eine Tondatei gemessen wurde. */
export interface SoundFacts {
  path: string;
  channels: number;
  durationSec: number;
  /** Lautheit der Datei, gemessen wie in der Klangbibliothek (1 s Stille angehängt). */
  lufs: number;
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));

/**
 * Macht aus den Klängen die Tonspuren der Mischung. Ein Klang liegt so laut, wie er unter einer Stimme mit der
 * Ziellautheit läge: Ziel plus `levelDb`, abzüglich der Lautheit der Datei. Er spielt ganz, höchstens bis zum Ende des Films.
 */
export function explainerSoundTracks(
  sounds: readonly PlacedExplainerSound[],
  facts: (sound: PlacedExplainerSound) => SoundFacts,
  targetLufs: number,
  durationInFrames: number,
  fps: number,
): SoundMixTrack[] {
  const endSec = durationInFrames / fps;
  return sounds.map((sound) => {
    const fact = facts(sound);
    const startSec = sound.startFrame / fps;
    return {
      file: fact.path,
      channels: fact.channels,
      startSec: round(startSec, 6),
      fromSec: 0,
      durationSec: round(Math.min(fact.durationSec, endSec - startSec), 6),
      gainDb: round(targetLufs + sound.levelDb - fact.lufs, 2),
      fadeInSec: 0,
      fadeOutSec: 0,
    };
  });
}

/** Tondatei eines Klangs: relativ zu seiner Szenendatei, gelesen direkt aus der Bibliothek. */
function soundPath(sound: PlacedExplainerSound, sceneFiles: ReadonlyMap<string, LoadedSceneFile>): string {
  const sceneFile = sceneFiles.get(sound.sceneFile);
  if (!sceneFile) throw new Error(`Szene ${sound.sceneId}: Die Szenendatei ${sound.sceneFile} wurde nicht geladen.`);
  return path.resolve(path.dirname(sceneFile.path), sound.file);
}

interface MeasuredSound extends SoundFacts {
  sizeBytes: number;
  sha256: string;
}

/** Misst jede benutzte Tondatei einmal. Fehlt eine, endet der Lauf, bevor gerendert wird. */
async function measureSounds(config: StudioConfig, sounds: readonly PlacedExplainerSound[], sceneFiles: ReadonlyMap<string, LoadedSceneFile>): Promise<Map<string, MeasuredSound>> {
  const measured = new Map<string, MeasuredSound>();
  for (const sound of sounds) {
    const file = soundPath(sound, sceneFiles);
    if (measured.has(file)) continue;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) {
      throw new Error(
        `Szene ${sound.sceneId}: Den Klang ${sound.id} gibt es nicht unter ${file}. Die Klänge werden beim Rendern direkt aus der Bibliothek gelesen: Bitte den Pfad in der Szenendatei und die Bibliothek prüfen.`,
      );
    }
    const {info} = await probeFile(file, config.tools.ffprobe);
    if (!info.audio) throw new Error(`Szene ${sound.sceneId}: Die Datei des Klangs ${sound.id} hat keine Tonspur (${file}).`);
    const report = parseLoudnormReport((await run(config.tools.ffmpeg, buildMeasureArgs(file, config.export.loudness, 'apad=pad_dur=1'))).stderr);
    if (!report || !Number.isFinite(report.inputI)) {
      throw new Error(`Szene ${sound.sceneId}: Die Lautheit des Klangs ${sound.id} ließ sich nicht messen (${file}). Ist die Datei still?`);
    }
    const fingerprint = await fingerprintFile(file);
    measured.set(file, {
      path: file,
      channels: info.audio.channels,
      durationSec: info.durationSec,
      lufs: report.inputI,
      sizeBytes: fingerprint.sizeBytes,
      sha256: fingerprint.sha256,
    });
  }
  return measured;
}

/** Bericht eines Laufs unter analysis/<name>/. */
export interface ExplainerReport {
  createdAt: string;
  draft: boolean;
  durationSec: number;
  scenes: {id: string; startFrame: number; frames: number; sceneFile: string | null}[];
  sounds: {
    sceneId: string;
    id: string;
    file: string;
    sizeBytes: number;
    sha256: string;
    startSec: number;
    durationSec: number;
    levelDb: number;
    fileLufs: number;
    gainDb: number;
  }[];
  loudness: {targetLufs: number; measuredLufs: number | null; measuredTruePeakDb: number | null; adjusted: false; note: string} | null;
}

/**
 * Rendert die Vorschau eines Erklärfilms nach output/<name>/<name>-vorschau-vNNN.mp4: Tafeln, gezeichnete Szenen
 * und deren Klänge. Die Klänge mischt FFmpeg, gelesen direkt aus den Dateien, die die Szenendateien nennen, nie kopiert.
 * Die Lautheit wird gemessen, aber nicht eingestellt, solange der Film keine Stimme hat.
 * Angaben und Bericht liegen mit derselben Nummer unter analysis/<name>/. Vorhandene Dateien werden nie ersetzt.
 */
export async function renderExplainer(request: ExplainerRequest): Promise<ExplainerResult> {
  const {root, config} = request;
  const draft = request.draft ?? false;
  const title = request.name ?? path.basename(request.sceneList).replace(/\.[^.]+$/, '').replace(/_szenenliste$/, '');
  const slug = slugify(title);
  if (!slug) throw new Error('Aus dem Namen lässt sich keine Kennung bilden. Bitte mit --name einen Namen angeben.');
  const sources = await readExplainerSources(request.sceneList);
  const fps = EXPLAINER_FORMAT.fps;

  const outputDir = path.join(root, 'output', slug);
  const analysisDir = path.join(root, 'analysis', slug);
  const prefix = `${slug}-vorschau`;
  const version = await nextVersionIn([outputDir, analysisDir], prefix);
  const output = path.join(outputDir, versionedName(prefix, version, 'mp4'));
  const propsFile = path.join(analysisDir, versionedName(prefix, version, 'props.json'));
  const reportFile = path.join(analysisDir, versionedName(prefix, version, 'bericht.json'));

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-erklaer-'));
  let media: MediaServer | null = null;
  try {
    const films = new Map<string, ExplainerFilm>();
    if (sources.sceneFiles.size > 0) {
      media = await startMediaServer(root);
      for (const [name, file] of sources.sceneFiles) films.set(name, {src: media.fileUrl(file.path), frames: file.data.frames.length});
    }
    const props = buildExplainerProps(title, sources.scenes, DEFAULT_EXPLAINER_DESIGN, fps, films);
    const placed = placeExplainerSounds(props, (name) => sources.sceneFiles.get(name)?.data.sounds ?? []);
    const measured = await measureSounds(config, placed, sources.sceneFiles);
    const target = config.export.loudness.targetLufs;
    const factsOf = (sound: PlacedExplainerSound) => measured.get(soundPath(sound, sources.sceneFiles))!;
    const tracks = explainerSoundTracks(placed, factsOf, target, props.durationInFrames, fps);
    const inputProps = props as unknown as Record<string, unknown>;

    const serveUrl = await bundleComposition(root, path.join(tempDir, 'bundle'));
    const composition = await retryTransient(
      'Komposition laden',
      () => selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps, chromiumOptions: browserOptions(config), logLevel: 'error'}),
      RENDER_RETRY,
    );
    const picture = path.join(tempDir, 'bild.mp4');
    await retryTransient('Rendern', () => renderMedia({
      composition,
      serveUrl,
      inputProps,
      codec: 'h264',
      muted: true,
      outputLocation: picture,
      pixelFormat: 'yuv420p',
      colorSpace: 'bt709',
      imageFormat: 'jpeg',
      // Flächen mit harten Kanten und kräftigem Grün zeigen bei geringerer Qualität Farbsäume.
      jpegQuality: draft ? 80 : 95,
      crf: draft ? 28 : 18,
      scale: draft ? 0.5 : 1,
      concurrency: config.export.concurrency,
      chromiumOptions: browserOptions(config),
      overwrite: true,
      logLevel: 'error',
      onProgress: ({progress}) => request.onProgress?.(Math.round(progress * 100)),
    }), RENDER_RETRY);

    let finished = picture;
    let loudness: ExplainerReport['loudness'] = null;
    if (tracks.length > 0) {
      // Ohne Stimme gibt es nichts, worauf die Lautheit eingestellt werden könnte: Die Klänge liegen so, wie sie unter
      // einer Stimme mit der Ziellautheit lägen. Der Begrenzer des Entwurfs fängt nur Spitzen über der Vollaussteuerung ab.
      const sound = path.join(tempDir, 'klang.wav');
      await mixSound(config.tools.ffmpeg, {base: null, durationSec: props.durationInFrames / fps, clipGains: [], tracks, output: sound, draft: true});
      finished = path.join(tempDir, 'vorschau.mp4');
      await run(config.tools.ffmpeg, buildFinalizeArgs({video: picture, audio: sound, output: finished, audioBitrateKbps: config.export.audioBitrateKbps, filter: null}));
      const file = parseLoudnormReport((await run(config.tools.ffmpeg, buildMeasureArgs(finished, config.export.loudness))).stderr);
      loudness = {
        targetLufs: target,
        measuredLufs: file && Number.isFinite(file.inputI) ? file.inputI : null,
        measuredTruePeakDb: file && Number.isFinite(file.inputTp) ? file.inputTp : null,
        adjusted: false,
        note: 'Der Film hat noch keine Stimme. Die Lautheit wurde deshalb nicht eingestellt, die Klänge liegen relativ zur Ziellautheit der Stimme.',
      };
    }

    const scale = draft ? 0.5 : 1;
    const {info} = await probeFile(finished, config.tools.ffprobe);
    const problems = verifyExport(
      info,
      {width: Math.round(EXPLAINER_FORMAT.width * scale), height: Math.round(EXPLAINER_FORMAT.height * scale), fps, durationInFrames: props.durationInFrames, audio: tracks.length > 0},
      await probeFrameDurations(finished, config.tools.ffprobe),
    );
    if (problems.length > 0) throw new Error(`Die Vorschau entspricht nicht dem Zielformat: ${problems.join(' ')}`);

    const report: ExplainerReport = {
      createdAt: new Date().toISOString(),
      draft,
      durationSec: props.durationInFrames / fps,
      scenes: props.scenes.map((scene) => ({id: scene.id, startFrame: scene.startFrame, frames: scene.frames, sceneFile: scene.sceneFile ?? null})),
      sounds: placed.map((sound, index) => {
        const fact = measured.get(soundPath(sound, sources.sceneFiles))!;
        return {
          sceneId: sound.sceneId,
          id: sound.id,
          file: fact.path,
          sizeBytes: fact.sizeBytes,
          sha256: fact.sha256,
          startSec: tracks[index].startSec,
          durationSec: tracks[index].durationSec,
          levelDb: sound.levelDb,
          fileLufs: fact.lufs,
          gainDb: tracks[index].gainDb,
        };
      }),
      loudness,
    };
    await fs.mkdir(outputDir, {recursive: true});
    await fs.mkdir(analysisDir, {recursive: true});
    await writeJsonAtomic(propsFile, props);
    await writeJsonAtomic(reportFile, report);
    await finalizeFile(finished, output);
    return {
      output,
      props: propsFile,
      report: reportFile,
      durationSec: props.durationInFrames / fps,
      scenes: props.scenes.length,
      drawnScenes: props.scenes.filter((scene) => scene.film !== undefined).length,
      sounds: placed.length,
    };
  } finally {
    await media?.close();
    await fs.rm(tempDir, {recursive: true, force: true});
  }
}
