import {useState} from 'react';
import {handoverText, plainText, type LibraryResponse} from '../../shared/library';
import {NoteCard} from './NoteCard';
import {episodeName, Pin, ScenePicture} from './parts';
import {episodeHash, LIBRARY_HASH} from './route';
import type {LibraryState} from './useLibrary';

/** Alle Anmerkungen an einer Stelle, mit der Übergabe als Text. */
export function NotesView({state, library}: {state: LibraryState; library: LibraryResponse}) {
  const [showDone, setShowDone] = useState(false);
  const {notes, episodes} = library;
  const open = notes.notes.filter((note) => note.doneAt === null);
  const done = notes.notes.length - open.length;
  const place = new Map(episodes.map((episode, index) => [episode.key, index]));
  const listed = [...(showDone ? notes.notes : open)].sort((a, b) => (place.get(a.episode) ?? Infinity) - (place.get(b.episode) ?? Infinity) || a.number - b.number);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(handoverText(notes, episodes));
      state.say('ok', 'Die offenen Anmerkungen liegen in der Zwischenablage.');
    } catch {
      state.say('fehler', 'Der Browser lässt das Kopieren nicht zu. Bitte „Als Datei speichern“ benutzen.');
    }
  };

  return (
    <>
      <div className="reihe zwischen">
        <h1>Anmerkungen</h1>
        <div className="reihe">
          {done > 0 && (
            <label className="haken">
              <input type="checkbox" checked={showDone} onChange={(event) => setShowDone(event.target.checked)} />
              Erledigte zeigen ({done})
            </label>
          )}
          {open.length > 0 && (
            <>
              <a className="knopf-b" href="/api/library/anmerkungen.md" download="anmerkungen.md">
                Als Datei speichern
              </a>
              <button type="button" className="tun" onClick={() => void copy()}>
                Für die Bearbeitung kopieren
              </button>
            </>
          )}
        </div>
      </div>
      {listed.length === 0 && (
        <p className="leer liste">
          Zurzeit ist keine Anmerkung offen. In einer Folge entsteht eine mit einem Klick ins Bild. <a href={LIBRARY_HASH}>Zur Bibliothek</a>
        </p>
      )}
      <div className="liste">
        {listed.map((note) => {
          const episode = episodes.find((entry) => entry.key === note.episode);
          const scene = episode?.scenes.find((entry) => entry.id === note.scene) ?? null;
          return (
            <div className="zeile-b" key={note.number}>
              <a href={episodeHash(note.episode, note.scene)} aria-label={`Szene ${note.scene} öffnen`}>
                <ScenePicture scene={scene} title={episode?.title ?? note.episode}>
                  <Pin note={note} />
                </ScenePicture>
              </a>
              <NoteCard state={state} note={note}>
                <small>
                  {episode === undefined ? note.episode : `${episodeName(episode)}: ${plainText(episode.title)}`} Szene {note.scene}
                </small>
              </NoteCard>
            </div>
          );
        })}
      </div>
    </>
  );
}
