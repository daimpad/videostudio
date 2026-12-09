import type {JobKind, JobState} from '../shared/api';

/**
 * Verwaltung der länger laufenden Aufträge (Import, Transkription, Schnittvorschläge, Export).
 * Es läuft immer nur einer: FFmpeg, Whisper und der Renderer brauchen jeweils den ganzen Rechner,
 * und zwei Läufe gleichzeitig würden dieselben Projektdateien anfassen.
 * Die Aufträge leben nur im Arbeitsspeicher. Ihre Ergebnisse stehen ohnehin im Projektordner.
 */

export class JobBusyError extends Error {
  constructor(runningLabel: string) {
    super(`Es läuft bereits ein Auftrag: ${runningLabel}. Bitte warten, bis er fertig ist.`);
    this.name = 'JobBusyError';
  }
}

export interface JobSpec {
  kind: JobKind;
  project: string | null;
  label: string;
}

export interface JobReporter {
  /** Meldet den laufenden Schritt. `percent` ist null, wenn sich der Fortschritt nicht messen lässt. */
  progress(stage: string, percent: number | null): void;
  /** Trägt die Projektkennung nach, wenn sie erst im Lauf entsteht (Import). */
  project(slug: string): void;
}

export type JobWork = (report: JobReporter) => Promise<unknown>;

const DEFAULT_KEEP = 20;

export class JobManager {
  /** Neueste zuerst. */
  private readonly jobs: JobState[] = [];
  private running: {id: string; done: Promise<void>} | null = null;
  private counter = 0;
  private readonly keep: number;

  constructor(options: {keep?: number} = {}) {
    this.keep = Math.max(1, options.keep ?? DEFAULT_KEEP);
  }

  /** Startet einen Auftrag und liefert seinen Anfangsstand. Wirft JobBusyError, wenn schon einer läuft. */
  start(spec: JobSpec, work: JobWork): JobState {
    if (this.running !== null) {
      throw new JobBusyError(this.find(this.running.id)?.label ?? 'unbekannt');
    }
    const job: JobState = {
      id: `a${++this.counter}-${Date.now().toString(36)}`,
      kind: spec.kind,
      project: spec.project,
      label: spec.label,
      status: 'laeuft',
      stage: null,
      percent: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      result: null,
    };
    this.jobs.unshift(job);
    this.jobs.length = Math.min(this.jobs.length, this.keep);

    const reporter: JobReporter = {
      progress: (stage, percent) => {
        if (job.status !== 'laeuft') return;
        job.stage = stage;
        job.percent = percent === null || !Number.isFinite(percent) ? null : Math.min(100, Math.max(0, Math.round(percent)));
      },
      project: (slug) => {
        job.project = slug;
      },
    };

    let outcome: Promise<unknown>;
    try {
      outcome = Promise.resolve(work(reporter));
    } catch (error) {
      outcome = Promise.reject(error);
    }
    const done = outcome
      .then(
        (result) => {
          job.status = 'fertig';
          job.percent = 100;
          job.result = result ?? null;
        },
        (error: unknown) => {
          job.status = 'fehler';
          job.error = error instanceof Error ? error.message : String(error);
        },
      )
      .then(() => {
        job.finishedAt = new Date().toISOString();
        this.running = null;
      });
    this.running = {id: job.id, done};
    return {...job};
  }

  get(id: string): JobState | null {
    const job = this.find(id);
    return job ? {...job} : null;
  }

  /** Der laufende Auftrag, oder null. */
  current(): JobState | null {
    return this.running === null ? null : this.get(this.running.id);
  }

  /** Die letzten Aufträge, neueste zuerst. */
  list(): JobState[] {
    return this.jobs.map((job) => ({...job}));
  }

  /** Wartet, bis kein Auftrag mehr läuft. */
  async idle(): Promise<void> {
    while (this.running !== null) await this.running.done;
  }

  private find(id: string): JobState | undefined {
    return this.jobs.find((job) => job.id === id);
  }
}
