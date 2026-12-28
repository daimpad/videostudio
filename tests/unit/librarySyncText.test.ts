import {describe, expect, it} from 'vitest';
import type {SyncState} from '../../src/shared/librarySync';
import {restartText, savedText, syncText, updateText} from '../../src/ui/library/sync';

const state = (episodes: string[], profiles: string[], saved: SyncState['saved'] = null): SyncState => ({possible: true, unsaved: {episodes, profiles}, saved, restart: 'nein'});

describe('Sätze zum Sichern und Holen', () => {
  it('nennt, was nur auf dem Rechner liegt', () => {
    expect(syncText(state(['a'], []))).toBe('Änderungen an einer Folge liegen nur auf diesem Rechner.');
    expect(syncText(state(['a', 'b'], ['p']))).toBe('Änderungen an 2 Folgen und einem Erscheinungsbild liegen nur auf diesem Rechner.');
    expect(syncText(state([], []))).toBe('Auf diesem Rechner gibt es keine ungesicherten Änderungen.');
    expect(syncText(state([], [], {at: '2026-12-28T12:00:00Z', branch: 'x'}))).toMatch(/^Alle Änderungen sind gesichert, zuletzt am 28\.12\.2026, \d\d:00\.$/);
  });

  it('sagt, was geholt wurde und wann ein Neustart nötig ist', () => {
    expect(updateText({parts: [{name: 'Erklärfilme', news: 0}, {name: 'Programm', news: 0}], restart: 'nein'})).toBe('Alles ist schon auf dem neuesten Stand.');
    expect(updateText({parts: [{name: 'Erklärfilme', news: 3}, {name: 'Programm', news: 1}], restart: 'neu starten'})).toBe('Auf den neuesten Stand gebracht: Erklärfilme, Programm.');
    expect(savedText({episodes: [], profiles: []})).toBe('Es war schon alles gesichert.');
    expect([restartText('nein'), restartText('neu starten')?.includes('setup.ps1'), restartText('einrichten')?.includes('setup.ps1')]).toEqual([null, false, true]);
  });
});
