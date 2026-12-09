import {useMemo, useState} from 'react';
import type {CutPlanInfo, ProjectBundle} from '../../shared/api';
import {CUT_KIND_LABELS, CUT_SOURCE_LABELS, type CutProposal} from '../../shared/cutplan';
import {api} from '../api';
import {Banner, Button, Field, TextInput, TimeInput} from '../controls';
import {clock, dateTime, duration, round2, seconds} from '../format';
import type {MonitorState} from '../Monitor';
import {buildPaperEdit, placeProposals, sentenceCutState, type PaperItem, type PaperToken} from '../paperEdit';
import {useMonitor} from '../playhead';
import {nothingToCut} from '../steps';
import type {Studio} from '../useStudio';
import {OverlayIdeas} from './OverlayIdeas';
import {ClaudeOption} from './TranscriptSection';

/**
 * Bereich 3: der Schnittplan als Papierschnitt. Das Transkript steht als Text da, Gestrichenes ist durchgestrichen,
 * und jeder Vorschlag steht als Randnotiz an seiner Stelle. Geschnitten wird nichts, bevor der Plan freigegeben ist.
 */

const DECISION_TEXT: Record<CutProposal['decision'], string> = {vorgeschlagen: 'offen', entfernt: 'wird entfernt', behalten: 'bleibt drin'};
/** So viel läuft vor einer Schnittstelle, wenn man sie sich ansieht. */
const LEAD_IN_SEC = 1.5;

interface NoteProps {
  proposal: CutProposal;
  slug: string;
  studio: Studio;
  maxSec: number;
  onWatch: (proposal: CutProposal) => void;
}

/** Ein Vorschlag als Randnotiz: was wegfiele, warum, und die Entscheidung dazu. */
function ProposalNote({proposal, slug, studio, maxSec, onWatch}: NoteProps) {
  const [open, setOpen] = useState(false);
  const decide = (decision: 'entfernt' | 'behalten') => void studio.apply(() => api.decideCuts(slug, [proposal.id], decision));
  const setRange = (startSec: number, endSec: number) => studio.apply(() => api.setCutRange(slug, proposal.id, round2(startSec), round2(endSec)));
  return (
    <div className={`notiz notiz-${proposal.decision}`} id={`vorschlag-${proposal.id}`}>
      <div className="notiz-kopf">
        <span className="notiz-nummer">{proposal.id}</span>
        <span className="notiz-art">{CUT_KIND_LABELS[proposal.kind]}</span>
        <span className="notiz-zeit">
          {clock(proposal.startSec)} bis {clock(proposal.endSec)} · {seconds(proposal.endSec - proposal.startSec)}
        </span>
        <span className="notiz-stand">{DECISION_TEXT[proposal.decision]}</span>
      </div>
      <p className="notiz-grund">
        {proposal.reason} <span className="leise">({CUT_SOURCE_LABELS[proposal.source]})</span>
      </p>
      <div className="zeile zeile-eng">
        <Button small variant={proposal.decision === 'entfernt' ? 'rot' : 'normal'} aria-pressed={proposal.decision === 'entfernt'} disabled={studio.busy} onClick={() => decide('entfernt')}>
          Entfernen
        </Button>
        <Button small variant={proposal.decision === 'behalten' ? 'gruen' : 'normal'} aria-pressed={proposal.decision === 'behalten'} disabled={studio.busy} onClick={() => decide('behalten')}>
          Behalten
        </Button>
        <button type="button" className="textknopf" onClick={() => onWatch(proposal)}>
          Ansehen
        </button>
        <button type="button" className="textknopf" aria-expanded={open} onClick={() => setOpen(!open)}>
          Zeiten ändern
        </button>
      </div>
      {open && (
        <div className="notiz-zeiten">
          <Field label="Anfang">
            <TimeInput label={`Anfang von ${proposal.id}`} value={proposal.startSec} max={maxSec} onCommit={(value) => setRange(value, proposal.endSec)} />
          </Field>
          <Field label="Ende">
            <TimeInput label={`Ende von ${proposal.id}`} value={proposal.endSec} max={maxSec} onCommit={(value) => setRange(proposal.startSec, value)} />
          </Field>
          <p className="feld-hinweis">Zeiten in Sekunden der Arbeitskopie. Grenzen mitten in einem Wort nimmt das Studio nicht an.</p>
        </div>
      )}
    </div>
  );
}

