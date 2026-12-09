import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {loadStudioConfig} from '../../src/services/config';
import {checkEnvironment, type EnvCheck} from '../../src/services/env/checkEnv';
import type {StudioConfig} from '../../src/shared/config';

// Prüft die echte Installation dieses Rechners. Schlägt fehl, solange scripts/setup.ps1 nicht gelaufen ist.
const repoRoot = path.resolve(__dirname, '..', '..');
let config: StudioConfig;
let emptyRoot: string;

const find = (checks: EnvCheck[], id: string) => checks.find((check) => check.id === id)!;

beforeAll(async () => {
  config = await loadStudioConfig(repoRoot);
  emptyRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio env ü-'));
});

afterAll(async () => {
  await fs.rm(emptyRoot, {recursive: true, force: true});
});

describe('checkEnvironment', () => {
  it('bestätigt die eingerichtete Umgebung dieses Rechners', async () => {
    const checks = await checkEnvironment(repoRoot, config);
    expect(checks.filter((check) => !check.ok && !check.optional)).toEqual([]);
    expect(checks.map((check) => check.id)).toEqual(['node', 'ffmpeg', 'ffprobe', 'python', 'whisper-model', 'qc-model', 'claude']);
  });

  it('führt Claude Code als freiwillige Ergänzung, deren Fehlen nichts blockiert', async () => {
    const without: StudioConfig = {...config, cutting: {...config.cutting, claude: {...config.cutting.claude, command: 'kein-claude-xyz'}}};
    const claude = find(await checkEnvironment(repoRoot, without), 'claude');
    expect(claude).toMatchObject({ok: false, optional: true});
    expect(claude.hint).toMatch(/--claude/);
    expect(claude.hint).toMatch(/studio\.json/);
  });

  it('kennzeichnet nur das Prüfmodell und Claude Code als freiwillig', async () => {
    const checks = await checkEnvironment(repoRoot, config);
    expect(checks.filter((check) => check.optional).map((check) => check.id)).toEqual(['qc-model', 'claude']);
  });

  it('führt das Prüfmodell der Qualitätsprüfung als freiwillige Ergänzung, deren Fehlen nichts blockiert', async () => {
    const without: StudioConfig = {...config, qc: {...config.qc, sync: {...config.qc.sync, model: 'dieses-modell-gibt-es-nicht'}}};
    const model = find(await checkEnvironment(repoRoot, without), 'qc-model');
    expect(model).toMatchObject({ok: false, optional: true});
    expect(model.hint).toMatch(/setup\.ps1/);
    expect(model.hint).toMatch(/Untertitel/);
  });

  it('fragt nicht nach dem Prüfmodell, wenn der Gleichlauf der Untertitel abgeschaltet ist', async () => {
    const off: StudioConfig = {...config, qc: {...config.qc, sync: {...config.qc.sync, enabled: false}}};
    expect((await checkEnvironment(repoRoot, off)).map((check) => check.id)).not.toContain('qc-model');
  });

  it('nennt Version und Fundort, damit sich der Stand nachvollziehen lässt', async () => {
    const checks = await checkEnvironment(repoRoot, config);
    expect(find(checks, 'ffmpeg').detail).toMatch(/\d+\.\d+/);
    expect(find(checks, 'python').detail).toMatch(/faster-whisper \d+\.\d+/);
  });

  it('meldet ein fehlendes FFmpeg mit Hinweis, ohne die übrigen Prüfungen abzubrechen', async () => {
    const broken: StudioConfig = {...config, tools: {...config.tools, ffmpeg: 'kein-ffmpeg-xyz'}};
    const checks = await checkEnvironment(repoRoot, broken);
    const ffmpeg = find(checks, 'ffmpeg');
    expect(ffmpeg.ok).toBe(false);
    expect(ffmpeg.hint).toMatch(/winget|studio\.json/);
    expect(find(checks, 'ffprobe').ok).toBe(true);
  });

  it('weist bei fehlender Python-Umgebung auf die Einrichtung hin', async () => {
    const checks = await checkEnvironment(emptyRoot, config);
    const python = find(checks, 'python');
    expect(python.ok).toBe(false);
    expect(python.hint).toMatch(/setup\.ps1/);
    expect(find(checks, 'whisper-model').ok).toBe(false);
  });
});
