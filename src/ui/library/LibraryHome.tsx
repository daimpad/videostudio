import {useDeferredValue, useMemo, useRef, useState} from 'react';
import {plainText, type LibraryEpisode, type LibraryNotes, type LibraryResponse, type LibraryScene} from '../../shared/library';
import {counted} from '../format';
import {lastPlace} from './lastPlace';
import {episodeName, ScenePicture, sceneName, Title} from './parts';
import {episodeHash} from './route';
import {SyncBar} from './SyncBar';
import type {LibraryState} from './useLibrary';
import {approvedCount, coverScene, missingImages, openNotes, sceneWall, shelves, type LibraryFilter, type Shelf} from './view';

/** Die Übersicht: weiterarbeiten, suchen, alle Serien als Regale oder alle Szenen als Wand. */

/** So viele Szenen zeigt die Wand auf einmal. */
const WALL_STEP = 120;

const OpenBadge = ({count}: {count: number}) => (count === 0 ? null : <span className="schild schild-offen">{count} offen</span>);

function EpisodeCard({episode, notes}: {episode: LibraryEpisode; notes: LibraryNotes}) {
  return (
    <a className="karte" href={episodeHash(episode.key)}>
      <ScenePicture scene={coverScene(episode)} title={episode.title}>
        <OpenBadge count={openNotes(notes, episode.key).length} />
        {episode.film !== null && <span className="schild schild-film">{episode.film.draft ? 'Entwurf' : 'Film fertig'}</span>}
      </ScenePicture>
      <p>
        <strong>{plainText(episode.title).replace(/\.$/, '')}</strong>
      </p>
      <small>
        {episode.label}, {episode.scenes.length === 0 ? 'geplant' : counted(episode.scenes.length, 'Szene', 'Szenen')}
      </small>
    </a>
  );
}

function ShelfRow({shelf, notes}: {shelf: Shelf; notes: LibraryNotes}) {
  const row = useRef<HTMLDivElement>(null);
  const turn = (step: number) => row.current?.scrollBy({left: step * row.current.clientWidth * 0.8, behavior: 'smooth'});
  return (
    <section className="serie">
      <div className="reihe zwischen">
        <h2>{shelf.name}</h2>
        {shelf.episodes.length > 3 && (
          <span className="gruppe pfeile">
            <button type="button" onClick={() => turn(-1)} aria-label={`${shelf.name}: zurückblättern`}>
              ←
            </button>
            <button type="button" onClick={() => turn(1)} aria-label={`${shelf.name}: weiterblättern`}>
              →
            </button>
          </span>
        )}
      </div>
      <div className="regal" ref={row}>
        {shelf.episodes.map((episode) => (
          <EpisodeCard key={episode.key} episode={episode} notes={notes} />
        ))}
      </div>
    </section>
  );
}

function SceneCard({episode, scene, notes}: {episode: LibraryEpisode; scene: LibraryScene; notes: LibraryNotes}) {
  return (
    <a className="karte" href={episodeHash(episode.key, scene.id)}>
      <ScenePicture scene={scene} title={episode.title}>
        <OpenBadge count={openNotes(notes, episode.key, scene.id).length} />
      </ScenePicture>
      <p>
        <strong>{sceneName(scene)}</strong>
      </p>
      <small>
        {episodeName(episode)}, Szene {scene.id}
      </small>
    </a>
  );
}

/** Wo es weitergeht: die zuletzt geöffnete Folge, solange es sie noch gibt. */
function Continue({library}: {library: LibraryResponse}) {
  const place = lastPlace();
  const episode = library.episodes.find((entry) => entry.key === place?.episode);
  if (episode === undefined || episode.scenes.length === 0) return null;
  const scene = episode.scenes.find((entry) => entry.id === place?.scene) ?? null;
  const href = episodeHash(episode.key, scene?.id);
  const open = openNotes(library.notes, episode.key).length;
  return (
    <section className="weiter">
      <a href={href} tabIndex={-1} aria-hidden="true">
        <ScenePicture scene={scene?.image.url != null ? scene : coverScene(episode)} title={episode.title} />
      </a>
      <div>
        <h1>
          <Title text={episode.title} />
        </h1>
        <p>
          {episodeName(episode)}. {approvedCount(library.notes, episode)} von {episode.scenes.length} Szenen abgenommen, {open === 0 ? 'keine Anmerkung' : counted(open, 'Anmerkung', 'Anmerkungen')} offen.
        </p>
      </div>
      <a className="knopf-b tun" href={href}>
        Weiterarbeiten
      </a>
    </section>
  );
}

