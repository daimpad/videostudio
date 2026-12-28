import {useCallback, useEffect, useRef, useState, type MouseEvent} from 'react';
import {currentCheck, type ScenePlayResult} from '../../shared/libraryEdit';
import {isApproved, type LibraryEpisode, type LibraryResponse, type LibraryScene} from '../../shared/library';
import {api} from '../api';
import {clock, counted} from '../format';
import {EditPanel} from './EditPanel';
import {EditStage} from './EditStage';
import {FilmPanel} from './FilmPanel';
import {rememberPlace} from './lastPlace';
import {NoteCard} from './NoteCard';
import {Pin, ScenePicture, sceneName, Title} from './parts';
import {episodeHash, LIBRARY_HASH} from './route';
import {RuleReport} from './RuleReport';
import {ScenePlayer} from './ScenePlayer';
import {SpokenText} from './SpokenText';
import {useEditor} from './useEditor';
import type {LibraryState} from './useLibrary';
import {approvedCount, missingImages, openNotes, pointIn, sceneAt, sceneBeside} from './view';

/** Eine Folge: Film oder Szenenbild ansehen, die Szene ändern oder anmerken, Szene für Szene abnehmen. */

type Mode = 'aendern' | 'anmerken';
/** Womit zuletzt gearbeitet wurde. Das gilt auch für die nächste Folge. */
let lastMode: Mode | null = null;

/** Rollt eine Leiste so weit, dass die Karte in ihrer Mitte steht. */
const middle = (at: number, size: number, room: number) => at - (room - size) / 2;

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]') !== null;
const isControl = (target: EventTarget | null) => target instanceof HTMLElement && target.closest('button, a, summary') !== null;

