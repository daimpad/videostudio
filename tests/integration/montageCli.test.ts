import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {writeJsonAtomic} from '../../src/services/files';
import {loadMontage} from '../../src/services/montage/montage';
import {runMontageCommand} from '../../src/services/montageCli';
import {projectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import type {Montage} from '../../src/shared/montage';
import type {Transcript} from '../../src/shared/transcript';
import {testConfig} from '../testConfig';

// Die Befehle "studio montage …" von der Eingabe bis zur Ausgabe. Echtes FFmpeg, ein Clip von 6 s mit handgeschriebenem Transkript.
const config = testConfig;

const transcript: Transcript = {
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 6,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-08T09:00:00.000Z',
  timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
  words: [
    {index: 0, start: 0.2, end: 0.8, text: 'Hallo', probability: 1},
    {index: 1, start: 0.9, end: 1.8, text: 'zusammen.', probability: 1},
    {index: 2, start: 4.2, end: 4.6, text: 'Das', probability: 1},
    {index: 3, start: 4.7, end: 5.6, text: "war's.", probability: 1},
  ],
  sentences: [
    {id: 1, start: 0.2, end: 1.8, text: 'Hallo zusammen.', firstWord: 0, lastWord: 1},
    {id: 2, start: 4.2, end: 5.6, text: "Das war's.", firstWord: 2, lastWord: 3},
  ],
  segments: [],
};

let workDir: string;
let root: string;

/** Führt einen Befehl aus und sammelt, was er ausgibt. */
async function montage(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runMontageCommand(root, config, args, {log: (line) => out.push(line), error: (line) => err.push(line)});
  return {code, out: out.join('\n'), err: err.join('\n')};
}

async function writeClips(slug: string, clips: Montage['clips']): Promise<void> {
  const file = projectPaths(root, slug).montageFile;
  await writeJsonAtomic(file, {...JSON.parse(await fs.readFile(file, 'utf8')), clips});
}

const good: Montage['clips'] = [
  {id: 'c01', project: 'clip-a', startSec: 4, endSec: 6, note: 'Schluss zuerst'},
  {id: 'c02', project: 'clip-a', startSec: 0, endSec: 2, note: ''},
];

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio montagebefehle ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(root, {recursive: true});
  const clip = path.join(workDir, 'Clip mit Ton.mp4');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    clip,
  ]);
  const project = await importVideo(root, config, {sourcePath: clip, name: 'Clip A'});
  await writeJsonAtomic(projectPaths(root, project.id).transcriptJson, transcript);
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('studio montage new', () => {
  it('legt die Schnittliste an und sagt, wo sie liegt und wie ein Ausschnitt aussieht', async () => {
    const {code, out} = await montage(['new', 'Erste Probe']);

    expect(code).toBe(0);
    expect(out).toContain('Montage angelegt: erste-probe ("Erste Probe")');
    expect(out).toContain(projectPaths(root, 'erste-probe').montageFile);
    expect(out).toContain('"project"');
    expect(out).toContain('studio montage show erste-probe');
    expect((await loadMontage(root, 'erste-probe')).clips).toEqual([]);
  });

  it('verlangt einen Namen', async () => {
    const {code, err} = await montage(['new']);
    expect(code).toBe(2);
    expect(err).toContain('Bitte einen Namen');
    expect(err).toContain('studio montage new');
  });
});

describe('studio montage show und check', () => {
  it('zeigt eine leere Schnittliste und sagt, was fehlt', async () => {
    await montage(['new', 'Leer']);

    const {code, out} = await montage(['show', 'leer']);

    expect(code).toBe(0);
    expect(out).toContain('Schnittliste "Leer" (leer)');
    expect(out).toContain('enthält noch keinen Ausschnitt');
    expect(out).toContain(projectPaths(root, 'leer').montageFile);
  });

  it('zeigt die Schnittliste mit dem Gesprochenen und nennt die nächsten Schritte bis zur Freigabe', async () => {
    await montage(['new', 'Zeigen']);
    await writeClips('zeigen', good);

    const {code, out} = await montage(['show', 'zeigen']);

    expect(code).toBe(0);
    expect(out).toContain('„Das war\'s.“');
    expect(out).toContain('Notiz: Schluss zuerst');
    expect(out).toContain('nicht freigegeben');
    expect(out).toContain(projectPaths(root, 'zeigen').montageReviewFile);
    expect(out).toContain('studio preview zeigen');
    expect(out).toContain('studio render zeigen --draft');
    expect(out).toContain('studio montage approve zeigen');
  });

  it('meldet bei check eine Grenze mitten im Wort als Fehler und erlaubt nur den gekennzeichneten Entwurf', async () => {
    await montage(['new', 'Im Wort']);
    await writeClips('im-wort', [{id: 'c01', project: 'clip-a', startSec: 0.5, endSec: 2, note: ''}]);

    const {code, out} = await montage(['check', 'im-wort']);

    expect(code).toBe(1);
    expect(out).toContain('1 Fehler');
    expect(out).toContain('c01: FEHLER: Der Anfang bei 0,50 s liegt mitten im Wort „Hallo“');
    expect(out).toContain('studio render im-wort --draft');
    expect(out).toContain('erst, wenn die Prüfung keinen Fehler mehr meldet');
    expect(out).not.toContain('studio montage approve im-wort');
  });

  it('meldet bei check eine fehlerfreie Liste mit Hinweisen als in Ordnung', async () => {
    await montage(['new', 'Mit Hinweis']);
    await writeClips('mit-hinweis', [{id: 'c01', project: 'clip-a', startSec: 0.85, endSec: 2, note: ''}]);

    const {code, out} = await montage(['check', 'mit-hinweis']);

    expect(code).toBe(0);
    expect(out).toContain('1 Hinweis');
    expect(out).toContain('c01: Hinweis: Beginnt mitten im Satz „Hallo zusammen.“');
  });

  it('sagt, wenn sich die Liste gar nicht zeigen lässt', async () => {
    await montage(['new', 'Ohne Clip']);
    await writeClips('ohne-clip', [{id: 'c01', project: 'gibt-es-nicht', startSec: 0, endSec: 2, note: ''}]);

    const {code, out} = await montage(['check', 'ohne-clip']);

    expect(code).toBe(1);
    expect(out).toContain('Das Projekt "gibt-es-nicht" gibt es nicht');
    expect(out).toContain('lässt sich so noch nicht zeigen');
    expect(out).not.toContain('--draft');
  });
});

