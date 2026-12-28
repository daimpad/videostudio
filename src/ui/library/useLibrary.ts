import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {JobState} from '../../shared/api';
import type {EpisodeFilmResult, LibraryImagesResult, LibraryNotes, LibraryResponse} from '../../shared/library';
import {api} from '../api';
import {counted} from '../format';

/** Der Zustand der Bibliothek: Folgen, Anmerkungen, laufender Auftrag und Meldungen. */

const POLL_MS = 700;
const OK_VISIBLE_MS = 6000;

export interface LibraryMessage {
  id: number;
  kind: 'ok' | 'fehler';
  text: string;
}

export interface LibraryState {
  /** null, bis die Bibliothek geladen ist. */
  library: LibraryResponse | null;
  job: JobState | null;
  busy: boolean;
  messages: LibraryMessage[];
  /** Befehle, die fehlende Programme zum Zeichnen einrichten. */
  missing: string[];
  say(kind: LibraryMessage['kind'], text: string): void;
  dismiss(id: number): void;
  reload(): Promise<void>;
  saveFolder(folder: string): Promise<boolean>;
  /** Führt eine Änderung an Anmerkungen oder Abnahmen aus. false, wenn sie scheiterte, die Meldung steht dann da. */
  change(request: () => Promise<{notes: LibraryNotes}>): Promise<boolean>;
  renderImages(episode: string | null, again?: boolean): Promise<void>;
  /** Prüft die Szenen einer Folge nach den Regeln und wartet, bis das Ergebnis da ist. */
  checkRules(episode: string): Promise<void>;
  /** Rendert den Film einer Folge und wartet, bis er fertig ist. */
  renderFilm(episode: string, draft: boolean): Promise<void>;
  /** Ergebnis des letzten Renderns seit dem Öffnen der Seite. */
  film: EpisodeFilmResult | null;
  /** Zeigt den Fortschritt eines Auftrags, den die Seite des Erscheinungsbilds gestartet hat. */
  followJob(id: string): Promise<void>;
  /** Bricht den laufenden Auftrag ab. */
  cancel(): Promise<void>;
  /** Übernimmt einen neueren Stand der Bibliothek, den eine Änderung mitgebracht hat. */
  adopt(library: LibraryResponse): void;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function useLibrary(): LibraryState {
  const [library, setLibrary] = useState<LibraryResponse | null>(null);
  const [job, setJob] = useState<JobState | null>(null);
  const [messages, setMessages] = useState<LibraryMessage[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [film, setFilm] = useState<EpisodeFilmResult | null>(null);
  const nextId = useRef(1);
  const mounted = useRef(true);

  const dismiss = useCallback((id: number) => setMessages((list) => list.filter((message) => message.id !== id)), []);
  const say = useCallback(
    (kind: LibraryMessage['kind'], text: string) => {
      const id = nextId.current++;
      setMessages((list) => [...list.filter((message) => message.text !== text), {id, kind, text}]);
      if (kind === 'ok') setTimeout(() => dismiss(id), OK_VISIBLE_MS);
    },
    [dismiss],
  );

  const reload = useCallback(async () => {
    try {
      setLibrary(await api.library());
    } catch (error) {
      say('fehler', errorText(error));
    }
  }, [say]);

  /** Folgt einem Auftrag. Neue Szenenbilder erscheinen schon, während er läuft. */
  const follow = useCallback(
    async (started: JobState) => {
      let current = started;
      let stage = started.stage;
      setJob(current);
      while (current.status === 'laeuft') {
        await sleep(POLL_MS);
        if (!mounted.current) return;
        try {
          current = (await api.job(current.id)).job;
        } catch (error) {
          say('fehler', errorText(error));
          setJob(null);
          return;
        }
        setJob(current);
        // Der Name der Folge steht vor dem Doppelpunkt. Wechselt er, ist eine fertig.
        const [before, now] = [stage, current.stage].map((text) => text?.split(':')[0]);
        if (current.kind === 'szenenbilder' && before !== now) void reload();
        stage = current.stage;
      }
      if (current.status === 'fehler') say('fehler', `${current.label}: ${current.error ?? 'Der Auftrag ist gescheitert.'}`);
      if (current.status === 'abgebrochen') say('ok', `${current.label}: abgebrochen.`);
      if (current.kind === 'erklaerfilm' && current.status === 'fertig') {
        await reload();
        setFilm(current.result as EpisodeFilmResult);
        say('ok', `${current.label}: fertig.`);
      }
      if (current.kind !== 'szenenbilder') return;
      await reload();
      const result = current.result as LibraryImagesResult | null;
      if (current.status !== 'fertig' || result === null) return;
      setMissing(result.missing);
      say('ok', `${counted(result.rendered, 'Szenenbild', 'Szenenbilder')} berechnet.`);
      if (result.failed > 0) say('fehler', `${counted(result.failed, 'Szenenbild ließ', 'Szenenbilder ließen')} sich nicht berechnen. Der Grund steht an der Szene.`);
    },
    [reload, say],
  );

  useEffect(() => {
    mounted.current = true;
    void reload();
    void api.jobs().then(({current}) => (current === null ? undefined : follow(current)), () => undefined);
    return () => {
      mounted.current = false;
    };
  }, [follow, reload]);

  const change = useCallback(
    async (request: () => Promise<{notes: LibraryNotes}>) => {
      try {
        const {notes} = await request();
        setLibrary((current) => (current === null ? null : {...current, notes}));
        return true;
      } catch (error) {
        say('fehler', errorText(error));
        return false;
      }
    },
    [say],
  );

  const saveFolder = useCallback(
    async (folder: string) => {
      try {
        setLibrary(await api.saveLibraryFolder(folder));
        return true;
      } catch (error) {
        say('fehler', errorText(error));
        return false;
      }
    },
    [say],
  );

  const renderImages = useCallback(
    async (episode: string | null, again = false) => {
      try {
        await follow((await api.renderLibraryImages(episode, again)).job);
      } catch (error) {
        say('fehler', errorText(error));
      }
    },
    [follow, say],
  );

  const checkRules = useCallback(
    async (episode: string) => {
      try {
        await follow((await api.checkRules(episode)).job);
      } catch (error) {
        say('fehler', errorText(error));
      }
    },
    [follow, say],
  );

  const renderFilm = useCallback(
    async (episode: string, draft: boolean) => {
      try {
        setFilm(null);
        await follow((await api.renderFilm(episode, draft)).job);
      } catch (error) {
        say('fehler', errorText(error));
      }
    },
    [follow, say],
  );

  const followJob = useCallback(
    async (id: string) => {
      try {
        await follow((await api.job(id)).job);
      } catch (error) {
        say('fehler', errorText(error));
      }
    },
    [follow, say],
  );

  const jobId = job?.id;
  const cancel = useCallback(async () => {
    if (jobId === undefined) return;
    try {
      setJob((await api.cancelJob(jobId)).job);
    } catch (error) {
      say('fehler', errorText(error));
    }
  }, [jobId, say]);

  const busy = job !== null && job.status === 'laeuft';
  return useMemo(
    () => ({library, job, busy, messages, missing, say, dismiss, reload, saveFolder, change, renderImages, checkRules, renderFilm, film, followJob, cancel, adopt: setLibrary}),
    [library, job, busy, messages, missing, say, dismiss, reload, saveFolder, change, renderImages, checkRules, renderFilm, film, followJob, cancel],
  );
}
