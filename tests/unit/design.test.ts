import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {loadDesign} from '../../src/services/design';
import {CAPTION_PRESETS, activeCaptionPreset, applyCaptionPreset} from '../../src/shared/captionPresets';
import {DEFAULT_TEXT_OVERLAY, designSchema, resolveDesign, withDesignOverride, type Design} from '../../src/shared/design';

const repoRoot = path.resolve(__dirname, '..', '..');

async function repoDesign(): Promise<Design> {
  return designSchema.parse(JSON.parse(await fs.readFile(path.join(repoRoot, 'config', 'design.json'), 'utf8')));
}

describe('Gestaltungssystem config/design.json', () => {
  it('ist gültig und nennt nur Schriftdateien, die in assets/fonts liegen', async () => {
    const design = await repoDesign();
    expect(design.fonts.length).toBeGreaterThan(0);
    for (const font of design.fonts) {
      await expect(fs.access(path.join(repoRoot, 'assets', 'fonts', font.file))).resolves.toBeUndefined();
    }
  });

  it('nennt ein Logo, das in assets/logos liegt', async () => {
    const design = await repoDesign();
    expect(design.logo.file).not.toBeNull();
    await expect(fs.access(path.join(repoRoot, 'assets', 'logos', design.logo.file!))).resolves.toBeUndefined();
  });

  it('hält Untertitel und Bauchbinde innerhalb des sicheren Bereichs auseinander', async () => {
    const design = await repoDesign();
    const captionBottom =
      design.captions.positionY * 1920 + (design.captions.maxLines * design.captions.fontSize * design.captions.lineHeight) / 2;
    const lowerThirdHeight =
      2 * design.lowerThird.paddingY + design.lowerThird.titleSize * 1.2 + design.lowerThird.subtitleSize * 1.3;
    const lowerThirdTop = 1920 - design.safeArea.bottom - lowerThirdHeight;
    expect(captionBottom).toBeLessThan(lowerThirdTop);
  });
});

describe('Gestaltung der Texteinblendungen', () => {
  it('setzt Texteinblendungen in den sicheren Bereich und über die Untertitel', async () => {
    const design = await repoDesign();
    const height = 2 * design.textOverlay.paddingY + 2 * design.textOverlay.fontSize * design.textOverlay.lineHeight;
    const top = design.textOverlay.positionY * 1920 - height / 2;
    const captionTop =
      design.captions.positionY * 1920 - (design.captions.maxLines * design.captions.fontSize * design.captions.lineHeight) / 2;
    expect(top).toBeGreaterThanOrEqual(design.safeArea.top);
    expect(top + height).toBeLessThan(captionTop);
  });

  it('ergänzt bei einer älteren Datei ohne diesen Abschnitt die Vorgabe', async () => {
    const {textOverlay: _removed, ...older} = await repoDesign();
    expect(designSchema.parse(older).textOverlay).toEqual(DEFAULT_TEXT_OVERLAY);
  });

  it('lässt sich je Projekt abwandeln', async () => {
    const resolved = resolveDesign(await repoDesign(), {textOverlay: {background: 'accent', animation: 'slide'}});
    expect(resolved.textOverlay).toMatchObject({background: 'accent', animation: 'slide', fontSize: DEFAULT_TEXT_OVERLAY.fontSize});
  });
});

describe('designSchema', () => {
  it('lehnt unbekannte Felder ab, damit Tippfehler auffallen', async () => {
    const design = await repoDesign();
    const result = designSchema.safeParse({...design, captions: {...design.captions, fontsize: 80}});
    expect(result.success).toBe(false);
  });

  it('lehnt Farben ab, die kein Hex-Wert sind', async () => {
    const design = await repoDesign();
    const result = designSchema.safeParse({...design, colors: {...design.colors, accent: 'gelb'}});
    expect(result.success).toBe(false);
  });

  it('lehnt Dateinamen mit Pfadanteil ab', async () => {
    const design = await repoDesign();
    const result = designSchema.safeParse({...design, logo: {...design.logo, file: '../geheim.png'}});
    expect(result.success).toBe(false);
  });
});

describe('resolveDesign', () => {
  it('überschreibt nur die genannten Werte und lässt den Rest unverändert', async () => {
    const base = await repoDesign();
    const resolved = resolveDesign(base, {colors: {accent: '#FF0000'}, captions: {fontSize: 90}});
    expect(resolved.colors.accent).toBe('#FF0000');
    expect(resolved.captions.fontSize).toBe(90);
    expect(resolved.colors.text).toBe(base.colors.text);
    expect(resolved.captions.fontWeight).toBe(base.captions.fontWeight);
  });

  it('verändert die Vorlage nicht', async () => {
    const base = await repoDesign();
    const before = JSON.stringify(base);
    resolveDesign(base, {colors: {accent: '#FF0000'}});
    expect(JSON.stringify(base)).toBe(before);
  });

  it('meldet einen falschen Wert mit dem Namen des Feldes', async () => {
    const base = await repoDesign();
    expect(() => resolveDesign(base, {captions: {fontSize: 'riesig'}})).toThrow(/captions\.fontSize/);
  });

  it('meldet ein unbekanntes Feld mit seinem Namen', async () => {
    const base = await repoDesign();
    expect(() => resolveDesign(base, {captions: {fontsize: 80}})).toThrow(/fontsize/);
  });
});

