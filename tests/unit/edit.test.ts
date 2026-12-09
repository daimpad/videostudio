import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {loadEdit, saveEdit} from '../../src/services/projects/edit';
import {defaultEdit, editSchema} from '../../src/shared/edit';

describe('editSchema', () => {
  it('nimmt die Vorgabe eines neuen Projekts an', () => {
    expect(editSchema.safeParse(defaultEdit()).success).toBe(true);
  });

  it('startet ohne Bauchbinde, damit kein Platzhaltertext im fertigen Video landet', () => {
    expect(defaultEdit().lowerThirds).toEqual([]);
  });

  it('startet mit vollem Bild ohne Zoom', () => {
    expect(defaultEdit().framing).toEqual({scale: 1, focusX: 0.5, focusY: 0.5, zooms: []});
  });

  it('lehnt einen Zoom ab, der vor seinem Beginn endet', () => {
    const edit = defaultEdit();
    edit.framing.zooms.push({id: 'z1', startSec: 5, endSec: 4, scale: 1.2, focusX: 0.5, focusY: 0.3});
    expect(editSchema.safeParse(edit).success).toBe(false);
  });

  it('lehnt einen Zoom unter 1 ab, weil sonst schwarze Ränder entstehen', () => {
    const edit = defaultEdit();
    edit.framing.zooms.push({id: 'z1', startSec: 1, endSec: 4, scale: 0.8, focusX: 0.5, focusY: 0.3});
    expect(editSchema.safeParse(edit).success).toBe(false);
  });

  it('lehnt eine Bauchbinde ohne Text ab', () => {
    const edit = defaultEdit();
    edit.lowerThirds.push({id: 'b1', title: '', subtitle: '', startSec: 1, durationSec: 4});
    expect(editSchema.safeParse(edit).success).toBe(false);
  });

  it('lehnt unbekannte Felder ab, damit Tippfehler auffallen', () => {
    expect(editSchema.safeParse({...defaultEdit(), lowerThird: []}).success).toBe(false);
  });

  it('startet ohne Texteinblendungen und liest ältere Dateien, die das Feld noch nicht kennen', () => {
    expect(defaultEdit().textOverlays).toEqual([]);
    const {textOverlays: _removed, ...older} = defaultEdit();
    expect(editSchema.parse(older).textOverlays).toEqual([]);
  });

  it('nimmt eine Texteinblendung an und lehnt leeren oder überlangen Text ab', () => {
    const edit = defaultEdit();
    edit.textOverlays.push({id: 't1', text: 'Drei Schritte', startSec: 2, durationSec: 3});
    expect(editSchema.safeParse(edit).success).toBe(true);
    edit.textOverlays[0].text = '   ';
    expect(editSchema.safeParse(edit).success).toBe(false);
    edit.textOverlays[0].text = 'x'.repeat(121);
    expect(editSchema.safeParse(edit).success).toBe(false);
  });
});

describe('Gestaltung eines Projekts speichern und laden', () => {
  let root: string;
  const slug = 'testprojekt';

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio edit ü-'));
    await fs.mkdir(path.join(root, 'projects', slug), {recursive: true});
  });

  afterEach(async () => {
    await fs.rm(root, {recursive: true, force: true});
  });

  it('legt beim ersten Laden die Vorgabe als edit.json an', async () => {
    const edit = await loadEdit(root, slug);
    expect(edit).toEqual(defaultEdit());
    const stored = JSON.parse(await fs.readFile(path.join(root, 'projects', slug, 'edit.json'), 'utf8'));
    expect(stored).toEqual(defaultEdit());
  });

  it('liest gespeicherte Änderungen wieder ein', async () => {
    const edit = defaultEdit();
    edit.lowerThirds.push({id: 'b1', title: 'Ada Lovelace', subtitle: 'Mathematikerin', startSec: 1, durationSec: 4});
    await saveEdit(root, slug, edit);
    expect(await loadEdit(root, slug)).toEqual(edit);
  });

  it('meldet einen ungültigen Wert mit dem Namen des Feldes und lässt die Datei unangetastet', async () => {
    const file = path.join(root, 'projects', slug, 'edit.json');
    const broken = {...defaultEdit(), framing: {scale: 0.5, focusX: 0.5, focusY: 0.5, zooms: []}};
    await fs.writeFile(file, JSON.stringify(broken));
    await expect(loadEdit(root, slug)).rejects.toThrow(/framing\.scale/);
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual(broken);
  });

  it('weigert sich, für ein unbekanntes Projekt eine Datei anzulegen', async () => {
    await expect(loadEdit(root, 'gibt-es-nicht')).rejects.toThrow(/Projekt nicht gefunden/);
  });
});
