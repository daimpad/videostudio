import {z} from 'zod';
import {SLUG_PATTERN} from './slug';

/**
 * Die Schnittliste einer Montage, gespeichert als projects/<name>/montage.json.
 * Eine Montage setzt Ausschnitte aus mehreren Clip-Projekten hintereinander. Die Clips bleiben gewöhnliche Projekte,
 * gelesen werden nur ihre Arbeitskopien und Transkripte. Die Schnittliste ist der Schnittplan der Montage:
 * Ein fertiges Video entsteht erst nach ihrer Freigabe, und die Freigabe gilt nur für genau den Stand, der freigegeben wurde.
 * Zeiten eines Ausschnitts sind Sekunden in der Arbeitskopie seines Clips.
 * Musik und Geräusche liegen als Kopie in projects/<name>/material/ und hängen wie die Einblendungen an einem Ausschnitt.
 */

/** Kennungen von Ausschnitten und Einblendungen: kurz, ohne Leerzeichen, zum Beispiel "c01" oder "4". */
export const MONTAGE_ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/;

const itemId = z.string().regex(MONTAGE_ITEM_ID, 'Kennungen bestehen aus Buchstaben, Ziffern, Bindestrich und Unterstrich (höchstens 24 Zeichen)');
const unit = z.number().min(0).max(1);

/** Grenzen für Lautstärken in dB. 0 lässt den Ton, wie er ist, -6 halbiert den Pegel, +6 verdoppelt ihn. */
export const MONTAGE_GAIN_DB = {min: -60, max: 24} as const;
const gainDb = z
  .number()
  .min(MONTAGE_GAIN_DB.min, `Leiser als ${MONTAGE_GAIN_DB.min} dB geht nicht`)
  .max(MONTAGE_GAIN_DB.max, `Lauter als +${MONTAGE_GAIN_DB.max} dB geht nicht`);

/** Endungen der Tondateien, die das Studio als Material annimmt. */
export const MONTAGE_AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'flac', 'ogg'] as const;

/** Endungen der Bilddateien, die das Studio als Material annimmt. PNG und WebP dürfen durchsichtige Stellen haben. */
export const MONTAGE_IMAGE_EXTENSIONS = ['png', 'webp', 'jpg', 'jpeg'] as const;

export type MaterialKind = 'ton' | 'bild';

