import {useState} from 'react';
import type {FilmFinding, LibraryEpisode, LibraryFilm, LibraryNotes} from '../../shared/library';
import {counted, dateTime} from '../format';
import type {LibraryState} from './useLibrary';
import {beforeRender, findingSeconds} from './view';

/** Den Film einer Folge rendern: was vorher auffällt, Entwurf oder fertiger Film, danach das Ergebnis der Prüfung. */
export function FilmPanel({state, notes, episode, onSeek, onWatch}: {state: LibraryState; notes: LibraryNotes; episode: LibraryEpisode; onSeek: (seconds: number) => void; onWatch: () => void}) {
  const [draft, setDraft] = useState(true);
  const {blocked, hints} = beforeRender(notes, episode);
  const running = state.busy && state.job?.kind === 'erklaerfilm';
  const result = state.film !== null && state.film.profile === null && state.film.episode === episode.key ? state.film : null;
  return (
    <section className="filmfeld" aria-label="Film rendern">
      <div>
        <h2>Film rendern</h2>
        {blocked !== null ? (
          <p className="befund">{blocked}</p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void state.renderFilm(episode.key, draft);
            }}
          >
            <fieldset disabled={state.busy}>
              <legend className="nur-vorlesen">Fassung</legend>
              <label>
                <input type="radio" name="fassung" checked={draft} onChange={() => setDraft(true)} />
                <span>
                  <strong>Entwurf</strong>
                  Halbe Auflösung, zum Ansehen und Anhören.
                </span>
              </label>
              <label>
                <input type="radio" name="fassung" checked={!draft} onChange={() => setDraft(false)} />
                <span>
                  <strong>Fertiger Film</strong>
                  Volle Auflösung, mit Untertiteldateien, getrennten Tonspuren und Prüfung. Dauert deutlich länger.
                </span>
              </label>
            </fieldset>
            <button type="submit" className="tun" disabled={state.busy}>
              {running ? 'Wird gerendert …' : 'Rendern starten'}
            </button>
            <p className="klein">Gerendert wird auf diesem Rechner, einschließlich der Hintergrundmusik. Szenen ohne Änderung werden nicht neu gezeichnet. Solange es läuft, sollte der Rechner nichts anderes Schweres tun.</p>
          </form>
        )}
      </div>
      <div>
        <h2>Vor dem Rendern</h2>
        {hints.length === 0 ? <p>Alle Szenen sind vertont und abgenommen, keine Anmerkung ist offen.</p> : <ul>{hints.map((hint) => <li key={hint}>{hint}</li>)}</ul>}
        {episode.film !== null && <FilmResult film={episode.film} onSeek={onSeek} onWatch={onWatch} />}
        {result !== null && (
          <>
            <p>
              Gespeichert unter <code>{result.file}</code>
            </p>
            {result.checkProblem !== null && <p className="befund">Der Film ist fertig, ließ sich aber nicht prüfen: {result.checkProblem}</p>}
            {result.warnings.length > 0 && (
              <details>
                <summary>{counted(result.warnings.length, 'Hinweis', 'Hinweise')} vom Rendern</summary>
                <ul>{result.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
              </details>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function FilmResult({film, onSeek, onWatch}: {film: LibraryFilm; onSeek: (seconds: number) => void; onWatch: () => void}) {
  const {check} = film;
  return (
    <>
      <h2>Zuletzt gerendert</h2>
      <p>
        {film.draft ? 'Entwurf' : 'Fertiger Film'}, {dateTime(film.createdAt)}.{' '}
        {check !== null && (check.fehler.length === 0 ? 'Die Prüfung hat keinen Fehler gefunden.' : `Die Prüfung hat ${counted(check.fehler.length, 'Fehler', 'Fehler')} gefunden.`)}
      </p>
      <p>
        <button type="button" onClick={onWatch}>
          Film ansehen
        </button>
      </p>
      {check !== null && check.fehler.length > 0 && <Findings list={check.fehler} onSeek={onSeek} />}
      {check !== null && check.hinweise.length > 0 && (
        <details>
          <summary>{counted(check.hinweise.length, 'Hinweis', 'Hinweise')} zum Ansehen</summary>
          <Findings list={check.hinweise} onSeek={onSeek} />
        </details>
      )}
    </>
  );
}

function Findings({list, onSeek}: {list: readonly FilmFinding[]; onSeek: (seconds: number) => void}) {
  return (
    <ul>
      {list.map(({zeit, text}, index) => {
        const seconds = findingSeconds(zeit);
        return (
          <li key={index}>
            {seconds !== null && (
              <button type="button" className="text" onClick={() => onSeek(seconds)} aria-label={`Zur Stelle ${zeit} im Film`}>
                {zeit}
              </button>
            )}{' '}
            {text}
          </li>
        );
      })}
    </ul>
  );
}
