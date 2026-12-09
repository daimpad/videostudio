import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {pythonExecutable} from '../../src/services/transcribe/transcribeProject';
import {buildSrtCues, toSrt} from '../../src/shared/srt';
import type {Sentence, Word} from '../../src/shared/transcript';

// Die Untertiteldatei entsteht an zwei Stellen: bei der Transkription in Python, für geschnittene Videos in TypeScript.
// Beide müssen dasselbe Ergebnis liefern. Hier laufen beide mit demselben Transkript.
const pythonDir = path.resolve(__dirname, '..', '..', 'python');

const PYTHON_SCRIPT = [
  'import json, sys',
  'from studio_py.srt import build_cues, to_srt',
  'data = json.load(sys.stdin)',
  "sys.stdout.buffer.write(to_srt(build_cues(data['words'], data['sentences'])).encode('utf-8'))",
].join('\n');

const VOCABULARY = [
  'ja', 'und', 'die', 'Brücke', 'ist', 'gesperrt', 'seit', 'Jahren', 'niemand', 'weiß', 'warum', 'eigentlich',
  'Verkehrsinfrastrukturfinanzierungsgesellschaft', 'aber', 'heute', 'reden', 'wir', 'darüber', 'ganz', 'in', 'Ruhe',
  'Höfe', 'Straßenbahn', 'über', 'den', 'Fluss', 'das', 'geht', 'so', 'nicht', 'weiter', 'oder', 'doch', 'Stück', 'für',
];

/** Erfundenes Transkript mit kurzen und langen Sätzen, schnellem und sehr langsamem Sprechen. Immer dasselbe. */
function fixture(): {words: Word[]; sentences: Sentence[]} {
  let seed = 7;
  const next = (limit: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % limit;
  };
  const words: Word[] = [];
  const sentences: Sentence[] = [];
  let time = 0.3;
  for (let id = 1; id <= 40; id++) {
    const count = 1 + next(24);
    const slow = id % 7 === 0;
    const firstWord = words.length;
    for (let position = 0; position < count; position++) {
      const text = VOCABULARY[next(VOCABULARY.length)] + (position === count - 1 ? '.' : '');
      const duration = (slow ? 0.9 : 0.12) + next(30) / 100;
      words.push({index: words.length, start: Number(time.toFixed(3)), end: Number((time + duration).toFixed(3)), text, probability: 1});
      time += duration + next(20) / 100;
    }
    const sentenceWords = words.slice(firstWord);
    sentences.push({
      id,
      start: sentenceWords[0].start,
      end: sentenceWords[sentenceWords.length - 1].end,
      text: sentenceWords.map((word) => word.text).join(' '),
      firstWord,
      lastWord: words.length - 1,
    });
    time += 0.2 + next(150) / 100;
  }
  return {words, sentences};
}

describe('Untertiteldatei aus TypeScript und aus Python', () => {
  it('stimmen Zeichen für Zeichen überein', async () => {
    const transcript = fixture();
    const fromNode = toSrt(buildSrtCues(transcript.words, transcript.sentences));

    const {stdout: fromPython} = await run(pythonExecutable(pythonDir), ['-c', PYTHON_SCRIPT], {
      cwd: pythonDir,
      input: JSON.stringify(transcript),
      env: {...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8'},
    });

    // Das Beispiel ist nur etwas wert, wenn es die schwierigen Fälle enthält: mehrere Untertitel je Satz und zweizeilige.
    const blocks = fromNode.trimEnd().split('\n\n');
    expect(blocks.length).toBeGreaterThan(transcript.sentences.length);
    expect(blocks.some((block) => block.split('\n').length === 4)).toBe(true);
    expect(fromNode).toContain('Verkehrsinfrastrukturfinanzierungsgesellschaft');
    expect(fromPython).toBe(fromNode);
  });
});
