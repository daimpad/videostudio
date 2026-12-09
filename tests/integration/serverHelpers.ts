import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type {StudioServices} from '../../src/server/app';
import {startStudioServer, type StudioServer} from '../../src/server/start';
import {run} from '../../src/services/exec';
import {writeJsonAtomic} from '../../src/services/files';
import {projectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import {loadProject, saveProject} from '../../src/services/projects/store';
import type {JobState} from '../../src/shared/api';
import type {Project} from '../../src/shared/project';
import type {Transcript} from '../../src/shared/transcript';
import {sampleTranscript} from '../sampleTranscript';
import {testConfig} from '../testConfig';

const repoRoot = path.resolve(__dirname, '..', '..');

export interface TestStudio {
  root: string;
  server: StudioServer;
  /** Anfrage an den Server. Schreibende Anfragen bekommen die Kopfzeile der Oberfläche von selbst. */
  request(pathname: string, init?: RequestInit & {json?: unknown}): Promise<Response>;
  /** Wie request, liefert aber die Antwort als JSON und bricht bei einem Fehlerstatus ab. */
  json<T = any>(pathname: string, init?: RequestInit & {json?: unknown}): Promise<T>;
  /** Wartet, bis der Auftrag fertig oder gescheitert ist. */
  finished(job: JobState): Promise<JobState>;
  close(): Promise<void>;
}

/**
 * Legt einen leeren Datenordner mit Konfiguration, Gestaltung und Schriften an und startet darauf den Server,
 * ohne den Browser zu öffnen und, wenn nicht anders verlangt, ohne Oberfläche.
 */
export async function startTestStudio(services: Partial<StudioServices> = {}, options: {ui?: boolean} = {}): Promise<TestStudio> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio server ü-'));
  await writeJsonAtomic(path.join(root, 'config', 'studio.json'), testConfig);
  await fs.copyFile(path.join(repoRoot, 'config', 'design.json'), path.join(root, 'config', 'design.json'));
  await fs.cp(path.join(repoRoot, 'assets', 'fonts'), path.join(root, 'assets', 'fonts'), {recursive: true});
  await fs.cp(path.join(repoRoot, 'assets', 'logos'), path.join(root, 'assets', 'logos'), {recursive: true});

  const server = await startStudioServer(root, {
    port: 0,
    ui: options.ui ?? false,
    open: false,
    services: {claudeAvailable: async () => false, ...services},
  });

  const request: TestStudio['request'] = (pathname, init = {}) => {
    const {json, ...rest} = init;
    const method = (rest.method ?? (json === undefined ? 'GET' : 'POST')).toUpperCase();
    const headers = new Headers(rest.headers);
    if (method !== 'GET' && method !== 'HEAD' && !headers.has('X-VideoStudio')) headers.set('X-VideoStudio', '1');
    if (json !== undefined) headers.set('Content-Type', 'application/json');
    return fetch(`${server.url}${pathname}`, {...rest, method, headers, body: json === undefined ? rest.body : JSON.stringify(json)});
  };

  return {
    root,
    server,
    request,
    async json(pathname, init) {
      const response = await request(pathname, init);
      const text = await response.text();
      if (!response.ok) throw new Error(`${response.status} ${pathname}: ${text}`);
      return JSON.parse(text);
    },
    async finished(job) {
      for (let attempt = 0; attempt < 600; attempt++) {
        const current = (await (await request(`/api/jobs/${job.id}`)).json()) as {job: JobState};
        if (current.job.status !== 'laeuft') return current.job;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`Der Auftrag ${job.label} ist nicht fertig geworden.`);
    },
    async close() {
      await server.close();
      await fs.rm(root, {recursive: true, force: true});
    },
  };
}

/** Eine Anfrage mit frei gewählten Kopfzeilen, auch mit einer falschen Host-Angabe. */
export function rawRequest(url: string, options: {method?: string; headers?: Record<string, string>} = {}): Promise<{status: number; body: string}> {
  return new Promise((resolve, reject) => {
    const request = http.request(url, {method: options.method ?? 'GET', headers: options.headers}, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => resolve({status: response.statusCode ?? 0, body}));
    });
    request.on('error', reject);
    request.end();
  });
}

/**
 * Ein kurzer Hochkant-Clip mit Ton: sechs Sekunden, in der Mitte (2 bis 4 s) ist es still.
 * Dazu passt `spokenTranscript`: ein Satz davor, einer danach.
 */
export async function createSpokenClip(file: string): Promise<void> {
  await fs.mkdir(path.dirname(file), {recursive: true});
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-af', "volume='if(between(t,2,4),0,1)':eval=frame",
    '-t', '6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    file,
  ]);
}

/** Erster Satz von 0,2 bis 1,4 s, zweiter von 4,2 bis 5,8 s, dazwischen die stille Pause des Testclips. */
export function spokenTranscript(createdAt = '2026-12-01T10:00:00+00:00'): Transcript {
  const base = sampleTranscript({sentences: [['Hallo', 'und', 'willkommen.'], ['Jetzt', 'geht', 'es', 'los.']], wordSec: 0.4, pauseSec: 2.8, createdAt});
  const later = (value: number) => Math.round((value + 0.2) * 1000) / 1000;
  return {
    ...base,
    durationSec: 6,
    words: base.words.map((word) => ({...word, start: later(word.start), end: later(word.end)})),
    sentences: base.sentences.map((sentence) => ({...sentence, start: later(sentence.start), end: later(sentence.end)})),
  };
}

/** Importiert den Testclip als Projekt (echtes FFmpeg) und legt auf Wunsch das passende Transkript dazu. */
export async function createTestProject(root: string, name: string, options: {transcript?: boolean} = {}): Promise<Project> {
  const clip = path.join(root, 'quelle', `${name}.mp4`);
  await createSpokenClip(clip);
  const project = await importVideo(root, testConfig, {sourcePath: clip, name});
  if (options.transcript ?? true) await writeTestTranscript(root, project.id);
  return loadProject(root, project.id);
}

/** Schreibt das Transkript so, als hätte die Spracherkennung es geliefert. */
export async function writeTestTranscript(root: string, slug: string, createdAt?: string): Promise<Transcript> {
  const transcript = spokenTranscript(createdAt);
  await writeJsonAtomic(projectPaths(root, slug).transcriptJson, transcript);
  const project = await loadProject(root, slug);
  project.steps.transcribe = {status: 'done', finishedAt: new Date().toISOString(), durationMs: 1};
  await saveProject(root, project);
  return transcript;
}
