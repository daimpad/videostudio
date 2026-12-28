import type {ReactNode} from 'react';
import {plainText, type LibraryEpisode, type LibraryNote, type LibraryScene} from '../../shared/library';
import {titleParts} from './view';

/** Kleine Bausteine, die mehrere Ansichten der Bibliothek benutzen. */

export function Title({text}: {text: string}) {
  return <>{titleParts(text).map((part, index) => (part.marked ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>))}</>;
}

/** Das Bild einer Szene. Solange es keines gibt, steht dort, was zu sehen sein wird. */
export function ScenePicture({scene, title, children}: {scene: LibraryScene | null; title: string; children?: ReactNode}) {
  return (
    <div className="bild">
      {scene?.image.url != null ? (
        <img src={scene.image.url} alt="" loading="lazy" />
      ) : (
        <div className="tafel">
          <span>
            <Title text={scene === null ? title : scene.lines.join(' ') || (scene.section === '' && scene.note === '' ? title : sceneName(scene))} />
          </span>
        </div>
      )}
      {children}
    </div>
  );
}

export const episodeName = (episode: LibraryEpisode) => `${episode.seriesName}, ${episode.label}`;

/** Worum es in einer Szene geht, in einer Zeile. Vermerke in eckigen Klammern am Ende gehören der Redaktion. */
export const sceneName = (scene: LibraryScene) => plainText(scene.note || scene.lines.join(' ') || scene.section || `Szene ${scene.id}`).replace(/(\s*(\[[^\]]*\]|\(E-\d+\)))+$/, '');

export function Pin({note, onClick}: {note: LibraryNote; onClick?: () => void}) {
  if (note.point === null) return null;
  const style = {left: `${note.point.x}%`, top: `${note.point.y}%`};
  return onClick === undefined ? (
    <span className="stift" style={style} aria-hidden="true">
      {note.number}
    </span>
  ) : (
    <button type="button" className="stift" style={style} onClick={onClick} title={note.text} aria-label={`Anmerkung ${note.number} zeigen`}>
      {note.number}
    </button>
  );
}
