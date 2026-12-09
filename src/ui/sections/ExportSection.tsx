import {useState} from 'react';
import type {OutputFile, ProjectBundle, QcSummary, RenderRequest} from '../../shared/api';
import {OUTPUT_FORMAT} from '../../shared/format';
import type {QcStatus} from '../../shared/qc';
import {api} from '../api';
import {Banner, Button, Field, Select} from '../controls';
import {isRenderJobResult, qcNotices, renderNotices} from '../exportResult';
import {dateTime, duration, fileSize} from '../format';
import {nothingToCut} from '../steps';
import type {Studio} from '../useStudio';

/** Bereich 5: Vorschau rendern, das fertige Video exportieren und die Ergebnisse ansehen. */

const KIND_LABELS: Record<OutputFile['kind'], string> = {final: 'Fertiges Video', entwurf: 'Entwurf', schnittvorschau: 'Schnittvorschau'};
const CUT_LABELS = {freigegeben: 'mit freigegebenem Schnitt', vorschau: 'mit geplanten Schnitten', ohne: 'ungeschnitten'} as const;

const QC_STATUS_LABELS: Record<QcStatus, string> = {ok: 'In Ordnung', warnung: 'Hinweis', fehler: 'Fehler', uebersprungen: 'Übersprungen'};
const QC_VERDICTS: Record<QcSummary['status'], string> = {ok: 'Geprüft.', warnung: 'Geprüft, mit Hinweis.', fehler: 'Geprüft, mit Fehler.'};

