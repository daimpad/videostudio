import {useEffect, useRef, useState} from 'react';
import {api} from '../api';
import type {LibraryState} from './useLibrary';

/**
 * Der CI-Editor in einem Rahmen: Farben, Schriften, Karten und Wortmarke eines anderen Erscheinungsbilds. Die Seite gehört zum
 * Repository des Erscheinungsbilds. Startet sie einen Film, nennt sie dem Studio den Auftrag, damit die Zeile unten ihn zeigt.
 */
export function BrandView({state}: {state: LibraryState}) {
  const [page, setPage] = useState<{url: string} | {problem: string} | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const {followJob, job} = state;
  const known = useRef(job?.id);
  known.current = job?.id;

  useEffect(() => {
    let current = true;
    api.brandPage().then(
      (found) => current && setPage(found),
      (error: unknown) => current && setPage({problem: error instanceof Error ? error.message : String(error)}),
    );
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      const id = (event.data as {auftrag?: unknown} | null)?.auftrag;
      // Nach dem Neuladen folgt das Studio dem Auftrag schon von selbst.
      if (typeof id === 'string' && id !== known.current) void followJob(id);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [followJob]);

  if (page === null) return <p>Der CI-Editor wird geöffnet …</p>;
  if ('problem' in page) return <p className="befund">{page.problem}</p>;
  return <iframe ref={frame} src={page.url} title="CI-Editor" />;
}
