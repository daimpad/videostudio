import {describe, expect, it} from 'vitest';
import {buildCutFadeArgs, cutFadeFilter, MAX_INLINE_FILTER_CHARS} from '../../src/services/render/cutFades';

const depthOf = (text: string) => {
  let depth = 0;
  let deepest = 0;
  for (const char of text) {
    if (char === '(') deepest = Math.max(deepest, ++depth);
    if (char === ')') depth--;
  }
  return deepest;
};

describe('cutFadeFilter', () => {
  it('liefert nichts, wenn es keine Schnittstelle gibt', () => {
    expect(cutFadeFilter([], 0.008)).toBeNull();
  });

  it('liefert nichts, wenn die Blende abgeschaltet ist', () => {
    expect(cutFadeFilter([4.5], 0)).toBeNull();
  });

  it('blendet an einer Schnittstelle auf null aus und wieder ein', () => {
    expect(cutFadeFilter([4.5], 0.008)).toBe("aeval='val(ch)*min(1,abs(t-4.5)/0.008)':c=same");
  });

  it('richtet sich bei mehreren Schnittstellen nach der nächstgelegenen', () => {
    expect(cutFadeFilter([2, 6], 0.008)).toBe("aeval='val(ch)*if(lt(t,4),min(1,abs(t-2)/0.008),min(1,abs(t-6)/0.008))':c=same");
  });

  it('sortiert die Schnittstellen', () => {
    expect(cutFadeFilter([6, 2], 0.008)).toBe(cutFadeFilter([2, 6], 0.008));
  });

  it('rundet Zeiten auf Mikrosekunden', () => {
    expect(cutFadeFilter([64 / 30], 0.008)).toContain('abs(t-2.133333)');
  });

  it('nennt jede Schnittstelle genau einmal und schachtelt auch bei vielen nur wenige Ebenen tief', () => {
    const points = Array.from({length: 500}, (_, index) => (index + 1) * 0.5);
    const filter = cutFadeFilter(points, 0.008)!;
    expect(filter.match(/abs\(t-/g)).toHaveLength(500);
    expect(filter).toContain('abs(t-250)');
    // Ein Entscheidungsbaum: Pro Tonabtastwert werden nur etwa log2(500) Vergleiche gerechnet, nicht 500.
    expect(depthOf(filter)).toBeLessThanOrEqual(14);
  });
});

describe('buildCutFadeArgs', () => {
  const request = {input: 'C:/tmp/ton.wav', output: 'C:/tmp/ton-blenden.wav', scriptFile: 'C:/tmp/blenden.txt'};

  it('übergibt einen kurzen Filter direkt und schreibt unkomprimierten Ton', () => {
    const {args, script} = buildCutFadeArgs({...request, filter: "aeval='val(ch)':c=same"});
    expect(script).toBeNull();
    expect(args).toEqual([
      '-hide_banner', '-nostdin', '-nostats', '-y',
      '-i', 'C:/tmp/ton.wav',
      '-af', "aeval='val(ch)':c=same",
      '-c:a', 'pcm_s16le',
      'C:/tmp/ton-blenden.wav',
    ]);
  });

  it('legt einen sehr langen Filter in eine Datei, damit die Befehlszeile nicht zu lang wird', () => {
    const filter = `aeval='val(ch)*${'1*'.repeat(MAX_INLINE_FILTER_CHARS)}1':c=same`;
    const {args, script} = buildCutFadeArgs({...request, filter});
    expect(script).toBe(filter);
    expect(args).not.toContain(filter);
    expect(args.slice(args.indexOf('-/af'), args.indexOf('-/af') + 2)).toEqual(['-/af', 'C:/tmp/blenden.txt']);
  });
});
