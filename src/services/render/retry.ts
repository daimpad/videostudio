import {isMediaFetchFailure} from '../../shared/mediaErrors';

/**
 * Wiederholt einen Renderschritt, wenn der Browser einen vorübergehenden Netzwerkfehler meldet.
 *
 * Hintergrund: Beim Laden der Renderseite von http://localhost meldete Chrome auf diesem Rechner vereinzelt
 * "net::ERR_NO_BUFFER_SPACE" (einmal in acht Läufen, gemessen am 7. Dezember 2026). Die Zahl der Verbindungen
 * war dabei unauffällig (19 zum Medienserver für ein ganzes Video). Remotion selbst wiederholt den Seitenaufruf
 * nur bei ECONNRESET und ERR_CONNECTION_TIMED_OUT. Inhaltliche Fehler werden hier nie wiederholt.
 * "net::ERR_SOCKET_NOT_CONNECTED" trat am 24. Dezember 2026 einmal beim Laden der Renderseite auf, als der Rechner
 * nebenher belastet war; zwei Läufe derselben Tests danach bestanden.
 *
 * Derselbe Fehler kann mitten im Rendern den Abruf des Videos treffen. Die Komposition bricht den Lauf dann ab
 * (onMediaErrorWhileRendering), statt dass das Video still auf einem anderen Weg gezeichnet wird, und der Schritt beginnt hier von vorn.
 */

const TRANSIENT_CODES = [
  'ERR_NO_BUFFER_SPACE',
  'ERR_INSUFFICIENT_RESOURCES',
  'ERR_CONNECTION_REFUSED',
  'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_ABORTED',
  'ERR_NETWORK_CHANGED',
  'ERR_SOCKET_NOT_CONNECTED',
];

/**
 * So meldet Remotion eine Renderseite, die der Browser nicht geladen hat: Die Seite ist da, aber leer, der
 * Netzwerkfehler steht nur in der Konsole des Browsers. Die Seite kommt immer vom Studio selbst. Ist sie wirklich
 * kaputt, scheitert auch der letzte Versuch und der Lauf endet mit dieser Meldung.
 */
const PAGE_NOT_LOADED = 'checking if window.getStaticCompositions is defined';

export function isTransientBrowserError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    isMediaFetchFailure(error.message) ||
    error.message.includes(PAGE_NOT_LOADED) ||
    TRANSIENT_CODES.some((code) => error.message.includes(`net::${code}`))
  );
}

const firstLine = (text: string) => text.split('\n')[0].trim();

/** Der Fehler für Bericht und Meldung. "Failed to fetch" allein sagt dem Nutzer nicht, was gescheitert ist. */
function reasonOf(error: Error): string {
  return isMediaFetchFailure(error.message) ? `Der Browser konnte das Video nicht abrufen (${firstLine(error.message)})` : error.message;
}

export interface RetryOptions {
  /** Höchstzahl der Versuche insgesamt. */
  attempts: number;
  /** Pause vor jeder Wiederholung. */
  delayMs: number;
  /** Bekommt für jede Wiederholung einen Satz, der in den Bericht gehört. */
  onRetry?: (message: string) => void;
}

export const RENDER_RETRY = {attempts: 3, delayMs: 1500} as const;

export async function retryTransient<T>(label: string, step: () => Promise<T>, options: RetryOptions): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step();
    } catch (error) {
      if (!isTransientBrowserError(error)) throw error;
      const reason = reasonOf(error as Error);
      if (attempt >= options.attempts) {
        throw new Error(
          `"${label}" ist auch im ${attempt}. Versuch an einem Netzwerkfehler des Browsers gescheitert: ${firstLine(reason)}. ` +
            'Bitte noch einmal rendern und währenddessen nichts Rechenintensives laufen lassen.',
          {cause: error},
        );
      }
      options.onRetry?.(
        `"${label}" wurde nach einem vorübergehenden Netzwerkfehler des Browsers wiederholt (Versuch ${attempt} von ${options.attempts}): ${reason}`,
      );
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    }
  }
}
