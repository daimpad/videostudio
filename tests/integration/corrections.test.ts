import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {writeJsonAtomic} from '../../src/services/files';
import {projectPaths} from '../../src/services/paths';
import {loadCorrections, saveSentenceCorrection} from '../../src/services/projects/corrections';
import {loadTranscript} from '../../src/services/projects/transcript';
import {buildSrtCues, toSrt} from '../../src/shared/srt';
import {sampleTranscript} from '../sampleTranscript';

const slug = 'demo';
let root: string;

const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));
const exists = (file: string) => fs.access(file).then(() => true, () => false);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio korrektur ü-'));
  await writeJsonAtomic(projectPaths(root, slug).transcriptJson, sampleTranscript());
});

afterEach(async () => {
  await fs.rm(root, {recursive: true, force: true});
});

describe('saveSentenceCorrection', () => {
  it('speichert die Korrektur getrennt, bewahrt das Erkannte und schreibt Transkript und Untertiteldatei neu', async () => {
    const paths = projectPaths(root, slug);
    const raw = sampleTranscript();

    const result = await saveSentenceCorrection(root, slug, 2, 'Wie macht ihr das denn?', {now: '2026-12-07T20:00:00.000Z'});

    expect(result.transcript.sentences[1].text).toBe('Wie macht ihr das denn?');
    expect(result.corrections).toEqual([
      {sentenceId: 2, text: 'Wie macht ihr das denn?', original: 'Wie macht ihr das den?', correctedAt: '2026-12-07T20:00:00.000Z'},
    ]);
    // Das Ergebnis der Spracherkennung liegt unverändert daneben.
    expect(await readJson(paths.transcriptRawJson)).toEqual(raw);
    expect((await readJson(paths.correctionsFile)).sentences).toEqual([
      {sentenceId: 2, text: 'Wie macht ihr das denn?', correctedAt: '2026-12-07T20:00:00.000Z'},
    ]);
    // Alles Weitere (Untertitel, Schnittregeln, Export) liest wie bisher transcript.json.
    const stored = await loadTranscript(root, slug);
    expect(stored).toEqual(result.transcript);
    expect(await fs.readFile(paths.transcriptSrt, 'utf8')).toBe(toSrt(buildSrtCues(stored!.words, stored!.sentences)));
    expect(await fs.readFile(paths.transcriptSrt, 'utf8')).toContain('denn?');
  });

  it('wendet eine zweite Korrektur auf das Erkannte an, nicht auf das schon Korrigierte', async () => {
    await saveSentenceCorrection(root, slug, 3, 'Du musst runterzählen.');
    const result = await saveSentenceCorrection(root, slug, 3, 'Du musst jetzt runter zählen.');

    expect(result.transcript.sentences[2].text).toBe('Du musst jetzt runter zählen.');
    expect(result.corrections.map((correction) => correction.original)).toEqual(['Du musst runter zählen.']);
    expect(await readJson(projectPaths(root, slug).transcriptRawJson)).toEqual(sampleTranscript());
  });

  it('nimmt eine Korrektur zurück: Das Transkript entspricht wieder dem Erkannten', async () => {
    const paths = projectPaths(root, slug);
    await saveSentenceCorrection(root, slug, 1, 'Lächer lich.');
    await saveSentenceCorrection(root, slug, 2, 'Wie macht ihr das denn?');

    const one = await saveSentenceCorrection(root, slug, 1, null);
    expect(one.corrections.map((correction) => correction.sentenceId)).toEqual([2]);
    expect(one.transcript.words).toHaveLength(10);

    const none = await saveSentenceCorrection(root, slug, 2, null);
    expect(none.corrections).toEqual([]);
    expect(none.transcript).toEqual(sampleTranscript());
    expect(await loadTranscript(root, slug)).toEqual(sampleTranscript());
    expect(await exists(paths.correctionsFile)).toBe(false);
  });

  it('legt Korrekturen zu einem älteren Transkript beiseite, statt sie auf das neue anzuwenden', async () => {
    const paths = projectPaths(root, slug);
    await saveSentenceCorrection(root, slug, 2, 'Wie macht ihr das denn?');
    // Neu transkribiert: transcript.json ist wieder ein frisches Ergebnis der Spracherkennung.
    const fresh = sampleTranscript({createdAt: '2026-12-08T09:00:00+00:00', sentences: [['Ganz', 'neu.'], ['Noch', 'ein', 'Satz.']]});
    await writeJsonAtomic(paths.transcriptJson, fresh);

    expect(await loadCorrections(root, slug)).toEqual([]);

    const result = await saveSentenceCorrection(root, slug, 1, 'Ganz neu!');
    expect(result.corrections.map(({sentenceId, original}) => [sentenceId, original])).toEqual([[1, 'Ganz neu.']]);
    expect(await readJson(paths.transcriptRawJson)).toEqual(fresh);
    const archived = (await fs.readdir(paths.analysisDir)).filter((name) => name.startsWith('textkorrekturen-veraltet'));
    expect(archived).toEqual(['textkorrekturen-veraltet-v001.json']);
    expect((await readJson(path.join(paths.analysisDir, archived[0]))).sentences[0].text).toBe('Wie macht ihr das denn?');
  });

  it('meldet verständlich, wenn es noch kein Transkript gibt oder der Wortlaut nicht geht', async () => {
    await expect(saveSentenceCorrection(root, 'anderes', 1, 'Text')).rejects.toThrow(/noch nicht transkribiert/);
    await expect(saveSentenceCorrection(root, slug, 1, '  ')).rejects.toThrow(/nicht leer/);
    // Nach dem abgelehnten Versuch ist nichts geschrieben.
    expect(await exists(projectPaths(root, slug).transcriptRawJson)).toBe(false);
  });
});

describe('loadCorrections', () => {
  it('liefert ohne Korrekturen eine leere Liste', async () => {
    expect(await loadCorrections(root, slug)).toEqual([]);
  });
});
