import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {makeCancelSignal, renderMedia, selectComposition} from '@remotion/renderer';
import {VERSION as REMOTION_VERSION} from 'remotion/version';
import type {StudioConfig} from '../../shared/config';
import {
  buildExplainerProps,
  DEFAULT_EXPLAINER_DESIGN,
  EXPLAINER_COMPOSITION_ID,
  EXPLAINER_FORMAT,
  explainerSrtCues,
  explainerTranscript,
  parseSceneFile,
  parseSceneList,
  placeExplainerSounds,
  placeExplainerVoice,
  type ExplainerClipSource,
  type ExplainerFilmSource,
  type ExplainerProps,
  type ExplainerScene,
  type ExplainerSceneFile,
  type PlacedExplainerSound,
  type PlacedExplainerVoice,
} from '../../shared/explainer';
import {buildExplainerTimeline, explainerMusicSchema, type ExplainerTimeline, type TimelineTrack} from '../../shared/explainerTimeline';
import {profileDesign, profileIssue, type ExplainerProfileMark} from '../../shared/explainerProfile';
import type {ExportReport} from '../../shared/exportReport';
import {isRecording} from '../../shared/library';
import {slugify} from '../../shared/slug';
import {toSrt, toWebVtt} from '../../shared/srt';
import {CANCELLED, run} from '../exec';
import {loadExplainerProfile, type LoadedExplainerProfile} from '../explainerProfile';
import {probeFile, probeFrameDurations} from '../ffmpeg/probe';
import {fingerprintFile, finalizeFile, partialPath, writeJsonAtomic} from '../files';
import {startMediaServer, type MediaServer} from '../media/server';
import {ffmpegVersion, libraryWarnings, repositoryStates, type LibraryState, type RepositoryState} from '../provenance';
import {buildFinalizeArgs, buildMeasureArgs, isSilent, parseLoudnormReport} from './loudness';
import {finishWithLoudness} from './loudnessPass';
import {nextVersionIn, versionedName} from './outputNames';
import {browserOptions, bundleComposition, CODE_ROOT} from './prepare';
import {RENDER_RETRY, retryTransient} from './retry';
import {peakHoldWarning} from './peakHold';
import {asMixedMeasureFilter, mixSound, type SoundMixTrack} from './soundMix';
import {writeStems, type StemName, type Stems} from './stems';
import {verifyExport, verifyLevels} from './verify';

export interface ExplainerRequest {
  root: string;
  config: StudioConfig;
  /** Szenenliste als TSV. Textdateien und Szenendateien werden relativ zu ihrem Ordner gelesen. */
  sceneList: string;
  /** Name des Films, Standard: Dateiname der Szenenliste ohne Endung. */
  name?: string;
  /** CI-Profil (JSON) mit Farben, Schriften, Karten und Claim. Ohne Angabe die Hausfarben. */
  profile?: string;
  /** Halbe Auflösung, schneller. */
  draft?: boolean;
  /** true: Untertitel zusätzlich im Bild (Prüffassung). Standard: nur in der SRT-Datei (VIDEO.md des CI, Abschnitt 2). */
  captionsInPicture?: boolean;
  /** Hintergrundmusik für den ganzen Film. Daneben liegt <datei>.json mit der Prüfsumme des Zeitplans, für den sie gesetzt ist. */
  music?: string;
  onProgress?: (percent: number) => void;
  /** Bricht das Rendern ab. Es bleibt dann keine Datei zurück. */
  signal?: AbortSignal;
}

export type ExplainerTimelineRequest = Pick<ExplainerRequest, 'root' | 'config' | 'sceneList' | 'name' | 'profile'>;

/** Profil des Films, nur wenn alle Szenendateien damit gezeichnet sind. */
async function readProfile(request: Pick<ExplainerRequest, 'profile'>, sources: ExplainerSources): Promise<LoadedExplainerProfile | null> {
  const profile = request.profile === undefined ? null : await loadExplainerProfile(request.profile);
  const issues = [...sources.sceneFiles].flatMap(([name, {data}]) => {
    const issue = profileIssue(data.profile, profile?.mark);
    return issue === null ? [] : [`Die Szenendatei ${name} ${issue}`];
  });
  if (issues.length > 0) throw new Error(issues.join('\n'));
  return profile;
}

/** Hintergrundmusik im Bericht. */
interface MusicFile {
  file: string;
  sizeBytes: number;
  sha256: string;
  gainDb: number;
}

export interface ExplainerResult {
  output: string;
  props: string;
  /** Bericht mit Szenen, Klängen (Datei, Prüfsumme, Pegel) und gemessener Lautheit. */
  report: string;
  /** Untertitel als SRT neben dem Film, null bei einem Film ohne Untertitel. */
  subtitles: string | null;
  /** Dieselben Untertitel als WebVTT für die Webseite, null bei einem Film ohne Untertitel. */
  webVtt: string | null;
  /** Transkript zum Lesen (Kapitel, Absätze, Sätze mit Zeit) als JSON für die Webseite, null bei einem Film ohne Untertitel. */
  transcript: string | null;
  /** Getrennte Tonspuren (FLAC) neben dem Film: Stimme, Klänge, Musik. Leer im Entwurf und ohne Ton. */
  stems: string[];
  durationSec: number;
  /** Szenen aus der Szenenliste, mit Rahmenkarten, ohne Kapitelkarten und Übergänge. */
  scenes: number;
  /** Davon gezeichnete Szenen. */
  drawnScenes: number;
  /** Davon Einspieler: Intro, Outro. */
  clips: number;
  /** Davon Rahmenkarten: Titel, Leitfrage, Zusammenfassung, Abspann, still oder gesprochen. */
  frameCards: number;
  /** Kapitelkarten vor den Szenen. */
  chapterCards: number;
  /** Übergänge mit Zweck zwischen gezeichneten Szenen. */
  transitions: number;
  sounds: number;
  /** Stücke der Stimme. */
  voicePieces: number;
  /** Ob Hintergrundmusik unter dem Film liegt. */
  music: boolean;
  /** Ob die Lautheit eingestellt wurde: nur mit Stimme und nicht im Entwurf. */
  loudnessAdjusted: boolean;
  warnings: string[];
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
  /** Ordner der Szenenliste: Klang und Bild einer Kapitel- oder Rahmenkarte stehen relativ zu ihm. */
  listDir: string;
  /** Gelesene Dateien mit der Prüfsumme genau des Inhalts, der verwendet wird: Szenenliste, Sprechertexte, Szenendateien. */
  files: {file: string; sizeBytes: number; sha256: string}[];
}