/** Der Prüfbericht zu einem fertigen Video: das Ergebnis in einem Satz, aufgeklappt jede Prüfung mit ihrem Befund. */
function QualityReport({qc, onRepeat, busy}: {qc: QcSummary; onRepeat: () => void; busy: boolean}) {
  return (
    <details className={`pruefung pruefung-${qc.status}`} open={qc.status !== 'ok'}>
      <summary>
        <span className="pruefung-urteil">{QC_VERDICTS[qc.status]}</span> {qc.headline}
      </summary>
      <ul className="pruefpunkte">
        {qc.checks.map((check) => (
          <li key={check.id} className={`pruefpunkt pruefpunkt-${check.status}`}>
            <span className="pruefpunkt-stand">{QC_STATUS_LABELS[check.status]}</span>
            <div>
              <strong>{check.label}</strong>
              <p>{check.summary}</p>
              {check.findings.length > 0 && (
                <ul className="befunde">
                  {check.findings.map((finding) => (
                    <li key={finding}>{finding}</li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="leise">
        Geprüft am {dateTime(qc.createdAt)}. Die Messwerte stehen im Prüfbericht neben dem Exportbericht.{' '}
        <button type="button" className="textknopf" disabled={busy} onClick={onRepeat}>
          Erneut prüfen
        </button>
      </p>
    </details>
  );
}

/** Ein gerendertes Video mit seinen Angaben, zum Abspielen, und bei einem fertigen Video mit dem Prüfbericht. Auch für Montagen. */
export function Result({output, onCheck, busy}: {output: OutputFile; onCheck: (fileName: string) => void; busy: boolean}) {
  const [playing, setPlaying] = useState(false);
  const report = output.report;
  return (
    <li className={`ergebnis ergebnis-${output.kind}`}>
      <div className="ergebnis-kopf">
        <div>
          <strong>{output.fileName}</strong>
          <p className="leise">
            {KIND_LABELS[output.kind]} · {fileSize(output.sizeBytes)} · {dateTime(output.modifiedAt)}
            {report !== null && (
              <>
                {' '}
                · {report.width} × {report.height} · {duration(report.durationSec)}
                {report.cuts === null ? '' : ` · ${CUT_LABELS[report.cuts]}`}
              </>
            )}
          </p>
        </div>
        <Button small onClick={() => setPlaying(!playing)}>
          {playing ? 'Schließen' : 'Abspielen'}
        </Button>
      </div>
      {output.qc !== null && <QualityReport qc={output.qc} busy={busy} onRepeat={() => onCheck(output.fileName)} />}
      {output.qc === null && output.kind === 'final' && (
        <p className="ungeprueft">
          {report !== null && report.verified ? 'Format, Bildrate, Tonspur und Länge der Datei stimmen. ' : ''}
          Lautstärke, Bildfehler, Untertitel und Einblendungen sind bei diesem Video noch nicht geprüft.{' '}
          <button type="button" className="textknopf" disabled={busy} onClick={() => onCheck(output.fileName)}>
            Jetzt prüfen
          </button>
        </p>
      )}
      {report !== null && report.problems.length > 0 && (
        <Banner kind="fehler">
          Die Prüfung der Datei hat etwas gefunden: {report.problems.join(' ')}
        </Banner>
      )}
      {report !== null && report.warnings.map((warning) => (
        <p key={warning} className="leise">
          Hinweis: {warning}
        </p>
      ))}
      {playing && <video className="ergebnis-video" src={output.url} controls autoPlay />}
    </li>
  );
}

export function ExportSection({studio, bundle}: {studio: Studio; bundle: ProjectBundle}) {
  const info = bundle.cutPlan;
  const usable = info !== null && !info.outdated;
  const approved = usable && info.plan.approval.status === 'freigegeben';
  const hasCuts = usable && info.plan.proposals.some((proposal) => proposal.decision !== 'behalten');
  const [wanted, setWanted] = useState<'freigegeben' | 'ohne' | null>(null);
  const cuts: 'freigegeben' | 'ohne' = approved ? (wanted ?? 'freigegeben') : 'ohne';
  const slug = bundle.project.id;
  const ownJob = studio.busy && studio.job !== null && studio.job.project === slug ? studio.job.kind : null;

  const render = async (request: RenderRequest) => {
    const finished = await studio.runJob(() => api.render(slug, request));
    if (finished === null || finished.status !== 'fertig' || !isRenderJobResult(finished.result)) return;
    for (const notice of renderNotices(finished.result, request.quality)) studio.say(notice.kind, notice.text);
  };

  const checkQuality = async (fileName: string) => {
    const finished = await studio.runJob(() => api.checkQuality(slug, fileName));
    if (finished === null || finished.status !== 'fertig' || !isRenderJobResult(finished.result)) return;
    for (const notice of qcNotices(finished.result)) studio.say(notice.kind, notice.text);
  };
  const resultProps = {busy: studio.busy, onCheck: (fileName: string) => void checkQuality(fileName)};

  const finals = bundle.outputs.filter((output) => output.kind === 'final');
  const drafts = bundle.outputs.filter((output) => output.kind !== 'final');

  return (
    <section className="block">
      <h2>Export</h2>
      <div className="raster">
        <Field label="Ausgabeformat" hint="Weitere Formate sind noch nicht eingerichtet." wide>
          <Select
            label="Ausgabeformat"
            value="hochkant"
            onChange={() => undefined}
            options={[{value: 'hochkant', label: `Hochkant 9:16 · ${OUTPUT_FORMAT.width} × ${OUTPUT_FORMAT.height} · ${OUTPUT_FORMAT.fps} Bilder/s · MP4 (H.264, AAC)`}]}
          />
        </Field>
        <Field label="Schnitt" wide>
          <div className="wahl" role="radiogroup" aria-label="Schnitt im Export">
            <label className="schalter">
              <input type="radio" name="schnitt" checked={cuts === 'freigegeben'} disabled={!approved} onChange={() => setWanted('freigegeben')} />
              <span>Freigegebenen Schnitt anwenden</span>
            </label>
            <label className="schalter">
              <input type="radio" name="schnitt" checked={cuts === 'ohne'} onChange={() => setWanted('ohne')} />
              <span>Ohne Schnitte, das ganze Video</span>
            </label>
          </div>
        </Field>
      </div>
      {!approved && (
        <Banner kind="ruhig">
          {info === null
            ? 'Es gibt keinen Schnittplan. Exportiert wird das ganze Video.'
            : info.outdated
              ? 'Der Schnittplan ist veraltet und wird nicht angewendet. Exportiert wird das ganze Video.'
              : nothingToCut(info)
                ? 'Die Analyse schlägt keine Schnitte vor. Exportiert wird das ganze Video.'
                : 'Der Schnittplan ist nicht freigegeben. Ohne Freigabe exportiert das Studio nichts Geschnittenes, nur das ganze Video.'}{' '}
          {info !== null && (
            <button type="button" className="textknopf" onClick={() => studio.setStep('schnitt')}>
              Zum Schnitt
            </button>
          )}
        </Banner>
      )}

      <div className="aktionen">
        <div className="aktion">
          <Button disabled={studio.busy} onClick={() => void render({quality: 'entwurf', cuts})}>
            Vorschau rendern
          </Button>
          <p className="feld-hinweis">Entwurf in halber Auflösung ({OUTPUT_FORMAT.width / 2} × {OUTPUT_FORMAT.height / 2}), schnell fertig. Zum Prüfen von Schnitt und Gestaltung als Datei.</p>
        </div>
        {hasCuts && !approved && (
          <div className="aktion">
            <Button disabled={studio.busy} onClick={() => void render({quality: 'entwurf', cuts: 'vorschau'})}>
              Schnittvorschau rendern
            </Button>
            <p className="feld-hinweis">Entwurf mit allen geplanten Schnitten. Das Bild ist als „nicht freigegeben“ gekennzeichnet.</p>
          </div>
        )}
        <div className="aktion">
          <Button variant="haupt" disabled={studio.busy} onClick={() => void render({quality: 'final', cuts})}>
            Finales Video exportieren
          </Button>
          <p className="feld-hinweis">
            Volle Auflösung, Lautheit angeglichen. Danach wird die fertige Datei geprüft: Format, Ton, Bild, Untertitel und Einblendungen. Vorhandene Exporte bleiben erhalten, jeder
            bekommt eine neue Nummer.
          </p>
        </div>
      </div>

      {studio.busy && (
        <p className="zeile-hinweis" role="status">
          {ownJob === 'export'
            ? 'Das Video wird gerendert und danach geprüft. Der Fortschritt steht unten am Rand.'
            : ownJob === 'pruefung'
              ? 'Das Video wird geprüft. Der Fortschritt steht unten am Rand.'
              : 'Gerade läuft ein anderer Auftrag. Danach lässt sich rendern.'}
        </p>
      )}

      <h3>Fertige Videos</h3>
      {finals.length === 0 ? <p className="leer">Noch kein fertiges Video.</p> : <ul className="ergebnisse">{finals.map((output) => <Result key={output.fileName} output={output} {...resultProps} />)}</ul>}
      <div className="zeile">
        <Button onClick={() => void studio.attempt(() => api.openFolder(slug, 'output'))}>Ergebnisordner öffnen</Button>
      </div>

      <h3>Entwürfe</h3>
      {drafts.length === 0 ? <p className="leer">Noch kein Entwurf.</p> : <ul className="ergebnisse">{drafts.map((output) => <Result key={output.fileName} output={output} {...resultProps} />)}</ul>}
      {drafts.length > 0 && (
        <div className="zeile">
          <Button variant="still" onClick={() => void studio.attempt(() => api.openFolder(slug, 'entwuerfe'))}>
            Ordner der Entwürfe öffnen
          </Button>
        </div>
      )}
    </section>
  );
}
