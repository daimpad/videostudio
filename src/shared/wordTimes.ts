import {z} from 'zod';
import type {Transcript} from './transcript';

/**
 * Wortzeiten einer Aufnahme, gemessen mit Whisper, in der Form der Zeitmarken von ElevenLabs
 * (`words: [{text, type, start, end}]` in Sekunden). So lesen Werkzeuge außerhalb des Studios beide
 * Quellen gleich. Der Text ist das Erkannte; wer einen Sprechertext hat, ordnet ihn selbst zu.
 */

/** Ordner unter analysis/ und Endung der Datei. */
export const WORD_TIMES_FOLDER = 'wortzeiten';
export const WORD_TIMES_SUFFIX = 'woerter.json';

const timedWordSchema = z
  .strictObject({
    text: z.string().min(1),
    type: z.literal('word'),
    start: z.number().nonnegative(),
    end: z.number().nonnegative(),
  })
  .refine((word) => word.end >= word.start, {message: 'Das Wortende liegt vor dem Wortanfang.'});

export const wordTimesFileSchema = z
  .strictObject({
    version: z.literal(1),
    source: z.literal('whisper'),
    model: z.string().min(1),
    language: z.string(),
    /** Die gemessene Aufnahme: Dateiname ohne Ordner, Größe und Prüfsumme. */
    recording: z.strictObject({
      file: z.string().min(1),
      sizeBytes: z.number().int().nonnegative(),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    }),
    createdAt: z.string(),
    words: z.array(timedWordSchema).min(1),
  })
  .superRefine((file, context) => {
    file.words.forEach((word, position) => {
      const previous = file.words[position - 1];
      if (previous !== undefined && word.start < previous.start) {
        context.addIssue({code: 'custom', path: ['words', position], message: `„${word.text}“ beginnt vor „${previous.text}“.`});
      }
    });
  });

export type WordTimesFile = z.infer<typeof wordTimesFileSchema>;
export type WordTimesRecording = WordTimesFile['recording'];

const toMs = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** Macht aus einem Transkript die Wortzeiten: Text ohne führende Leerzeichen, Zeiten auf Millisekunden. */
export function wordTimesFromTranscript(transcript: Transcript, recording: WordTimesRecording, createdAt: string): WordTimesFile {
  const words = transcript.words
    .map((word) => ({text: word.text.trim(), type: 'word' as const, start: toMs(word.start), end: toMs(word.end)}))
    .filter((word) => word.text.length > 0);
  if (words.length === 0) {
    throw new Error('In der Aufnahme wurden keine Wörter erkannt. Bitte prüfen, ob es die richtige Datei ist und ob sie Sprache enthält.');
  }
  return {version: 1, source: 'whisper', model: transcript.model, language: transcript.language, recording, createdAt, words};
}