describe('studio montage approve', () => {
  it('gibt frei, legt die Freigabe ab und nennt den Export als nächsten Schritt', async () => {
    await montage(['new', 'Freigeben']);
    await writeClips('freigeben', good);

    const {code, out} = await montage(['approve', 'freigeben']);

    expect(code).toBe(0);
    expect(out).toContain('Die Schnittliste von "freigeben" ist freigegeben');
    expect(out).toContain('schnittliste-freigabe-v001.json');
    expect(out).toContain('studio render freigeben');
    expect((await loadMontage(root, 'freigeben')).approval.status).toBe('freigegeben');

    const shown = await montage(['show', 'freigeben']);
    expect(shown.out).toContain('freigegeben am');
    expect(shown.out).toContain('Exportieren: studio render freigeben');
  });

  it('gibt mit einem Fehler nichts frei', async () => {
    await montage(['new', 'Gesperrt']);
    await writeClips('gesperrt', [{id: 'c01', project: 'clip-a', startSec: 0.5, endSec: 2, note: ''}]);

    await expect(montage(['approve', 'gesperrt'])).rejects.toThrow(/nicht freigegeben/);
    expect((await loadMontage(root, 'gesperrt')).approval.status).toBe('offen');
  });
});

describe('studio montage material', () => {
  let music: string;

  beforeAll(async () => {
    music = path.join(workDir, 'Musik für die Brücke.mp3');
    await run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000',
      '-t', '3',
      '-c:a', 'libmp3lame',
      music,
    ]);
    await montage(['new', 'Mit Ton']);
  });

  it('sagt bei leerem Materialordner, wie Musik und Geräusche hineinkommen', async () => {
    const {code, out} = await montage(['material', 'mit-ton']);

    expect(code).toBe(0);
    expect(out).toContain('Die Montage "mit-ton" hat noch kein Tonmaterial.');
    expect(out).toContain('studio montage material mit-ton "<Datei>"');
  });

  it('kopiert eine Tondatei in den Materialordner und zeigt, wie sie in die Schnittliste kommt', async () => {
    const before = await fs.readFile(music);

    const {code, out} = await montage(['material', 'mit-ton', music]);

    const target = path.join(projectPaths(root, 'mit-ton').materialDir, 'Musik für die Brücke.mp3');
    expect(code).toBe(0);
    expect(out).toContain('Tonmaterial abgelegt: Musik für die Brücke.mp3 (3,0 s)');
    expect(out).toContain(target);
    expect(out).toContain('"file": "Musik für die Brücke.mp3"');
    expect(out).toContain('studio montage show mit-ton');
    expect((await fs.readFile(target)).equals(before)).toBe(true);
    expect((await fs.readFile(music)).equals(before)).toBe(true);
  });

  it('sagt, wenn genau diese Datei schon da ist, und legt sie unter --name ein zweites Mal ab', async () => {
    const again = await montage(['material', 'mit-ton', music]);
    expect(again.code).toBe(0);
    expect(again.out).toContain('Diese Datei liegt schon im Materialordner: Musik für die Brücke.mp3 (3,0 s)');

    const renamed = await montage(['material', 'mit-ton', music, '--name', 'intro.mp3']);
    expect(renamed.code).toBe(0);
    expect(renamed.out).toContain('Tonmaterial abgelegt: intro.mp3 (3,0 s)');
  });

  it('listet das Material mit Länge', async () => {
    const {code, out} = await montage(['material', 'mit-ton']);

    expect(code).toBe(0);
    expect(out).toContain('Tonmaterial von "mit-ton": 2 Dateien');
    expect(out).toMatch(/intro\.mp3\s+3,0 s/);
    expect(out).toMatch(/Musik für die Brücke\.mp3\s+3,0 s/);
    expect(out).toContain(projectPaths(root, 'mit-ton').materialDir);
  });

  it('erklärt den Aufruf bei Fehleingaben', async () => {
    const none = await montage(['material']);
    expect(none.code).toBe(2);
    expect(none.err).toContain('studio montage material <name>');

    const unknownFlag = await montage(['material', 'mit-ton', music, '--als', 'x.mp3']);
    expect(unknownFlag.code).toBe(2);
    expect(unknownFlag.err).toContain('Unbekannte Angabe: --als');

    const noValue = await montage(['material', 'mit-ton', music, '--name']);
    expect(noValue.code).toBe(2);
    expect(noValue.err).toContain('Nach --name fehlt der Dateiname');

    await expect(montage(['material', 'mit-ton', path.join(workDir, 'fehlt.mp3')])).rejects.toThrow(/Tondatei nicht gefunden/);
    await expect(montage(['material', 'clip-a', music])).rejects.toThrow(/Montage nicht gefunden: clip-a/);
  });
});

