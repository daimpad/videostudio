import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {
  BundleResponse,
  JobState,
  MontageBundle,
  MontageResponse,
  MontageSourceBundle,
  MontageSummary,
  ProjectBundle,
  ProjectSummary,
  StudioStatus,
} from '../shared/api';
import type {Edit} from '../shared/edit';
import type {Montage} from '../shared/montage';
import {api} from './api';
import {montageRouteHash, parseMontageRoute, type MontageStepId} from './montageSteps';
import {parseLibraryRoute} from './library/route';
import {parseRoute, routeHash} from './route';
import {nextStep, type StepId} from './steps';
import {useMontageDraft} from './useMontageDraft';

/**
 * Der Zustand der Oberfläche: Projektliste, geöffnetes Projekt, laufender Auftrag und Meldungen.
 * Die Gestaltung (edit.json) liegt zusätzlich als Arbeitsstand vor, damit die Vorschau sofort reagiert.
 * Gespeichert wird sie kurz nach der letzten Änderung von selbst.
 * Geöffnet ist entweder ein Projekt (ein einzelnes Video) oder eine Montage, nie beides. Die Schnittliste der Montage
 * hat ihren eigenen Arbeitsstand (useMontageDraft).
 */

export interface Message {
  id: number;
  kind: 'fehler' | 'hinweis' | 'ok';
  text: string;
}

export type SaveState = {status: 'gespeichert' | 'offen' | 'speichert'} | {status: 'fehler'; error: string};

export interface Studio {
  status: StudioStatus | null;
  /** Der erste Abruf läuft noch. */
  loading: boolean;
  projects: ProjectSummary[];
  bundle: ProjectBundle | null;
  /** Arbeitsstand der Gestaltung des geöffneten Projekts. */
  edit: Edit | null;
  saveState: SaveState;
  /** Der laufende oder zuletzt beendete Auftrag. */
  job: JobState | null;
  /** Es läuft ein Auftrag. Der Server nimmt so lange keinen zweiten an. */
  busy: boolean;
  messages: Message[];
  step: StepId;
  setStep(step: StepId): void;
  openProject(slug: string, step?: StepId): Promise<void>;
  closeProject(): Promise<void>;
  /** Lädt das geöffnete Projekt und die Projektliste neu. */
  refresh(): Promise<void>;
  changeEdit(update: (edit: Edit) => Edit): void;
  /** Führt eine Änderung am Projekt aus und übernimmt den neuen Stand. null, wenn sie scheiterte. Die Meldung steht dann oben. */
  apply<T extends BundleResponse>(request: () => Promise<T>): Promise<T | null>;
  /** Führt etwas aus und zeigt einen Fehler als Meldung. null, wenn es scheiterte. */
  attempt<T>(action: () => Promise<T>): Promise<T | null>;
  /** Startet einen Auftrag und wartet, bis er fertig ist. null, wenn er nicht starten konnte. */
  runJob(start: () => Promise<{job: JobState}>): Promise<JobState | null>;
  say(kind: Message['kind'], text: string): void;
  dismiss(id: number): void;

  montages: MontageSummary[];
  /** Die geöffnete Montage, so wie der Server sie zuletzt geliefert hat. */
  montage: MontageBundle | null;
  /** Arbeitsstand der Schnittliste der geöffneten Montage. */
  montageDraft: Montage | null;
  montageSave: SaveState;
  montageStep: MontageStepId;
  setMontageStep(step: MontageStepId): void;
  /** Clip-Projekte, die zum Aussuchen von Ausschnitten geladen wurden und noch nicht in der gespeicherten Schnittliste stehen. */
  montageSources: MontageSourceBundle[];
  /** Arbeitskopie und Transkript eines Clip-Projekts. null, wenn sie sich nicht laden ließen. */
  loadMontageSource(project: string): Promise<MontageSourceBundle | null>;
  openMontage(slug: string, step?: MontageStepId): Promise<void>;
  /** Legt eine Montage an und öffnet sie. false, wenn das scheiterte. */
  createMontage(name: string): Promise<boolean>;
  /** Ändert den Arbeitsstand der Schnittliste. false, wenn die Änderung nicht gilt. Die Meldung steht dann oben. */
  changeMontage(update: (montage: Montage) => Montage): boolean;
  /** Verwirft den Arbeitsstand und lädt die Schnittliste, wie sie auf der Platte liegt. */
  reloadMontage(): Promise<void>;
  /** Führt eine Änderung an der Montage aus (kein Speichern der Schnittliste) und übernimmt den neuen Stand. */
  applyMontage<T extends MontageResponse>(request: () => Promise<T>): Promise<T | null>;
  /** Speichert, was offen ist, und gibt dann genau diesen Stand frei. false, wenn es nicht dazu kam. */
  approveMontage(): Promise<boolean>;
}

