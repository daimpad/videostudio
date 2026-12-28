import {useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import type {Motif, SceneEdit} from '../../shared/libraryEdit';
import {counted} from '../format';
import {motifsFor} from './editing';

/** Motiv wählen: suchen nach Name, Nummer, Zweck oder Beschreibung. Zur Wahl steht nur, was zur Szene passt. */

/** So viele stehen auf einmal da. Die Suche ist schneller als jede längere Liste. */
const SHOWN = 60;

export function MotifPicker({scene, motifs, onPick, onClose}: {scene: SceneEdit; motifs: readonly Motif[]; onPick: (motif: Motif) => void; onClose: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const wanted = useDeferredValue(query);
  const found = useMemo(() => motifsFor(scene, motifs, wanted), [scene, motifs, wanted]);
  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog ref={dialog} className="wahl" aria-labelledby="motiv-wahl" onClose={onClose}>
      <div className="reihe zwischen">
        <h2 id="motiv-wahl">Motiv wählen</h2>
        <button type="button" onClick={() => dialog.current?.close()}>
          Schließen
        </button>
      </div>
      <label className="feld-b">
        Suchen nach Name, Nummer oder dem, was das Motiv sagt
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Eisberg, Stillstand, 138" autoFocus />
      </label>
      <p className="klein" role="status">
        {counted(found.length, 'Motiv passt', 'Motive passen')} zu dieser Szene{found.length > SHOWN ? `, die ersten ${SHOWN} stehen hier.` : '.'}
        {scene.buehne && ' Auf einer Bühne geht nur, was an einer Figur oder einem Ding ansetzt.'}
      </p>
      <ul className="motive">
        {found.slice(0, SHOWN).map((motif) => (
          <li key={motif.id}>
            <button type="button" aria-pressed={scene.effekt?.art === motif.id} onClick={() => onPick(motif)}>
              <span className="mono">{motif.nr}</span>
              <span>
                <strong>{motif.name}</strong>
                <br />
                {motif.text || motif.zweck}
                {motif.zusage && (
                  <>
                    <br />
                    <em>Zeigt ein Tier oder Wesen, das je Film zu entscheiden ist.</em>
                  </>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