const sha256Of = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** Liest Szenenliste, Sprechertexte und Szenendateien. Alle Dateien werden nur gelesen. Mit `only` zählt allein diese Szene. */
export async function readExplainerSources(sceneList: string, only?: string): Promise<ExplainerSources> {
  const files: ExplainerSources['files'] = [];
  const readBytes = async (file: string) => {
    const data = await fs.readFile(file);
    files.push({file, sizeBytes: data.length, sha256: sha256Of(data)});
    return data;
  };
  const read = async (file: string) => (await readBytes(file)).toString('utf8');
  const tsv = await read(path.resolve(sceneList));
  const base = path.dirname(path.resolve(sceneList));
  const lines = tsv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const column = lines[0].split('\t').map((name) => name.trim()).indexOf('datei_vertonung');
  const texts = new Map<string, string | null>();
  if (column >= 0) {
    for (const line of lines.slice(1)) {
      const file = (line.split('\t')[column] ?? '').trim();
      if (!file || texts.has(file)) continue;
      // Nennt die Spalte eine Aufnahme, zählt nur ihre Prüfsumme: Als Text gelesen käme sie je Szene einmal in die Angaben der
      // Komposition, und ab etwa 256 MB bricht der Browser beim Laden ab („Target closed“).
      const target = sceneTextPath(base, file);
      const text = isRecording(file) ? readBytes(target).then(() => null) : read(target);
      texts.set(file, await text.catch(() => null));
    }
  }
  const scenes = parseSceneList(tsv, (file) => texts.get(file) ?? null).filter((scene) => only === undefined || scene.id === only);
  const sceneFiles = new Map<string, LoadedSceneFile>();
  for (const scene of scenes) {
    if (scene.sceneFile === undefined || sceneFiles.has(scene.sceneFile)) continue;
    const file = sceneFilePath(base, scene.sceneFile);
    const raw = await read(file).catch(() => null);
    if (raw === null) throw new Error(`Szene ${scene.id}: Die Szenendatei ${scene.sceneFile} fehlt.`);
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`Szene ${scene.id}: Die Szenendatei ${scene.sceneFile} ist kein gültiges JSON.`);
    }
    sceneFiles.set(scene.sceneFile, {path: file, data: parseSceneFile(data, scene.sceneFile)});
  }
  return {scenes, sceneFiles, listDir: base, files};
}

/** Was über eine Tondatei gemessen wurde. */
export interface SoundFacts {
  path: string;
  channels: number;
  durationSec: number;
  /** Lautheit der Datei, so gemessen, wie sie gemischt wird (Mono auf beiden Kanälen). Ein Klang mit 1 s angehängter Stille wie in der Klangbibliothek. */
  lufs: number;
}

/**
 * Blende am Anfang und Ende jedes Stücks der Stimme. Geteilt wird in der Mitte einer Satzpause, dort ist die Aufnahme still
 * (gemessen -70 bis -84 dBFS). Die kurze Blende verhindert, dass Rauschen an der Schnittstelle knackt, und ist kürzer als jeder Laut.
 */
export const VOICE_FADE_SEC = 0.01;

/**
 * Einstellungen des Kodierers für den Erklärfilm: keine B-Bilder und kein Makroblock-Baum. Mit beiden bessert x264 die Kanten
 * einer Fläche nach, wenn ihre Bewegung längst steht, und die Prüfung fertiger Videos (pruefe-video.py des CI) liest das als
 * Bewegung: Am Probefilm mit gestapeltem Balken dauerten Bewegungen von 15 Bildern so bis zu 43 Bilder, weil das Nachbessern
 * die Pause von 9 Bildern zur nächsten überbrückte. Ohne B-Bilder blieben 12 und 8 geänderte Bildpunkte im ersten und zweiten
 * Bild danach, ohne beides 5 (gezählt wird ab 8). Die Datei wird um 4 % größer (gleiche crf, verlustfreie Fassung als Quelle).
 */
export const EXPLAINER_X264 = ['-bf', '0', '-x264-params', 'mbtree=0'] as const;

/** Hängt die Einstellungen vor die Ausgabedatei an, nur wo Remotion mit x264 kodiert (nicht beim Kopieren in den Container). */
export function withExplainerEncoder(args: string[]): string[] {
  return args.includes('libx264') ? [...args.slice(0, -1), ...EXPLAINER_X264, args[args.length - 1]] : args;
}

/**
 * Macht aus den Stücken der Stimme Tonspuren der Mischung. Jede Aufnahme kommt auf die Ziellautheit, alle ihre Stücke
 * um denselben Betrag. Ein Stück spielt an dem Bild, das die Szenendatei nennt.
 */
