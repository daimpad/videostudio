import {useState} from 'react';
import type {JobState} from '../shared/api';
import {duration} from './format';

/** Der laufende Auftrag am unteren Rand: was gerade geschieht und wie weit es ist. Danach bleibt stehen, wie er ausging. */

const elapsedSec = (job: JobState) => Math.max(0, ((job.finishedAt === null ? Date.now() : Date.parse(job.finishedAt)) - Date.parse(job.startedAt)) / 1000);
const elapsedText = (sec: number) => (sec < 60 ? `${Math.round(sec)} s` : duration(Math.round(sec)));

export function JobBar({job}: {job: JobState | null}) {
  const [hidden, setHidden] = useState<string | null>(null);
  if (job === null || job.id === hidden) return null;
  const elapsed = elapsedText(elapsedSec(job));

  if (job.status === 'laeuft') {
    return (
      <div className="auftrag auftrag-laeuft">
        <div className="auftrag-zeile">
          <strong>{job.label}</strong>
          <span className="auftrag-stand">
            {job.stage ?? 'Wird vorbereitet'}
            {job.percent === null ? '' : ` · ${Math.round(job.percent)} %`}
          </span>
          <span className="zeit">seit {elapsed}</span>
        </div>
        <progress className="balken" max={100} value={job.percent ?? undefined} aria-label={`Fortschritt: ${job.label}`} />
      </div>
    );
  }

  return (
    <div className={`auftrag auftrag-${job.status}`} role="status">
      <div className="auftrag-zeile">
        <strong>{job.label}</strong>
        <span className="auftrag-stand">{job.status === 'fertig' ? 'fertig' : job.status === 'abgebrochen' ? 'abgebrochen' : 'gescheitert'} nach {elapsed}</span>
        <button type="button" className="auftrag-zu" onClick={() => setHidden(job.id)} aria-label="Hinweis schließen">
          ×
        </button>
      </div>
    </div>
  );
}
