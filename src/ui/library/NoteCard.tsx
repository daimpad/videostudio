import {useState, type ReactNode} from 'react';
import type {LibraryNote} from '../../shared/library';
import {api} from '../api';
import type {LibraryState} from './useLibrary';

/** Eine Anmerkung zum Lesen, Ändern, Erledigen und Löschen. */
export function NoteCard({state, note, children}: {state: LibraryState; note: LibraryNote; children?: ReactNode}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const done = note.doneAt !== null;

  if (draft !== null) {
    return (
      <form
        className="anmerk"
        onSubmit={(event) => {
          event.preventDefault();
          void state.change(() => api.changeLibraryNote(note.number, {text: draft})).then((saved) => saved && setDraft(null));
        }}
      >
        <textarea value={draft} onChange={(event) => setDraft(event.target.value)} aria-label={`Anmerkung ${note.number}`} maxLength={2000} autoFocus required />
        <div className="reihe">
          <button type="submit" className="tun">
            Speichern
          </button>
          <button type="button" onClick={() => setDraft(null)}>
            Abbrechen
          </button>
        </div>
      </form>
    );
  }
  return (
    <article className={`anmerk${done ? ' anmerk-erledigt' : ''}`}>
      <p>
        <span className="nr">{note.number}</span> <span className="wortlaut">{note.text}</span>
      </p>
      {children}
      <div className="reihe">
        <button type="button" className="text" onClick={() => void state.change(() => api.changeLibraryNote(note.number, {done: !done}))}>
          {done ? 'Wieder öffnen' : 'Erledigt'}
        </button>
        <button type="button" className="text" onClick={() => setDraft(note.text)}>
          Bearbeiten
        </button>
        <button type="button" className="text" onBlur={() => setRemoving(false)} onClick={() => (removing ? void state.change(() => api.removeLibraryNote(note.number)) : setRemoving(true))}>
          {removing ? 'Wirklich löschen?' : 'Löschen'}
        </button>
      </div>
    </article>
  );
}