export function explainerVoiceTracks(
  pieces: readonly PlacedExplainerVoice[],
  facts: (piece: PlacedExplainerVoice) => SoundFacts,
  targetLufs: number,
  fps: number,
): SoundMixTrack[] {
  return pieces.map((piece) => {
    const fact = facts(piece);
    const durationSec = piece.toSec - piece.fromSec;
    const fade = Math.min(VOICE_FADE_SEC, durationSec / 2);
    return {
      file: fact.path,
      channels: fact.channels,
      startSec: round(piece.startFrame / fps, 6),
      fromSec: piece.fromSec,
      durationSec: round(durationSec, 6),
      gainDb: round(targetLufs - fact.lufs, 2),
      fadeInSec: fade,
      fadeOutSec: fade,
    };
  });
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

/**
 * Tondatei eines Klangs oder einer Aufnahme: relativ zu ihrer Szenendatei, der Klang einer Kapitelkarte relativ zur
 * Szenenliste. Gelesen wird sie direkt dort, wo sie liegt.
 */
function audioPath(entry: {sceneId: string; sceneFile?: string; file: string}, sources: Pick<ExplainerSources, 'sceneFiles' | 'listDir'>): string {
  if (entry.sceneFile === undefined) return path.resolve(sources.listDir, entry.file);
  const sceneFile = sources.sceneFiles.get(entry.sceneFile);
  if (!sceneFile) throw new Error(`Szene ${entry.sceneId}: Die Szenendatei ${entry.sceneFile} wurde nicht geladen.`);
  return path.resolve(path.dirname(sceneFile.path), entry.file);
}

interface MeasuredAudio extends SoundFacts {
  sizeBytes: number;
  sha256: string;
}

/** Wie eine Tondatei in Meldungen heißt. */
interface AudioLabel {
  sceneId: string;
  /** Etwa „Den Klang ui_confirm“ oder „Die Aufnahme s03.mp3“. */
  subject: string;
  /** Etwa „des Klangs ui_confirm“ oder „der Aufnahme s03.mp3“. */
  genitive: string;
  /** Was zu tun ist, wenn die Datei fehlt. */
  hint: string;
}

/** Misst eine Tondatei so, wie sie gemischt wird, und bildet ihre Prüfsumme. Fehlt sie, endet der Lauf, bevor gerendert wird. */
async function measureAudio(config: StudioConfig, file: string, padSec: number | null, label: AudioLabel): Promise<MeasuredAudio> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new Error(`Szene ${label.sceneId}: ${label.subject} gibt es nicht unter ${file}. ${label.hint}`);
  const {info} = await probeFile(file, config.tools.ffprobe);
  if (!info.audio) throw new Error(`Szene ${label.sceneId}: Die Datei ${label.genitive} hat keine Tonspur (${file}).`);
  const filter = asMixedMeasureFilter(info.audio.channels, padSec === null ? null : `apad=pad_dur=${padSec}`);
  const report = parseLoudnormReport((await run(config.tools.ffmpeg, buildMeasureArgs(file, config.export.loudness, filter))).stderr);
  if (!report || !Number.isFinite(report.inputI)) {
    throw new Error(`Szene ${label.sceneId}: Die Lautheit ${label.genitive} ließ sich nicht messen (${file}). Ist die Datei still?`);
  }
  const fingerprint = await fingerprintFile(file);
  return {path: file, channels: info.audio.channels, durationSec: info.durationSec, lufs: report.inputI, sizeBytes: fingerprint.sizeBytes, sha256: fingerprint.sha256};
}

/** Misst jede benutzte Tondatei einmal, Klänge mit 1 s angehängter Stille wie in der Klangbibliothek. */
async function measureSounds(config: StudioConfig, sounds: readonly PlacedExplainerSound[], sources: Pick<ExplainerSources, 'sceneFiles' | 'listDir'>): Promise<Map<string, MeasuredAudio>> {
  const measured = new Map<string, MeasuredAudio>();
  for (const sound of sounds) {
    const file = audioPath(sound, sources);
    if (measured.has(file)) continue;
    measured.set(
      file,
      await measureAudio(config, file, 1, {
        sceneId: sound.sceneId,
        subject: `Den Klang ${sound.id}`,
        genitive: `des Klangs ${sound.id}`,
        hint: `Die Klänge werden beim Rendern direkt aus der Bibliothek gelesen: Bitte den Pfad ${sound.sceneFile === undefined ? 'in der Spalte kapitel_klang, karte_klang oder karte_film der Szenenliste' : 'in der Szenendatei'} und die Bibliothek prüfen.`,
      }),
    );
  }
  return measured;
}

/** Misst jede Aufnahme der Stimme einmal, ganz, ohne angehängte Stille. */
async function measureVoice(config: StudioConfig, pieces: readonly PlacedExplainerVoice[], sources: Pick<ExplainerSources, 'sceneFiles' | 'listDir'>): Promise<Map<string, MeasuredAudio>> {
  const measured = new Map<string, MeasuredAudio>();
  for (const piece of pieces) {
    const file = audioPath(piece, sources);
    if (measured.has(file)) continue;
    measured.set(
      file,
      await measureAudio(config, file, null, {
        sceneId: piece.sceneId,
        subject: `Die Aufnahme ${piece.file}`,
        genitive: `der Aufnahme ${piece.file}`,
        hint: 'Die Stimme wird beim Rendern direkt aus der Vertonung der Serie gelesen, nie kopiert: Bitte den Pfad in der Szenendatei prüfen.',
      }),
    );
  }
  return measured;
}

