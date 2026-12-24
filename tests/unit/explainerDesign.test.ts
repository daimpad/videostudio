import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {loadExplainerDesign} from '../../src/services/explainerDesign';
import {EXPLAINER_FORMAT} from '../../src/shared/format';
import {captionZoneTop, explainerDesignSchema, type ExplainerDesign} from '../../src/shared/explainerDesign';

const repoRoot = path.resolve(__dirname, '..', '..');

async function repoExplainerDesign(): Promise<ExplainerDesign> {
  const file = path.join(repoRoot, 'config', 'design-erklaerfilm.json');
  return explainerDesignSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
}

describe('Format des Erklärfilms', () => {
  it('ist Querformat 1920 x 1080 mit 30 Bildern pro Sekunde', () => {
    expect(EXPLAINER_FORMAT).toEqual({width: 1920, height: 1080, fps: 30});
  });
});

describe('Gestaltung config/design-erklaerfilm.json', () => {
  it('ist gültig und nennt nur Schriftdateien, die in assets/fonts liegen', async () => {
    const design = await repoExplainerDesign();
    for (const font of design.fonts) {
      await expect(fs.access(path.join(repoRoot, 'assets', 'fonts', font.file))).resolves.toBeUndefined();
    }
  });

  it('bringt für jede der drei Rollen eine Schrift mit', async () => {
    const design = await repoExplainerDesign();
    const families = new Set(design.fonts.map((font) => font.family));
    expect(families.has(design.type.display)).toBe(true);
    expect(families.has(design.type.body)).toBe(true);
    expect(families.has(design.type.label)).toBe(true);
  });

  it('hat scharfe Ecken und einen harten Schatten ohne Weichzeichnung', async () => {
    const design = await repoExplainerDesign();
    expect(design.form.radius).toBe(0);
    expect(design.form.shadowOffset).toBeGreaterThan(0);
  });

  it('setzt den harten Schatten 12 px nach rechts unten, wie Tafeln und Karten des Films', async () => {
    const design = await repoExplainerDesign();
    expect(design.form.shadowOffset).toBe(12);
  });

  it('kennt genau zwei Linienarten in derselben Stärke', async () => {
    const design = await repoExplainerDesign();
    expect(design.form.rule).toBe(design.form.ruleDashed.width);
  });

  it('zieht Linien und Konturen 3 px stark, nur feine Teile wie Skalen 2 px', async () => {
    const design = await repoExplainerDesign();
    expect(design.form.rule).toBe(3);
    expect(design.form.ruleFine).toBe(2);
    expect(design.form.ruleFine).toBeLessThan(design.form.rule);
  });

  it('lässt Text und Grafik in 500 ms erscheinen', async () => {
    const design = await repoExplainerDesign();
    expect(design.motion.inSec).toBe(0.5);
  });

  it('lässt die Kamera 1000 ms fahren', async () => {
    const design = await repoExplainerDesign();
    expect(design.motion.cameraSec).toBe(1);
  });

  it('lässt das untere Fünftel des Bildes (216 px) für die Untertitel frei', async () => {
    const design = await repoExplainerDesign();
    expect(captionZoneTop(design, EXPLAINER_FORMAT.height)).toBe(864);
  });
});

describe('Schema der Erklärfilm-Gestaltung', () => {
  it('weist unbekannte Felder ab', async () => {
    const design = await repoExplainerDesign();
    const result = explainerDesignSchema.safeParse({...design, verlauf: true});
    expect(result.success).toBe(false);
  });

  it('lässt keine runden Ecken zu', async () => {
    const design = await repoExplainerDesign();
    const result = explainerDesignSchema.safeParse({...design, form: {...design.form, radius: 4}});
    expect(result.success).toBe(false);
  });
});

describe('loadExplainerDesign', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'erklaerfilm ü-'));
    await fs.mkdir(path.join(root, 'config'));
  });
  afterEach(async () => {
    await fs.rm(root, {recursive: true, force: true});
  });

  it('liest die Datei des Repositorys', async () => {
    const design = await loadExplainerDesign(repoRoot);
    expect(design.colors.paper).toBe('#FFFEE5');
  });

  it('meldet eine fehlende Datei verständlich', async () => {
    await expect(loadExplainerDesign(root)).rejects.toThrow('config/design-erklaerfilm.json fehlt');
  });

  it('meldet ungültigen Inhalt mit der Stelle', async () => {
    await fs.writeFile(path.join(root, 'config', 'design-erklaerfilm.json'), '{"version": 2}', 'utf8');
    await expect(loadExplainerDesign(root)).rejects.toThrow('config/design-erklaerfilm.json ist ungültig');
  });
});