describe('withDesignOverride', () => {
  it('trägt eine Abweichung ein und lässt andere stehen', async () => {
    const base = await repoDesign();
    const first = withDesignOverride({}, base, ['captions', 'fontSize'], 90);
    const second = withDesignOverride(first, base, ['colors', 'accent'], '#FF0000');
    expect(first).toEqual({captions: {fontSize: 90}});
    expect(second).toEqual({captions: {fontSize: 90}, colors: {accent: '#FF0000'}});
    expect(resolveDesign(base, second).captions.fontSize).toBe(90);
  });

  it('entfernt die Abweichung, wenn der Wert wieder der Vorgabe entspricht, und räumt leere Abschnitte ab', async () => {
    const base = await repoDesign();
    const overrides = {captions: {fontSize: 90, uppercase: true}, colors: {accent: '#FF0000'}};
    const withoutColor = withDesignOverride(overrides, base, ['colors', 'accent'], base.colors.accent);
    expect(withoutColor).toEqual({captions: {fontSize: 90, uppercase: true}});
    const withoutSize = withDesignOverride(withoutColor, base, ['captions', 'fontSize'], base.captions.fontSize);
    expect(withoutSize).toEqual({captions: {uppercase: true}});
  });

  it('kann das Logo abwählen und wieder auf die Vorgabe setzen', async () => {
    const base = await repoDesign();
    const none = withDesignOverride({}, base, ['logo', 'file'], null);
    expect(none).toEqual({logo: {file: null}});
    expect(resolveDesign(base, none).logo.file).toBeNull();
    expect(withDesignOverride(none, base, ['logo', 'file'], base.logo.file)).toEqual({});
  });

  it('verändert die übergebenen Abweichungen nicht', async () => {
    const base = await repoDesign();
    const overrides = {captions: {fontSize: 90}};
    withDesignOverride(overrides, base, ['captions', 'fontSize'], 100);
    withDesignOverride(overrides, base, ['captions', 'fontSize'], base.captions.fontSize);
    expect(overrides).toEqual({captions: {fontSize: 90}});
  });
});

describe('Untertitelstile', () => {
  it('ergeben alle eine gültige Gestaltung und haben eindeutige Namen', async () => {
    const base = await repoDesign();
    expect(new Set(CAPTION_PRESETS.map((preset) => preset.id)).size).toBe(CAPTION_PRESETS.length);
    expect(new Set(CAPTION_PRESETS.map((preset) => preset.label)).size).toBe(CAPTION_PRESETS.length);
    for (const preset of CAPTION_PRESETS) {
      expect(() => resolveDesign(base, applyCaptionPreset({}, base, preset.id))).not.toThrow();
    }
  });

  it('werden an der Gestaltung wiedererkannt', async () => {
    const base = await repoDesign();
    for (const preset of CAPTION_PRESETS) {
      const design = resolveDesign(base, applyCaptionPreset({}, base, preset.id));
      expect(activeCaptionPreset(design)).toBe(preset.id);
    }
    const custom = resolveDesign(base, {captions: {highlight: 'box', animation: 'none', uppercase: true}});
    expect(activeCaptionPreset(custom)).toBeNull();
  });

  it('lassen Abweichungen stehen, die nicht zum Stil gehören', async () => {
    const base = await repoDesign();
    const overrides = applyCaptionPreset({captions: {positionY: 0.5}, colors: {accent: '#00FF00'}}, base, CAPTION_PRESETS[1].id);
    expect(overrides).toMatchObject({captions: {positionY: 0.5}, colors: {accent: '#00FF00'}});
  });

  it('lehnen einen unbekannten Stil ab', async () => {
    const base = await repoDesign();
    expect(() => applyCaptionPreset({}, base, 'gibt-es-nicht')).toThrow(/Untertitelstil/);
  });
});

describe('loadDesign', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio design ü-'));
    await fs.mkdir(path.join(root, 'config'));
  });

  afterEach(async () => {
    await fs.rm(root, {recursive: true, force: true});
  });

  it('liest die Gestaltung aus config/design.json', async () => {
    await fs.copyFile(path.join(repoRoot, 'config', 'design.json'), path.join(root, 'config', 'design.json'));
    const design = await loadDesign(root);
    expect(design.version).toBe(1);
  });

  it('meldet eine fehlende Datei verständlich', async () => {
    await expect(loadDesign(root)).rejects.toThrow(/design\.json fehlt/);
  });

  it('meldet einen ungültigen Wert mit dem Namen des Feldes', async () => {
    const design = JSON.parse(await fs.readFile(path.join(repoRoot, 'config', 'design.json'), 'utf8'));
    design.safeArea.top = -5;
    await fs.writeFile(path.join(root, 'config', 'design.json'), JSON.stringify(design));
    await expect(loadDesign(root)).rejects.toThrow(/safeArea\.top/);
  });
});
