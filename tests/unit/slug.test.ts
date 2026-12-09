import {describe, expect, it} from 'vitest';
import {slugify} from '../../src/shared/slug';

describe('slugify', () => {
  it('ersetzt deutsche Umlaute und Leerzeichen', () => {
    expect(slugify('Mein Video Brücke')).toBe('mein-video-bruecke');
  });

  it('schreibt ß als ss und entfernt Sonderzeichen', () => {
    expect(slugify('Ärger & Spaß')).toBe('aerger-spass');
  });

  it('entfernt Akzente anderer Sprachen', () => {
    expect(slugify('Café Olé')).toBe('cafe-ole');
  });

  it('fasst Trennzeichen zusammen und schneidet Ränder ab', () => {
    expect(slugify('  Mein Video #1 (final)  ')).toBe('mein-video-1-final');
  });

  it('liefert einen Ersatznamen, wenn nichts Verwertbares übrig bleibt', () => {
    expect(slugify('!!!')).toBe('projekt');
  });

  it('begrenzt die Länge auf 60 Zeichen ohne Bindestrich am Ende', () => {
    const slug = slugify('a'.repeat(59) + ' b c');
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith('-')).toBe(false);
  });
});
