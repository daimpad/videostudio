import {z} from 'zod';

/**
 * Seltene Spezialeffekte (EFFEKTE.md des CI, entschieden am 25. 12. 2026). Gezeichnet werden sie außerhalb des Studios: In der
 * Szenendatei stehen ihre Bilder schon an ihrer Stelle. Das Studio weiß nur, welche Bilder es sind, und hält die Regeln, die erst
 * am ganzen Film zu sehen sind.
 */
export const explainerEffectSchema = z
  .strictObject({
    /** Name aus KATALOG-EFFEKTE.md des CI. */
    name: z.string().min(1).max(64),
    /** Erstes Bild, das der Effekt zeichnet, und das Bild nach dem letzten. */
    from: z.number().int().min(0),
    to: z.number().int().min(1),
    /** Kennung der Szene, in deren erstes Bild der Effekt mündet, bei einem Effekt als Szenenwechsel. */
    next: z.string().min(1).max(64).optional(),
  })
  .refine((effect) => effect.to > effect.from, {message: 'Der Effekt endet nicht nach seinem Beginn.'});
export type ExplainerEffect = z.infer<typeof explainerEffectSchema>;

export const EFFECTS_PER_FILM = 1;

/** Was effectIssues von einer Szene der Liste wissen muss. */
export interface EffectSceneInfo {
  id: string;
  /** Kennung in der Szenendatei. */
  scene?: string;
  /** Vor der Szene steht ein Übergang. */
  transition: boolean;
  /** Vor der Szene steht eine Kapitelkarte. */
  chapter: boolean;
  effect?: ExplainerEffect;
}

/**
 * Prüft die Spezialeffekte eines Films: höchstens einer, vor und nach seiner Szene kein Übergang. Mündet er in die nächste
 * Szene, folgt sie direkt, ohne Kapitelkarte dazwischen.
 */
export function effectIssues(scenes: readonly EffectSceneInfo[]): string[] {
  const issues: string[] = [];
  const first = scenes.find((scene) => scene.effect !== undefined);
  scenes.forEach((scene, index) => {
    if (!scene.effect) return;
    const {name, next} = scene.effect;
    const after = scenes[index + 1];
    if (scene !== first) {
      issues.push(`Szene ${scene.id}: Höchstens ${EFFECTS_PER_FILM} Spezialeffekt je Film. ${name} käme zu ${first?.effect?.name} in Szene ${first?.id} dazu.`);
    }
    if (scene.transition) issues.push(`Szene ${scene.id}: Vor einer Szene mit Spezialeffekt (${name}) steht kein Übergang, der harte Schnitt genügt.`);
    if (after?.transition) issues.push(`Szene ${after.id}: Nach einer Szene mit Spezialeffekt (${name}) steht kein Übergang, der harte Schnitt genügt.`);
    if (next !== undefined && (after?.scene !== next || after.chapter)) {
      issues.push(
        `Szene ${scene.id}: Der Spezialeffekt ${name} endet auf dem ersten Bild der Szene „${next}“. ` +
          `Sie muss direkt folgen${after?.scene === next ? ', ohne Kapitelkarte dazwischen' : ''}.`,
      );
    }
  });
  return issues;
}

/** Ein Bild, das nur aus einem Rasterbild besteht, wie es ein Effekt auf der Zeichenfläche liefert. */
const RASTER_FRAME = /^<svg[^>]*>\s*<image\s[^>]*?href="(data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/=]+)"[^>]*>\s*(?:<\/image>\s*)?<\/svg>\s*$/;

/**
 * Adresse des Rasterbilds, wenn ein Bild der Szenendatei nur daraus besteht, sonst null. Der Film zeigt es als Bild und nicht als
 * SVG: Auf das Entschlüsseln eines <image> im SVG wartet das Rendern nicht.
 */
export function rasterFrame(svg: string): string | null {
  return RASTER_FRAME.exec(svg)?.[1] ?? null;
}
