import {describe, expect, it} from 'vitest';
import {parseRoute, routeHash} from '../../src/ui/route';

describe('parseRoute', () => {
  it('liest Projekt und Schritt aus der Adresse', () => {
    expect(parseRoute('#/testvideo-bruecke-7/schnitt')).toEqual({slug: 'testvideo-bruecke-7', step: 'schnitt'});
    expect(parseRoute('#/bruecke-6/export')).toEqual({slug: 'bruecke-6', step: 'export'});
  });

  it('kennt die Projektliste an der leeren Adresse', () => {
    expect(parseRoute('')).toEqual({slug: null, step: null});
    expect(parseRoute('#')).toEqual({slug: null, step: null});
    expect(parseRoute('#/')).toEqual({slug: null, step: null});
  });

  it('lässt den Schritt offen, wenn er fehlt oder unbekannt ist', () => {
    expect(parseRoute('#/bruecke-6')).toEqual({slug: 'bruecke-6', step: null});
    expect(parseRoute('#/bruecke-6/')).toEqual({slug: 'bruecke-6', step: null});
    expect(parseRoute('#/bruecke-6/unsinn')).toEqual({slug: 'bruecke-6', step: null});
  });

  it('entschlüsselt kodierte Zeichen', () => {
    expect(parseRoute('#/mein%20video/transkript')).toEqual({slug: 'mein video', step: 'transkript'});
  });

  it('scheitert nicht an einer kaputt kodierten Adresse', () => {
    expect(parseRoute('#/%E0%A4%A/schnitt')).toEqual({slug: null, step: null});
  });
});

describe('routeHash', () => {
  it('schreibt Projekt und Schritt so, wie parseRoute sie liest', () => {
    expect(routeHash('testvideo-bruecke-7', 'schnitt')).toBe('#/testvideo-bruecke-7/schnitt');
    expect(parseRoute(routeHash('mein video', 'export'))).toEqual({slug: 'mein video', step: 'export'});
  });

  it('schreibt die Projektliste als leere Adresse', () => {
    expect(routeHash(null, 'video')).toBe('#/');
    expect(routeHash(null, 'export')).toBe('#/');
  });
});
