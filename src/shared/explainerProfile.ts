import {z} from 'zod';
import type {ExplainerDesign} from './explainer';

/**
 * CI-Profil eines Erklärfilms: Farben, Schriften, Karten, Wortmarke und Claim eines Erscheinungsbilds in einer Datei. Sie
 * entsteht außerhalb des Studios; dasselbe Profil färbt dort die Bilder der Szenendateien um. Die Feldnamen sind deshalb
 * deutsch. Ohne Profil gilt DEFAULT_EXPLAINER_DESIGN.
 */
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Farbe als #RRGGBB angeben');
const file = z.string().min(1);
const font = z.strictObject({familie: z.string().min(1), datei: file});

export const explainerProfileSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Die Kennung besteht aus Kleinbuchstaben, Ziffern und Bindestrichen.'),
  name: z.string().min(1),
  farben: z.strictObject({
    grund: color,
    flaeche: color,
    tinte: color,
    akzent: color,
    gedaempft: z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'Farbe als #RRGGBB oder #RRGGBBAA angeben'),
  }),
  /** Dateien relativ zum Profil. */
  schriften: z.strictObject({
    titel: font,
    text: font.extend({dateiFett: file.optional()}),
    bezeichnung: font.extend({sperrungEm: z.number().min(0).max(0.3).default(0.12)}),
  }),
  karten: z.strictObject({schatten: z.number().int().min(0).max(24), radius: z.number().int().min(0).max(24)}),
  wortmarke: file,
  /** Leer heißt: Der Abspann zeigt nur Wortmarke und Zeilen. */
  claim: z.string(),
});
export type ExplainerProfile = z.infer<typeof explainerProfileSchema>;

/** Kennung und Stand des Profils, mit dem eine Szenendatei gezeichnet ist. */
export const explainerProfileMarkSchema = z.strictObject({id: z.string().min(1), state: z.string().regex(/^[0-9a-f]{16}$/)});
export type ExplainerProfileMark = z.infer<typeof explainerProfileMarkSchema>;

/** Dateien des Profils, wie sie darin stehen, in der Reihenfolge, in der sie in den Stand eingehen. */
export function profileFiles({schriften: {titel, text, bezeichnung}, wortmarke}: ExplainerProfile): string[] {
  return [titel.datei, text.datei, ...(text.dateiFett === undefined ? [] : [text.dateiFett]), bezeichnung.datei, wortmarke];
}

/** Ein Name mit einem Wort, das nicht mit einem Buchstaben beginnt („Source Sans 3“), gilt in CSS nur in Anführungszeichen. */
export const cssFamily = (family: string): string => (/(^|\s)[^\s\p{L}]/u.test(family) ? `"${family}"` : family);

/** Gestaltung des Films aus dem Profil. `urlOf` macht aus einer Datei des Profils die Adresse, unter der der Browser sie liest. */
export function profileDesign(profile: ExplainerProfile, captionCharsPerLine: number, urlOf: (file: string) => string): ExplainerDesign {
  const {farben, schriften, karten} = profile;
  const load = (family: string, name: string, weight: string) => ({family, file: name.split(/[\\/]/).at(-1)!, url: urlOf(name), weight});
  return {
    colors: {background: farben.grund, sheet: farben.flaeche, ink: farben.tinte, marker: farben.akzent, muted: farben.gedaempft},
    fonts: {display: cssFamily(schriften.titel.familie), text: cssFamily(schriften.text.familie), label: cssFamily(schriften.bezeichnung.familie)},
    fontFiles: [
      load(schriften.titel.familie, schriften.titel.datei, '700'),
      load(schriften.bezeichnung.familie, schriften.bezeichnung.datei, '700'),
      load(schriften.text.familie, schriften.text.datei, '400'),
      ...(schriften.text.dateiFett === undefined ? [] : [load(schriften.text.familie, schriften.text.dateiFett, '600')]),
    ],
    captionCharsPerLine,
    card: {shadow: karten.schatten, radius: karten.radius},
    labelSpacingEm: schriften.bezeichnung.sperrungEm,
    claim: profile.claim,
  };
}

/**
 * Passt eine Szenendatei zum Profil des Films? Ihre Bilder tragen die Farben und Schriften schon, deshalb darf ein Film keine
 * Szenen aus zwei Erscheinungsbildern mischen. Liefert den Befund oder null.
 */
export function profileIssue(scene: ExplainerProfileMark | undefined, film: ExplainerProfileMark | undefined): string | null {
  if (scene === undefined && film === undefined) return null;
  if (film === undefined) return `ist im CI-Profil ${scene!.id} gezeichnet. Bitte den Film mit --profil und diesem Profil rendern.`;
  if (scene === undefined) return `ist ohne CI-Profil gezeichnet, der Film hat das Profil ${film.id}. Bitte die Szenendatei mit diesem Profil neu zeichnen.`;
  if (scene.id !== film.id) return `ist im CI-Profil ${scene.id} gezeichnet, der Film hat das Profil ${film.id}.`;
  return scene.state === film.state ? null : `ist mit einem anderen Stand des CI-Profils ${film.id} gezeichnet. Bitte die Szenendatei neu zeichnen.`;
}
