import {useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import type {Motif, SceneEdit} from '../../shared/libraryEdit';
import {counted} from '../format';
import {motifGroups, motifsFor} from './editing';

/** Motiv wählen: nach dem Bild, dazu suchen nach Name, Nummer, Zweck oder Beschreibung. Zur Wahl steht nur, was zur Szene passt. */

/** So viele stehen auf einmal da, je Druck auf „Weitere zeigen“ noch einmal so viele. */
const SHOWN = 60;

/** Das kleine Bild am Höhepunkt des Motivs liegt fertig im Repository des Erscheinungsbilds. Ein ganz neues Motiv hat noch keines. */
function MotifPicture({motif}: {motif: Motif}) {
  const [missing, setMissing] = useState(false);
  return <span className="bild">{missing ? <span className="klein">Noch kein Bild</span> : <img src={`/nozilla-ci/project/effekte/bilder/${motif.id}.webp`} alt="" width={320} height={180} loading="lazy" onError={() => setMissing(true)} />}</span>;
}

export function MotifPicker({scene, motifs, onPick, onClose}: {scene: SceneEdit; motifs: readonly Motif[]; onPick: (motif: Motif) => void; onClose: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [shown, setShown] = useState(SHOWN);
  const wanted = useDeferredValue(query);
  const groups = useMemo(() => motifGroups(motifsFor(scene, motifs, '')), [scene, motifs]);
  const found = useMemo(() => motifsFor(scene, motifs, wanted, group), [scene, motifs, wanted, group]);
  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => setShown(SHOWN), [wanted, group]);

  return (
    <dialog ref={dialog} className="wahl" aria-labelledby="motiv-wahl" onClose={onClose}>
      <div className="wahl-kopf">
        <div className="reihe zwischen">
          <h2 id="motiv-wahl">Motiv wählen</h2>
          <button type="button" onClick={() => dialog.current?.close()}>
            Schließen
          </button>
        </div>
        <div className="wahl-suche">
          <label className="feld-b">
            Suchen nach Name, Nummer oder dem, was das Motiv sagt
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Eisberg, Stillstand, 138" autoFocus />
          </label>
          <label className="feld-b">
            Gruppe
            <select value={group} onChange={(event) => setGroup(event.target.value)}>
              <option value="">Alle Gruppen</option>
              {groups.map(({name, count}) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="klein" role="status">
          {counted(found.length, 'Motiv passt', 'Motive passen')} zu dieser Szene{found.length > shown ? `, die ersten ${shown} stehen hier.` : '.'}
          {scene.buehne && ' Auf einer Bühne geht nur, was an einer Figur oder einem Ding ansetzt.'}
        </p>
      </div>
      <ul className="motive">
        {found.slice(0, shown).map((motif) => (
          <li key={motif.id}>
            <button type="button" title={motif.text || motif.zweck} aria-pressed={scene.effekt?.art === motif.id} onClick={() => onPick(motif)}>
              <MotifPicture motif={motif} />
              <span className="motiv-text">
                <span className="mono">{motif.nr}</span> <strong>{motif.name}</strong>
                <span className="klein">{motif.text || motif.zweck}</span>
                {motif.zusage && <em className="klein">Zeigt ein Tier oder Wesen, das je Film zu entscheiden ist.</em>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {found.length > shown && (
        <button type="button" onClick={() => setShown(shown + SHOWN)}>
          Weitere zeigen
        </button>
      )}
    </dialog>
  );
}
