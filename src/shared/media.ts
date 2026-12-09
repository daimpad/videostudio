import {z} from 'zod';

export const videoInfoSchema = z.object({
  codec: z.string(),
  /** Gespeicherte Bildgröße, vor Anwendung der Dreh-Markierung. */
  codedWidth: z.number().int().positive(),
  codedHeight: z.number().int().positive(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  /** Bildgröße, wie ein Player sie anzeigt. */
  displayWidth: z.number().int().positive(),
  displayHeight: z.number().int().positive(),
  orientation: z.enum(['portrait', 'landscape', 'square']),
  nominalFps: z.number().nonnegative(),
  averageFps: z.number().nonnegative(),
  variableFrameRateSuspected: z.boolean(),
  /**
   * Länge der Bildspur. Sie kann etwas kürzer sein als der Container, wenn die Tonspur länger läuft.
   * null, wenn die Datei sie nicht nennt. Ältere Projektdateien haben das Feld noch nicht.
   */
  durationSec: z.number().nonnegative().nullable().default(null),
  pixelFormat: z.string().nullable(),
  colorSpace: z.string().nullable(),
  colorTransfer: z.string().nullable(),
  colorPrimaries: z.string().nullable(),
  isHdr: z.boolean(),
});

export const audioInfoSchema = z.object({
  codec: z.string(),
  sampleRate: z.number().int().positive(),
  channels: z.number().int().positive(),
});

export const mediaInfoSchema = z.object({
  container: z.string(),
  durationSec: z.number().nonnegative(),
  sizeBytes: z.number().int().nonnegative(),
  bitRate: z.number().nullable(),
  video: videoInfoSchema.nullable(),
  audio: audioInfoSchema.nullable(),
});

export type VideoInfo = z.infer<typeof videoInfoSchema>;
export type AudioInfo = z.infer<typeof audioInfoSchema>;
export type MediaInfo = z.infer<typeof mediaInfoSchema>;
