/** Die zuletzt geöffnete Szene, damit die Bibliothek beim nächsten Start dort weitermacht. Ohne Speicher im Browser geht es ohne. */
const KEY = 'videostudio.bibliothek.zuletzt';

export interface Place {
  episode: string;
  scene: string;
}

export function lastPlace(): Place | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as Partial<Place> | null;
    return typeof value?.episode === 'string' && typeof value.scene === 'string' ? {episode: value.episode, scene: value.scene} : null;
  } catch {
    return null;
  }
}

export function rememberPlace(place: Place): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(place));
  } catch {
    // Kein Speicher: Dann fehlt nur der Knopf „Weiterarbeiten“.
  }
}
