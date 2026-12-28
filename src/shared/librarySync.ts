import {z} from 'zod';

/** Sichern der eigenen Änderungen und Holen des neuesten Stands. Beides geschieht nur auf Knopfdruck. */

/** Was gesichert ist. Der Eintrag liegt auf diesem Rechner, die Änderungen selbst liegen auf GitHub. */
export const savedChangesSchema = z.strictObject({
  at: z.string(),
  branch: z.string().min(1),
  commit: z.string().regex(/^[0-9a-f]{40,64}$/),
  /** Stand der Erklärfilme, auf dem die Sicherung beruht. */
  base: z.string().regex(/^[0-9a-f]{40,64}$/),
});
export type SavedChanges = z.infer<typeof savedChangesSchema>;

export interface ChangedParts {
  /** Folgen mit Änderungen. */
  episodes: string[];
  /** Kennungen der Erscheinungsbilder. */
  profiles: string[];
}

export interface SyncState {
  /** false: Der Ordner der Erklärfilme gehört zu keinem Git-Repository, oder Git fehlt. */
  possible: boolean;
  /** Was nur auf diesem Rechner liegt. */
  unsaved: ChangedParts;
  saved: Pick<SavedChanges, 'at' | 'branch'> | null;
  /** Das Programm wurde aktualisiert, es läuft aber noch das alte. */
  restart: 'nein' | 'neu starten' | 'einrichten';
}

export interface UpdateResult {
  /** Wie viele Neuerungen je Teil dazukamen. */
  parts: {name: string; news: number}[];
  restart: SyncState['restart'];
}

export const noChanges = (parts: ChangedParts): boolean => parts.episodes.length === 0 && parts.profiles.length === 0;