/** Ein Bild einer Rahmenkarte, die Wortmarke im Abspann. */
interface FrameImage {
  sceneId: string;
  /** Wie in der Spalte karte_bild, relativ zur Szenenliste. */
  name: string;
  file: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Prüft die Bilder der Rahmenkarten und bildet ihre Prüfsummen, bevor gerendert wird. Gelesen werden sie dort, wo sie liegen,
 * etwa die Wortmarke aus dem CI, nie kopiert.
 */
async function readFrameImages(sources: Pick<ExplainerSources, 'scenes' | 'listDir'>): Promise<FrameImage[]> {
  const images: FrameImage[] = [];
  for (const scene of sources.scenes) {
    const name = scene.frameCard?.image;
    if (name === undefined) continue;
    const file = path.resolve(sources.listDir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) {
      throw new Error(`Szene ${scene.id}: Die Wortmarke gibt es nicht unter ${file}. Sie wird beim Rendern direkt gelesen, nie kopiert: Bitte den Pfad in der Spalte karte_bild der Szenenliste prüfen.`);
    }
    images.push({sceneId: scene.id, name, file, ...(await fingerprintFile(file))});
  }
  return images;
}

/** Ein Einspieler, geprüft und mit Länge und Prüfsumme. */
interface ClipFile {
  sceneId: string;
  /** Wie in der Spalte karte_film, relativ zur Szenenliste. */
  name: string;
  file: string;
  frames: number;
  sizeBytes: number;
  sha256: string;
}

/**
 * Prüft Intro und Outro, bevor gerendert wird: Sie müssen das Format des Films haben, sonst würde das Bild verzerrt oder
 * ruckeln, und ihren Ton mitbringen. Gelesen werden sie, wo sie liegen, nie kopiert.
 */
async function readClips(config: StudioConfig, sources: Pick<ExplainerSources, 'scenes' | 'listDir'>): Promise<ClipFile[]> {
  const clips: ClipFile[] = [];
  for (const scene of sources.scenes) {
    if (scene.clip === undefined) continue;
    const name = scene.clip.file;
    const file = path.resolve(sources.listDir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) {
      throw new Error(`Szene ${scene.id}: Den Film gibt es nicht unter ${file}. Er wird beim Rendern direkt gelesen, nie kopiert: Bitte den Pfad in der Spalte karte_film der Szenenliste prüfen.`);
    }
    const {info} = await probeFile(file, config.tools.ffprobe);
    const frames = Math.round(info.durationSec * EXPLAINER_FORMAT.fps);
    const problems = verifyExport(info, {...EXPLAINER_FORMAT, durationInFrames: frames, audio: true}, await probeFrameDurations(file, config.tools.ffprobe));
    if (problems.length > 0) throw new Error(`Szene ${scene.id}: Der Film ${name} passt nicht zum Format des Erklärfilms: ${problems.join(' ')}`);
    clips.push({sceneId: scene.id, name, file, frames, ...(await fingerprintFile(file))});
  }
  return clips;
}

/** Bericht eines Laufs unter analysis/<name>/. */
export interface ExplainerReport {
  createdAt: string;
  draft: boolean;
  durationSec: number;
  scenes: {id: string; startFrame: number; frames: number; sceneFile: string | null}[];
  /** Metaphern und Spezialeffekte mit ihren Bildern im Film. */
  effects: {sceneId: string; name: string; startFrame: number; frames: number}[];
  /** Bilder der Rahmenkarten mit Prüfsumme, gelesen, wo sie liegen. */
  images: {sceneId: string; file: string; sizeBytes: number; sha256: string}[];
  /** Einspieler (Intro, Outro) mit Prüfsumme und Stelle im Film, gelesen, wo sie liegen. */
  clips: {sceneId: string; file: string; sizeBytes: number; sha256: string; startFrame: number; frames: number}[];
  /** Stücke der Stimme: Aufnahme mit Prüfsumme, Stück, Stelle im Film und Anpassung auf die Ziellautheit. */
  voice: {
    sceneId: string;
    file: string;
    sizeBytes: number;
    sha256: string;
    fromSec: number;
    toSec: number;
    startSec: number;
    fileLufs: number;
    gainDb: number;
  }[];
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
  /** Hintergrundmusik mit Prüfsumme und Anpassung, null ohne Musik. */
  music: MusicFile | null;
  /**
   * Lautheit der fertigen Datei. Eingestellt wird sie nur, wenn der Film eine Stimme hat und kein Entwurf ist: dann wie beim
   * Export einer Montage (Begrenzer vor der Lautheit, zwei Durchgänge), die Angaben dazu stehen unter `applied`.
   */
  /** Untertitel: im Bild oder nur in der Datei, SRT neben dem Film (null ohne Untertitel), Zahl der Einträge. */
  captions: {inPicture: boolean; srt: string | null; vtt: string | null; cues: number};
  loudness: {
    targetLufs: number;
    measuredLufs: number | null;
    measuredTruePeakDb: number | null;
    adjusted: boolean;
    note: string;
    applied?: NonNullable<ExportReport['loudness']>;
  } | null;
  /**
   * Getrennte Tonspuren neben dem Film mit Prüfsumme. `gainDb` ist die gemeinsame Absenkung gegenüber der Mischung vor der
   * Lautheit. null im Entwurf und ohne Ton.
   */
  stems: {gainDb: number; files: {name: StemName; file: string; sizeBytes: number; sha256: string}[]} | null;
  /** Stand, aus dem der Film entstanden ist: Quelldateien, Bibliothek je Szene, Repositorys und Programme. */
  provenance: {
    sources: ExplainerSources['files'];
    /** CI-Profil mit Kennung und Stand, null bei den Hausfarben. */
    profile: (ExplainerProfileMark & {file: string}) | null;
    /** Stand der CI-Bibliothek je Szenendatei, null bei einer Szenendatei, die ihn nicht nennt. */
    libraries: {file: string; library: LibraryState | null}[];
    /** Repositorys, aus denen Quelldateien, Ton und Programmcode stammen, beim Beginn des Laufs. */
    repositories: RepositoryState[];
    remotionVersion: string;
    ffmpegVersion: string | null;
  };
  warnings: string[];
}

const NOTE_NO_VOICE = 'Der Film hat noch keine Stimme. Die Lautheit wurde deshalb nicht eingestellt, die Klänge liegen relativ zur Ziellautheit der Stimme.';
const NOTE_DRAFT = 'Entwurf: Die Lautheit wurde gemessen, aber nicht eingestellt. Stimme und Klänge liegen relativ zur Ziellautheit, ein Begrenzer fängt nur Spitzen über der Vollaussteuerung ab.';
const NOTE_ADJUSTED = 'Die Lautheit wurde auf das Ziel eingestellt, Stimme und Klänge behalten ihr Verhältnis.';

/** Name und Kennung des Films: --name, sonst der Dateiname der Szenenliste. */
function explainerTitle(request: Pick<ExplainerRequest, 'name' | 'sceneList'>): {title: string; slug: string} {
  const title = request.name ?? path.basename(request.sceneList).replace(/\.[^.]+$/, '').replace(/_szenenliste$/, '');
  const slug = slugify(title);
  if (!slug) throw new Error('Aus dem Namen lässt sich keine Kennung bilden. Bitte mit --name einen Namen angeben.');
  return {title, slug};
}

/**
 * Alles, was vor dem Rendern feststeht: Ablauf des Films, gemessene Tondateien, Tonspuren und Zeitplan. `fileUrl` macht aus einer
 * Datei die Adresse, unter der die Komposition sie liest; für den Zeitplan allein genügt der Pfad.
 */
async function planExplainer(config: StudioConfig, sources: ExplainerSources, title: string, frameImages: readonly FrameImage[], clipFiles: readonly ClipFile[], profile: LoadedExplainerProfile | null, fileUrl: (file: string) => string) {
  const fps = EXPLAINER_FORMAT.fps;
  const films = new Map<string, ExplainerFilmSource>();
  for (const [name, file] of sources.sceneFiles) {
    const {words, card, scene, effect} = file.data;
    films.set(name, {src: fileUrl(file.path), frames: file.data.frames.length, scene, ...(words ? {words} : {}), ...(card ? {card} : {}), ...(effect ? {effect} : {})});
  }
  const images = new Map(frameImages.map((image) => [image.name, fileUrl(image.file)]));
  const clips = new Map<string, ExplainerClipSource>(clipFiles.map((clip) => [clip.name, {src: fileUrl(clip.file), frames: clip.frames}]));
  const design = profile ? profileDesign(profile.profile, DEFAULT_EXPLAINER_DESIGN.captionCharsPerLine, (name) => fileUrl(profile.resolve(name))) : DEFAULT_EXPLAINER_DESIGN;
  const props = buildExplainerProps(title, sources.scenes, design, fps, films, images, clips);
  const pieces = placeExplainerVoice(props, (name) => sources.sceneFiles.get(name)?.data.voice ?? []);
  const placed = placeExplainerSounds(props, (name) => sources.sceneFiles.get(name)?.data.sounds ?? []);
  const voiceMeasured = await measureVoice(config, pieces, sources);
  const measured = await measureSounds(config, placed, sources);
  const target = config.export.loudness.targetLufs;
  const voiceTracks = explainerVoiceTracks(pieces, (piece) => voiceMeasured.get(audioPath(piece, sources))!, target, fps);
  const factsOf = (sound: PlacedExplainerSound) => measured.get(audioPath(sound, sources))!;
  const tracks = explainerSoundTracks(placed, factsOf, target, props.durationInFrames, fps);
  const timeline = buildExplainerTimeline({
    props,
    fps,
    targetLufs: target,
    wordsOf: (name) => sources.sceneFiles.get(name)?.data.words ?? [],
    hitOf: (name) => sources.sceneFiles.get(name)?.data.effect?.hit,
    voice: voiceTracks as TimelineTrack[],
    sounds: tracks as TimelineTrack[],
    hash: sha256Of,
  });
  return {props, pieces, placed, voiceMeasured, target, voiceTracks, factsOf, tracks, timeline};
}

/**
 * Schreibt den Zeitplan eines Erklärfilms nach analysis/<name>/<name>-zeitplan-vNNN.json, ohne zu rendern: Szenen, gesprochene
 * Wörter, Stimme und Klänge mit ihren Zeiten im Film. Für ihn setzt ein Werkzeug der Serien die Hintergrundmusik.
 */
export async function writeExplainerTimeline(request: ExplainerTimelineRequest): Promise<{file: string; timeline: ExplainerTimeline}> {
  const {root, config} = request;
  const {title, slug} = explainerTitle(request);
  const sources = await readExplainerSources(request.sceneList);
  const {timeline} = await planExplainer(config, sources, title, await readFrameImages(sources), await readClips(config, sources), await readProfile(request, sources), (file) => file);
  const analysisDir = path.join(root, 'analysis', slug);
  const prefix = `${slug}-zeitplan`;
  await fs.mkdir(analysisDir, {recursive: true});
  const file = path.join(analysisDir, versionedName(prefix, await nextVersionIn([analysisDir], prefix), 'json'));
  await writeJsonAtomic(file, timeline);
  return {file, timeline};
}

export interface ExplainerSceneRequest {
  config: StudioConfig;
  sceneList: string;
  /** Nummer der Szene in der Szenenliste. */
  scene: string;
  /** Zieldatei für Stimme und Klänge der Szene (WAV). Ohne Ton entsteht sie nicht. */
  sound: string;
  /** Adresse, unter der die Komposition eine Datei lädt. */
  fileUrl: (file: string) => string;
}

/**
 * Eine Szene für sich, bereit zum Abspielen: ihre Angaben für die Komposition und ihr Ton, gemischt wie im Film. Kapitelkarte,
 * Übergang und Hintergrundmusik fehlen, sie gehören zum ganzen Film.
 */
export async function prepareExplainerScene({config, sceneList, scene, sound, fileUrl}: ExplainerSceneRequest): Promise<{props: ExplainerProps; hasSound: boolean; hasVoice: boolean}> {
  const sources = await readExplainerSources(sceneList, scene);
  const row = sources.scenes[0];
  if (row === undefined) throw new Error(`Die Szene ${scene} steht nicht in der Szenenliste.`);
  const {chapter: _chapter, transition: _transition, ...alone} = row;
  const only = {...sources, scenes: [alone]};
  const {props, voiceTracks, tracks} = await planExplainer(config, only, `Szene ${scene}`, await readFrameImages(only), await readClips(config, only), null, fileUrl);
  const all = [...voiceTracks, ...tracks];
  await fs.rm(sound, {force: true});
  if (all.length === 0) return {props, hasSound: false, hasVoice: false};
  await fs.mkdir(path.dirname(sound), {recursive: true});
  const partial = partialPath(sound);
  await mixSound(config.tools.ffmpeg, {base: null, durationSec: props.durationInFrames / EXPLAINER_FORMAT.fps, clipGains: [], tracks: all, output: partial, draft: true});
  await fs.rename(partial, sound);
  return {props, hasSound: true, hasVoice: voiceTracks.length > 0};
}

/** Zulässige Abweichung der Länge der Musik vom Film. */
const MUSIC_LENGTH_TOLERANCE_SEC = 0.05;

/** Prüft die Hintergrundmusik, bevor gerendert wird: Sie muss für genau diesen Zeitplan gesetzt sein. Gelesen wird sie, wo sie liegt. */
export async function readMusic(config: StudioConfig, music: string, timeline: ExplainerTimeline): Promise<{track: SoundMixTrack; file: MusicFile}> {
  const file = path.resolve(music);
  const again = 'Bitte den Zeitplan neu schreiben (studio erklaer <szenenliste.tsv> --zeitplan) und die Musik dafür neu setzen.';
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new Error(`Die Hintergrundmusik gibt es nicht unter ${file}.`);
  const raw = await fs.readFile(`${file}.json`, 'utf8').catch(() => null);
  if (raw === null) throw new Error(`Neben der Hintergrundmusik fehlt die Begleitdatei ${path.basename(file)}.json. ${again}`);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(`Die Begleitdatei ${path.basename(file)}.json ist kein gültiges JSON. ${again}`);
  }
  const parsed = explainerMusicSchema.safeParse(data);
  if (!parsed.success) throw new Error(`Die Begleitdatei ${path.basename(file)}.json nennt nicht, für welchen Zeitplan die Musik gesetzt ist. ${again}`);
  if (parsed.data.fingerprint !== timeline.fingerprint) {
    throw new Error(`Die Hintergrundmusik gehört zu einem anderen Stand des Films: Zeiten oder Regie haben sich seitdem geändert. ${again}`);
  }
  const {info} = await probeFile(file, config.tools.ffprobe);
  if (!info.audio) throw new Error(`Die Hintergrundmusik hat keine Tonspur (${file}).`);
  const filmSec = timeline.frames / timeline.fps;
  if (Math.abs(info.durationSec - filmSec) > MUSIC_LENGTH_TOLERANCE_SEC) {
    throw new Error(`Die Hintergrundmusik ist ${info.durationSec.toFixed(2)} s lang, der Film ${filmSec.toFixed(2)} s. ${again}`);
  }
  const gainDb = round(timeline.targetLufs - parsed.data.voiceLufs, 2);
  return {
    track: {file, channels: info.audio.channels, startSec: 0, fromSec: 0, durationSec: round(Math.min(info.durationSec, filmSec), 6), gainDb, fadeInSec: 0, fadeOutSec: 0},
    file: {file, gainDb, ...(await fingerprintFile(file))},
  };
}

