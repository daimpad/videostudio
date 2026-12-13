import {describe, expect, it} from 'vitest';
import {leseErklaerfilmArgs} from '../../src/services/erklaerfilmCli';

describe('leseErklaerfilmArgs', () => {
  it('liest Befehl, Clip-Ordner und Angaben', () => {
    expect(leseErklaerfilmArgs(['still', 'quelle/clip-01', '--at', '3', '--at', '12,5', '--name', 'Film'])).toEqual({
      aktion: 'still',
      clipOrdner: 'quelle/clip-01',
      name: 'Film',
      logo: undefined,
      zeiten: [3, 12.5],
      open: true,
      port: undefined,
    });
  });

  it('verlangt bei still mindestens eine gültige Zeit', () => {
    expect(leseErklaerfilmArgs(['still', 'clip-01'])).toEqual({fehler: expect.stringMatching(/Zeit/)});
    expect(leseErklaerfilmArgs(['still', 'clip-01', '--at=-1'])).toEqual({fehler: expect.stringMatching(/Zeit/)});
  });

  it('meldet einen unbekannten Befehl und einen fehlenden Ordner', () => {
    expect(leseErklaerfilmArgs(['rendern', 'clip-01'])).toEqual({fehler: expect.stringMatching(/Unbekannter Befehl/)});
    expect(leseErklaerfilmArgs(['entwurf'])).toEqual({fehler: expect.stringMatching(/Clip-Ordner/)});
    expect(leseErklaerfilmArgs([])).toEqual({fehler: expect.stringMatching(/Befehl/)});
  });

  it('liest Port und --no-open für die Vorschau', () => {
    expect(leseErklaerfilmArgs(['preview', 'clip-01', '--no-open', '--port', '3010'])).toMatchObject({open: false, port: 3010});
    expect(leseErklaerfilmArgs(['preview', 'clip-01', '--port', 'abc'])).toEqual({fehler: expect.stringMatching(/Port/)});
  });
});