const SAVE_DELAY_MS = 500;
const POLL_MS = 500;
const OK_VISIBLE_MS = 6000;

const UNSAVED_LIST =
  'Die letzte Änderung an der Schnittliste ist nicht gespeichert. Der Grund steht unter der Vorschau. Solange das so ist, wird nichts freigegeben und nichts gerendert.';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Schreibt die Adresse. 'push' legt einen Eintrag im Verlauf des Browsers an, damit Zurück zum vorigen Schritt führt.
 * 'replace' berichtigt nur die Adresse, etwa wenn die Oberfläche ihr gerade gefolgt ist.
 */
function writeHash(hash: string, how: 'push' | 'replace'): void {
  // Wer inzwischen zur Bibliothek gewechselt ist, wird nicht zurückgeholt.
  if (window.location.hash === hash || parseLibraryRoute(window.location.hash) !== null) return;
  if (how === 'push') window.history.pushState(null, '', hash);
  else window.history.replaceState(null, '', hash);
}

/** Projekt und Schritt in der Adresse. */
const writeLocation = (slug: string | null, step: StepId, how: 'push' | 'replace') => writeHash(routeHash(slug, step), how);

export function useStudio(): Studio {
  const [status, setStatus] = useState<StudioStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [bundle, setBundle] = useState<ProjectBundle | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [saveState, setSaveState] = useState<SaveState>({status: 'gespeichert'});
  const [job, setJob] = useState<JobState | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [step, setStepState] = useState<StepId>('video');
  const [montages, setMontages] = useState<MontageSummary[]>([]);
  const [montageStep, setMontageStepState] = useState<MontageStepId>('schnittliste');
  const [montageSources, setMontageSources] = useState<MontageSourceBundle[]>([]);

  // Der jeweils neueste Stand für Abläufe, die über mehrere Abrufe gehen.
  const slugRef = useRef<string | null>(null);
  const stepRef = useRef<StepId>('video');
  const editRef = useRef<Edit | null>(null);
  const dirtyRef = useRef(false);
  const saveTimer = useRef<number | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const messageId = useRef(0);
  const montageStepRef = useRef<MontageStepId>('schnittliste');
  const sourcesRef = useRef<MontageSourceBundle[]>([]);
  // Woran die Oberfläche erkennt, ob eine Kennung in der Adresse ein Projekt oder eine Montage meint.
  const projectIds = useRef<Set<string>>(new Set());
  const montageIds = useRef<Set<string>>(new Set());

  const dismiss = useCallback((id: number) => setMessages((list) => list.filter((message) => message.id !== id)), []);

  const say = useCallback(
    (kind: Message['kind'], text: string) => {
      const id = ++messageId.current;
      // Dieselbe Meldung nicht zweimal untereinander zeigen.
      setMessages((list) => [...list.filter((message) => message.text !== text), {id, kind, text}]);
      if (kind === 'ok') window.setTimeout(() => dismiss(id), OK_VISIBLE_MS);
    },
    [dismiss],
  );

  const attempt = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T | null> => {
      try {
        return await action();
      } catch (error) {
        say('fehler', errorText(error));
        return null;
      }
    },
    [say],
  );

  const refuse = useCallback((message: string) => say('fehler', message), [say]);
  const montageDraft = useMontageDraft(refuse);
  const {adopt: adoptMontage, change: changeMontage, flush: flushMontage, slug: montageSlug, base: montageBase, isDirty: montageDirty} = montageDraft;

  const showStep = useCallback((next: StepId) => {
    stepRef.current = next;
    setStepState(next);
  }, []);

  const showMontageStep = useCallback((next: MontageStepId) => {
    montageStepRef.current = next;
    setMontageStepState(next);
  }, []);

  const setMontageStep = useCallback(
    (next: MontageStepId) => {
      showMontageStep(next);
      const slug = montageSlug();
      if (slug !== null) writeHash(montageRouteHash(slug, next), 'push');
    },
    [montageSlug, showMontageStep],
  );

  const setStep = useCallback(
    (next: StepId) => {
      showStep(next);
      writeLocation(slugRef.current, next, 'push');
    },
    [showStep],
  );

  const adoptEdit = useCallback((next: Edit | null) => {
    editRef.current = next;
    dirtyRef.current = false;
    setEdit(next);
    setSaveState({status: 'gespeichert'});
  }, []);

  /** Speichert den Arbeitsstand der Gestaltung, falls er noch nicht gespeichert ist. Läuft nie doppelt. */
  const flushEdit = useCallback((): Promise<void> => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    saving.current = saving.current.then(async () => {
      const slug = slugRef.current;
      const pending = editRef.current;
      if (!dirtyRef.current || slug === null || pending === null) return;
      setSaveState({status: 'speichert'});
      try {
        const response = await api.saveEdit(slug, pending);
        if (slugRef.current !== slug) return;
        setBundle(response.bundle);
        // Wurde inzwischen weitergearbeitet, bleibt der Arbeitsstand offen und wird gleich noch einmal gespeichert.
        if (editRef.current === pending) {
          dirtyRef.current = false;
          setSaveState({status: 'gespeichert'});
        }
      } catch (error) {
        if (slugRef.current === slug) setSaveState({status: 'fehler', error: errorText(error)});
      }
    });
    return saving.current;
  }, []);

  const changeEdit = useCallback(
    (update: (edit: Edit) => Edit) => {
      if (editRef.current === null) return;
      const next = update(editRef.current);
      if (next === editRef.current) return;
      editRef.current = next;
      dirtyRef.current = true;
      setEdit(next);
      setSaveState({status: 'offen'});
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void flushEdit(), SAVE_DELAY_MS);
    },
    [flushEdit],
  );

  /** Lädt die Übersicht: Projekte und Montagen. */
  const loadLists = useCallback(async () => {
    const [list, montageList] = await Promise.all([api.projects(), api.montages()]);
    projectIds.current = new Set(list.map((project) => project.id));
    montageIds.current = new Set(montageList.map((entry) => entry.id));
    setProjects(list);
    setMontages(montageList);
  }, []);

  const dropProject = useCallback(() => {
    slugRef.current = null;
    setBundle(null);
    adoptEdit(null);
  }, [adoptEdit]);

  const dropMontage = useCallback(() => {
    adoptMontage(null);
    sourcesRef.current = [];
    setMontageSources([]);
  }, [adoptMontage]);

  /** Speichert die Schnittliste, bevor die Montage verlassen wird. Geht das nicht, erfährt es der Nutzer. */
  const settleMontage = useCallback(async () => {
    if (await flushMontage()) return;
    say('hinweis', 'Die letzte Änderung an der Schnittliste ließ sich nicht speichern und ist nicht in der Datei angekommen.');
  }, [flushMontage, say]);

  /** Übernimmt einen neuen Stand vom Server. Ein noch ungespeicherter Arbeitsstand der Gestaltung bleibt stehen. */
  const adoptBundle = useCallback(
    (next: ProjectBundle) => {
      setBundle(next);
      if (!dirtyRef.current) adoptEdit(next.edit);
    },
    [adoptEdit],
  );

  const enterProject = useCallback(
    async (slug: string, wanted: StepId | undefined, how: 'push' | 'replace') => {
      await flushEdit();
      await settleMontage();
      const next = await attempt(() => api.project(slug));
      if (next === null) return;
      dropMontage();
      slugRef.current = slug;
      setBundle(next);
      adoptEdit(next.edit);
      const target = wanted ?? nextStep(next).step;
      showStep(target);
      writeLocation(slug, target, how);
    },
    [adoptEdit, attempt, dropMontage, flushEdit, settleMontage, showStep],
  );

  const enterMontage = useCallback(
    async (slug: string, wanted: MontageStepId | undefined, how: 'push' | 'replace') => {
      await flushEdit();
      await settleMontage();
      const response = await attempt(() => api.montage(slug));
      if (response === null) return;
      dropProject();
      sourcesRef.current = [];
      setMontageSources([]);
      adoptMontage(response.bundle, {discard: true});
      const target = wanted ?? 'schnittliste';
      showMontageStep(target);
      writeHash(montageRouteHash(slug, target), how);
      for (const warning of response.warnings) say('hinweis', warning);
    },
    [adoptMontage, attempt, dropProject, flushEdit, say, settleMontage, showMontageStep],
  );

  /** Zurück zur Übersicht, aus einem Projekt oder aus einer Montage. */
  const leaveProject = useCallback(
    async (how: 'push' | 'replace') => {
      await flushEdit();
      await settleMontage();
      dropProject();
      dropMontage();
      showStep('video');
      writeLocation(null, 'video', how);
      await attempt(loadLists);
    },
    [attempt, dropMontage, dropProject, flushEdit, loadLists, settleMontage, showStep],
  );

  const openProject = useCallback((slug: string, wanted?: StepId) => enterProject(slug, wanted, 'push'), [enterProject]);
  const openMontage = useCallback((slug: string, wanted?: MontageStepId) => enterMontage(slug, wanted, 'push'), [enterMontage]);
  const closeProject = useCallback(() => leaveProject('push'), [leaveProject]);

  const refresh = useCallback(async () => {
    await attempt(async () => {
      const slug = slugRef.current;
      const open = montageSlug();
      const [, next, nextMontage] = await Promise.all([loadLists(), slug === null ? null : api.project(slug), open === null ? null : api.montage(open)]);
      if (next !== null && slugRef.current === slug) adoptBundle(next);
      if (nextMontage !== null && montageSlug() === open) adoptMontage(nextMontage.bundle);
    });
  }, [adoptBundle, adoptMontage, attempt, loadLists, montageSlug]);

  const apply = useCallback(
    async <T extends BundleResponse>(request: () => Promise<T>): Promise<T | null> => {
      const response = await attempt(request);
      if (response === null) return null;
      if (response.bundle.project.id === slugRef.current) adoptBundle(response.bundle);
      for (const warning of response.warnings) say('hinweis', warning);
      return response;
    },
    [adoptBundle, attempt, say],
  );

  const applyMontage = useCallback(
    async <T extends MontageResponse>(request: () => Promise<T>): Promise<T | null> => {
      const response = await attempt(request);
      if (response === null) return null;
      if (response.bundle.montage.id === montageSlug()) adoptMontage(response.bundle);
      for (const warning of response.warnings) say('hinweis', warning);
      return response;
    },
    [adoptMontage, attempt, montageSlug, say],
  );

  const reloadMontage = useCallback(async () => {
    const slug = montageSlug();
    if (slug === null) return;
    const response = await attempt(() => api.montage(slug));
    if (response !== null && montageSlug() === slug) adoptMontage(response.bundle, {discard: true});
  }, [adoptMontage, attempt, montageSlug]);

  const approveMontage = useCallback(async (): Promise<boolean> => {
    const slug = montageSlug();
    if (slug === null) return false;
    // Freigegeben wird, was zu sehen ist: Erst muss es in der Datei stehen.
    if (!(await flushMontage())) {
      say('fehler', UNSAVED_LIST);
      return false;
    }
    const fingerprint = montageBase();
    if (fingerprint === null) return false;
    const response = await attempt(() => api.approveMontage(slug, fingerprint));
    if (response === null) return false;
    if (montageSlug() === slug) adoptMontage(response.bundle);
    for (const warning of response.warnings) say('hinweis', warning);
    return true;
  }, [adoptMontage, attempt, flushMontage, montageBase, montageSlug, say]);

  const createMontage = useCallback(
    async (name: string): Promise<boolean> => {
      const response = await attempt(() => api.createMontage(name));
      if (response === null) return false;
      await attempt(loadLists);
      await enterMontage(response.bundle.montage.id, 'schnittliste', 'push');
      return true;
    },
    [attempt, enterMontage, loadLists],
  );

  const loadMontageSource = useCallback(
    async (project: string): Promise<MontageSourceBundle | null> => {
      const known = sourcesRef.current.find((source) => source.project === project);
      if (known !== undefined) return known;
      const open = montageSlug();
      const source = await attempt(() => api.montageSource(project));
      if (source === null || montageSlug() !== open) return source;
      sourcesRef.current = [...sourcesRef.current.filter((entry) => entry.project !== project), source];
      setMontageSources(sourcesRef.current);
      return source;
    },
    [attempt, montageSlug],
  );

  /** Fragt einen laufenden Auftrag ab, bis er fertig ist, und lädt danach, was er verändert hat. */
  const follow = useCallback(
    async (started: JobState): Promise<JobState> => {
      let current = started;
      setJob(current);
      while (current.status === 'laeuft') {
        await sleep(POLL_MS);
        try {
          current = (await api.job(current.id)).job;
          setJob(current);
        } catch (error) {
          say('fehler', errorText(error));
          return current;
        }
      }
      if (current.status === 'fehler') say('fehler', `${current.label}: ${current.error ?? 'Der Auftrag ist gescheitert.'}`);
      if (current.kind === 'import' && current.status === 'fertig' && current.project !== null) {
        await attempt(loadLists);
        await openProject(current.project);
      } else {
        await refresh();
      }
      return current;
    },
    [attempt, loadLists, openProject, refresh, say],
  );

  const runJob = useCallback(
    async (start: () => Promise<{job: JobState}>): Promise<JobState | null> => {
      // Der Auftrag liest edit.json und die Schnittliste von der Platte. Was noch nicht gespeichert ist, muss vorher dorthin.
      await flushEdit();
      if (!(await flushMontage())) {
        say('fehler', UNSAVED_LIST);
        return null;
      }
      const started = await attempt(start);
      return started === null ? null : follow(started.job);
    },
    [attempt, flushEdit, flushMontage, follow, say],
  );

  // Beim Start: Status, Projekte und Montagen, ein vielleicht noch laufender Auftrag und das Projekt oder die Montage aus der Adresse.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const loaded = await attempt(async () => {
        const [nextStatus, jobs] = await Promise.all([api.status(), api.jobs(), loadLists()]);
        setStatus(nextStatus);
        return {running: jobs.current};
      });
      if (loaded !== null) {
        const hash = window.location.hash;
        const wanted = parseRoute(hash);
        if (wanted.slug !== null && montageIds.current.has(wanted.slug)) {
          await enterMontage(wanted.slug, parseMontageRoute(hash).step ?? undefined, 'replace');
        } else if (wanted.slug !== null && projectIds.current.has(wanted.slug)) {
          await enterProject(wanted.slug, wanted.step ?? undefined, 'replace');
        }
        // Nennt die Adresse etwas, das es nicht gibt, zeigt sie danach die Übersicht.
        if (slugRef.current === null && montageSlug() === null) writeLocation(null, 'video', 'replace');
        if (loaded.running !== null) void follow(loaded.running);
      }
      setLoading(false);
    })();
  }, [attempt, enterMontage, enterProject, follow, loadLists, montageSlug]);

  // Der Adresse folgen: Zurück und Vor des Browsers, ein Lesezeichen oder eine von Hand geänderte Adresse.
  const locationWork = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    const followLocation = async () => {
      // Erst beim Abarbeiten lesen: Nach mehreren schnellen Wechseln zählt nur die Adresse, die am Ende dasteht.
      const hash = window.location.hash;
      if (parseLibraryRoute(hash) !== null) return;
      const wanted = parseRoute(hash);
      if (wanted.slug === null) {
        if (slugRef.current !== null || montageSlug() !== null) await leaveProject('replace');
        else writeLocation(null, 'video', 'replace');
        return;
      }
      if (wanted.slug === montageSlug()) {
        const wantedStep = parseMontageRoute(hash).step;
        if (wantedStep !== null) showMontageStep(wantedStep);
      } else if (wanted.slug === slugRef.current) {
        if (wanted.step !== null) showStep(wanted.step);
      } else {
        // Eine Kennung, die in keiner der beiden Listen steht, kann inzwischen angelegt worden sein.
        if (!montageIds.current.has(wanted.slug) && !projectIds.current.has(wanted.slug)) await attempt(loadLists);
        if (montageIds.current.has(wanted.slug)) await enterMontage(wanted.slug, parseMontageRoute(hash).step ?? undefined, 'replace');
        else await enterProject(wanted.slug, wanted.step ?? undefined, 'replace');
      }
      // Ließ sich das Gewünschte nicht öffnen oder fehlt der Schritt, zeigt die Adresse wieder, was zu sehen ist.
      const open = montageSlug();
      writeHash(open !== null ? montageRouteHash(open, montageStepRef.current) : routeHash(slugRef.current, stepRef.current), 'replace');
    };
    const onHashChange = () => {
      locationWork.current = locationWork.current.then(followLocation, followLocation);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [attempt, enterMontage, enterProject, leaveProject, loadLists, montageSlug, showMontageStep, showStep]);

  // Ungespeichertes nicht verlieren, wenn das Fenster geschlossen wird.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current || montageDirty()) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [montageDirty]);

  const busy = job !== null && job.status === 'laeuft';

  return useMemo(
    () => ({
      status,
      loading,
      projects,
      bundle,
      edit,
      saveState,
      job,
      busy,
      messages,
      step,
      setStep,
      openProject,
      closeProject,
      refresh,
      changeEdit,
      apply,
      attempt,
      runJob,
      say,
      dismiss,
      montages,
      montage: montageDraft.bundle,
      montageDraft: montageDraft.draft,
      montageSave: montageDraft.saveState,
      montageStep,
      setMontageStep,
      montageSources,
      loadMontageSource,
      openMontage,
      createMontage,
      changeMontage,
      reloadMontage,
      applyMontage,
      approveMontage,
    }),
    [
      status, loading, projects, bundle, edit, saveState, job, busy, messages, step, setStep, openProject, closeProject, refresh, changeEdit, apply, attempt, runJob, say, dismiss,
      montages, montageDraft.bundle, montageDraft.draft, montageDraft.saveState, montageStep, setMontageStep, montageSources, loadMontageSource, openMontage, createMontage,
      changeMontage, reloadMontage, applyMontage, approveMontage,
    ],
  );
}
