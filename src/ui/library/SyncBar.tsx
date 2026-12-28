import {useEffect} from 'react';
import {noChanges} from '../../shared/librarySync';
import {syncText} from './sync';
import type {LibraryState} from './useLibrary';

/** Eigene Änderungen auf GitHub sichern und den neuesten Stand holen. */
export function SyncBar({state}: {state: LibraryState}) {
  const {sync, busy, readSync} = state;
  // Beim Öffnen der Übersicht und nach jedem Auftrag: Im Editor kann inzwischen etwas geändert sein.
  useEffect(() => {
    if (!busy) void readSync();
  }, [busy, readSync]);
  if (sync === null || !sync.possible) return null;
  const open = !noChanges(sync.unsaved);
  return (
    <div className="reihe zwischen stand">
      <p>{syncText(sync)}</p>
      <span className="reihe">
        {open && (
          <button type="button" disabled={busy} onClick={() => void state.saveChanges()}>
            Änderungen sichern
          </button>
        )}
        <button type="button" className="text" disabled={busy} onClick={() => void state.updateStudio()}>
          Neuesten Stand holen
        </button>
      </span>
    </div>
  );
}