describe('studio montage material mit Bildern', () => {
  let picture: string;
  let music: string;

  beforeAll(async () => {
    picture = path.join(workDir, 'Grabstein ü.png');
    music = path.join(workDir, 'Musik für die Brücke.mp3');
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red@0.5:s=400x300,format=rgba', '-frames:v', '1', picture]);
    await montage(['new', 'Mit Bild']);
  });

  it('kopiert ein Bild in den Materialordner und zeigt, wie es in die Schnittliste kommt', async () => {
    const before = await fs.readFile(picture);

    const {code, out} = await montage(['material', 'mit-bild', picture]);

    const target = path.join(projectPaths(root, 'mit-bild').materialDir, 'Grabstein ü.png');
    expect(code).toBe(0);
    expect(out).toContain('Bild abgelegt: Grabstein ü.png (400 × 300 px)');
    expect(out).toContain(target);
    expect(out).toContain('unter "images"');
    expect(out).toContain('"file": "Grabstein ü.png"');
    expect(out).toContain('"width": 400');
    expect(out).not.toContain('"audio"');
    expect((await fs.readFile(target)).equals(before)).toBe(true);
    expect((await fs.readFile(picture)).equals(before)).toBe(true);

    const again = await montage(['material', 'mit-bild', picture]);
    expect(again.out).toContain('Diese Datei liegt schon im Materialordner: Grabstein ü.png (400 × 300 px)');
  });

  it('listet Bilder mit ihrer Größe, getrennt vom Ton', async () => {
    const onlyPictures = await montage(['material', 'mit-bild']);
    expect(onlyPictures.out).toContain('Bilder von "mit-bild": 1 Datei');
    expect(onlyPictures.out).not.toContain('Tonmaterial von');

    await montage(['material', 'mit-bild', music]);
    const {code, out} = await montage(['material', 'mit-bild']);

    expect(code).toBe(0);
    expect(out).toContain('Tonmaterial von "mit-bild": 1 Datei');
    expect(out).toMatch(/Musik für die Brücke\.mp3\s+3,0 s/);
    expect(out).toContain('Bilder von "mit-bild": 1 Datei');
    expect(out).toMatch(/Grabstein ü\.png\s+400 × 300 px/);
    expect(out).toContain(projectPaths(root, 'mit-bild').materialDir);
  });

  it('nennt in der Hilfe auch die Endungen für Bilder', async () => {
    const none = await montage(['material']);
    expect(none.err).toContain('png, webp, jpg, jpeg');
    await expect(montage(['material', 'mit-bild', path.join(workDir, 'fehlt.png')])).rejects.toThrow(/Bilddatei nicht gefunden/);
  });
});

describe('studio montage list und Fehleingaben', () => {
  it('listet die Montagen mit Stand der Freigabe', async () => {
    const {code, out} = await montage(['list']);

    expect(code).toBe(0);
    expect(out).toMatch(/freigeben\s+freigegeben\s+2 Ausschnitte\s+Freigeben/);
    expect(out).toMatch(/zeigen\s+offen\s+2 Ausschnitte\s+Zeigen/);
    expect(out).not.toContain('clip-a ');
  });

  it('erklärt den Aufruf bei unbekanntem Befehl oder fehlender Kennung', async () => {
    const unknown = await montage(['schneiden', 'zeigen']);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('Unbekannter Befehl: montage schneiden');
    expect(unknown.err).toContain('studio montage approve');

    const missing = await montage(['show']);
    expect(missing.code).toBe(2);
    expect(missing.err).toContain('Bitte genau eine Montage angeben');
  });

  it('sagt, wenn der Name keine Montage ist', async () => {
    await expect(montage(['show', 'clip-a'])).rejects.toThrow(/"clip-a" ist ein Clip-Projekt und keine Montage/);
    await expect(montage(['show', 'unbekannt'])).rejects.toThrow(/Montage nicht gefunden: unbekannt/);
  });
});
