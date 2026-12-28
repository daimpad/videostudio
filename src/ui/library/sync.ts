import {noChanges, type ChangedParts, type SyncState, type UpdateResult} from '../../shared/librarySync';
import {dateTime} from '../format';

/** Die Sätze zum Sichern und Holen. */

const some = (count: number, one: string, many: string): string => (count === 1 ? one : `${count} ${many}`);

export function syncText({unsaved, saved}: SyncState): string {
  if (noChanges(unsaved)) return saved === null ? 'Auf diesem Rechner gibt es keine ungesicherten Änderungen.' : `Alle Änderungen sind gesichert, zuletzt am ${dateTime(saved.at)}.`;
  const {episodes, profiles} = unsaved;
  const parts = [episodes.length > 0 ? some(episodes.length, 'einer Folge', 'Folgen') : '', profiles.length > 0 ? some(profiles.length, 'einem Erscheinungsbild', 'Erscheinungsbildern') : ''];
  return `Änderungen an ${parts.filter(Boolean).join(' und ')} liegen nur auf diesem Rechner.`;
}

export const savedText = (parts: ChangedParts): string => (noChanges(parts) ? 'Es war schon alles gesichert.' : 'Die Änderungen sind auf GitHub gesichert.');

export function updateText({parts}: UpdateResult): string {
  const news = parts.filter((part) => part.news > 0).map((part) => part.name);
  if (news.length === 0) return 'Alles ist schon auf dem neuesten Stand.';
  return `Auf den neuesten Stand gebracht: ${news.join(', ')}.`;
}

/** Was nach einer Aktualisierung des Programms zu tun ist. */
export function restartText(restart: SyncState['restart']): string | null {
  if (restart === 'nein') return null;
  const close = 'Das Programm ist aktualisiert, es läuft aber noch die alte Fassung. Bitte das Fenster „VideoStudio“ mit dem schwarzen Hintergrund schließen';
  if (restart === 'neu starten') return `${close} und das Studio über die Verknüpfung neu starten.`;
  return `${close}, im Ordner des Studios einmal die Einrichtung wiederholen (powershell -ExecutionPolicy Bypass -File scripts\\setup.ps1) und es dann neu starten.`;
}
