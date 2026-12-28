import {useEffect, useState} from 'react';
import {api} from './api';
import {App} from './App';
import {LibraryApp} from './library/LibraryApp';
import {LIBRARY_HASH, parseLibraryRoute} from './library/route';

/**
 * Zwei Bereiche in einem Fenster: die Bibliothek der Erklärfilme und die Videos und Montagen. Welcher zu sehen ist, sagt die
 * Adresse. Ein Start ohne Adresse beginnt in der Bibliothek, wenn es eine gibt.
 */
export function Root() {
  const [hash, setHash] = useState(window.location.hash);
  const [starting, setStarting] = useState(window.location.hash === '');
  const route = parseLibraryRoute(hash);
  // Die Videos werden erst geladen, wenn sie gebraucht werden, und bleiben dann mit ihrem Arbeitsstand bestehen.
  const [studioNeeded, setStudioNeeded] = useState(false);
  const studio = !starting && route === null;

  useEffect(() => {
    const onHashChange = () => {
      setStarting(false);
      setHash(window.location.hash);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!starting) return;
    let current = true;
    void api.library().then(
      ({folder}) => {
        // Hat inzwischen jemand etwas angeklickt, gilt das.
        if (!current || window.location.hash !== '') return;
        if (folder !== null) window.history.replaceState(null, '', LIBRARY_HASH);
        setHash(window.location.hash);
        setStarting(false);
      },
      () => setStarting(false),
    );
    return () => {
      current = false;
    };
  }, [starting]);

  useEffect(() => {
    if (studio) setStudioNeeded(true);
  }, [studio]);

  return (
    <>
      {(studio || studioNeeded) && <App active={studio} />}
      {route !== null && <LibraryApp route={route} />}
    </>
  );
}
