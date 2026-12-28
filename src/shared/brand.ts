import {z} from 'zod';
import {SLUG_PATTERN} from './slug';

/**
 * Was die Seite zum Einstellen eines Erscheinungsbilds mit dem Server austauscht. Die Seite gehört zum Repository des
 * Erscheinungsbilds, daher die deutschen Namen der Felder, die auch das Werkzeug der Erklärfilme benutzt.
 */

export interface BrandProfile {
  id: string;
  name: string;
  /** Prüfsumme über Profil, Schriften und Wortmarke. */
  stand: string;
}

export interface BrandProfileFiles {
  stand: string;
  /** Inhalt je Datei in Base64. */
  dateien: Record<string, string>;
  /** Ersetzte Fassungen, neueste zuerst. Ein älteres Werkzeug nennt keine. */
  frueher?: BrandVersion[];
}

export interface BrandVersion {
  id: string;
  /** Wann sie ersetzt wurde. */
  zeit: string;
}

export interface BrandSaved {
  id: string;
  stand: string;
  /** Ordner des Profils, relativ zu den Erklärfilmen. */
  ordner: string;
  profile: BrandProfile[];
  frueher?: BrandVersion[];
}

/** `stand` nennt den Stand auf der Platte, den der Nutzer ersetzen will; null: Es soll noch keinen geben. */
export const brandSaveSchema = z.strictObject({
  id: z.string().min(1).max(100),
  stand: z.string().max(100).nullable(),
  dateien: z.record(z.string().min(1).max(200), z.string()),
});
export type BrandSaveRequest = z.infer<typeof brandSaveSchema>;

/** `episode` null: die Probe. */
export const brandFilmSchema = z.strictObject({profile: z.string().regex(SLUG_PATTERN).max(100), episode: z.string().min(1).nullable(), draft: z.boolean()});
