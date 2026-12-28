import {useCallback, useEffect, useRef, useState} from 'react';
import {loadFilm} from '../../compositions/Erklaerfilm';
import type {EditChoices, EditResponse, EpisodeEdit, SceneChange, SceneEdit, ScenePreview} from '../../shared/libraryEdit';
import {api} from '../api';
import {firstCue, type Cue} from './editing';
import type {LibraryState} from './useLibrary';

/** Der Zustand des Editors einer Folge. Jede Änderung ist sofort gespeichert und lässt sich zurücknehmen. */

export interface Editor {
  /** null, bis die Folge gelesen ist. */
  edit: EpisodeEdit | null;
  scene: SceneEdit | null;
  choices: EditChoices | null;
  /** Bild der Szene in ihrem jetzigen Stand, null solange das erste gezeichnet wird. */
  preview: ScenePreview | null;
  drawing: boolean;
  saving: boolean;
  /** Warum sich die Folge nicht lesen oder die Szene nicht zeichnen ließ. */
  problem: string | null;
  cue: Cue | null;
  setCue(cue: Cue | null): void;
  /** Speichert eine Änderung. `label` steht bei „Rückgängig“. */
  change(label: string, change: SceneChange): Promise<boolean>;
  /** Nimmt die letzte Änderung zurück und liefert die Szene, zu der sie gehört. */
  undo(): Promise<string | null>;
  check(): Promise<void>;
}

/** Beim schnellen Blättern wird nur die Szene gezeichnet, bei der man bleibt. */
const DRAW_DELAY_MS = 200;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

let choicesOnce: Promise<EditChoices> | null = null;
function loadChoices(): Promise<EditChoices> {
  choicesOnce ??= api.editChoices().catch((error: unknown) => {
    choicesOnce = null;
    throw error;
  });
  return choicesOnce;
}

export function useEditor(state: LibraryState, episode: string, sceneId: string | null, active: boolean): Editor {
  const {adopt, say, checkRules} = state;
  const [edit, setEdit] = useState<EpisodeEdit | null>(null);
  const [choices, setChoices] = useState<EditChoices | null>(null);
  const [drawn, setDrawn] = useState<{scene: string; key: string; preview: ScenePreview} | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [open, setOpen] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [cue, setCue] = useState<Cue | null>(null);
  const latest = useRef<EpisodeEdit | null>(null);
  /** Änderungen laufen nacheinander, jede auf dem Stand, den die vorige hinterlassen hat. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const take = useCallback((next: EpisodeEdit) => {
    latest.current = next;
    setEdit(next);
  }, []);

  const read = useCallback(async () => {
    try {
      const [next, found] = await Promise.all([api.episodeEdit(episode), loadChoices()]);
      setChoices(found);
      take(next);
      setProblem(null);
    } catch (error) {
      setProblem(errorText(error));
    }
  }, [episode, take]);

  useEffect(() => {
    if (active) void read();
  }, [active, read]);

  const scene = sceneId === null ? null : (edit?.scenes[sceneId] ?? null);
  const loaded = edit !== null;
  useEffect(() => {
    const now = sceneId === null ? undefined : latest.current?.scenes[sceneId];
    setCue(now === undefined ? null : firstCue(now));
  }, [sceneId, loaded]);

  const key = scene === null ? null : JSON.stringify([sceneId, scene]);
  const shows = cue?.kind === 'einblendung' ? (scene?.einblendungen.find((overlay) => overlay.nr === cue.nr)?.id ?? null) : null;
  useEffect(() => {
    if (!active || key === null || sceneId === null || scene === null) return;
    const current = drawn?.key === key && (shows === null || drawn.preview.boxes.find((box) => box.id === shows)?.sichtbar !== false);
    if (current || (!scene.gezeichnet && scene.tafel === null)) {
      setDrawing(false);
      return;
    }
    let wanted = true;
    setDrawing(true);
    const timer = setTimeout(async () => {
      try {
        const preview = await api.previewScene({episode, scene: sceneId, shows});
        // Erst laden, dann zeigen: So bleibt das vorige Bild stehen, bis das neue da ist.
        const film = preview.props.scenes[0].film;
        if (film !== undefined) await loadFilm(film.src);
        if (!wanted) return;
        setDrawn({scene: sceneId, key, preview});
        setProblem(null);
      } catch (error) {
        if (wanted) setProblem(errorText(error));
      }
      if (wanted) setDrawing(false);
    }, DRAW_DELAY_MS);
    return () => {
      wanted = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key steht für die Szene, drawn ist das Ergebnis dieses Effekts
  }, [active, episode, key, shows]);

  const run = useCallback(
    (work: () => Promise<EditResponse>): Promise<EditResponse | null> => {
      setOpen((count) => count + 1);
      const next = queue.current.then(async () => {
        try {
          const response = await work();
          take(response.edit);
          adopt(response.library);
          for (const note of response.notes) say('ok', note);
          return response;
        } catch (error) {
          say('fehler', errorText(error));
          return null;
        } finally {
          setOpen((count) => count - 1);
        }
      });
      queue.current = next;
      return next;
    },
    [adopt, say, take],
  );

  const change = useCallback(
    async (label: string, wanted: SceneChange) => {
      if (sceneId === null) return false;
      const response = await run(() => api.editScene({episode, scene: sceneId, stand: latest.current?.scenes[sceneId]?.stand ?? '', change: wanted, label}));
      return response !== null;
    },
    [episode, run, sceneId],
  );
  const undo = useCallback(async () => (await run(() => api.undoEdit(episode)))?.scene ?? null, [episode, run]);
  const check = useCallback(async () => {
    await checkRules(episode);
    await read();
  }, [checkRules, episode, read]);

  const preview = drawn !== null && drawn.scene === sceneId ? drawn.preview : null;
  return {edit, scene, choices, preview, drawing, saving: open > 0, problem, cue, setCue, change, undo, check};
}
