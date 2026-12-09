import {z} from 'zod';
import {CUT_KINDS} from './cutplan';
import {mediaInfoSchema} from './media';

/**
 * Bericht zu einem Export, gespeichert unter analysis/<projekt>/<name>.export.json.
 * Hält fest, womit gerendert wurde, wie lange es gedauert hat und was die Prüfung der fertigen Datei ergab.
 */
export const exportReportSchema = z.object({
  version: z.literal(1),
  project: z.string(),
  /** "final" liegt in output/, "draft" ist ein verkleinerter Entwurf im Projektordner. */
  kind: z.enum(['final', 'draft']),
  /** Laufende Nummer, wie im Dateinamen. */
  exportVersion: z.number().int().positive(),
  createdAt: z.string(),
  output: z.string(),
  subtitles: z.string().nullable(),
  /** Die Angaben, mit denen die Komposition gerendert wurde. */
  propsFile: z.string(),
  settings: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: z.number().positive(),
    durationInFrames: z.number().int().positive(),
    crf: z.number(),
    preset: z.string(),
    jpegQuality: z.number(),
    scale: z.number().positive(),
    audioBitrateKbps: z.number(),
    concurrency: z.number().nullable(),
    /** Womit der Render-Browser gerechnet hat. Fehlt in Berichten aus der Zeit vor dieser Einstellung. */
    gl: z.string().nullable().optional(),
  }),
  timing: z.object({
    prepareMs: z.number().nonnegative(),
    bundleMs: z.number().nonnegative(),
    renderMs: z.number().nonnegative(),
    audioMs: z.number().nonnegative(),
    totalMs: z.number().nonnegative(),
    /** Gerenderte Bilder pro Sekunde Rechenzeit. */
    renderFps: z.number().nonnegative(),
  }),
  /** null, wenn die Lautheit nicht angepasst wurde (Entwurf, abgeschaltet oder kein Ton). */
  loudness: z
    .object({
      targetLufs: z.number(),
      inputLufs: z.number().nullable(),
      inputTruePeakDb: z.number().nullable(),
      outputLufs: z.number().nullable(),
      outputTruePeakDb: z.number().nullable(),
      normalization: z.string(),
      // Die folgenden Angaben fehlen in Berichten aus der Zeit vor der Qualitätsprüfung.
      /** Höchster zulässiger Spitzenpegel dieses Exports in dBTP. */
      truePeakLimitDb: z.number().optional(),
      /** An der fertigen Datei gemessen, nach der AAC-Kodierung. */
      fileLufs: z.number().nullable().optional(),
      fileTruePeakDb: z.number().nullable().optional(),
      /** Die Grenze, mit der loudnorm zuletzt gearbeitet hat. Tiefer als truePeakLimitDb, wenn die Kodierung die Spitzen angehoben hatte. */
      peakCeilingDb: z.number().optional(),
      /** So oft wurde der Ton kodiert, bis die fertige Datei die Grenze einhielt. */
      encodePasses: z.number().int().positive().optional(),
      /**
       * Nur bei der Mischung einer Montage, deren Spitzen ein gleichmäßiges Anpassen verhindert hätten: Vor der Lautheit wurde
       * sie gleichmäßig um `gainDb` angepasst, und ein Begrenzer bei `limitDb` (dBFS) hat die Spitzen gehalten.
       * `inputLufs` und `inputTruePeakDb` sind dann die Werte der Mischung vor dieser Stufe.
       */
      peakHold: z
        .object({
          gainDb: z.number(),
          limitDb: z.number(),
          /** So weit lag die höchste Spitze nach dem Anpassen über der Grenze: Um so viel hat der Begrenzer sie zurückgenommen. */
          reductionDb: z.number(),
          /** Zahl der Messläufe, bis die Einstellung stimmte. */
          passes: z.number().int().positive(),
        })
        .optional(),
    })
    .nullable(),
  /** Welche Schnitte in diesem Video stecken. Fehlt in Berichten aus der Zeit vor dem Schnittplan. */
  cuts: z
    .object({
      /** "freigegeben": der freigegebene Schnittplan. "vorschau": gekennzeichnete Schnittvorschau. "ohne": ungeschnitten. */
      mode: z.enum(['freigegeben', 'vorschau', 'ohne']),
      /** Wann der angewendete Schnittplan freigegeben wurde. */
      approvedAt: z.string().nullable(),
      /** Die angewendeten Vorschläge mit ihren Zeiten in der Arbeitskopie. */
      applied: z.array(z.object({id: z.string(), kind: z.enum(CUT_KINDS), startSec: z.number(), endSec: z.number()})),
      /** Länge der Arbeitskopie in Bildern. */
      sourceDurationInFrames: z.number().int().positive(),
      /** Tatsächlich entfernte Dauer, auf ganze Bilder gerechnet. */
      removedSec: z.number().nonnegative(),
      /** Schnittstellen im fertigen Video in Sekunden. */
      cutPointsSec: z.array(z.number()),
      /** Länge der Tonblende an jeder Schnittstelle. null, wenn nicht geblendet wurde (Entwurf, kein Schnitt, kein Ton, abgeschaltet). */
      fadeMs: z.number().nullable(),
    })
    .optional(),
  /** Bei einer Montage: welche Ausschnitte welcher Clips in diesem Video stecken. Fehlt bei einem einzelnen Video. */
  montage: z
    .object({
      /** Galt die Freigabe der Schnittliste für den gerenderten Stand? Ein fertiges Video gibt es nur mit true. */
      approved: z.boolean(),
      approvedAt: z.string().nullable(),
      /** Prüfsumme über Ausschnitte und Einblendungen der gerenderten Schnittliste. */
      fingerprint: z.string(),
      /**
       * Die Ausschnitte in ihrer Reihenfolge: Zeiten in der Arbeitskopie des Clips, Bilder im fertigen Video.
       * Bei einem Standbild nennen `startSec` und `endSec` beide die Stelle des Bildes, das stehen bleibt.
       */
      clips: z.array(
        z.object({
          id: z.string(),
          project: z.string(),
          startSec: z.number(),
          endSec: z.number(),
          fromFrame: z.number().int().nonnegative(),
          sourceFromFrame: z.number().int().nonnegative(),
          durationInFrames: z.number().int().positive(),
          /** Tempo einer Zeitlupe. Fehlt bei normalem Tempo. */
          speed: z.number().positive().max(1).optional(),
          /** Standbild. */
          still: z.boolean().optional(),
        }),
      ),
      /** Effekte, wie sie gezeigt wurden: Zeiten im fertigen Video. Fehlt ohne Effekte und in älteren Berichten. */
      effects: z.array(z.object({id: z.string(), kind: z.string(), clip: z.string(), startSec: z.number(), durationSec: z.number()})).optional(),
      /** Bilder über dem Video, wie sie gezeigt wurden: Datei unter der Projektwurzel, Zeiten im fertigen Video. Fehlt ohne Bilder. */
      images: z.array(z.object({id: z.string(), clip: z.string(), file: z.string(), startSec: z.number(), durationSec: z.number()})).optional(),
      /** Eigener Stil der Untertitel. Fehlt, wenn sie aussehen wie in jedem anderen Video. */
      captions: z.string().optional(),
      /** Schnittstellen im fertigen Video in Sekunden: überall, wo zwei Ausschnitte aneinanderstoßen. */
      cutPointsSec: z.array(z.number()),
      /** Länge der Tonblende an jeder Schnittstelle. null, wenn nicht geblendet wurde (Entwurf, kein Ton, abgeschaltet). */
      fadeMs: z.number().nullable(),
      /**
       * Was unter den Originalton gemischt wurde. Fehlt, wenn nur der unveränderte Originalton zu hören ist,
       * und in Berichten aus der Zeit vor der Tongestaltung.
       */
      sound: z
        .object({
          /** Lautstärke des Originaltons je Ausschnitt in dB. Jeder Eintrag gilt ab `startSec` im fertigen Video bis zum nächsten. */
          clipGains: z.array(z.object({clip: z.string(), startSec: z.number(), gainDb: z.number()})),
          /** Musik und Geräusche, wie sie gemischt wurden: Zeiten im fertigen Video, Länge und Blenden auf Datei und Video begrenzt. */
          tracks: z.array(
            z.object({
              id: z.string(),
              /** Die Tondatei unter der Projektwurzel. */
              file: z.string(),
              startSec: z.number(),
              /** Ab dieser Stelle der Datei wurde gespielt. */
              fromSec: z.number(),
              durationSec: z.number(),
              gainDb: z.number(),
              fadeInSec: z.number(),
              fadeOutSec: z.number(),
            }),
          ),
        })
        .optional(),
    })
    .optional(),
  verification: z.object({ok: z.boolean(), problems: z.array(z.string())}),
  /** Was ffprobe aus der fertigen Datei liest. */
  outputInfo: mediaInfoSchema,
  warnings: z.array(z.string()),
  remotionVersion: z.string(),
});

export type ExportReport = z.infer<typeof exportReportSchema>;