/** Bringt die Randnotiz eines Vorschlags ins Bild. */
function showNote(id: string): void {
  document.getElementById(`vorschlag-${id}`)?.scrollIntoView({behavior: 'smooth', block: 'center'});
}

function Token({token}: {token: PaperToken}) {
  if (token.type === 'pause') {
    return (
      <button
        type="button"
        className={`pause pause-${token.proposal.decision}`}
        onClick={() => showNote(token.proposal.id)}
        title={`${token.proposal.id}: Pause, ${DECISION_TEXT[token.proposal.decision]}`}
      >
        {seconds(token.proposal.endSec - token.proposal.startSec)}
      </button>
    );
  }
  if (token.mark === null) return <>{token.word.text} </>;
  const {mark} = token;
  return (
    <>
      <button type="button" className={`wort wort-${mark.decision}`} onClick={() => showNote(mark.id)} title={`${mark.id}: ${CUT_KIND_LABELS[mark.kind]}, ${DECISION_TEXT[mark.decision]}`}>
        {token.word.text}
      </button>{' '}
    </>
  );
}

function PaperEdit({bundle, info, studio, onWatch}: {bundle: ProjectBundle; info: CutPlanInfo; studio: Studio; onWatch: (proposal: CutProposal) => void}) {
  const monitor = useMonitor();
  const transcript = bundle.transcript!;
  const proposals = info.plan.proposals;
  const {items, placed} = useMemo(() => {
    const built = buildPaperEdit(transcript, proposals);
    return {items: built, placed: placeProposals(built, proposals)};
  }, [transcript, proposals]);
  const slug = bundle.project.id;
  const note = (proposal: CutProposal) => <ProposalNote key={proposal.id} proposal={proposal} slug={slug} studio={studio} maxSec={info.summary.sourceSec} onWatch={onWatch} />;

  const row = (item: PaperItem, position: number) => {
    const notes = placed.byItem[position];
    if (item.type === 'pause') {
      return (
        <li key={`pause-${item.proposal.id}`} className="blatt-pause">
          <span className="zeitmarke zeitmarke-still">{clock(item.proposal.startSec)}</span>
          <div className="blatt-inhalt">{notes.map(note)}</div>
        </li>
      );
    }
    return (
      <li key={`satz-${item.sentence.id}`} className={`blatt-satz blatt-${sentenceCutState(item)}`}>
        <button type="button" className="zeitmarke" onClick={() => monitor.seek(item.sentence.start, {play: true})} title="In der Vorschau zu diesem Satz springen">
          {clock(item.sentence.start)}
        </button>
        <div className="blatt-inhalt">
          <p className="blatt-text">
            {item.tokens.map((token) => (
              <Token key={token.type === 'pause' ? `p-${token.proposal.id}` : `w-${token.word.index}`} token={token} />
            ))}
          </p>
          {notes.map(note)}
        </div>
      </li>
    );
  };

  return (
    <>
      <ol className="blatt">{items.map(row)}</ol>
      {placed.rest.length > 0 && (
        <div className="blatt-rest">
          <h3>Weitere Vorschläge an denselben Stellen</h3>
          {placed.rest.map(note)}
        </div>
      )}
    </>
  );
}

