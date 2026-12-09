import {z} from 'zod';
import {cutRuleSettingsSchema} from './cutplan';

const x264Preset = z.enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow']);
const crf = z.number().int().min(0).max(51);
/** Qualität der Einzelbilder, die Remotion an den Encoder übergibt. */
const jpegQuality = z.number().int().min(1).max(100);

/** Aufbau von config/studio.json. Alle Felder sind Pflicht, damit die Datei die eine Quelle der Wahrheit bleibt. */
export const studioConfigSchema = z.object({
  tools: z.object({
    ffmpeg: z.string().min(1),
    ffprobe: z.string().min(1),
  }),
  normalize: z.object({
    fps: z.number().int().min(1).max(120),
    crf,
    preset: x264Preset,
    audioBitrateKbps: z.number().int().min(64).max(512),
    keyframeIntervalSec: z.number().positive().max(10),
  }),
  /** Export des fertigen Videos. Bildgröße und Bildrate sind fest (siehe src/shared/format.ts). */
  export: z.object({
    crf,
    preset: x264Preset,
    jpegQuality,
    audioBitrateKbps: z.number().int().min(64).max(512),
    /** Wie viele Bilder gleichzeitig gerendert werden. null überlässt die Wahl Remotion (die Hälfte der CPU-Threads, höchstens 8). */
    concurrency: z.number().int().min(1).max(64).nullable(),
    /**
     * Womit der Render-Browser das Bild zusammensetzt. "angle" nutzt die Grafikkarte, null überlässt die Wahl Chrome
     * (das rechnet dann in Software). Die übrigen Werte sind die von Remotion für andere Systeme.
     */
    gl: z.enum(['angle', 'angle-egl', 'egl', 'swangle', 'swiftshader', 'vulkan']).nullable(),
    /** Lautheit nach EBU R 128. Die Grenzen sind die des FFmpeg-Filters loudnorm. */
    loudness: z.object({
      enabled: z.boolean(),
      targetLufs: z.number().min(-70).max(-5),
      truePeakDb: z.number().min(-9).max(0),
      rangeLu: z.number().min(1).max(50),
    }),
    /** Schneller Entwurf zur Kontrolle: kleiner und stärker komprimiert, ohne Anpassung der Lautheit. */
    draft: z.object({
      /** Verkleinerung gegenüber dem fertigen Video, 0.5 = halbe Breite und Höhe. */
      scale: z.number().min(0.1).max(1),
      crf,
      preset: x264Preset,
      jpegQuality,
    }),
  }),
  /** Schnittplanung: lokale Regeln, Tonblende an Schnitten und die Claude-Analyse auf Wunsch. */
  cutting: cutRuleSettingsSchema.extend({
    /** Länge der Tonblende vor und nach jedem Schnitt in Millisekunden. 0 schaltet sie ab. */
    fadeMs: z.number().min(0).max(50),
    claude: z.object({
      /** Programm für die Analyse. Unter Windows muss es eine .exe sein, zur Not mit vollem Pfad. */
      command: z.string().min(1),
      /** Modell für die Analyse. Leer überlässt die Wahl Claude Code. */
      model: z.string(),
      timeoutSec: z.number().int().min(10).max(900),
    }),
  }),
  /** Qualitätsprüfung der fertigen Datei nach jedem Export. Der Bericht steht in analysis/<projekt>/<name>.qc.json. */
  qc: z.object({
    enabled: z.boolean(),
    /** So weit darf die Lautheit der fertigen Datei vom Ziel abweichen, in LU. */
    loudnessToleranceLu: z.number().min(0.1).max(6),
    /** Zahl der gleichmäßig verteilten Bilder, die mit dem Quellvideo verglichen werden. Schnittstellen kommen hinzu. */
    controlFrames: z.number().int().min(1).max(60),
    /** So viele Untertitel werden höchstens im Bild gesucht. */
    maxCaptionPages: z.number().int().min(0).max(100),
    /** Gleichlauf der Untertitel: Das fertige Video wird mit einem kleinen Modell erneut transkribiert. */
    sync: z.object({
      enabled: z.boolean(),
      model: z.string().min(1),
      /** So weit dürfen Untertitel und Sprache im Mittel auseinanderliegen. */
      toleranceSec: z.number().min(0.05).max(2),
    }),
  }),
  whisper: z.object({
    model: z.string().min(1),
    /** Sprachkürzel wie "de" oder "auto" für automatische Erkennung. */
    language: z.string().min(2),
    computeType: z.string().min(1),
    /** 0 überlässt die Wahl der Bibliothek. */
    cpuThreads: z.number().int().min(0).max(64),
    beamSize: z.number().int().min(1).max(10),
    vadFilter: z.boolean(),
    initialPrompt: z.string(),
    hotwords: z.string(),
  }),
});

export type StudioConfig = z.infer<typeof studioConfigSchema>;
