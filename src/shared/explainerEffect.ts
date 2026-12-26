import {z} from 'zod';
import type {TransitionKind} from './explainerTransition';

/**
 * Metaphern und Spezialeffekte (EFFEKTE.md des CI, entschieden am 25. 12. 2026). Im Film sind es normale Szenen, so viele, wie
 * passen. Gezeichnet werden sie außerhalb des Studios: In der Szenendatei stehen ihre Bilder schon an ihrer Stelle. Das Studio
 * weiß nur, welche Bilder es sind, und hält die Regeln, die erst am ganzen Film zu sehen sind.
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
    /** Höhepunkt, an dem etwas aufschlägt: Bild der Szene und Wucht. Der Zeitplan gibt ihn an die Hintergrundmusik weiter. */
    hit: z.strictObject({frame: z.number().int().min(0), strength: z.number().positive().max(1)}).optional(),
  })
  .refine((effect) => effect.to > effect.from, {message: 'Der Effekt endet nicht nach seinem Beginn.'})
  .refine((effect) => effect.hit === undefined || (effect.hit.frame >= effect.from && effect.hit.frame < effect.to), {message: 'Der Höhepunkt liegt nicht im Effekt.'});
export type ExplainerEffect = z.infer<typeof explainerEffectSchema>;

/** Was effectIssues von einer Szene der Liste wissen muss. */
export interface EffectSceneInfo {
  id: string;
  /** Kennung in der Szenendatei. */
  scene?: string;
  /** Bilder der gezeichneten Szene. */
  frames?: number;
  /** Übergang vor der Szene. */
  transition?: TransitionKind;
  /** Vor der Szene steht eine Kapitelkarte. */
  chapter: boolean;
  effect?: ExplainerEffect;
}

/** Hat der Effekt das erste oder das letzte Bild der Szene gezeichnet, also das Bild, das ein Übergang zeigt? */
export function effectAtEdge(scene: {frames?: number; effect?: ExplainerEffect} | undefined, edge: 'first' | 'last'): boolean {
  if (!scene?.effect) return false;
  return edge === 'first' ? scene.effect.from === 0 : scene.effect.to === scene.frames;
}

/** Diese Übergänge vergrößern oder verkleinern die Bühne und schneiden sie deshalb über der Zone der Untertitel ab. */
const CROPPING: readonly TransitionKind[] = ['zoom-durch', 'uebersicht'];

/**
 * Prüft die Spezialeffekte eines Films. Ihre Zahl ist frei. Mündet einer in die nächste Szene, folgt sie direkt. Ein Übergang, der
 * die Bühne abschneidet, steht nicht an einem Bild, das ein Effekt gezeichnet hat: Er darf das ganze Bild nutzen.
 */
export function effectIssues(scenes: readonly EffectSceneInfo[]): string[] {
  const issues: string[] = [];
  scenes.forEach((scene, index) => {
    const before = scenes[index - 1];
    if (scene.transition !== undefined && CROPPING.includes(scene.transition)) {
      const drawn = effectAtEdge(before, 'last') ? before : effectAtEdge(scene, 'first') ? scene : undefined;
      if (drawn?.effect) {
        issues.push(
          `Szene ${scene.id}: Der Übergang ${scene.transition} schneidet die Zone der Untertitel ab, die der Spezialeffekt ${drawn.effect.name} in Szene ${drawn.id} nutzen darf. ` +
            'Bitte einen anderen Übergang oder den harten Schnitt nehmen.',
        );
      }
    }
    const next = scene.effect?.next;
    if (scene.effect === undefined || next === undefined) return;
    const after = scenes[index + 1];
    if (after?.scene !== next || after.chapter || after.transition !== undefined) {
      issues.push(
        `Szene ${scene.id}: Der Spezialeffekt ${scene.effect.name} endet auf dem ersten Bild der Szene „${next}“. ` +
          `Sie muss direkt folgen${after?.scene === next ? ', ohne Übergang und ohne Kapitelkarte dazwischen' : ''}.`,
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
