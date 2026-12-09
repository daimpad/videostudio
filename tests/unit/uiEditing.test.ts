import {describe, expect, it} from 'vitest';
import {defaultEdit, editSchema, type Edit} from '../../src/shared/edit';
import {changesWordCount, isDefaultEdit, newLowerThird, newTextOverlay, newZoom, overlayFromIdea, patchItem, removeItem} from '../../src/ui/editing';

const edit = defaultEdit();

describe('neue Einblendungen', () => {
  it('legt eine Texteinblendung an der Abspielposition an', () => {
    expect(newTextOverlay(12.3456, [])).toEqual({id: 'text-1', text: 'Neuer Text', startSec: 12.35, durationSec: 3});
  });

  it('legt eine Bauchbinde an der Abspielposition an', () => {
    expect(newLowerThird(2, [{id: 'bauchbinde-1'}])).toEqual({id: 'bauchbinde-2', title: 'Name', subtitle: '', startSec: 2, durationSec: 5});
  });

  it('legt einen Zoom an, der vom Grundausschnitt aus näher herangeht', () => {
    const zoom = newZoom(4, {scale: 1.2, focusX: 0.4, focusY: 0.3, zooms: []});
    expect(zoom).toEqual({id: 'zoom-1', startSec: 4, endSec: 7, scale: 1.56, focusX: 0.4, focusY: 0.3});
  });

  it('bleibt beim Zoom unter der größten erlaubten Vergrößerung', () => {
    expect(newZoom(0, {scale: 3.5, focusX: 0.5, focusY: 0.5, zooms: []}).scale).toBe(4);
  });

  it('erzeugt nur Einträge, die das Format von edit.json erfüllen', () => {
    const filled: Edit = {
      ...edit,
      framing: {...edit.framing, zooms: [newZoom(1, edit.framing)]},
      lowerThirds: [newLowerThird(0, [])],
      textOverlays: [newTextOverlay(0, [])],
    };
    expect(editSchema.safeParse(filled).success).toBe(true);
  });
});

describe('overlayFromIdea', () => {
  const idea = {sentenceId: 3, text: 'Runterzählen hilft', startSec: 4.4321, durationSec: 2.5, reason: 'Kernaussage'};

  it('übernimmt Text und Zeiten eines Vorschlags', () => {
    expect(overlayFromIdea(idea, [])).toEqual({id: 'text-1', text: 'Runterzählen hilft', startSec: 4.43, durationSec: 2.5});
  });

  it('kürzt zu lange Texte auf die erlaubte Länge', () => {
    const long = overlayFromIdea({...idea, text: 'x'.repeat(200)}, []);
    expect(long.text).toHaveLength(120);
  });
});

describe('Listen bearbeiten', () => {
  const list = [
    {id: 'a', value: 1},
    {id: 'b', value: 2},
  ];

  it('ändert genau einen Eintrag und lässt die Liste selbst unberührt', () => {
    expect(patchItem(list, 'b', {value: 5})).toEqual([
      {id: 'a', value: 1},
      {id: 'b', value: 5},
    ]);
    expect(list[1].value).toBe(2);
  });

  it('entfernt einen Eintrag', () => {
    expect(removeItem(list, 'a')).toEqual([{id: 'b', value: 2}]);
  });
});

describe('isDefaultEdit', () => {
  it('erkennt ein unberührtes Projekt', () => {
    expect(isDefaultEdit(defaultEdit())).toBe(true);
  });

  it('erkennt jede Abweichung', () => {
    expect(isDefaultEdit({...edit, logo: {enabled: false}})).toBe(false);
    expect(isDefaultEdit({...edit, designOverrides: {captions: {fontSize: 90}}})).toBe(false);
    expect(isDefaultEdit({...edit, textOverlays: [newTextOverlay(0, [])]})).toBe(false);
  });
});

describe('changesWordCount', () => {
  it('meldet nichts, wenn nur die Schreibweise anders ist', () => {
    expect(changesWordCount('Ja, sehr gut.', 'Ja, sehr gut!')).toBe(false);
    expect(changesWordCount('Ja, sehr gut.', '  Ja,   sehr\tgut. ')).toBe(false);
  });

  it('zählt wie das Transkript: Ein frei stehender Gedankenstrich ist ein eigenes Wort', () => {
    expect(changesWordCount('Ja, sehr gut.', 'Ja – sehr gut.')).toBe(true);
  });

  it('meldet ein zusätzliches oder fehlendes Wort', () => {
    expect(changesWordCount('Lächerlich.', 'Lächerlich, oder?')).toBe(true);
    expect(changesWordCount('Ja, sehr gut.', 'Sehr gut.')).toBe(true);
  });

  it('meldet einen leeren Entwurf nicht, er lässt sich ohnehin nicht speichern', () => {
    expect(changesWordCount('Ja, sehr gut.', '   ')).toBe(false);
  });
});