/** Was eine Datei im Materialordner ist, abgelesen an ihrem Namen: ohne Ordner, mit einer der bekannten Endungen. Sonst null. */
export function materialKind(name: string): MaterialKind | null {
  if (name.startsWith('.') || /[\\/:*?"<>|\u0000-\u001f]/.test(name)) return null;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  const extension = name.slice(dot + 1).toLowerCase();
  if ((MONTAGE_AUDIO_EXTENSIONS as readonly string[]).includes(extension)) return 'ton';
  if ((MONTAGE_IMAGE_EXTENSIONS as readonly string[]).includes(extension)) return 'bild';
  return null;
}

/** Ein Dateiname im Materialordner der Montage: Ton oder Bild. */
export function isMaterialFileName(name: string): boolean {
  return materialKind(name) !== null;
}

/** Tempo einer Zeitlupe: 1 ist das normale Tempo, 0,5 halb so schnell. Schneller als normal gibt es nicht. */
export const MONTAGE_SPEED = {min: 0.25, max: 1} as const;

/** So lange darf ein Standbild höchstens stehen, in Sekunden. */
export const MONTAGE_FREEZE_MAX_SEC = 60;

/** Bildausschnitt eines Ausschnitts. Ohne Angabe gilt der Ausschnitt aus edit.json der Montage. */
export const montageFramingSchema = z.strictObject({
  /** Vergrößerung über das formatfüllende Bild hinaus. */
  scale: z.number().min(1).max(4),
  /** Punkt des Quellbildes, der in die Bildmitte rückt: 0 = links bzw. oben, 1 = rechts bzw. unten. */
  focusX: unit,
  focusY: unit,
});

const clipBase = {
  id: itemId,
  /** Kennung des Clip-Projekts, aus dem der Ausschnitt stammt. */
  project: z.string().regex(SLUG_PATTERN, 'Erwartet wird die Kennung eines Projekts (siehe "studio list")'),
  /** Was hier zu sehen oder zu hören ist, für die lesbare Schnittliste. */
  note: z.string().default(''),
  framing: montageFramingSchema.optional(),
};

/** Ein Ausschnitt, der läuft: ein Stück der Arbeitskopie, auf Wunsch in Zeitlupe. */
export const montagePlayClipSchema = z
  .strictObject({
    ...clipBase,
    startSec: z.number().min(0),
    endSec: z.number().positive(),
    /** Lautstärke des Originaltons dieses Ausschnitts in dB. Ohne Angabe bleibt er, wie er ist. */
    gainDb: gainDb.optional(),
    /**
     * Zeitlupe: 0,5 spielt das Stück halb so schnell, es dauert dann doppelt so lang. Ohne Angabe läuft es normal.
     * Der Originalton läuft verlangsamt mit, in seiner Tonhöhe. Wie laut, bestimmt `gainDb`.
     */
    speed: z
      .number()
      .min(MONTAGE_SPEED.min, `Langsamer als ${MONTAGE_SPEED.min} (ein Viertel des Tempos) geht nicht`)
      .max(MONTAGE_SPEED.max, 'Schneller als das normale Tempo (1) geht nicht, es gibt nur die Zeitlupe')
      .optional(),
  })
  .refine((clip) => clip.endSec > clip.startSec, {message: 'Der Ausschnitt muss nach seinem Beginn enden', path: ['endSec']});

/** Ein Standbild: Das Bild der Arbeitskopie bei `freezeAtSec` bleibt `durationSec` lang stehen. Ton hat es keinen. */
export const montageFreezeClipSchema = z.strictObject({
  ...clipBase,
  freezeAtSec: z.number().min(0),
  durationSec: z.number().positive().max(MONTAGE_FREEZE_MAX_SEC, `Ein Standbild steht höchstens ${MONTAGE_FREEZE_MAX_SEC} Sekunden`),
});

export type MontagePlayClip = z.infer<typeof montagePlayClipSchema>;
export type MontageFreezeClip = z.infer<typeof montageFreezeClipSchema>;

/** Felder, die nur ein laufender Ausschnitt hat. An einem Standbild sind sie ein Fehler. */
const PLAY_ONLY_FIELDS = ['startSec', 'endSec', 'speed', 'gainDb'] as const;

/**
 * Ein Eintrag der Schnittliste: ein laufender Ausschnitt oder ein Standbild. Unterschieden wird am Feld `freezeAtSec`.
 * Die Prüfung läuft dann nur gegen die passende Form, damit die Fehlermeldung das betroffene Feld nennt.
 */
export const montageClipSchema = z.unknown().transform((value, context): MontagePlayClip | MontageFreezeClip => {
  const fields = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  const freeze = fields !== null && 'freezeAtSec' in fields;
  if (freeze) {
    const misplaced = PLAY_ONLY_FIELDS.filter((field) => field in fields);
    if (misplaced.length > 0) {
      for (const field of misplaced) {
        context.addIssue({
          code: 'custom',
          path: [field],
          message: `Ein Standbild (freezeAtSec) kennt das Feld ${field} nicht: Es zeigt ein einziges Bild für durationSec Sekunden und hat keinen Ton.`,
        });
      }
      return z.NEVER;
    }
  }
  const result = freeze ? montageFreezeClipSchema.safeParse(value) : montagePlayClipSchema.safeParse(value);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    context.addIssue({code: 'custom', path: [...issue.path], message: issue.message});
  }
  return z.NEVER;
});

/** Ist dieser Eintrag ein Standbild? */
export function isFreezeClip(clip: MontagePlayClip | MontageFreezeClip): clip is MontageFreezeClip {
  return 'freezeAtSec' in clip;
}

/** Lautstärke des Originaltons eines Eintrags in dB. Ein Standbild hat keinen Ton, dort bleibt es bei 0. */
export function clipGainDb(clip: MontagePlayClip | MontageFreezeClip): number {
  return isFreezeClip(clip) ? 0 : (clip.gainDb ?? 0);
}

/** Einblendungen hängen an einem Ausschnitt: `offsetSec` zählt ab dessen Beginn im fertigen Video. Wird davor gekürzt, wandern sie mit. */
const anchored = {
  id: itemId,
  clip: itemId,
  offsetSec: z.number().min(0),
  durationSec: z.number().positive(),
};

export const montageLowerThirdSchema = z.strictObject({
  ...anchored,
  title: z.string().trim().min(1, 'Die Bauchbinde braucht einen Text'),
  subtitle: z.string().default(''),
});

export const montageTextOverlaySchema = z.strictObject({
  ...anchored,
  text: z.string().trim().min(1, 'Die Texteinblendung braucht einen Text').max(120, 'Höchstens 120 Zeichen'),
});

/**
 * Musik oder ein Geräusch. Die Datei liegt in projects/<name>/material/. Die Spur beginnt `offsetSec` nach dem Anfang
 * ihres Ausschnitts und darf über dessen Ende und über Schnitte hinweg laufen. Am Ende des Videos endet sie in jedem Fall.
 */
export const montageAudioSchema = z.strictObject({
  id: itemId,
  clip: itemId,
  offsetSec: z.number().min(0),
  /** Dateiname im Materialordner der Montage. */
  file: z
    .string()
    .refine(
      (name) => materialKind(name) === 'ton',
      `Erwartet wird der Name einer Tondatei aus dem Materialordner der Montage (${MONTAGE_AUDIO_EXTENSIONS.join(', ')}), ohne Ordner`,
    ),
  /** Ab dieser Stelle der Datei wird gespielt. */
  fromSec: z.number().min(0).default(0),
  /** So lange wird gespielt. Ohne Angabe bis zum Ende der Datei. */
  durationSec: z.number().positive().optional(),
  gainDb: gainDb.default(0),
  /** Einblenden am Anfang und Ausblenden am Ende der Spur, in Sekunden. */
  fadeInSec: z.number().min(0).default(0),
  fadeOutSec: z.number().min(0).default(0),
  /** Was hier zu hören ist, für die lesbare Schnittliste. */
  note: z.string().default(''),
});

/** Die Effekte, die es gibt. Die Liste ist fest: Wackeln, Pulsieren zu jedem Untertitel und farbiges Blitzen gehören nicht dazu. */
export const MONTAGE_EFFECT_KINDS = ['zoomfahrt', 'zoom-schlag', 'blitz', 'farbversatz', 'schwarzweiss', 'farbkraft', 'vignette'] as const;
export type MontageEffectKind = (typeof MONTAGE_EFFECT_KINDS)[number];

/** Ein Effekt hängt an einem Ausschnitt und endet spätestens mit ihm. `offsetSec` zählt ab dessen Beginn im fertigen Video. */
const effectBase = {id: itemId, clip: itemId, offsetSec: z.number().min(0).default(0)};
/** Ohne Angabe gilt der Effekt bis zum Ende seines Ausschnitts. */
const untilClipEnd = z.number().positive().optional();
const zoomScale = z.number().min(1, 'Kleiner als 1 geht nicht: Das Bild würde den Rahmen nicht mehr füllen').max(4);
/** Der Punkt im fertigen Bild, der beim Zoomen an seiner Stelle bleibt: 0 = links bzw. oben, 1 = rechts bzw. unten. */
const zoomOrigin = {originX: unit.default(0.5), originY: unit.default(0.5)};

export const montageEffectSchema = z.discriminatedUnion(
  'kind',
  [
    /** Langsames Heranzoomen (oder Wegzoomen): von `fromScale` nach `toScale`, davor und danach bleibt das Bild stehen. */
    z.strictObject({
      ...effectBase,
      kind: z.literal('zoomfahrt'),
      durationSec: untilClipEnd,
      fromScale: zoomScale.default(1),
      toScale: zoomScale,
      /** "beschleunigt" beginnt langsam und wird schneller. */
      ease: z.enum(['linear', 'beschleunigt']).default('linear'),
      ...zoomOrigin,
    }),
    /** Zoom-Schlag: Das Bild springt um `strength` näher und fällt innerhalb von `durationSec` zurück. */
    z.strictObject({
      ...effectBase,
      kind: z.literal('zoom-schlag'),
      durationSec: z.number().positive().max(3).default(0.4),
      strength: z.number().min(0.01).max(1).default(0.14),
      ...zoomOrigin,
    }),
    /** Ein kurzer weißer Blitz über dem Bild. Andere Farben gibt es nicht. */
    z.strictObject({
      ...effectBase,
      kind: z.literal('blitz'),
      durationSec: z.number().positive().max(0.5, 'Ein Blitz dauert höchstens eine halbe Sekunde').default(0.07),
      opacity: z.number().min(0.1).max(1).default(0.85),
    }),
    /** Farbversatz: Rot und Blau rücken um `shiftPx` Pixel auseinander. */
    z.strictObject({
      ...effectBase,
      kind: z.literal('farbversatz'),
      durationSec: z.number().positive().default(0.16),
      shiftPx: z.number().min(1).max(40).default(12),
    }),
    z.strictObject({...effectBase, kind: z.literal('schwarzweiss'), durationSec: untilClipEnd}),
    /** Farbkraft: Sättigung, Kontrast und Helligkeit als Faktor. 1 lässt das Bild, wie es ist. */
    z.strictObject({
      ...effectBase,
      kind: z.literal('farbkraft'),
      durationSec: untilClipEnd,
      saturation: z.number().min(0).max(3).default(1),
      contrast: z.number().min(0.5).max(2).default(1),
      brightness: z.number().min(0.5).max(1.5).default(1),
    }),
    /** Vignette: Das Bild wird zum Rand hin dunkler, wie durch ein Objektiv. `strength` ist der Anteil des Lichts, der in den Ecken fehlt (1 = schwarz). */
    z.strictObject({...effectBase, kind: z.literal('vignette'), durationSec: untilClipEnd, strength: z.number().min(0.05).max(1).default(0.5)}),
  ],
  {error: `Diesen Effekt gibt es nicht. Zur Auswahl stehen im Feld "kind": ${MONTAGE_EFFECT_KINDS.join(', ')}.`},
);

/** Die Bewegungen, mit denen ein Bild ins Video kommt. */
export const MONTAGE_IMAGE_MOTIONS = ['keine', 'erscheinen', 'fallen', 'von-links', 'von-rechts'] as const;
export type MontageImageMotion = (typeof MONTAGE_IMAGE_MOTIONS)[number];

/**
 * Ein Bild über dem Video. Die Datei liegt in projects/<name>/material/. Es hängt an einem Ausschnitt und verschwindet
 * spätestens mit ihm. Größe und Lage sind Pixel im fertigen Bild (1080 × 1920), die Lage meint die Bildmitte am Ende der Bewegung
 * und darf außerhalb des Rahmens liegen (ein Bild, das durchs Bild fährt).
 */
export const montageImageSchema = z.strictObject({
  id: itemId,
  clip: itemId,
  offsetSec: z.number().min(0).default(0),
  /** Ohne Angabe bleibt das Bild bis zum Ende seines Ausschnitts. */
  durationSec: z.number().positive().optional(),
  /** Dateiname im Materialordner der Montage. */
  file: z
    .string()
    .refine(
      (name) => materialKind(name) === 'bild',
      `Erwartet wird der Name einer Bilddatei aus dem Materialordner der Montage (${MONTAGE_IMAGE_EXTENSIONS.join(', ')}), ohne Ordner`,
    ),
  /** Breite im fertigen Bild. Die Höhe folgt aus dem Seitenverhältnis der Datei. */
  width: z.number().min(20).max(4000),
  centerX: z.number().min(-4000).max(5000).default(540),
  centerY: z.number().min(-4000).max(6000).default(960),
  /** "erscheinen" springt auf, "fallen" kommt von oben, "von-links" und "von-rechts" fahren von der Seite herein. */
  motion: z.enum(MONTAGE_IMAGE_MOTIONS).default('keine'),
  /** Dauer der Bewegung. Ohne Angabe gilt die Vorgabe der Bewegung. */
  motionSec: z.number().positive().max(5).optional(),
  /** Weißer Rand um das Bild. */
  borderPx: z.number().min(0).max(60).default(0),
  /** Das Bild macht Zoomfahrt und Zoom-Schlag seines Ausschnitts mit, als wäre es Teil des Videobildes. */
  withZoom: z.boolean().default(false),
  /** Was hier zu sehen ist, für die lesbare Schnittliste. */
  note: z.string().default(''),
});

const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Erwartet wird eine Farbe in der Form #FFE600');
const colorCycle = z.array(hexColor).min(1, 'Mindestens eine Farbe').max(12);

/**
 * Untertitel im Schlagzeilen-Stil: kurze Blöcke in einer Zeile, jeder in einer Farbe. Schrift, Größe, Lage und Umriss
 * kommen weiter aus der Gestaltung (config/design.json und edit.json der Montage).
 */
export const montageCaptionsSchema = z.strictObject({
  style: z.literal('schlagzeile'),
  /** So viele Wörter hat ein Block höchstens. */
  maxWords: z.number().int().min(1).max(6).default(3),
  /** So viele Zeichen hat ein Block höchstens. Ein einzelnes längeres Wort steht allein. */
  maxChars: z.number().int().min(6).max(40).default(16),
  /** Die Blöcke eines Ausschnitts bekommen diese Farben der Reihe nach. */
  colors: colorCycle.default(['#FFFFFF']),
  /** Enthält ein Block eines dieser Stichwörter, bekommt der ganze Block dessen Farbe. Groß- und Kleinschreibung zählt nicht. */
  keywords: z
    .array(
      z.strictObject({
        words: z.array(z.string().trim().min(2, 'Ein Stichwort hat mindestens zwei Zeichen')).min(1),
        color: hexColor,
        /** Nur in diesen Ausschnitten. Ohne Angabe überall. */
        clips: z.array(itemId).min(1).optional(),
      }),
    )
    .default([]),
  /** Eine eigene Farbfolge für einzelne Ausschnitte. */
  clipColors: z.array(z.strictObject({clip: itemId, colors: colorCycle})).default([]),
});

/** Der Stand einer Datei im Materialordner (Ton oder Bild), auf den sich eine Freigabe bezieht. */
export const montageMaterialSchema = z.strictObject({
  file: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string(),
});

/** Der Stand eines Clip-Projekts, auf den sich eine Freigabe bezieht. */
export const montageBasisSchema = z.strictObject({
  project: z.string(),
  /** Wird ein Clip unter demselben Namen neu importiert, ändert sich dieser Zeitpunkt. */
  projectCreatedAt: z.string(),
  /** null, wenn der Clip nicht transkribiert ist. */
  transcriptCreatedAt: z.string().nullable(),
  wordCount: z.number().int().nonnegative(),
});

const approvalSchema = z
  .strictObject({
    status: z.enum(['offen', 'freigegeben']),
    approvedAt: z.string().nullable().default(null),
    /** Prüfsumme über Ausschnitte, Einblendungen und Ton zum Zeitpunkt der Freigabe. */
    fingerprint: z.string().nullable().default(null),
    basis: z.array(montageBasisSchema).default([]),
    /** Die Tondateien, die bei der Freigabe im Materialordner lagen. */
    material: z.array(montageMaterialSchema).default([]),
  })
  .refine((approval) => approval.status === 'offen' || (approval.approvedAt !== null && approval.fingerprint !== null), {
    message: 'Eine Freigabe braucht Zeitpunkt und Fingerabdruck. Sie entsteht nur über: studio montage approve <name>',
  });

export const montageSchema = z
  .strictObject({
    version: z.literal(1),
    id: z.string().regex(SLUG_PATTERN),
    name: z.string().trim().min(1),
    createdAt: z.string(),
    clips: z.array(montageClipSchema),
    lowerThirds: z.array(montageLowerThirdSchema).default([]),
    textOverlays: z.array(montageTextOverlaySchema).default([]),
    /** Musik und Geräusche. */
    audio: z.array(montageAudioSchema).default([]),
    /** Effekte aus der festen Liste. */
    effects: z.array(montageEffectSchema).default([]),
    /** Bilder über dem Video. */
    images: z.array(montageImageSchema).default([]),
    /** Eigener Stil der Untertitel. Ohne Angabe sehen sie aus wie bei einem einzelnen Video. */
    captions: montageCaptionsSchema.optional(),
    approval: approvalSchema,
  })
  .superRefine((montage, context) => {
    const unique = (items: {id: string}[], field: string, label: string) => {
      const seen = new Set<string>();
      items.forEach((item, position) => {
        if (seen.has(item.id)) {
          context.addIssue({code: 'custom', path: [field, position, 'id'], message: `Die Kennung ${item.id} ist bei ${label} doppelt vergeben.`});
        }
        seen.add(item.id);
      });
    };
    unique(montage.clips, 'clips', 'den Ausschnitten');
    unique(montage.lowerThirds, 'lowerThirds', 'den Bauchbinden');
    unique(montage.textOverlays, 'textOverlays', 'den Texteinblendungen');
    unique(montage.audio, 'audio', 'den Tonspuren');
    unique(montage.effects, 'effects', 'den Effekten');
    unique(montage.images, 'images', 'den Bildern');

    const clipIds = new Set(montage.clips.map((clip) => clip.id));
    const unknownClip = (clip: string) => `Den Ausschnitt ${clip} gibt es in der Schnittliste nicht.`;
    const anchoredToKnown = (items: {id: string; clip: string}[], field: string) => {
      items.forEach((item, position) => {
        if (!clipIds.has(item.clip)) {
          context.addIssue({code: 'custom', path: [field, position, 'clip'], message: unknownClip(item.clip)});
        }
      });
    };
    anchoredToKnown(montage.lowerThirds, 'lowerThirds');
    anchoredToKnown(montage.textOverlays, 'textOverlays');
    anchoredToKnown(montage.audio, 'audio');
    anchoredToKnown(montage.effects, 'effects');
    anchoredToKnown(montage.images, 'images');
    montage.captions?.keywords.forEach((keyword, position) => {
      (keyword.clips ?? []).forEach((clip, index) => {
        if (!clipIds.has(clip)) context.addIssue({code: 'custom', path: ['captions', 'keywords', position, 'clips', index], message: unknownClip(clip)});
      });
    });
    montage.captions?.clipColors.forEach((entry, position) => {
      if (!clipIds.has(entry.clip)) context.addIssue({code: 'custom', path: ['captions', 'clipColors', position, 'clip'], message: unknownClip(entry.clip)});
    });
  });

export type Montage = z.infer<typeof montageSchema>;
export type MontageClip = Montage['clips'][number];
export type MontageLowerThird = Montage['lowerThirds'][number];
export type MontageTextOverlay = Montage['textOverlays'][number];
export type MontageAudio = Montage['audio'][number];
export type MontageEffect = Montage['effects'][number];
export type MontageImage = Montage['images'][number];
export type MontageCaptions = z.infer<typeof montageCaptionsSchema>;
export type MontageBasis = z.infer<typeof montageBasisSchema>;
export type MontageMaterial = z.infer<typeof montageMaterialSchema>;

const NOT_APPROVED: Montage['approval'] = {status: 'offen', approvedAt: null, fingerprint: null, basis: [], material: []};

/** Eine neue, leere Schnittliste. Ausschnitte kommen danach in die Datei. */
export function createMontage({id, name, now}: {id: string; name: string; now: string}): Montage {
  return {version: 1, id, name, createdAt: now, clips: [], lowerThirds: [], textOverlays: [], audio: [], effects: [], images: [], approval: {...NOT_APPROVED}};
}

/** Die Dateien aus dem Materialordner, die die Schnittliste benutzt (Ton und Bilder), jede einmal. */
export function usedMaterial(montage: Pick<Montage, 'audio' | 'images'>): string[] {
  return [...new Set([...montage.audio.map((track) => track.file), ...montage.images.map((image) => image.file)])];
}

/** Die Clip-Projekte der Schnittliste, jedes einmal, in der Reihenfolge des ersten Auftritts. */
export function usedProjects(montage: Pick<Montage, 'clips'>): string[] {
  return [...new Set(montage.clips.map((clip) => clip.project))];
}

/** JSON mit sortierten Feldnamen: Derselbe Inhalt ergibt denselben Text, egal wie die Datei geschrieben wurde. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries.map(([key, entry]) => [key, canonical(entry)]));
  }
  return value;
}

/**
 * Der Inhalt, für den eine Freigabe gilt: alle Ausschnitte in ihrer Reihenfolge (mit der Lautstärke ihres Originaltons),
 * alle Einblendungen, alle Tonspuren, Effekte und Bilder und der Stil der Untertitel. Der Dienst bildet darüber die Prüfsumme.
 * Name und Freigabe selbst gehören nicht dazu.
 * Ohne Tonspuren, Effekte, Bilder und eigenen Untertitel-Stil ist der Text derselbe wie vor den Stufen, die sie brachten:
 * Freigaben aus dieser Zeit bleiben gültig.
 */
export function approvalContent(
  montage: Pick<Montage, 'clips' | 'lowerThirds' | 'textOverlays'> & Partial<Pick<Montage, 'audio' | 'effects' | 'images' | 'captions'>>,
): string {
  const filled = <T>(name: string, items: readonly T[] | undefined) => (items !== undefined && items.length > 0 ? {[name]: items} : {});
  return JSON.stringify(
    canonical({
      clips: montage.clips,
      lowerThirds: montage.lowerThirds,
      textOverlays: montage.textOverlays,
      ...filled('audio', montage.audio),
      ...filled('effects', montage.effects),
      ...filled('images', montage.images),
      ...(montage.captions === undefined ? {} : {captions: montage.captions}),
    }),
  );
}

/** Der jetzige Stand, mit dem eine gespeicherte Freigabe verglichen wird. */
export interface MontageCurrent {
  fingerprint: string;
  basis: MontageBasis[];
  /** Die Tondateien der Schnittliste, so wie sie jetzt im Materialordner liegen. */
  material: MontageMaterial[];
}

export type MontageApprovalState =
  | {approved: true; approvedAt: string}
  | {
      approved: false;
      /** "offen": nie freigegeben. "geaendert": seit der Freigabe geändert. "veraltet": ein Clip ist nicht mehr derselbe. */
      reason: 'offen' | 'geaendert' | 'veraltet';
      message: string;
    };

const dateTime = (iso: string) => new Date(iso).toLocaleString('de-DE', {dateStyle: 'medium', timeStyle: 'short'});

const sameBasis = (a: MontageBasis, b: MontageBasis) =>
  a.projectCreatedAt === b.projectCreatedAt && a.transcriptCreatedAt === b.transcriptCreatedAt && a.wordCount === b.wordCount;

/**
 * Gilt die Freigabe für den Stand, der jetzt in der Datei steht? Die Schnittliste wird von Hand geändert,
 * deshalb zählt nicht das Wort "freigegeben" in der Datei, sondern der Vergleich mit dem freigegebenen Inhalt.
 */
export function approvalState(montage: Montage, current: MontageCurrent): MontageApprovalState {
  const {approval} = montage;
  if (approval.status !== 'freigegeben' || approval.approvedAt === null || approval.fingerprint === null) {
    return {approved: false, reason: 'offen', message: `Die Schnittliste von "${montage.id}" ist nicht freigegeben.`};
  }
  if (approval.fingerprint !== current.fingerprint) {
    return {
      approved: false,
      reason: 'geaendert',
      message: `Die Schnittliste von "${montage.id}" wurde nach der Freigabe vom ${dateTime(approval.approvedAt)} geändert. Die Freigabe gilt nicht mehr.`,
    };
  }
  const changed = current.basis
    .filter((entry) => {
      const approved = approval.basis.find((candidate) => candidate.project === entry.project);
      return approved === undefined || !sameBasis(approved, entry);
    })
    .map((entry) => entry.project);
  if (changed.length > 0 || approval.basis.length !== current.basis.length) {
    return {
      approved: false,
      reason: 'veraltet',
      message:
        `Seit der Freigabe der Schnittliste von "${montage.id}" am ${dateTime(approval.approvedAt)} wurde ein Clip neu importiert oder neu transkribiert` +
        `${changed.length > 0 ? ` (${changed.join(', ')})` : ''}. Zeiten und Wortgrenzen passen nicht mehr sicher, die Freigabe gilt nicht mehr.`,
    };
  }
  const swapped = [
    ...current.material.filter((entry) => {
      const approved = approval.material.find((candidate) => candidate.file === entry.file);
      return approved === undefined || approved.sha256 !== entry.sha256 || approved.sizeBytes !== entry.sizeBytes;
    }),
    ...approval.material.filter((entry) => !current.material.some((candidate) => candidate.file === entry.file)),
  ].map((entry) => entry.file);
  if (swapped.length > 0) {
    const files = [...new Set(swapped)];
    const sound = files.some((file) => materialKind(file) !== 'bild');
    const picture = files.some((file) => materialKind(file) === 'bild');
    return {
      approved: false,
      reason: 'veraltet',
      message:
        `Seit der Freigabe der Schnittliste von "${montage.id}" am ${dateTime(approval.approvedAt)} wurde ` +
        `${sound && picture ? 'Ton- und Bildmaterial' : picture ? 'Bildmaterial' : 'Tonmaterial'} ausgetauscht oder entfernt ` +
        `(${files.join(', ')}). Zu ${sound && picture ? 'sehen und zu hören' : picture ? 'sehen' : 'hören'} wäre etwas anderes als freigegeben, die Freigabe gilt nicht mehr.`,
    };
  }
  return {approved: true, approvedAt: approval.approvedAt};
}

/** Gibt den jetzigen Stand frei. Ob die Schnittliste fehlerfrei ist, prüft der Aufrufer vorher (checkMontage). */
export function approveMontage(montage: Montage, current: MontageCurrent, now: string): Montage {
  if (montage.clips.length === 0) {
    throw new Error(`Die Schnittliste von "${montage.id}" enthält noch keinen Ausschnitt und kann nicht freigegeben werden.`);
  }
  return {
    ...montage,
    approval: {status: 'freigegeben', approvedAt: now, fingerprint: current.fingerprint, basis: current.basis, material: current.material},
  };
}