/**
 * Rendert die Vorschau eines Erklärfilms nach output/<name>/<name>-vorschau-vNNN.mp4: Tafeln, gezeichnete Szenen,
 * Kapitel- und Rahmenkarten, Stimme und Klänge. Stimme und Klänge mischt FFmpeg, gelesen direkt aus den Dateien, die die Szenendateien nennen,
 * nie kopiert. Die Lautheit wird eingestellt, wenn der Film eine Stimme hat und kein Entwurf ist, sonst nur gemessen.
 * Angaben und Bericht liegen mit derselben Nummer unter analysis/<name>/. Vorhandene Dateien werden nie ersetzt.
 */
export async function renderExplainer(request: ExplainerRequest): Promise<ExplainerResult> {
  const {root, config} = request;
  const draft = request.draft ?? false;
  const stopIfCancelled = () => {
    if (request.signal?.aborted) throw new Error(CANCELLED);
  };
  const {title, slug} = explainerTitle(request);
  const sources = await readExplainerSources(request.sceneList);
  const fps = EXPLAINER_FORMAT.fps;

  const outputDir = path.join(root, 'output', slug);
  const analysisDir = path.join(root, 'analysis', slug);
  const prefix = `${slug}-vorschau`;
  const version = await nextVersionIn([outputDir, analysisDir], prefix);
  const output = path.join(outputDir, versionedName(prefix, version, 'mp4'));
  const propsFile = path.join(analysisDir, versionedName(prefix, version, 'props.json'));
  const reportFile = path.join(analysisDir, versionedName(prefix, version, 'bericht.json'));
  const captionsInPicture = request.captionsInPicture ?? false;

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-erklaer-'));
  let media: MediaServer | null = null;
  try {
    const frameImages = await readFrameImages(sources);
    const clipFiles = await readClips(config, sources);
    const profile = await readProfile(request, sources);
    if (profile || sources.sceneFiles.size > 0 || frameImages.length > 0 || clipFiles.length > 0) media = await startMediaServer(root);
    const plan = await planExplainer(config, sources, title, frameImages, clipFiles, profile, (file) => media!.fileUrl(file));
    const {pieces, placed, voiceMeasured, target, voiceTracks, factsOf, tracks} = plan;
    const music = request.music === undefined ? null : await readMusic(config, request.music, plan.timeline);
    const props = captionsInPicture ? {...plan.props, captionsInPicture: true} : plan.props;
    const cues = explainerSrtCues(props, fps);
    const subtitles = cues.length > 0 ? path.join(outputDir, versionedName(prefix, version, 'srt')) : null;
    const webVtt = cues.length > 0 ? path.join(outputDir, versionedName(prefix, version, 'vtt')) : null;
    const transcript = cues.length > 0 ? path.join(outputDir, versionedName(prefix, version, 'transkript.json')) : null;
    const allTracks = [...voiceTracks, ...tracks, ...(music ? [music.track] : [])];
    const inputProps = props as unknown as Record<string, unknown>;
    // Der Stand wird vor dem Rendern gelesen: Während eines langen Laufs kann sich ein Repository ändern.
    const provenance: ExplainerReport['provenance'] = {
      sources: sources.files,
      profile: profile ? {file: profile.file, ...profile.mark} : null,
      libraries: [...sources.sceneFiles.values()].map(({path: file, data}) => ({file, library: data.library ?? null})),
      repositories: await repositoryStates([...sources.files.map(({file}) => file), ...allTracks.map(({file}) => file), path.join(CODE_ROOT, 'package.json')]),
      remotionVersion: REMOTION_VERSION,
      ffmpegVersion: await ffmpegVersion(config.tools.ffmpeg),
    };

    stopIfCancelled();
    const serveUrl = await bundleComposition(root, path.join(tempDir, 'bundle'));
    const composition = await retryTransient(
      'Komposition laden',
      () => selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps, chromiumOptions: browserOptions(config), logLevel: 'error'}),
      RENDER_RETRY,
    );
    const picture = path.join(tempDir, 'bild.mp4');
    const {cancelSignal, cancel} = makeCancelSignal();
    request.signal?.addEventListener('abort', cancel, {once: true});
    stopIfCancelled();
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
      ffmpegOverride: ({args}) => withExplainerEncoder(args),
      concurrency: config.export.concurrency,
      chromiumOptions: browserOptions(config),
      overwrite: true,
      logLevel: 'error',
      cancelSignal,
      onProgress: ({progress}) => request.onProgress?.(Math.round(progress * 100)),
    }), RENDER_RETRY);

    stopIfCancelled();
    let finished = picture;
    let loudness: ExplainerReport['loudness'] = null;
    const warnings: string[] = libraryWarnings(provenance.libraries);
    let stems: Stems | null = null;
    const levelProblems: string[] = [];
    if (allTracks.length > 0) {
      const durationSec = props.durationInFrames / fps;
      const sound = path.join(tempDir, 'ton.wav');
      const adjust = voiceTracks.length > 0 && !draft && config.export.loudness.enabled;
      finished = path.join(tempDir, 'vorschau.mp4');
      const measureFile = async () => parseLoudnormReport((await run(config.tools.ffmpeg, buildMeasureArgs(finished, config.export.loudness))).stderr);
      if (adjust) {
        // Mit Stimme wird die Mischung wie beim Export einer Montage auf die Ziellautheit gebracht: gemischt in Gleitkomma,
        // ein Begrenzer hält die Spitzen, damit loudnorm alle Stellen um denselben Betrag anpasst (peakHold.ts).
        await mixSound(config.tools.ffmpeg, {base: null, durationSec, clipGains: [], tracks: allTracks, output: sound, draft: false});
        const measurement = parseLoudnormReport((await run(config.tools.ffmpeg, buildMeasureArgs(sound, config.export.loudness))).stderr);
        if (!measurement) throw new Error('Die Lautheit der Mischung konnte nicht gemessen werden: FFmpeg hat keinen Messbericht geliefert.');
        if (isSilent(measurement)) throw new Error('Die Mischung ist still. Bitte die Aufnahmen der Stimme prüfen.');
        const partial = partialPath(finished);
        const pass = await finishWithLoudness({
          ffmpeg: config.tools.ffmpeg,
          video: picture,
          audio: sound,
          output: partial,
          audioBitrateKbps: config.export.audioBitrateKbps,
          target: config.export.loudness,
          measurement,
          holdPeaks: true,
        });
        await fs.rename(partial, finished);
        if (pass.loudness.normalization !== 'linear') warnings.push(peakHoldWarning(pass.blockedBy ?? 'spitzen', measurement, config.export.loudness));
        levelProblems.push(...verifyLevels({integratedLufs: pass.loudness.fileLufs ?? null, truePeakDb: pass.loudness.fileTruePeakDb ?? null}, {truePeakLimitDb: config.export.loudness.truePeakDb}));
        loudness = {
          targetLufs: target,
          measuredLufs: pass.loudness.fileLufs ?? null,
          measuredTruePeakDb: pass.loudness.fileTruePeakDb ?? null,
          adjusted: true,
          note: NOTE_ADJUSTED,
          applied: pass.loudness,
        };
      } else {
        // Ohne Stimme gibt es nichts, worauf die Lautheit eingestellt werden könnte: Die Klänge liegen so, wie sie unter
        // einer Stimme mit der Ziellautheit lägen. Der Begrenzer des Entwurfs fängt nur Spitzen über der Vollaussteuerung ab.
        await mixSound(config.tools.ffmpeg, {base: null, durationSec, clipGains: [], tracks: allTracks, output: sound, draft: true});
        await run(config.tools.ffmpeg, buildFinalizeArgs({video: picture, audio: sound, output: finished, audioBitrateKbps: config.export.audioBitrateKbps, filter: null}));
        const file = await measureFile();
        loudness = {
          targetLufs: target,
          measuredLufs: file && Number.isFinite(file.inputI) ? file.inputI : null,
          measuredTruePeakDb: file && Number.isFinite(file.inputTp) ? file.inputTp : null,
          adjusted: false,
          note: voiceTracks.length > 0 ? NOTE_DRAFT : NOTE_NO_VOICE,
        };
      }
    }

    const scale = draft ? 0.5 : 1;
    const {info} = await probeFile(finished, config.tools.ffprobe);
    const problems = verifyExport(
      info,
      {width: Math.round(EXPLAINER_FORMAT.width * scale), height: Math.round(EXPLAINER_FORMAT.height * scale), fps, durationInFrames: props.durationInFrames, audio: allTracks.length > 0},
      await probeFrameDurations(finished, config.tools.ffprobe),
    );
    problems.push(...levelProblems);
    if (problems.length > 0) throw new Error(`Die Vorschau entspricht nicht dem Zielformat: ${problems.join(' ')}`);
    if (!draft && allTracks.length > 0) {
      stems = await writeStems({
        ffmpeg: config.tools.ffmpeg,
        durationSec: props.durationInFrames / fps,
        groups: {stimme: voiceTracks, klaenge: tracks, musik: music ? [music.track] : []},
        dir: tempDir,
      });
    }
    stopIfCancelled();
    const stemTarget = (name: StemName) => path.join(outputDir, versionedName(prefix, version, `${name}.flac`));

    const report: ExplainerReport = {
      createdAt: new Date().toISOString(),
      draft,
      durationSec: props.durationInFrames / fps,
      scenes: props.scenes.map((scene) => ({id: scene.id, startFrame: scene.startFrame, frames: scene.frames, sceneFile: scene.sceneFile ?? null})),
      effects: props.scenes.flatMap((scene) => {
        const effect = scene.sceneFile === undefined ? undefined : sources.sceneFiles.get(scene.sceneFile)?.data.effect;
        return effect ? [{sceneId: scene.id, name: effect.name, startFrame: scene.startFrame + effect.from, frames: effect.to - effect.from}] : [];
      }),
      images: frameImages.map(({sceneId, file, sizeBytes, sha256}) => ({sceneId, file, sizeBytes, sha256})),
      clips: clipFiles.map(({sceneId, file, sizeBytes, sha256, frames}) => ({sceneId, file, sizeBytes, sha256, startFrame: props.scenes.find((scene) => scene.id === sceneId && scene.clip !== undefined)!.startFrame, frames})),
      voice: pieces.map((piece, index) => {
        const fact = voiceMeasured.get(audioPath(piece, sources))!;
        return {
          sceneId: piece.sceneId,
          file: fact.path,
          sizeBytes: fact.sizeBytes,
          sha256: fact.sha256,
          fromSec: piece.fromSec,
          toSec: piece.toSec,
          startSec: voiceTracks[index].startSec,
          fileLufs: fact.lufs,
          gainDb: voiceTracks[index].gainDb,
        };
      }),
      sounds: placed.map((sound, index) => {
        const fact = factsOf(sound);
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
      music: music?.file ?? null,
      captions: {inPicture: captionsInPicture, srt: subtitles, vtt: webVtt, cues: cues.length},
      loudness,
      stems: stems && {gainDb: stems.gainDb, files: stems.files.map(({name, sizeBytes, sha256}) => ({name, file: stemTarget(name), sizeBytes, sha256}))},
      provenance,
      warnings,
    };
    await fs.mkdir(outputDir, {recursive: true});
    await fs.mkdir(analysisDir, {recursive: true});
    await writeJsonAtomic(propsFile, props);
    await writeJsonAtomic(reportFile, report);
    await finalizeFile(finished, output);
    for (const stem of stems?.files ?? []) await finalizeFile(stem.file, stemTarget(stem.name));
    if (subtitles && webVtt && transcript) {
      const srt = path.join(tempDir, 'untertitel.srt');
      await fs.writeFile(srt, toSrt(cues), 'utf8');
      await finalizeFile(srt, subtitles);
      const vtt = path.join(tempDir, 'untertitel.vtt');
      await fs.writeFile(vtt, toWebVtt(cues), 'utf8');
      await finalizeFile(vtt, webVtt);
      const reading = path.join(tempDir, 'transkript.json');
      await writeJsonAtomic(reading, explainerTranscript(props, fps));
      await finalizeFile(reading, transcript);
    }
    return {
      output,
      props: propsFile,
      report: reportFile,
      subtitles,
      webVtt,
      transcript,
      stems: (stems?.files ?? []).map(({name}) => stemTarget(name)),
      durationSec: props.durationInFrames / fps,
      scenes: props.scenes.filter((scene) => scene.chapterCard === undefined && scene.transitionPiece === undefined).length,
      drawnScenes: props.scenes.filter((scene) => scene.film !== undefined && scene.frameCard === undefined).length,
      clips: clipFiles.length,
      frameCards: props.scenes.filter((scene) => scene.frameCard !== undefined).length,
      chapterCards: props.scenes.filter((scene) => scene.chapterCard !== undefined).length,
      transitions: props.scenes.filter((scene) => scene.transitionPiece !== undefined).length,
      sounds: placed.length,
      voicePieces: pieces.length,
      music: music !== null,
      loudnessAdjusted: loudness?.adjusted ?? false,
      warnings,
    };
  } finally {
    await media?.close();
    await fs.rm(tempDir, {recursive: true, force: true});
  }
}