/** Die Filter überstehen den Wechsel in eine Folge und zurück. */
let remembered: LibraryFilter & {scenes: boolean} = {query: '', open: false, planned: false, scenes: false};

export function LibraryHome({state, library}: {state: LibraryState; library: LibraryResponse}) {
  const [filter, setFilter] = useState(remembered);
  const [limit, setLimit] = useState(WALL_STEP);
  const {episodes, notes} = library;
  const change = (next: Partial<typeof filter>) => {
    remembered = {...filter, ...next};
    setFilter(remembered);
    setLimit(WALL_STEP);
  };
  const settled = useDeferredValue(filter);
  const rows = useMemo(() => (settled.scenes ? [] : shelves(episodes, notes, settled)), [episodes, notes, settled]);
  const wall = useMemo(() => (settled.scenes ? sceneWall(episodes, notes, settled) : []), [episodes, notes, settled]);
  const missing = useMemo(() => missingImages(episodes), [episodes]);
  const planned = useMemo(() => episodes.filter((episode) => episode.scenes.length === 0).length, [episodes]);

  return (
    <>
      <Continue library={library} />
      <SyncBar state={state} />
      <div className="such reihe">
        <input
          type="search"
          placeholder="Titel, Serie oder gesprochenes Wort"
          aria-label="Suchen"
          value={filter.query}
          onChange={(event) => change({query: event.target.value})}
        />
        <div className="gruppe">
          <button type="button" aria-pressed={!filter.scenes} onClick={() => change({scenes: false})}>
            Folgen
          </button>
          <button type="button" aria-pressed={filter.scenes} onClick={() => change({scenes: true})}>
            Szenen
          </button>
        </div>
        <label className="haken">
          <input type="checkbox" checked={filter.open} onChange={(event) => change({open: event.target.checked})} />
          Mit Anmerkungen
        </label>
        {!filter.scenes && planned > 0 && (
          <label className="haken">
            <input type="checkbox" checked={filter.planned} onChange={(event) => change({planned: event.target.checked})} />
            Geplante zeigen ({planned})
          </label>
        )}
      </div>
      {missing > 0 && !state.busy && (
        <div className="reihe zwischen fehlende">
          <p>
            Für {counted(missing, 'Szene', 'Szenen')} fehlt ein aktuelles Bild. Der Rechner zeichnet die Bilder selbst, je Folge dauert das etwa eine Minute.
          </p>
          <button type="button" onClick={() => void state.renderImages(null)}>
            Alle Bilder berechnen
          </button>
        </div>
      )}
      {settled.scenes ? (
        <>
          <p className="treffer">{counted(wall.length, 'Szene', 'Szenen')}</p>
          <div className="wand">
            {wall.slice(0, limit).map(({episode, scene}) => (
              <SceneCard key={`${episode.key}/${scene.id}`} episode={episode} scene={scene} notes={notes} />
            ))}
          </div>
          {wall.length > limit && (
            <button type="button" className="mehr" onClick={() => setLimit(limit + WALL_STEP)}>
              Weitere Szenen zeigen
            </button>
          )}
        </>
      ) : (
        rows.map((shelf) => <ShelfRow key={shelf.series} shelf={shelf} notes={notes} />)
      )}
      {rows.length === 0 && wall.length === 0 && (
        <p className="leer">Dazu gibt es nichts. Ein kürzeres Suchwort oder weniger Filter helfen weiter.</p>
      )}
    </>
  );
}
