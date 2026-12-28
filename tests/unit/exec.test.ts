import {describe, expect, it} from 'vitest';
import {ProcessError, run} from '../../src/services/exec';

const node = process.execPath;

describe('run', () => {
  it('liefert die Standardausgabe', async () => {
    const result = await run(node, ['-e', "process.stdout.write('hallo')"]);
    expect(result.stdout).toBe('hallo');
    expect(result.code).toBe(0);
  });

  it('reicht Argumente mit Leerzeichen und Umlauten unverändert durch', async () => {
    const arg = 'Ordner mit ü und Leerzeichen/datei.mp4';
    const result = await run(node, ['-e', 'process.stdout.write(process.argv[1])', arg]);
    expect(result.stdout).toBe(arg);
  });

  it('meldet Zeilen der Standardausgabe einzeln', async () => {
    const lines: string[] = [];
    await run(node, ['-e', "console.log('a'); console.log('b')"], {onStdoutLine: (line) => lines.push(line)});
    expect(lines).toEqual(['a', 'b']);
  });

  it('wirft ProcessError mit Exit-Code und Ende der Fehlerausgabe', async () => {
    const failing = run(node, ['-e', "console.error('kaputt'); process.exit(3)"]);
    await expect(failing).rejects.toBeInstanceOf(ProcessError);
    await expect(failing).rejects.toMatchObject({code: 3});
    await expect(failing).rejects.toThrow(/kaputt/);
  });

  it('gibt eine Eingabe an das Programm weiter', async () => {
    const result = await run(node, ['-e', 'process.stdin.pipe(process.stdout)'], {input: 'Sätze mit ü und "Anführungszeichen"'});
    expect(result.stdout).toBe('Sätze mit ü und "Anführungszeichen"');
  });

  it('bricht ein laufendes Programm ab und startet nach dem Abbruch keines mehr', async () => {
    const started = Date.now();
    const abort = new AbortController();
    const running = run(node, ['-e', "console.log('da'); setTimeout(() => {}, 30000)"], {signal: abort.signal, onStdoutLine: () => abort.abort()});
    await expect(running).rejects.toThrow('abgebrochen');
    await expect(run(node, ['-e', ''], {signal: abort.signal})).rejects.toThrow('abgebrochen');
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('beendet ein Programm, das länger als erlaubt läuft', async () => {
    const started = Date.now();
    await expect(run(node, ['-e', 'setTimeout(() => {}, 30000)'], {timeoutMs: 300})).rejects.toThrow(/Zeitlimit/);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('meldet ein fehlendes Programm verständlich', async () => {
    await expect(run('gibt-es-nicht-xyz', [])).rejects.toThrow(/gibt-es-nicht-xyz/);
  });
});