function ManualCut({bundle, studio, maxSec}: {bundle: ProjectBundle; studio: Studio; maxSec: number}) {
  const monitor = useMonitor();
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(0);
  const [reason, setReason] = useState('');
  const valid = endSec > startSec;
  const add = async () => {
    const response = await studio.apply(() => api.addCut(bundle.project.id, {startSec: round2(startSec), endSec: round2(endSec), reason: reason.trim() || 'Eigener Schnitt'}));
    if (response !== null) {
      studio.say('ok', `Der Schnitt ist als ${response.id} aufgenommen und zum Entfernen vorgemerkt.`);
      setReason('');
    }
  };
  return (
    <details className="klappe">
      <summary>Eigenen Schnitt aufnehmen</summary>
      <p className="vorspann">In der Vorschau an den Anfang der Stelle gehen und die Position übernehmen, dann dasselbe für das Ende. Die Grenzen müssen in Sprechpausen liegen.</p>
      <div className="raster">
        <Field label="Anfang">
          <div className="zeile zeile-eng">
            <TimeInput label="Anfang des eigenen Schnitts" value={startSec} max={maxSec} onCommit={setStartSec} />
            <Button small onClick={() => setStartSec(round2(monitor.sourceSec()))}>
              Position übernehmen
            </Button>
          </div>
        </Field>
        <Field label="Ende">
          <div className="zeile zeile-eng">
            <TimeInput label="Ende des eigenen Schnitts" value={endSec} max={maxSec} onCommit={setEndSec} />
            <Button small onClick={() => setEndSec(round2(monitor.sourceSec()))}>
              Position übernehmen
            </Button>
          </div>
        </Field>
        <Field label="Grund" wide>
          <TextInput label="Grund des eigenen Schnitts" value={reason} onCommit={setReason} placeholder="zum Beispiel: Versprecher" maxLength={200} />
        </Field>
      </div>
      <div className="zeile">
        <Button disabled={!valid || studio.busy} onClick={() => void add()}>
          Schnitt aufnehmen
        </Button>
        {!valid && <span className="zeile-hinweis">Das Ende muss nach dem Anfang liegen.</span>}
      </div>
    </details>
  );
}

