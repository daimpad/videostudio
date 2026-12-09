import {describe, expect, it} from 'vitest';
import {isMediaFetchFailure, onMediaErrorWhileRendering} from '../../src/shared/mediaErrors';

describe('isMediaFetchFailure', () => {
  it('erkennt den gescheiterten Abruf, wie der Browser ihn meldet', () => {
    expect(isMediaFetchFailure('Failed to fetch')).toBe(true);
    expect(isMediaFetchFailure('TypeError: Failed to fetch\n    at fetchFn (http://localhost:3000/bundle.js:1:1)')).toBe(true);
  });

  it('erkennt die Meldung, die @remotion/media ohne Ursache weitergibt', () => {
    expect(isMediaFetchFailure('Network error fetching http://127.0.0.1:51234/abc/projects/clip/media/working.mp4.')).toBe(true);
  });

  it('hält ein Video, das sich nicht lesen lässt, nicht für einen gescheiterten Abruf', () => {
    expect(isMediaFetchFailure('Unsupported configuration')).toBe(false);
    expect(isMediaFetchFailure('Unknown container format http://127.0.0.1:51234/abc/projects/clip/media/working.mp4.')).toBe(false);
    expect(isMediaFetchFailure('No composition with the ID "TalkingHead" found.')).toBe(false);
  });
});

describe('onMediaErrorWhileRendering', () => {
  it('bricht das Rendern ab, wenn der Abruf des Videos gescheitert ist', () => {
    expect(onMediaErrorWhileRendering(new TypeError('Failed to fetch'))).toBe('fail');
    expect(onMediaErrorWhileRendering(new Error('Network error fetching http://127.0.0.1:51234/x/working.mp4.'))).toBe('fail');
  });

  it('überlässt jeden anderen Fehler der Bibliothek', () => {
    expect(onMediaErrorWhileRendering(new Error('Unsupported configuration'))).toBeUndefined();
  });
});
