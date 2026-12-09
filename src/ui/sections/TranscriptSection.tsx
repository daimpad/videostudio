import {memo, useState} from 'react';
import type {ProjectBundle, SentenceCorrection} from '../../shared/api';
import type {Sentence} from '../../shared/transcript';
import {api} from '../api';
import {Banner, Button, Toggle} from '../controls';
import {changesWordCount} from '../editing';
import {clock, counted, dateTime, percent} from '../format';
import {useMonitor, usePlayheadValue} from '../playhead';
import type {Studio} from '../useStudio';

/** Bereich 2: die Analyse starten, das Transkript lesen und einzelne Sätze korrigieren. */

const LANGUAGES: Record<string, string> = {de: 'Deutsch', en: 'Englisch', fr: 'Französisch', es: 'Spanisch', it: 'Italienisch', nl: 'Niederländisch', pl: 'Polnisch', tr: 'Türkisch'};

/** Was bei der Analyse den Rechner verlässt. Steht überall, wo sich Claude zuschalten lässt. */
export const CLAUDE_NOTE =
  'Mit Claude geht der Wortlaut der Sätze mit ihren Satznummern an Claude Code, sonst nichts: keine Pfade, keine Namen, keine Zeiten, kein Bild und kein Ton.';

export function ClaudeOption({studio, checked, onChange}: {studio: Studio; checked: boolean; onChange: (checked: boolean) => void}) {
  if (studio.status !== null && !studio.status.claudeAvailable) {
    return <p className="feld-hinweis">Claude Code ist auf diesem Rechner nicht eingerichtet. Die Vorschläge kommen deshalb nur aus den lokalen Regeln.</p>;
  }
  return (
    <div>
      <Toggle checked={checked} onChange={onChange}>
        Zusätzlich Claude fragen: unnötige Passagen, stärkste Aussagen, Ideen für Texteinblendungen
      </Toggle>
      <p className="feld-hinweis">{CLAUDE_NOTE}</p>
    </div>
  );
}

function StartAnalysis({bundle, studio}: {bundle: ProjectBundle; studio: Studio}) {
  const [claude, setClaude] = useState(false);
  return (
    <section className="block">
      <h2>Analyse</h2>
      <p className="vorspann">
        Die Analyse erkennt die Sprache und schreibt das Transkript mit einer Zeitmarke für jedes Wort. Danach schlägt sie Schnitte vor: lange Pausen, Füllwörter, abgebrochene und wiederholte Sätze. Geschnitten
        wird dabei nichts, alle Vorschläge warten im Bereich Schnitt auf die Prüfung.
      </p>
      <ClaudeOption studio={studio} checked={claude} onChange={setClaude} />
      <div className="zeile">
        <Button variant="haupt" disabled={studio.busy} onClick={() => void studio.runJob(() => api.analyze(bundle.project.id, {claude, retranscribe: false}))}>
          Analyse starten
        </Button>
        <span className="zeile-hinweis">Die Spracherkennung läuft auf diesem Rechner, meist schneller, als das Video dauert.</span>
      </div>
    </section>
  );
}

interface RowProps {
  sentence: Sentence;
  correction: SentenceCorrection | undefined;
  active: boolean;
  editing: boolean;
  disabled: boolean;
  /** Es gibt einen gültigen Schnittplan. Eine Korrektur mit anderer Wortzahl macht ihn ungültig. */
  planAtRisk: boolean;
  onSeek: (sec: number) => void;
  onEdit: (id: number | null) => void;
  onSave: (id: number, text: string) => void;
  onRevert: (id: number) => void;
}