function Analysis({bundle, info, studio}: {bundle: ProjectBundle; info: CutPlanInfo; studio: Studio}) {
  const monitor = useMonitor();
  const {analysis} = info.plan;
  if (analysis.status === 'nicht-angefragt') return null;
  if (analysis.status === 'fehlgeschlagen') {
    return (
      <Banner kind="hinweis">
        Die Analyse mit Claude ist {analysis.at ? `am ${dateTime(analysis.at)} ` : ''}nicht gelungen. Die Vorschläge der lokalen Regeln gelten weiter. {analysis.message}
      </Banner>
    );
  }
  const sentence = (id: number) => bundle.transcript?.sentences.find((candidate) => candidate.id === id);
  return (
    <section className="analyse">
      <h3>Einschätzung von Claude{analysis.at ? `, ${dateTime(analysis.at)}` : ''}</h3>
      {analysis.dramaturgy && <p className="analyse-text">{analysis.dramaturgy}</p>}
      {analysis.highlights.length > 0 && (
        <>
          <h4>Stärkste Aussagen</h4>
          <ul className="analyse-liste">
            {analysis.highlights.map((highlight) => {
              const found = sentence(highlight.sentenceId);
              return (
                <li key={highlight.sentenceId}>
                  {found && (
                    <button type="button" className="zeitmarke" onClick={() => monitor.seek(found.start, {play: true})}>
                      {clock(found.start)}
                    </button>
                  )}
                  <div>
                    {found && <p className="analyse-zitat">„{found.text}“</p>}
                    <p className="leise">{highlight.reason}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <OverlayIdeas ideas={analysis.overlays} studio={studio} />
    </section>
  );
}

/** Wohin der Auftrag den Plan zum alten Transkript gelegt hat. null, wenn es keinen gab. */
const archivedPlan = (result: unknown): string | null =>
  typeof result === 'object' && result !== null && typeof (result as {archivedTo?: unknown}).archivedTo === 'string' ? (result as {archivedTo: string}).archivedTo : null;

function Propose({bundle, studio, first}: {bundle: ProjectBundle; studio: Studio; first: boolean}) {
  const [claude, setClaude] = useState(false);
  const propose = async () => {
    const finished = await studio.runJob(() => api.proposeCuts(bundle.project.id, claude));
    const archivedTo = archivedPlan(finished?.result);
    if (archivedTo !== null) {
      studio.say('hinweis', `Der bisherige Schnittplan gehörte zum alten Transkript. Seine Entscheidungen und eigenen Schnitte gelten nicht weiter. Zum Nachlesen liegt er unter ${archivedTo}.`);
    }
  };
  return (
    <>
      <ClaudeOption studio={studio} checked={claude} onChange={setClaude} />
      <div className="zeile">
        <Button variant={first ? 'haupt' : 'normal'} disabled={studio.busy} onClick={() => void propose()}>
          {first ? 'Schnitte vorschlagen' : 'Vorschläge neu berechnen'}
        </Button>
        {!first && <span className="zeile-hinweis">Unveränderte Vorschläge behalten ihre Nummer und ihre Entscheidung.</span>}
      </div>
    </>
  );
}

export function CutSection({studio, bundle, monitor}: {studio: Studio; bundle: ProjectBundle; monitor: MonitorState}) {
  const info = bundle.cutPlan;
  const slug = bundle.project.id;

  if (bundle.transcript === null) {
    return (
      <section className="block">
        <h2>Schnitt</h2>
        <p className="leer">Schnitte lassen sich erst vorschlagen, wenn das Video transkribiert ist.</p>
        <div className="zeile">
          <Button variant="haupt" onClick={() => studio.setStep('transkript')}>
            Zur Analyse
          </Button>
        </div>
      </section>
    );
  }

  if (info === null || info.outdated) {
    return (
      <section className="block">
        <h2>Schnitt</h2>
        {info === null ? (
          <p className="vorspann">
            Für dieses Video gibt es noch keinen Schnittplan. Die lokalen Regeln suchen nach langen Pausen, Füllwörtern, abgebrochenen und wiederholten Sätzen. Jeder Fund ist ein Vorschlag, über den hier
            entschieden wird.
          </p>
        ) : (
          <Banner kind="hinweis">
            Der Schnittplan gehört zu einem älteren Stand des Transkripts. Satznummern und Zeiten passen nicht mehr sicher, deshalb wird er nicht angewendet. Die Vorschläge müssen neu berechnet werden.
            Entscheidungen und eigene Schnitte aus dem alten Plan gelten danach nicht weiter. Der alte Plan wird zum Nachlesen aufgehoben.
          </Banner>
        )}
        <Propose bundle={bundle} studio={studio} first />
      </section>
    );
  }

  const {summary, plan} = info;
  const approved = plan.approval.status === 'freigegeben';
  const empty = nothingToCut(info) && !approved;
  const watch = (proposal: CutProposal) => {
    // In der Ansicht der geplanten Schnitte springt die Vorschau am Schnitt. Bei behaltenen Stellen läuft sie durch.
    if (monitor.mode === 'ohne' && proposal.decision !== 'behalten') monitor.setMode('vorschau');
    window.setTimeout(() => monitor.control.seek(Math.max(0, proposal.startSec - LEAD_IN_SEC), {play: true}), 0);
  };

  return (
    <section className="block">
      <h2>Schnitt</h2>
      {approved ? (
        <Banner kind="ok">
          Freigegeben am {dateTime(plan.approval.approvedAt!)}.{' '}
          {summary.remove === 0 ? 'Der Export schneidet nichts heraus' : `Der Export schneidet ${summary.remove === 1 ? 'die eine entfernte Stelle' : `die ${summary.remove} entfernten Stellen`}`}. Jede
          Änderung am Plan nimmt die Freigabe zurück.
        </Banner>
      ) : empty ? (
        <Banner kind="ruhig">Die Analyse hat nichts gefunden, was sich kürzen ließe. Das Video bleibt ungeschnitten. Ein eigener Schnitt lässt sich unten aufnehmen.</Banner>
      ) : (
        <Banner kind="ruhig">Noch nicht freigegeben. Solange exportiert das Studio nichts Geschnittenes.</Banner>
      )}

      <dl className="kennzahlen">
        <div>
          <dt>Länge</dt>
          <dd>
            {duration(summary.sourceSec)} <span className="leise">ungeschnitten</span>
          </dd>
        </div>
        <div>
          <dt>Mit den entfernten Stellen</dt>
          <dd>
            {duration(summary.markedSec)} <span className="leise">({seconds(summary.markedSec - summary.sourceSec)})</span>
          </dd>
        </div>
        {summary.open > 0 && (
          <div>
            <dt>Zusätzlich mit allen offenen</dt>
            <dd>
              {duration(summary.previewSec)} <span className="leise">({seconds(summary.previewSec - summary.sourceSec)})</span>
            </dd>
          </div>
        )}
        <div>
          <dt>Vorschläge</dt>
          <dd>
            {summary.total === 0 ? (
              'keine'
            ) : (
              <>
                {summary.total} <span className="leise">· {summary.open} offen · {summary.remove} entfernen · {summary.keep} behalten</span>
              </>
            )}
          </dd>
        </div>
      </dl>

      {summary.total > 0 && (
        <p className="vorspann">
          Durchgestrichenes fällt weg, gestrichelt Markiertes ist noch offen. Zum Ansehen der Schnitte zeigt die Vorschau rechts die Ansicht „Geplante Schnitte“.
        </p>
      )}

      {summary.open > 0 && (
        <div className="zeile">
          <Button disabled={studio.busy} onClick={() => void studio.apply(() => api.decideCuts(slug, 'alle', 'entfernt'))}>
            {summary.open === 1 ? 'Den offenen Vorschlag entfernen' : `Alle ${summary.open} offenen entfernen`}
          </Button>
          <Button disabled={studio.busy} onClick={() => void studio.apply(() => api.decideCuts(slug, 'alle', 'behalten'))}>
            {summary.open === 1 ? 'Den offenen Vorschlag behalten' : 'Alle offenen behalten'}
          </Button>
        </div>
      )}

      <PaperEdit bundle={bundle} info={info} studio={studio} onWatch={watch} />

      {/* Ohne einen einzigen Vorschlag gibt es nichts freizugeben. */}
      {!empty && (
        <div className="freigabe">
          <Button
            variant="gruen"
            disabled={approved || summary.open > 0 || studio.busy}
            onClick={() =>
              void studio.apply(() => api.approveCuts(slug)).then((response) => {
                if (response !== null) studio.say('ok', 'Der Schnittplan ist freigegeben.');
              })
            }
          >
            {approved ? 'Schnittplan ist freigegeben' : 'Schnittplan freigeben'}
          </Button>
          <p className="zeile-hinweis">
            {approved
              ? 'Die Vorschau zeigt jetzt den freigegebenen Schnitt.'
              : summary.open > 0
                ? `Erst wenn über ${summary.open === 1 ? 'den einen offenen Vorschlag' : `alle ${summary.open} offenen Vorschläge`} entschieden ist, lässt sich der Plan freigeben.`
                : summary.remove === 0
                  ? 'Alle Vorschläge bleiben im Video. Mit der Freigabe ist das bestätigt, geschnitten wird nichts.'
                  : 'Mit der Freigabe darf der Export genau diese Stellen entfernen. Das Original und die Arbeitskopie bleiben unverändert.'}
          </p>
        </div>
      )}

      <Analysis bundle={bundle} info={info} studio={studio} />
      <ManualCut bundle={bundle} studio={studio} maxSec={summary.sourceSec} />
      <details className="klappe">
        <summary>Vorschläge neu berechnen</summary>
        <Propose bundle={bundle} studio={studio} first={false} />
      </details>
    </section>
  );
}
