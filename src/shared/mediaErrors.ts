/**
 * Was beim Rendern geschieht, wenn der Abruf eines Videos scheitert.
 *
 * Hintergrund, gemessen am 9. Dezember 2026 (Versuch: analysis/montage-probe-7c/skripte/netzfehler/): Scheitert ein Abruf
 * ganz ohne Antwort (im Browser "Failed to fetch", zum Beispiel bei net::ERR_NO_BUFFER_SPACE), wiederholt Mediabunny ihn nicht.
 * Der Medienserver hat eine andere Adresse als die Renderseite, deshalb vermutet es einen CORS-Fehler. @remotion/media zeichnet
 * das Video danach still über <OffthreadVideo>: Das Bild wird eine Stufe dunkler (Helligkeit 70,56 statt 71,56), der Ton ist ein anderer,
 * der Lauf meldet keinen Fehler. Bricht eine Antwort erst mittendrin ab, holt Mediabunny den Rest von selbst nach, das Ergebnis bleibt gleich.
 */

/** "Failed to fetch" meldet Chrome. Die zweite Meldung schreibt @remotion/media selbst, wenn es die Ursache nicht mehr kennt. */
const FETCH_FAILURE_MARKS = ['Failed to fetch', 'Network error fetching'];

export function isMediaFetchFailure(message: string): boolean {
  return FETCH_FAILURE_MARKS.some((mark) => message.includes(mark));
}

/**
 * Antwort auf einen Fehler von <Video> beim Rendern: Ein gescheiterter Abruf bricht das Rendern ab, der Export fängt dann
 * noch einmal an (retry.ts). Jeden anderen Fehler entscheidet die Bibliothek wie bisher.
 */
export function onMediaErrorWhileRendering(error: Error): 'fail' | undefined {
  return isMediaFetchFailure(error.message) ? 'fail' : undefined;
}