const SentenceRow = memo(function SentenceRow({sentence, correction, active, editing, disabled, planAtRisk, onSeek, onEdit, onSave, onRevert}: RowProps) {
  const [draft, setDraft] = useState(sentence.text);
  return (
    <li className={`satz${active ? ' satz-aktiv' : ''}`}>
      <button type="button" className="zeitmarke" onClick={() => onSeek(sentence.start)} title="In der Vorschau zu diesem Satz springen">
        {clock(sentence.start)}
      </button>
      <div className="satz-inhalt">
        {editing ? (
          <>
            <textarea
              className="eingabe satz-eingabe"
              aria-label={`Wortlaut von Satz ${sentence.id}`}
              value={draft}
              rows={Math.max(2, Math.ceil(draft.length / 60))}
              autoFocus
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') onEdit(null);
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) onSave(sentence.id, draft);
              }}
            />
            <div className="zeile">
              <Button variant="haupt" small disabled={disabled || draft.trim() === ''} onClick={() => onSave(sentence.id, draft)}>
                Korrektur speichern
              </Button>
              <Button variant="still" small onClick={() => onEdit(null)}>
                Abbrechen
              </Button>
              <span className="zeile-hinweis">Unveränderte Wörter behalten ihre Zeit. Geänderte teilen sich die Zeit der Wörter, die sie ersetzen.</span>
            </div>
            {planAtRisk && changesWordCount(sentence.text, draft) && (
              <Banner kind="hinweis">Die Zahl der Wörter ändert sich. Der Schnittplan passt danach nicht mehr zum Transkript und muss neu berechnet werden.</Banner>
            )}
          </>
        ) : (
          <>
            <p className="satz-text">{sentence.text}</p>
            <div className="satz-fuss">
              <button
                type="button"
                className="textknopf"
                disabled={disabled}
                onClick={() => {
                  setDraft(sentence.text);
                  onEdit(sentence.id);
                }}
              >
                Bearbeiten
              </button>
              {correction && (
                <>
                  <span className="korrigiert">korrigiert, erkannt war: „{correction.original}“</span>
                  <button type="button" className="textknopf" disabled={disabled} onClick={() => onRevert(sentence.id)}>
                    Zurücksetzen
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </li>
  );
});

function SentenceList({bundle, studio}: {bundle: ProjectBundle; studio: Studio}) {
  const monitor = useMonitor();
  const [editing, setEditing] = useState<number | null>(null);
  const sentences = bundle.transcript?.sentences ?? [];
  // Der Satz, der gerade gesprochen wird. Zwischen zwei Sätzen bleibt der letzte markiert.
  const activeId = usePlayheadValue((sourceSec) => {
    let current: number | null = null;
    for (const sentence of sentences) {
      if (sentence.start <= sourceSec + 0.001) current = sentence.id;
      else break;
    }
    return current;
  });
  const slug = bundle.project.id;
  const save = (id: number, text: string) => {
    void studio.apply(() => api.correctSentence(slug, id, text)).then((response) => {
      if (response !== null) setEditing(null);
    });
  };
  const revert = (id: number) => void studio.apply(() => api.revertSentence(slug, id));
  const seek = (sec: number) => monitor.seek(sec, {play: true});

  return (
    <ol className="saetze">
      {sentences.map((sentence) => (
        <SentenceRow
          key={sentence.id}
          sentence={sentence}
          correction={bundle.corrections.find((correction) => correction.sentenceId === sentence.id)}
          active={sentence.id === activeId}
          editing={editing === sentence.id}
          disabled={studio.busy}
          planAtRisk={bundle.cutPlan !== null && !bundle.cutPlan.outdated}
          onSeek={seek}
          onEdit={setEditing}
          onSave={save}
          onRevert={revert}
        />
      ))}
    </ol>
  );
}

export function TranscriptSection({studio, bundle}: {studio: Studio; bundle: ProjectBundle}) {
  const [confirmAgain, setConfirmAgain] = useState(false);
  const transcript = bundle.transcript;
  if (transcript === null) return <StartAnalysis bundle={bundle} studio={studio} />;

  const language = LANGUAGES[transcript.language] ?? transcript.language;
  return (
    <section className="block">
      <h2>Transkript</h2>
      <dl className="kennzahlen">
        <div>
          <dt>Erkannte Sprache</dt>
          <dd>
            {language} <span className="leise">({percent(transcript.languageProbability)} sicher)</span>
          </dd>
        </div>
        <div>
          <dt>Umfang</dt>
          <dd>
            {counted(transcript.sentences.length, 'Satz', 'Sätze')}, {counted(transcript.words.length, 'Wort', 'Wörter')}
          </dd>
        </div>
        <div>
          <dt>Erkannt</dt>
          <dd>
            {dateTime(transcript.createdAt)} <span className="leise">mit {transcript.model}</span>
          </dd>
        </div>
      </dl>
      <p className="vorspann">
        Ein Klick auf die Zeitmarke spielt den Satz in der Vorschau ab. Korrekturen ändern nur die Schreibweise in Untertiteln und Untertiteldatei. Das Ergebnis der Spracherkennung bleibt daneben gespeichert.
      </p>
      {bundle.cutPlan !== null && bundle.cutPlan.outdated && (
        <Banner kind="hinweis">
          Der Schnittplan passt nicht mehr zu diesem Transkript und wird nicht angewendet.{' '}
          <button type="button" className="textknopf" onClick={() => studio.setStep('schnitt')}>
            Schnitte neu vorschlagen
          </button>
        </Banner>
      )}

      <SentenceList bundle={bundle} studio={studio} />

      <details className="klappe" onToggle={() => setConfirmAgain(false)}>
        <summary>Neu transkribieren</summary>
        <p className="vorspann">
          Eine neue Spracherkennung ersetzt das Transkript. Die Textkorrekturen gelten danach nicht weiter, und ein vorhandener Schnittplan ist veraltet. Das lohnt sich nur, wenn sich
          die Einstellungen der Spracherkennung geändert haben.
        </p>
        <div className="zeile">
          {confirmAgain ? (
            <>
              <Button
                variant="rot"
                disabled={studio.busy}
                onClick={() => {
                  setConfirmAgain(false);
                  void studio.runJob(() => api.transcribe(bundle.project.id));
                }}
              >
                Ja, neu transkribieren
              </Button>
              <Button variant="still" onClick={() => setConfirmAgain(false)}>
                Abbrechen
              </Button>
            </>
          ) : (
            <Button disabled={studio.busy} onClick={() => setConfirmAgain(true)}>
              Neu transkribieren
            </Button>
          )}
        </div>
      </details>
    </section>
  );
}
