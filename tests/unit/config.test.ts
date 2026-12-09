import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {loadStudioConfig} from '../../src/services/config';

const repoRoot = path.resolve(__dirname, '..', '..');
let tempRoot: string;

async function writeConfig(content: unknown) {
  await fs.mkdir(path.join(tempRoot, 'config'), {recursive: true});
  await fs.writeFile(path.join(tempRoot, 'config', 'studio.json'), JSON.stringify(content), 'utf8');
}

beforeAll(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio config ü-'));
});

afterAll(async () => {
  await fs.rm(tempRoot, {recursive: true, force: true});
});

describe('loadStudioConfig', () => {
  it('lädt die mitgelieferte config/studio.json', async () => {
    const config = await loadStudioConfig(repoRoot);
    expect(config.normalize.fps).toBe(30);
    expect(config.whisper.language).toBe('de');
  });

  it('nennt das fehlende Feld, wenn die Datei unvollständig ist', async () => {
    const complete = JSON.parse(await fs.readFile(path.join(repoRoot, 'config', 'studio.json'), 'utf8'));
    delete complete.normalize.fps;
    await writeConfig(complete);
    await expect(loadStudioConfig(tempRoot)).rejects.toThrow(/normalize\.fps/);
  });

  it('lehnt unsinnige Werte ab', async () => {
    const broken = JSON.parse(await fs.readFile(path.join(repoRoot, 'config', 'studio.json'), 'utf8'));
    broken.normalize.fps = 0;
    await writeConfig(broken);
    await expect(loadStudioConfig(tempRoot)).rejects.toThrow(/normalize\.fps/);
  });

  it('enthält die Einstellungen für den Export', async () => {
    const config = await loadStudioConfig(repoRoot);
    expect(config.export.loudness).toMatchObject({enabled: true, targetLufs: -14, truePeakDb: -1});
    expect(config.export.draft.scale).toBeLessThan(1);
  });

  it('lehnt einen Entwurf ab, der größer als das fertige Video wäre', async () => {
    const broken = JSON.parse(await fs.readFile(path.join(repoRoot, 'config', 'studio.json'), 'utf8'));
    broken.export.draft.scale = 2;
    await writeConfig(broken);
    await expect(loadStudioConfig(tempRoot)).rejects.toThrow(/export\.draft\.scale/);
  });

  it('lässt für den Render-Browser die Grafikkarte oder die Wahl von Chrome zu', async () => {
    const tuned = JSON.parse(await fs.readFile(path.join(repoRoot, 'config', 'studio.json'), 'utf8'));
    tuned.export.gl = 'angle';
    await writeConfig(tuned);
    expect((await loadStudioConfig(tempRoot)).export.gl).toBe('angle');
    tuned.export.gl = null;
    await writeConfig(tuned);
    expect((await loadStudioConfig(tempRoot)).export.gl).toBeNull();
  });

  it('lehnt eine unbekannte Grafik-Schnittstelle ab', async () => {
    const broken = JSON.parse(await fs.readFile(path.join(repoRoot, 'config', 'studio.json'), 'utf8'));
    broken.export.gl = 'opengl';
    await writeConfig(broken);
    await expect(loadStudioConfig(tempRoot)).rejects.toThrow(/export\.gl/);
  });

  it('enthält die Einstellungen für die Schnittplanung', async () => {
    const config = await loadStudioConfig(repoRoot);
    expect(config.cutting).toMatchObject({silenceThresholdDb: -30, keepPauseSec: 0.4, minCutSec: 0.4, fadeMs: 8});
    expect(config.cutting.claude).toMatchObject({command: 'claude', timeoutSec: 180});
  });

  it('lehnt eine Restpause von null ab', async () => {
    const broken = JSON.parse(await fs.readFile(path.join(repoRoot, 'config', 'studio.json'), 'utf8'));
    broken.cutting.keepPauseSec = 0;
    await writeConfig(broken);
    await expect(loadStudioConfig(tempRoot)).rejects.toThrow(/cutting\.keepPauseSec/);
  });

  it('enthält die Einstellungen für die Qualitätsprüfung', async () => {
    const config = await loadStudioConfig(repoRoot);
    expect(config.qc).toMatchObject({enabled: true, loudnessToleranceLu: 1, controlFrames: 8, maxCaptionPages: 12});
    expect(config.qc.sync).toEqual({enabled: true, model: 'base', toleranceSec: 0.25});
  });

  it('lehnt eine Prüfung ohne Kontrollbilder ab', async () => {
    const broken = JSON.parse(await fs.readFile(path.join(repoRoot, 'config', 'studio.json'), 'utf8'));
    broken.qc.controlFrames = 0;
    await writeConfig(broken);
    await expect(loadStudioConfig(tempRoot)).rejects.toThrow(/qc\.controlFrames/);
  });

  it('meldet eine fehlende Konfigurationsdatei verständlich', async () => {
    await expect(loadStudioConfig(path.join(tempRoot, 'gibt-es-nicht'))).rejects.toThrow(/studio\.json/);
  });
});
