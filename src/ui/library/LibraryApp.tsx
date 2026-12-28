import {useEffect, useState} from 'react';
import {plainText} from '../../shared/library';
import {BrandView} from './BrandView';
import {EpisodeView} from './EpisodeView';
import {LibraryHome} from './LibraryHome';
import {NotesView} from './NotesView';
import {BRAND_HASH, LIBRARY_HASH, NOTES_HASH, type LibraryRoute} from './route';
import {restartText} from './sync';
import {useLibrary, type LibraryState} from './useLibrary';
import './library.css';

/** Der Rahmen der Bibliothek: oben die Bereiche, darunter Übersicht, Folge, Anmerkungen oder Erscheinungsbild, unten der laufende Auftrag. */

/** Fragt nach dem Ordner der Erklärfilme, wenn das Studio ihn nicht selbst gefunden hat. */
function FolderForm({state}: {state: LibraryState}) {
  const [folder, setFolder] = useState('');
  return (
    <form
      className="ordner"
      onSubmit={(event) => {
        event.preventDefault();
        void state.saveFolder(folder);
      }}
    >
      <h1>Wo liegen die Erklärfilme?</h1>
      <p>Das Studio liest dort Serien, Folgen und Szenen. Es verändert darin nur, was Sie im Editor ändern.</p>
      <label className="feld-b">
        Ordner der Erklärfilme
        <input value={folder} onChange={(event) => setFolder(event.target.value)} placeholder="C:\Filme\erklaervideos" required />
      </label>
      <button type="submit" className="tun">
        Ordner übernehmen
      </button>
    </form>
  );
}

function JobLine({state}: {state: LibraryState}) {
  const {job} = state;
  const [asked, setAsked] = useState<string | null>(null);
  if (job === null || job.status !== 'laeuft') return null;
  return (
    <div className="auftragszeile" role="status">
      <div className="reihe zwischen">
        <strong>{job.label}</strong>
        <span className="reihe">
          {job.stage ?? 'Wird vorbereitet'}
          {job.cancellable && (
            <button type="button" className="text" disabled={asked === job.id} onClick={() => {
              setAsked(job.id);
              void state.cancel();
            }}>
              Abbrechen
            </button>
          )}
        </span>
      </div>
      <progress max={100} value={job.percent ?? undefined} aria-label={`Fortschritt: ${job.label}`} />
    </div>
  );
}

const TITLES = {anmerkungen: 'Anmerkungen', erscheinungsbild: 'Erscheinungsbild', bibliothek: 'Bibliothek', folge: 'Bibliothek'} as const;

export function LibraryApp({route}: {route: LibraryRoute}) {
  const state = useLibrary();
  const {library} = state;
  const open = library?.notes.notes.filter((note) => note.doneAt === null).length ?? 0;
  const episode = route.view === 'folge' ? (library?.episodes.find((entry) => entry.key === route.episode) ?? null) : null;
  const page = route.view === 'folge' ? route.episode : route.view;

  useEffect(() => {
    document.title = episode !== null ? `${plainText(episode.title)} – VideoStudio` : `${TITLES[route.view]} – VideoStudio`;
  }, [episode, route.view]);
  useEffect(() => {
    window.scrollTo({top: 0});
  }, [page]);

  const restart = restartText(state.sync?.restart ?? 'nein');
  let content;
  if (library === null) content = <p>Die Bibliothek wird gelesen …</p>;
  else if (library.folder === null) content = <FolderForm state={state} />;
  else if (route.view === 'anmerkungen') content = <NotesView state={state} library={library} />;
  else if (route.view === 'erscheinungsbild') content = <BrandView state={state} />;
  else if (route.view === 'bibliothek') content = <LibraryHome state={state} library={library} />;
  else if (episode !== null) content = <EpisodeView key={episode.key} state={state} library={library} episode={episode} sceneId={route.scene} />;
  else {
    content = (
      <p className="leer">
        Diese Folge gibt es nicht mehr. <a href={LIBRARY_HASH}>Zur Bibliothek</a>
      </p>
    );
  }

  return (
    <div className={state.busy ? 'bibliothek laeuft' : 'bibliothek'}>
      <header>
        <a className="marke-b" href={LIBRARY_HASH}>
          VideoStudio
        </a>
        <nav aria-label="Bereiche">
          <a href={LIBRARY_HASH} aria-current={route.view === 'bibliothek' || route.view === 'folge' ? 'page' : undefined}>
            Bibliothek
          </a>
          <a href={NOTES_HASH} aria-current={route.view === 'anmerkungen' ? 'page' : undefined}>
            Anmerkungen {open > 0 && <b>{open}</b>}
          </a>
          <a href={BRAND_HASH} aria-current={route.view === 'erscheinungsbild' ? 'page' : undefined}>
            Erscheinungsbild
          </a>
          <a className="leise" href="#/">
            Videos und Montagen
          </a>
        </nav>
      </header>
      <main className={route.view === 'erscheinungsbild' ? 'randlos' : undefined}>
        {state.missing.length > 0 && (
          <div className="befund">
            <p>Zum Zeichnen der Szenen fehlt auf diesem Rechner noch etwas. Diese Befehle richten es ein:</p>
            <pre>{state.missing.join('\n')}</pre>
          </div>
        )}
        {restart !== null && (
          <div className="befund" role="status">
            <p>{restart}</p>
          </div>
        )}
        {content}
      </main>
      <div className="unten">
        {state.messages.map((message) => (
          <div key={message.id} className={`nachricht nachricht-${message.kind}`} role={message.kind === 'fehler' ? 'alert' : 'status'}>
            <p>{message.text}</p>
            <button type="button" className="text" onClick={() => state.dismiss(message.id)}>
              Schließen
            </button>
          </div>
        ))}
      </div>
      <JobLine state={state} />
    </div>
  );
}