export function EpisodeView({state, library, episode, sceneId}: {state: LibraryState; library: LibraryResponse; episode: LibraryEpisode; sceneId: string | null}) {
  const {scenes, film} = episode;
  const {notes} = library;
  const scene: LibraryScene | null = scenes.find((entry) => entry.id === sceneId) ?? scenes[0] ?? null;
  const [showFilm, setShowFilm] = useState(film !== null);
  const [mode, setModeNow] = useState<Mode>(lastMode ?? (film === null ? 'aendern' : 'anmerken'));
  const setMode = (next: Mode) => {
    lastMode = next;
    setPoint(null);
    setBefore(false);
    video.current?.pause();
    setModeNow(next);
  };
  /** Das Bild vor der letzten Berechnung der Szenenbilder, zum Vergleichen. */
  const [before, setBefore] = useState(false);
  const [playing, setPlaying] = useState(false);
  /** Der Film steht am Anfang einer Szene. Dort ist die Bühne noch leer, deshalb liegt bis zum Abspielen das Szenenbild darüber. */
  const [atStart, setAtStart] = useState(true);
  const [time, setTime] = useState(0);
  const [point, setPoint] = useState<{x: number; y: number} | null>(null);
  const [text, setText] = useState('');
  const [filmOpen, setFilmOpen] = useState(false);
  /** Die Szene zum Abspielen, mit dem Stand, zu dem sie gezeichnet ist. */
  const [played, setPlayed] = useState<{state: string; play: ScenePlayResult} | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  /** Die Szenen neben dem Bild, auf schmalen Fenstern darüber. */
  const strip = useRef<HTMLElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  /** Die Szene, zu der der Film von selbst gelaufen ist. Zu ihr wird nicht gesprungen. */
  const reached = useRef<string | null>(null);
  const editing = mode === 'aendern';
  // Beim Ändern steht das neu gezeichnete Bild da, solange der Film nicht läuft: Er kennt die Änderungen noch nicht.
  const filmShown = film !== null && (editing ? playing : showFilm);
  const editor = useEditor(state, episode.key, scene?.id ?? null, editing && scenes.length > 0);
  const {edit, preview} = editor;
  // Nach einer Änderung oder in einer anderen Szene gehört die Bewegung nicht mehr hierher.
  const scenePlay = played !== null && played.play.scene === scene?.id && played.play.episode === episode.key && played.state === scene.state ? played.play : null;
  useEffect(() => {
    if (scenePlay === null) setPlayed(null);
  }, [scenePlay]);

  // Der Wechsel der Szene soll den Verlauf des Browsers nicht füllen: Zurück führt zur Übersicht.
  const go = useCallback((id: string) => window.location.replace(episodeHash(episode.key, id)), [episode.key]);

  useEffect(() => {
    if (scene === null) return;
    rememberPlace({episode: episode.key, scene: scene.id});
    setPoint(null);
    setBefore(false);
    // Nur der Streifen rückt nach, die Seite selbst bleibt stehen.
    const [row, card] = [strip.current, strip.current?.querySelector<HTMLElement>(`[data-scene="${CSS.escape(scene.id)}"]`)];
    if (row != null && card != null) row.scrollTo({left: middle(card.offsetLeft, card.clientWidth, row.clientWidth), top: middle(card.offsetTop, card.clientHeight, row.clientHeight)});
    if (reached.current === scene.id) return;
    reached.current = scene.id;
    setAtStart(true);
    const start = film?.starts[scene.id];
    if (video.current !== null && start !== undefined) video.current.currentTime = start + 0.05;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur der Wechsel der Szene zählt
  }, [scene?.id, episode.key, film]);

  // Ein frisch gerenderter Film steht am Anfang der gewählten Szene bereit.
  const shownFilm = useRef(film?.url);
  useEffect(() => {
    if (shownFilm.current === film?.url) return;
    shownFilm.current = film?.url;
    setShowFilm(film !== null);
    setAtStart(true);
    setTime(0);
  }, [film]);

  const toggle = useCallback(() => {
    const player = video.current;
    if (player === null) return;
    if (player.paused) {
      setPlayed(null);
      setShowFilm(true);
      setPoint(null);
      void player.play().catch(() => state.say('fehler', 'Der Film lässt sich nicht abspielen. Liegt die Datei noch im Ordner output?'));
    } else player.pause();
  }, [state]);

  const playScene = async () => {
    if (scene === null) return;
    video.current?.pause();
    setPoint(null);
    const play = await state.playScene(episode.key, scene.id);
    if (play !== null) setPlayed({state: scene.state, play});
  };

  const step = useCallback(
    (by: number) => {
      const next = scene === null ? null : sceneBeside(scenes, scene.id, by);
      if (next !== null) go(next.id);
    },
    [go, scene, scenes],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || isTyping(event.target)) return;
      if (event.key === ' ' && film !== null && !isControl(event.target)) toggle();
      else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [film, step, toggle]);

  const onTime = () => {
    if (video.current === null || film === null) return;
    setTime(video.current.currentTime);
    if (video.current.paused || video.current.seeking) return;
    const now = sceneAt(film, scenes, video.current.currentTime);
    if (now !== null && now.id !== scene?.id) {
      reached.current = now.id;
      go(now.id);
    }
  };

  const onTimeline = (event: MouseEvent<HTMLDivElement>) => {
    if (film === null || video.current === null) return;
    seek((pointIn(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY).x / 100) * film.durationSec);
  };

  const seek = (seconds: number) => {
    if (film === null || video.current === null) return;
    const target = sceneAt(film, scenes, seconds);
    setShowFilm(true);
    if (target !== null) {
      reached.current = target.id;
      go(target.id);
    }
    setAtStart(false);
    video.current.currentTime = seconds;
  };

  /** Zeigt eine Stelle des Films. Beim Ändern stünde an ihrer Stelle das Szenenbild, deshalb wechselt der Reiter. */
  const showAt = (seconds: number) => {
    setMode('anmerken');
    seek(seconds);
    desk.current?.scrollIntoView({block: 'start'});
  };

  const annotate = (event: MouseEvent<HTMLDivElement>) => {
    if (editing || scenePlay !== null || (event.target as HTMLElement).closest('.stift') !== null) return;
    video.current?.pause();
    setPoint(pointIn(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY));
    field.current?.focus();
  };

  const save = async () => {
    if (scene === null) return;
    if (await state.change(() => api.addLibraryNote({episode: episode.key, scene: scene.id, point, text}))) {
      setText('');
      setPoint(null);
    }
  };

  const head = (
    <div className="kopf-b">
      <a className="zurueck" href={LIBRARY_HASH}>
        ← Bibliothek
      </a>
      <div className="reihe zwischen">
        <h1>
          <Title text={episode.title} />
        </h1>
        <div className="reihe">
          {editing && edit !== null && (
            <>
            <button type="button" disabled={edit.undo === null || editor.saving} title={edit.undo === null ? undefined : `Szene ${edit.undo.scene}: ${edit.undo.label}`} onClick={() => void editor.undo().then((id) => id !== null && go(id))}>
              Rückgängig
            </button>
            <button type="button" disabled={state.busy || editor.saving} onClick={() => void editor.check()}>
              Regeln prüfen
            </button>
            </>
          )}
          {scenes.length > 0 && (
            <button type="button" aria-expanded={filmOpen} onClick={() => setFilmOpen(!filmOpen)}>
              Film rendern
            </button>
          )}
        </div>
      </div>
      <p>
        {episode.seriesName}, {episode.label}
        {scenes.length > 0 && ` · ${approvedCount(notes, episode)} von ${scenes.length} Szenen abgenommen`}
      </p>
    </div>
  );

  if (scene === null) {
    return (
      <>
        {head}
        <p className="leer">{episode.problem ?? (episode.description === '' ? 'Diese Folge ist geplant. Es gibt noch keine Szenen.' : `${episode.description} Diese Folge ist geplant, es gibt noch keine Szenen.`)}</p>
      </>
    );
  }

  const approved = isApproved(notes, episode.key, scene);
  const here = notes.notes.filter((note) => note.episode === episode.key && note.scene === scene.id);
  const hereOpen = here.filter((note) => note.doneAt === null).length;
  const missing = missingImages([episode]);

  return (
    <>
      {head}
      {filmOpen && (
        <FilmPanel
          state={state}
          notes={notes}
          episode={episode}
          onSeek={showAt}
          onWatch={() => {
            showAt(0);
            toggle();
          }}
        />
      )}
      {editing && edit !== null && <RuleReport edit={edit} onGo={go} />}
      <div className="pult" ref={desk}>
        <nav className="streifen" ref={strip} aria-label="Szenen dieser Folge">
          {scenes.map((entry) => (
            <button type="button" key={entry.id} data-scene={entry.id} aria-current={entry.id === scene.id} aria-label={`Szene ${entry.id}: ${sceneName(entry)}`} onClick={() => go(entry.id)}>
              <ScenePicture scene={entry} title={episode.title} />
              <span className="mono">
                <span>{entry.id}</span>
                <span>
                  {edit !== null && (currentCheck(edit, entry.id)?.fehler.length ?? 0) > 0 && 'Regel '}
                  {entry.image.outdated && 'geändert '}
                  {openNotes(notes, episode.key, entry.id).length > 0 && `${openNotes(notes, episode.key, entry.id).length} offen `}
                  {isApproved(notes, episode.key, entry) && '✓'}
                </span>
              </span>
            </button>
          ))}
        </nav>
        <div>
          <div className={editing ? 'buehne buehne-still' : 'buehne'} onClick={annotate}>
            {film !== null && (
              <video
                ref={video}
                src={film.url}
                preload="metadata"
                playsInline
                hidden={!filmShown}
                onLoadedMetadata={(event) => {
                  event.currentTarget.currentTime = (film.starts[scene.id] ?? 0) + 0.05;
                }}
                onPlay={() => {
                  setPlaying(true);
                  setAtStart(false);
                }}
                onPause={() => setPlaying(false)}
                onTimeUpdate={onTime}
              />
            )}
            {scenePlay !== null && <ScenePlayer play={scenePlay} />}
            {scenePlay === null && (!filmShown || (atStart && !editing)) &&
              (editing && !before && preview !== null ? <EditStage key={scene.id} editor={editor} preview={preview} /> : <ScenePicture scene={scene} title={episode.title} />)}
            {editing && !playing && (editor.saving || editor.drawing) && (
              <span className="schild schild-offen" role="status">
                {editor.saving ? 'Wird gespeichert …' : 'Wird gezeichnet …'}
              </span>
            )}
            {!editing && !playing && scenePlay === null && here.filter((note) => note.doneAt === null).map((note) => <Pin key={note.number} note={note} onClick={() => document.getElementById(`anmerkung-${note.number}`)?.scrollIntoView({block: 'nearest'})} />)}
            {point !== null && (
              <span className="stift stift-neu" style={{left: `${point.x}%`, top: `${point.y}%`}} aria-hidden="true">
                +
              </span>
            )}
          </div>
          {scenePlay !== null && !scenePlay.voice && (
            <p className="klein" role="status">
              Zu dieser Szene gibt es noch keine Sprachaufnahme. Sie läuft ohne Stimme.
            </p>
          )}
          <div className="steuer reihe">
            {film !== null && (
              <button type="button" className="spiel" onClick={toggle}>
                {playing ? 'Anhalten' : 'Film abspielen'}
              </button>
            )}
            {(scene.kind === 'tafel' || scene.drawable) && (
              <button type="button" className="spiel" disabled={scenePlay === null && (state.busy || editor.saving)} onClick={() => (scenePlay === null ? void playScene() : setPlayed(null))}>
                {scenePlay === null ? 'Szene abspielen' : 'Szene schließen'}
              </button>
            )}
            <span className="gruppe pfeile">
              <button type="button" onClick={() => step(-1)} disabled={scene.id === scenes[0].id} aria-label="Vorige Szene">
                ←
              </button>
              <button type="button" onClick={() => step(1)} disabled={scene.id === scenes[scenes.length - 1].id} aria-label="Nächste Szene">
                →
              </button>
            </span>
            {film !== null && (
              <>
                <div className="zeitachse" onClick={onTimeline} title="An diese Stelle springen">
                  <span style={{width: `${(time / film.durationSec) * 100}%`}} />
                </div>
                <span className="mono">
                  {clock(time)} / {clock(film.durationSec)}
                </span>
                <div className="gruppe" hidden={editing}>
                  <button type="button" aria-pressed={filmShown} onClick={() => setShowFilm(true)}>
                    Film
                  </button>
                  <button
                    type="button"
                    aria-pressed={!filmShown}
                    onClick={() => {
                      video.current?.pause();
                      setShowFilm(false);
                    }}
                  >
                    Szenenbild
                  </button>
                </div>
              </>
            )}
            {editing && scene.image.outdated && scene.image.url !== null && (
              <button type="button" aria-pressed={before} onClick={() => setBefore(!before)}>
                Vorher
              </button>
            )}
            <button
              type="button"
              className={approved ? 'abnahme' : 'abnahme tun'}
              aria-pressed={approved}
              onClick={() =>
                void state.change(() => api.approveScene({episode: episode.key, scene: scene.id, state: approved ? null : scene.state})).then((saved) => {
                  if (saved && !approved) step(1);
                })
              }
            >
              {approved ? 'Abgenommen' : 'Szene passt'}
            </button>
          </div>
          <div className="szene-text">
            <h2>
              Szene {scene.id}: {sceneName(scene)}
            </h2>
            {editing && !playing && editor.scene !== null && editor.scene.saetze.length > 0 ? <SpokenText editor={editor} scene={editor.scene} /> : <p>{scene.text === '' ? (scene.kind === 'tafel' ? 'Diese Tafel zeigt nur Text.' : !scene.drawable ? 'Diese Szene ist noch nicht gezeichnet.' : 'Zu dieser Szene gibt es keinen gesprochenen Text.') : scene.text}</p>}
            {!editing && scene.image.outdated && <p className="klein">Das Szenenbild gehört zu einem älteren Stand der Szene.</p>}
            {scene.image.error !== null && <p className="befund">Das Bild ließ sich nicht berechnen: {scene.image.error}</p>}
          </div>
          <p className="reihe bilder-b">
            {missing > 0 && <span>Für {counted(missing, 'Szene', 'Szenen')} fehlt ein aktuelles Bild.</span>}
            <button type="button" className="text" disabled={state.busy} onClick={() => void state.renderImages(episode.key, missing === 0)}>
              {missing > 0 ? 'Bilder dieser Folge berechnen' : 'Bilder dieser Folge neu berechnen'}
            </button>
          </p>
        </div>
        <aside className="neben" aria-label={`Szene ${scene.id} bearbeiten`}>
          <div className="gruppe voll taetigkeit">
            <button type="button" aria-pressed={editing} onClick={() => setMode('aendern')}>
              Ändern
            </button>
            <button type="button" aria-pressed={!editing} onClick={() => setMode('anmerken')}>
              Anmerken {hereOpen > 0 && `(${hereOpen})`}
            </button>
          </div>
          {editing ? (
            <EditPanel key={scene.id} editor={editor} episode={episode} sceneId={scene.id} title={episode.title} />
          ) : (
            <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label className="feld-b">
              <strong>Anmerkung zu Szene {scene.id}</strong>
              <textarea ref={field} value={text} onChange={(event) => setText(event.target.value)} placeholder="Was soll anders werden?" maxLength={2000} required />
            </label>
            <p className="klein">
              {point === null ? (
                'Ein Klick ins Bild merkt sich die Stelle. Ohne Klick gilt die Anmerkung der ganzen Szene.'
              ) : (
                <>
                  Die Stelle im Bild ist markiert.{' '}
                  <button type="button" className="text" onClick={() => setPoint(null)}>
                    Ohne Stelle
                  </button>
                </>
              )}
            </p>
            <button type="submit" className="tun" disabled={text.trim() === ''}>
              Anmerkung speichern
            </button>
          </form>
          {here.map((note) => (
            <div id={`anmerkung-${note.number}`} key={note.number}>
              <NoteCard state={state} note={note} />
            </div>
          ))}
            </>
          )}
        </aside>
      </div>
    </>
  );
}
