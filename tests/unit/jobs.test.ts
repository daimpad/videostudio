import {describe, expect, it} from 'vitest';
import {JobBusyError, JobManager} from '../../src/server/jobs';

/** Ein Auftrag, dessen Ende der Test selbst bestimmt. */
function controllable<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return {promise, resolve, reject};
}

const spec = {kind: 'export', project: 'demo', label: 'Entwurf rendern'} as const;

describe('JobManager', () => {
  it('führt einen Auftrag aus und hält Fortschritt und Ergebnis fest', async () => {
    const jobs = new JobManager();
    const gate = controllable<{datei: string}>();
    const started = jobs.start(spec, async (report) => {
      report.progress('Rendern', 42.4);
      return gate.promise;
    });

    expect(started).toMatchObject({kind: 'export', project: 'demo', label: 'Entwurf rendern', status: 'laeuft', error: null, result: null});
    await Promise.resolve();
    expect(jobs.get(started.id)).toMatchObject({status: 'laeuft', stage: 'Rendern', percent: 42});
    expect(jobs.current()?.id).toBe(started.id);

    gate.resolve({datei: 'demo-v001.mp4'});
    await jobs.idle();
    const finished = jobs.get(started.id)!;
    expect(finished).toMatchObject({status: 'fertig', percent: 100, result: {datei: 'demo-v001.mp4'}, error: null});
    expect(finished.finishedAt).not.toBeNull();
    expect(jobs.current()).toBeNull();
  });

  it('bricht nur ab, was sich abbrechen lässt', async () => {
    const jobs = new JobManager();
    const fixed = controllable<null>();
    const first = jobs.start(spec, () => fixed.promise);
    expect(jobs.cancel(first.id)).toBe(false);
    fixed.resolve(null);
    await jobs.idle();

    const second = jobs.start({...spec, cancellable: true}, (report) => new Promise((_, reject) => {
      report.signal.addEventListener('abort', () => {
        report.progress('Rendern', 50);
        reject(new Error('Browser geschlossen'));
      });
    }));
    expect(second.cancellable).toBe(true);
    expect(jobs.cancel('a0')).toBe(false);
    expect(jobs.cancel(second.id)).toBe(true);
    expect(jobs.get(second.id)?.stage).toBe('Wird abgebrochen');
    await jobs.idle();
    expect(jobs.get(second.id)).toMatchObject({status: 'abgebrochen', error: null});
    expect(jobs.cancel(second.id)).toBe(false);
  });

  it('lehnt einen zweiten Auftrag ab, solange einer läuft', async () => {
    const jobs = new JobManager();
    const gate = controllable<null>();
    jobs.start(spec, () => gate.promise);

    expect(() => jobs.start({kind: 'transkription', project: 'demo', label: 'Transkribieren'}, async () => null)).toThrow(JobBusyError);
    expect(() => jobs.start({kind: 'transkription', project: 'demo', label: 'Transkribieren'}, async () => null)).toThrow(/Entwurf rendern/);

    gate.resolve(null);
    await jobs.idle();
    expect(jobs.start({kind: 'transkription', project: 'demo', label: 'Transkribieren'}, async () => null).status).toBe('laeuft');
  });

  it('hält die Fehlermeldung eines gescheiterten Auftrags fest und nimmt danach wieder Aufträge an', async () => {
    const jobs = new JobManager();
    const failed = jobs.start(spec, async () => {
      throw new Error('ffmpeg wurde nicht gefunden');
    });
    await jobs.idle();

    expect(jobs.get(failed.id)).toMatchObject({status: 'fehler', error: 'ffmpeg wurde nicht gefunden', result: null});
    expect(jobs.current()).toBeNull();
    expect(() => jobs.start(spec, async () => null)).not.toThrow();
  });

  it('begrenzt Prozentwerte auf 0 bis 100 und kennt Schritte ohne messbaren Fortschritt', async () => {
    const jobs = new JobManager();
    const gate = controllable<null>();
    let report!: Parameters<Parameters<JobManager['start']>[1]>[0];
    const job = jobs.start(spec, (reporter) => {
      report = reporter;
      return gate.promise;
    });

    report.progress('Rendern', 140);
    expect(jobs.get(job.id)?.percent).toBe(100);
    report.progress('Rendern', -3);
    expect(jobs.get(job.id)?.percent).toBe(0);
    report.progress('Claude fragen', null);
    expect(jobs.get(job.id)).toMatchObject({stage: 'Claude fragen', percent: null});

    gate.resolve(null);
    await jobs.idle();
  });

  it('trägt die Projektkennung nach, wenn sie erst im Lauf entsteht', async () => {
    const jobs = new JobManager();
    const job = jobs.start({kind: 'import', project: null, label: 'Importieren'}, async (report) => {
      report.project('neues-video');
      return null;
    });
    await jobs.idle();
    expect(jobs.get(job.id)?.project).toBe('neues-video');
  });

  it('merkt sich nur die letzten Aufträge, die neuesten zuerst', async () => {
    const jobs = new JobManager({keep: 3});
    const ids: string[] = [];
    for (let round = 0; round < 5; round++) {
      ids.push(jobs.start(spec, async () => round).id);
      await jobs.idle();
    }
    expect(jobs.list().map((job) => job.id)).toEqual([ids[4], ids[3], ids[2]]);
    expect(jobs.get(ids[0])).toBeNull();
  });

  it('gibt Kopien heraus, die sich nicht nachträglich ändern', async () => {
    const jobs = new JobManager();
    const gate = controllable<null>();
    const snapshot = jobs.start(spec, () => gate.promise);
    gate.resolve(null);
    await jobs.idle();
    expect(snapshot.status).toBe('laeuft');
  });
});
