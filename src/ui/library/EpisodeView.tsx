import {useCallback, useEffect, useRef, useState, type MouseEvent} from 'react';
import {isApproved, type LibraryEpisode, type LibraryResponse, type LibraryScene} from '../../shared/library';
import {api} from '../api';
import {clock, counted} from '../format';
import {rememberPlace} from './lastPlace';
import {NoteCard} from './NoteCard';
import {Pin, ScenePicture, sceneName, Title} from './parts';
import {episodeHash, LIBRARY_HASH} from './route';
import type {LibraryState} from './useLibrary';
import {approvedCount, missingImages, openNotes, pointIn, sceneAt, sceneBeside} from './view';

/** Eine Folge: Film oder Szenenbild ansehen, ins Bild klicken und anmerken, Szene für Szene abnehmen. */

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]') !== null;
const isControl = (target: EventTarget | null) => target instanceof HTMLElement && target.closest('button, a, summary') !== null;

export function EpisodeView({state, library, episode, sceneId}: {state: LibraryState; library: LibraryResponse; episode: LibraryEpisode; sceneId: string | null}) {
  const {scenes, film} = episode;
  const {notes} = library;
  const scene: LibraryScene | null = scenes.find((entry) => entry.id === sceneId) ?? scenes[0] ?? null;
  const [showFilm, setShowFilm] = useState(film !== null);
  const [playing, setPlaying] = useState(false);
  /** Der Film steht am Anfang einer Szene. Dort ist die Bühne noch leer, deshalb liegt bis zum Abspielen das Szenenbild darüber. */
  const [atStart, setAtStart] = useState(true);
  const [time, setTime] = useState(0);
  const [point, setPoint] = useState<{x: number; y: number} | null>(null);
  const [text, setText] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  /** Die Szene, zu der der Film von selbst gelaufen ist. Zu ihr wird nicht gesprungen. */
  const reached = useRef<string | null>(null);
  const filmShown = film !== null && showFilm;

  // Der Wechsel der Szene soll den Verlauf des Browsers nicht füllen: Zurück führt zur Übersicht.
  const go = useCallback((id: string) => window.location.replace(episodeHash(episode.key, id)), [episode.key]);

  useEffect(() => {
    if (scene === null) return;
    rememberPlace({episode: episode.key, scene: scene.id});
    setPoint(null);
    // Nur der Streifen rückt nach, die Seite selbst bleibt stehen.
    const [row, card] = [strip.current, strip.current?.querySelector<HTMLElement>(`[data-scene="${CSS.escape(scene.id)}"]`)];
    if (row != null && card != null) row.scrollLeft = card.offsetLeft - row.offsetLeft - (row.clientWidth - card.clientWidth) / 2;
    if (reached.current === scene.id) return;
    reached.current = scene.id;
    setAtStart(true);
    const start = film?.starts[scene.id];
    if (video.current !== null && start !== undefined) video.current.currentTime = start + 0.05;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur der Wechsel der Szene zählt
  }, [scene?.id, episode.key, film]);

  const toggle = useCallback(() => {
    const player = video.current;
    if (player === null) return;
    if (player.paused) {
      setShowFilm(true);
      setPoint(null);
      void player.play().catch(() => state.say('fehler', 'Der Film lässt sich nicht abspielen. Liegt die Datei noch im Ordner output?'));
    } else player.pause();
  }, [state]);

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
    const seconds = (pointIn(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY).x / 100) * film.durationSec;
    const target = sceneAt(film, scenes, seconds);
    setShowFilm(true);
    if (target !== null) {
      reached.current = target.id;
      go(target.id);
    }
    setAtStart(false);
    video.current.currentTime = seconds;
  };

  const annotate = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('.stift') !== null) return;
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
        {scenes.length > 0 && (
          <p>
            {approvedCount(notes, episode)} von {scenes.length} Szenen abgenommen
          </p>
        )}
      </div>
      <p>
        {episode.seriesName}, {episode.label}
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
  const missing = missingImages([episode]);

  return (
    <>
      {head}
      <div className="pult">
        <div>
          <div className="buehne" onClick={annotate}>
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
            {(!filmShown || atStart) && <ScenePicture scene={scene} title={episode.title} />}
            {!playing && here.filter((note) => note.doneAt === null).map((note) => <Pin key={note.number} note={note} onClick={() => document.getElementById(`anmerkung-${note.number}`)?.scrollIntoView({block: 'nearest'})} />)}
            {point !== null && (
              <span className="stift stift-neu" style={{left: `${point.x}%`, top: `${point.y}%`}} aria-hidden="true">
                +
              </span>
            )}
          </div>
          <div className="steuer reihe">
            {film !== null && (
              <button type="button" className="spiel" onClick={toggle}>
                {playing ? 'Anhalten' : 'Abspielen'}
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
                <div className="gruppe">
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
            <p>{scene.text === '' ? (scene.kind === 'tafel' ? 'Diese Tafel zeigt nur Text.' : !scene.drawable ? 'Diese Szene ist noch nicht gezeichnet.' : 'Zu dieser Szene gibt es keinen gesprochenen Text.') : scene.text}</p>
            {scene.image.outdated && <p className="klein">Das Szenenbild gehört zu einem älteren Stand der Szene.</p>}
            {scene.image.error !== null && <p className="befund">Das Bild ließ sich nicht berechnen: {scene.image.error}</p>}
          </div>
          <div className="streifen" ref={strip}>
            {scenes.map((entry) => (
              <button type="button" key={entry.id} data-scene={entry.id} aria-current={entry.id === scene.id} aria-label={`Szene ${entry.id}: ${sceneName(entry)}`} onClick={() => go(entry.id)}>
                <ScenePicture scene={entry} title={episode.title} />
                <span className="mono">
                  <span>{entry.id}</span>
                  <span>
                    {openNotes(notes, episode.key, entry.id).length > 0 && `${openNotes(notes, episode.key, entry.id).length} offen `}
                    {isApproved(notes, episode.key, entry) && '✓'}
                  </span>
                </span>
              </button>
            ))}
          </div>
          <p className="reihe bilder-b">
            {missing > 0 && <span>Für {counted(missing, 'Szene', 'Szenen')} fehlt ein aktuelles Bild.</span>}
            <button type="button" className="text" disabled={state.busy} onClick={() => void state.renderImages(episode.key, missing === 0)}>
              {missing > 0 ? 'Bilder dieser Folge berechnen' : 'Bilder dieser Folge neu berechnen'}
            </button>
          </p>
        </div>
        <aside className="neben" aria-label="Anmerkungen zu dieser Szene">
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
        </aside>
      </div>
    </>
  );
}
