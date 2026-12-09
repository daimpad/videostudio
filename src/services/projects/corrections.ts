import fs from 'node:fs/promises';
import path from 'node:path';
import type {SentenceCorrection} from '../../shared/api';
import {buildSrtCues, toSrt} from '../../shared/srt';
import {transcriptSchema, type Transcript} from '../../shared/transcript';
import {applyCorrections, correctionsSchema, withCorrection, type TranscriptCorrections} from '../../shared/transcriptEdit';
import {finalizeFile, partialPath, writeJsonAtomic, writeTextAtomic} from '../files';
import {projectPaths, type ProjectPaths} from '../paths';
import {nextVersionIn, versionedName} from '../render/outputNames';
import {loadTranscript} from './transcript';

/**
 * Textkorrekturen am Transkript eines Projekts.
 *
 * - transcript.roh.json: das Ergebnis der Spracherkennung, unverändert. Entsteht mit der ersten Korrektur.
 * - transcript.korrekturen.json: nur die Korrekturen des Nutzers.
 * - transcript.json: das wirksame Transkript, jedes Mal neu aus beidem berechnet. Alles Weitere liest wie bisher diese Datei.
 */

const OUTDATED_PREFIX = 'textkorrekturen-veraltet';

export interface CorrectionResult {
  /** Das wirksame Transkript nach der Änderung. */
  transcript: Transcript;
  corrections: SentenceCorrection[];
}

export interface CorrectionOptions {
  /** Zeitpunkt der Änderung. Nur in Tests gesetzt. */
  now?: string;
}

async function readJson(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

interface Stored {
  raw: Transcript;
  corrections: TranscriptCorrections;
}

/**
 * Die gespeicherten Korrekturen samt Rohtranskript, sofern sie zum aktuellen Transkript gehören.
 * Nach einer neuen Transkription passen Satznummern und Wortlaut nicht mehr, dann ist das Ergebnis null.
 */
async function loadStored(paths: ProjectPaths, current: Transcript): Promise<Stored | null> {
  const corrections = correctionsSchema.safeParse(await readJson(paths.correctionsFile));
  const raw = transcriptSchema.safeParse(await readJson(paths.transcriptRawJson));
  if (!corrections.success || !raw.success) return null;
  const fits =
    raw.data.createdAt === current.createdAt &&
    corrections.data.basis.createdAt === raw.data.createdAt &&
    corrections.data.basis.wordCount === raw.data.words.length;
  return fits ? {raw: raw.data, corrections: corrections.data} : null;
}

function describe(raw: Transcript, corrections: TranscriptCorrections | null): SentenceCorrection[] {
  return (corrections?.sentences ?? []).map((correction) => ({
    ...correction,
    original: raw.sentences.find((sentence) => sentence.id === correction.sentenceId)?.text ?? '',
  }));
}

/** Die geltenden Textkorrekturen eines Projekts. Leer, wenn nichts korrigiert wurde. */
export async function loadCorrections(root: string, slug: string): Promise<SentenceCorrection[]> {
  const current = await loadTranscript(root, slug);
  if (current === null) return [];
  const stored = await loadStored(projectPaths(root, slug), current);
  return stored === null ? [] : describe(stored.raw, stored.corrections);
}

/** Legt eine Korrekturdatei, die zu einem älteren Transkript gehört, nummeriert in analysis/<projekt>/ ab. */
async function archiveOutdated(paths: ProjectPaths): Promise<void> {
  let content: string;
  try {
    content = await fs.readFile(paths.correctionsFile, 'utf8');
  } catch {
    return;
  }
  await fs.mkdir(paths.analysisDir, {recursive: true});
  const version = await nextVersionIn([paths.analysisDir], OUTDATED_PREFIX);
  const target = path.join(paths.analysisDir, versionedName(OUTDATED_PREFIX, version, 'json'));
  await fs.writeFile(partialPath(target), content, 'utf8');
  await finalizeFile(partialPath(target), target);
  await fs.rm(paths.correctionsFile, {force: true});
}

/**
 * Gibt einem Satz einen neuen Wortlaut oder nimmt mit `null` seine Korrektur zurück.
 * Schreibt das wirksame Transkript und die Untertiteldatei neu. Das Erkannte bleibt daneben erhalten.
 */
export async function saveSentenceCorrection(
  root: string,
  slug: string,
  sentenceId: number,
  text: string | null,
  options: CorrectionOptions = {},
): Promise<CorrectionResult> {
  const paths = projectPaths(root, slug);
  const current = await loadTranscript(root, slug);
  if (current === null) {
    throw new Error(`Das Projekt "${slug}" ist noch nicht transkribiert. Es gibt nichts zu korrigieren.`);
  }
  const stored = await loadStored(paths, current);
  // Ohne geltende Korrekturen ist transcript.json selbst das Ergebnis der Spracherkennung.
  const raw = stored?.raw ?? current;
  const next = withCorrection(raw, stored?.corrections ?? null, sentenceId, text, options.now ?? new Date().toISOString());
  const transcript = applyCorrections(raw, next);

  if (stored === null) {
    await archiveOutdated(paths);
    await writeJsonAtomic(paths.transcriptRawJson, raw);
  }
  if (next === null) await fs.rm(paths.correctionsFile, {force: true});
  else await writeJsonAtomic(paths.correctionsFile, next);
  await writeJsonAtomic(paths.transcriptJson, transcript);
  await writeTextAtomic(paths.transcriptSrt, toSrt(buildSrtCues(transcript.words, transcript.sentences)));
  return {transcript, corrections: describe(raw, next)};
}
