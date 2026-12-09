import type {MontageBundle} from '../../shared/api';
import {OUTPUT_FORMAT} from '../../shared/format';
import {api} from '../api';
import {Banner, Button} from '../controls';
import {isRenderJobResult, qcNotices, renderNotices} from '../exportResult';
import {counted} from '../format';
import type {MontageMonitorState} from '../MontageMonitor';
import type {Studio} from '../useStudio';
import {Result} from './ExportSection';

/**
 * Bereich "Export" einer Montage: einen Entwurf zum Ansehen und Anhören rendern, nach der Freigabe das fertige Video
 * exportieren, die Ergebnisse ansehen. Das Rendern läuft als Auftrag mit Fortschritt wie bei einem einzelnen Video.
 */
export function MontageExportSection({studio, bundle, monitor}: {studio: Studio; bundle: MontageBundle; monitor: MontageMonitorState}) {
  const slug = bundle.montage.id;
  const check = monitor.preview?.check ?? null;
  const errors = check?.errors ?? 0;
  const showable = check !== null && check.timeline !== null;
  /** Die Freigabe gilt für genau das, was zu sehen ist. Nur dann entsteht ein fertiges Video. */
  const approved = monitor.preview?.approved ?? false;
  const ownJob = studio.busy && studio.job !== null && studio.job.project === slug ? studio.job.kind : null;

  const render = async (quality: 'entwurf' | 'final') => {
    const finished = await studio.runJob(() => api.renderMontage(slug, quality));
    if (finished === null || finished.status !== 'fertig' || !isRenderJobResult(finished.result)) return;
    for (const notice of renderNotices(finished.result, quality)) studio.say(notice.kind, notice.text);
  };

  const checkQuality = async (fileName: string) => {
    const finished = await studio.runJob(() => api.checkMontageQuality(slug, fileName));
    if (finished === null || finished.status !== 'fertig' || !isRenderJobResult(finished.result)) return;
    for (const notice of qcNotices(finished.result)) studio.say(notice.kind, notice.text);
  };
  const resultProps = {busy: studio.busy, onCheck: (fileName: string) => void checkQuality(fileName)};

  const finals = bundle.outputs.filter((output) => output.kind === 'final');
  const drafts = bundle.outputs.filter((output) => output.kind !== 'final');

  return (
    <section className="block">
      <h2>Export</h2>
      <p className="vorspann">
        Hochkant 9:16 · {OUTPUT_FORMAT.width} × {OUTPUT_FORMAT.height} · {OUTPUT_FORMAT.fps} Bilder/s · MP4 (H.264, AAC). Die Clips werden nur gelesen.
      </p>

      {!showable && <Banner kind="hinweis">Die Schnittliste lässt sich so noch nicht rendern. Was fehlt, steht im Bereich Schnittliste.</Banner>}
      {showable && errors > 0 && (
        <Banner kind="hinweis">
          Die Prüfung meldet {counted(errors, 'Fehler', 'Fehler')}. Damit entsteht kein fertiges Video. Ein Entwurf zum Anhören geht.{' '}
          <button type="button" className="textknopf" onClick={() => studio.setMontageStep('schnittliste')}>
            Zur Schnittliste
          </button>
        </Banner>
      )}
      {showable && errors === 0 && !approved && (
        <Banner kind="ruhig">
          Die Schnittliste ist nicht freigegeben. Ohne Freigabe exportiert das Studio kein fertiges Video, nur einen gekennzeichneten Entwurf.{' '}
          <button type="button" className="textknopf" onClick={() => studio.setMontageStep('schnittliste')}>
            Zur Freigabe
          </button>
        </Banner>
      )}

      <div className="aktionen">
        <div className="aktion">
          <Button disabled={studio.busy || !showable} onClick={() => void render('entwurf')}>
            Entwurf rendern
          </Button>
          <p className="feld-hinweis">
            Halbe Auflösung ({OUTPUT_FORMAT.width / 2} × {OUTPUT_FORMAT.height / 2}), schnell fertig, mit allen Tonspuren gemischt. Ohne Freigabe ist das Bild als Entwurf gekennzeichnet. Die
            Lautheit wird erst im fertigen Video angeglichen: Der Entwurf ist insgesamt etwas lauter oder leiser.
          </p>
        </div>
        <div className="aktion">
          <Button variant="haupt" disabled={studio.busy || !approved} onClick={() => void render('final')}>
            Fertiges Video exportieren
          </Button>
          <p className="feld-hinweis">
            Volle Auflösung, Ton gemischt und in der Lautheit angeglichen. Danach wird die fertige Datei geprüft: Format, Ton, Bild, Untertitel und Einblendungen. Vorhandene Exporte bleiben
            erhalten, jeder bekommt eine neue Nummer.
          </p>
        </div>
      </div>

      {studio.busy && (
        <p className="zeile-hinweis" role="status">
          {ownJob === 'export'
            ? 'Die Montage wird gerendert. Der Fortschritt steht unten am Rand.'
            : ownJob === 'pruefung'
              ? 'Das Video wird geprüft. Der Fortschritt steht unten am Rand.'
              : 'Gerade läuft ein anderer Auftrag. Danach lässt sich rendern.'}
        </p>
      )}

      <h3>Fertige Videos</h3>
      {finals.length === 0 ? <p className="leer">Noch kein fertiges Video.</p> : <ul className="ergebnisse">{finals.map((output) => <Result key={output.fileName} output={output} {...resultProps} />)}</ul>}
      <div className="zeile">
        <Button onClick={() => void studio.attempt(() => api.openMontageFolder(slug, 'output'))}>Ergebnisordner öffnen</Button>
      </div>

      <h3>Entwürfe</h3>
      {drafts.length === 0 ? <p className="leer">Noch kein Entwurf.</p> : <ul className="ergebnisse">{drafts.map((output) => <Result key={output.fileName} output={output} {...resultProps} />)}</ul>}
      {drafts.length > 0 && (
        <div className="zeile">
          <Button variant="still" onClick={() => void studio.attempt(() => api.openMontageFolder(slug, 'entwuerfe'))}>
            Ordner der Entwürfe öffnen
          </Button>
        </div>
      )}
    </section>
  );
}
