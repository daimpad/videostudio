import {z} from 'zod';

export const wordSchema = z
  .object({
    index: z.number().int().nonnegative(),
    start: z.number().nonnegative(),
    end: z.number().nonnegative(),
    text: z.string().min(1),
    probability: z.number().min(0).max(1),
  })
  .refine((word) => word.end >= word.start, {message: 'Das Wortende liegt vor dem Wortanfang.'});

export const sentenceSchema = z.object({
  id: z.number().int().positive(),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  text: z.string(),
  /** Positionen des ersten und letzten Worts in `words`. */
  firstWord: z.number().int().nonnegative(),
  lastWord: z.number().int().nonnegative(),
});

export const transcriptSchema = z
  .object({
    version: z.literal(1),
    language: z.string(),
    languageProbability: z.number().min(0).max(1),
    durationSec: z.number().nonnegative(),
    model: z.string(),
    computeType: z.string(),
    createdAt: z.string(),
    timing: z.object({
      modelLoadSec: z.number().nonnegative(),
      transcribeSec: z.number().nonnegative(),
      /** Tonlänge geteilt durch Rechenzeit. Über 1 heißt schneller als Echtzeit. */
      realtimeFactor: z.number().nonnegative(),
    }),
    words: z.array(wordSchema),
    sentences: z.array(sentenceSchema),
    /** Rohsegmente von Whisper, nur zur Nachvollziehbarkeit. */
    segments: z.array(z.object({id: z.number().int(), start: z.number(), end: z.number(), text: z.string()})),
  })
  .superRefine((transcript, context) => {
    transcript.sentences.forEach((sentence, position) => {
      if (sentence.firstWord > sentence.lastWord || sentence.lastWord >= transcript.words.length) {
        context.addIssue({
          code: 'custom',
          path: ['sentences', position],
          message: 'Der Satz verweist auf Wörter, die es nicht gibt.',
        });
      }
    });
  });

export type Word = z.infer<typeof wordSchema>;
export type Sentence = z.infer<typeof sentenceSchema>;
export type Transcript = z.infer<typeof transcriptSchema>;
