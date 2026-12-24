import {describe, expect, it} from 'vitest';
import {isTransientBrowserError, retryTransient} from '../../src/services/render/retry';

const transient = () => new Error('net::ERR_NO_BUFFER_SPACE at http://localhost:3000/index.html');

describe('isTransientBrowserError', () => {
  it('erkennt vorübergehende Netzwerkfehler des Browsers', () => {
    expect(isTransientBrowserError(transient())).toBe(true);
    expect(isTransientBrowserError(new Error('net::ERR_CONNECTION_REFUSED at http://localhost:3000/index.html'))).toBe(true);
    expect(isTransientBrowserError(new Error('net::ERR_INSUFFICIENT_RESOURCES'))).toBe(true);
    expect(isTransientBrowserError(new Error('net::ERR_SOCKET_NOT_CONNECTED at http://localhost:3000/index.html'))).toBe(true);
  });

  it('erkennt den gescheiterten Abruf eines Videos beim Rendern', () => {
    // So kommt der Fehler aus dem Browser an (gemessen am 9. Dezember 2026 mit einem abgebrochenen Abruf).
    expect(isTransientBrowserError(new Error('Failed to fetch'))).toBe(true);
    expect(isTransientBrowserError(new Error('Network error fetching http://127.0.0.1:51234/abc/projects/clip/media/working.mp4.'))).toBe(true);
  });

  it('erkennt die Renderseite, die nicht geladen wurde', () => {
    // Wortlaut von Remotion (set-props-and-env), aufgetreten am 24. Dezember 2026: Der Browser meldete dazu
    // net::ERR_SOCKET_NOT_CONNECTED nur in seiner Konsole, die Seite war leer.
    const message = [
      'Error while getting compositions: Tried to go to http://localhost:3000/index.html and verify that it is a Remotion project by checking if window.getStaticCompositions is defined.',
      'However, the function was undefined, which indicates that this is not a valid Remotion project. Please check the URL you passed.',
      'The page loaded contained the following markup:',
      '',
      'Does this look like a foreign page? If so, try to stop this server.',
    ].join('\n');
    expect(isTransientBrowserError(new Error(message))).toBe(true);
  });

  it('hält inhaltliche Fehler nicht für vorübergehend', () => {
    expect(isTransientBrowserError(new Error('No composition with the ID "TalkingHead" found.'))).toBe(false);
    expect(isTransientBrowserError(new Error('net::ERR_FILE_NOT_FOUND'))).toBe(false);
    expect(isTransientBrowserError('kein Fehlerobjekt')).toBe(false);
  });
});

describe('retryTransient', () => {
  const options = (retries: string[]) => ({attempts: 3, delayMs: 0, onRetry: (message: string) => retries.push(message)});

  it('ruft den Schritt genau einmal auf, wenn er gelingt', async () => {
    const retries: string[] = [];
    let calls = 0;
    const result = await retryTransient('Seite laden', async () => ++calls, options(retries));
    expect(result).toBe(1);
    expect(retries).toEqual([]);
  });

  it('wiederholt den Schritt nach einem vorübergehenden Fehler und meldet das', async () => {
    const retries: string[] = [];
    let calls = 0;
    const result = await retryTransient(
      'Seite laden',
      async () => {
        if (++calls < 3) throw transient();
        return 'geladen';
      },
      options(retries),
    );
    expect(result).toBe('geladen');
    expect(calls).toBe(3);
    expect(retries).toHaveLength(2);
    expect(retries[0]).toMatch(/Seite laden/);
    expect(retries[0]).toMatch(/ERR_NO_BUFFER_SPACE/);
  });

  it('wiederholt nicht bei einem inhaltlichen Fehler', async () => {
    const retries: string[] = [];
    let calls = 0;
    await expect(
      retryTransient(
        'Seite laden',
        async () => {
          calls++;
          throw new Error('Die Komposition gibt es nicht');
        },
        options(retries),
      ),
    ).rejects.toThrow(/Komposition/);
    expect(calls).toBe(1);
    expect(retries).toEqual([]);
  });

  it('gibt nach der festgelegten Zahl von Versuchen auf und nennt den letzten Fehler', async () => {
    const retries: string[] = [];
    let calls = 0;
    await expect(
      retryTransient(
        'Seite laden',
        async () => {
          calls++;
          throw transient();
        },
        options(retries),
      ),
    ).rejects.toThrow(/ERR_NO_BUFFER_SPACE/);
    expect(calls).toBe(3);
    expect(retries).toHaveLength(2);
  });

  it('sagt nach dem letzten Versuch, woran es lag und was zu tun ist', async () => {
    const failing = retryTransient(
      'Rendern',
      async () => {
        throw new Error('Failed to fetch');
      },
      options([]),
    );
    await expect(failing).rejects.toThrow(
      '"Rendern" ist auch im 3. Versuch an einem Netzwerkfehler des Browsers gescheitert: Der Browser konnte das Video nicht abrufen (Failed to fetch). ' +
        'Bitte noch einmal rendern und währenddessen nichts Rechenintensives laufen lassen.',
    );
  });

  it('nennt in der Meldung zur Wiederholung, dass der Abruf des Videos gescheitert ist', async () => {
    const retries: string[] = [];
    let calls = 0;
    await retryTransient(
      'Rendern',
      async () => {
        if (++calls < 2) throw new Error('Failed to fetch');
        return 'fertig';
      },
      options(retries),
    );
    expect(retries).toEqual([
      '"Rendern" wurde nach einem vorübergehenden Netzwerkfehler des Browsers wiederholt (Versuch 1 von 3): Der Browser konnte das Video nicht abrufen (Failed to fetch)',
    ]);
  });

  it('kürzt eine mehrzeilige Fehlermeldung in der Meldung zum Abbruch auf ihre erste Zeile', async () => {
    const failing = retryTransient(
      'Komposition laden',
      async () => {
        throw new Error('net::ERR_NO_BUFFER_SPACE at http://localhost:3000/index.html\n    at navigate (puppeteer.js:1:1)');
      },
      options([]),
    );
    await expect(failing).rejects.toThrow(
      '"Komposition laden" ist auch im 3. Versuch an einem Netzwerkfehler des Browsers gescheitert: net::ERR_NO_BUFFER_SPACE at http://localhost:3000/index.html. ' +
        'Bitte noch einmal rendern und währenddessen nichts Rechenintensives laufen lassen.',
    );
  });

  it('lässt einen inhaltlichen Fehler unverändert durch', async () => {
    const original = new Error('Die Komposition gibt es nicht');
    await expect(
      retryTransient(
        'Komposition laden',
        async () => {
          throw original;
        },
        options([]),
      ),
    ).rejects.toBe(original);
  });
});
