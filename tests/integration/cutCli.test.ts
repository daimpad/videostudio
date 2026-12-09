import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {runCutCommand} from '../../src/services/cutCli';
import {loadCutPlan} from '../../src/services/cutting/cutPlan';
import {run} from '../../src/services/exec';
import {writeJsonAtomic} from '../../src/services/files';
import {projectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import type {Transcript} from '../../src/shared/transcript';
import {testConfig} from '../testConfig';

// Die Befehle "studio cut …" von der Eingabe bis zur Ausgabe. Echtes FFmpeg, Claude ist durch eine Attrappe ersetzt.
// Material: 2 s Ton, 2 s Stille, 2 s Ton. Die Regeln schlagen genau die stille Pause vor (s01).
const config = testConfig;

const transcript: Transcript = {
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 6,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-07T09:00:00.000Z',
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

const claudeAnswer = (structured: unknown) => JSON.stringify({type: 'result', subtype: 'success', is_error: false, result: '', structured_output: structured});

let workDir: string;
let root: string;
let clip: string;

async function newProject(name: string): Promise<string> {
  const project = await importVideo(root, config, {sourcePath: clip, name});
  await writeJsonAtomic(projectPaths(root, project.id).transcriptJson, transcript);
  return project.id;
}

/** Führt einen Befehl aus und sammelt, was er ausgibt. */
async function cut(args: string[], invoke?: (prompt: string) => Promise<string>) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCutCommand(root, config, args, {log: (line) => out.push(line), error: (line) => err.push(line)}, invoke ? {invoker: () => invoke} : {});
  return {code, out: out.join('\n'), err: err.join('\n')};
}

const decisions = async (slug: string) => Object.fromEntries((await loadCutPlan(root, slug))!.proposals.map((proposal) => [proposal.id, proposal.decision]));

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio befehle ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(root, {recursive: true});
  clip = path.join(workDir, 'Ton mit Pause.mp4');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-af', "volume='if(between(t,2,4),0,1)':eval=frame",
    '-t', '6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    clip,
  ]);
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('studio cut', () => {
  it('erklärt die Befehle, wenn keiner oder ein unbekannter genannt ist', async () => {
    for (const args of [[], ['zerschneiden', 'projekt']]) {
      const result = await cut(args);
      expect(result.code).toBe(2);
      expect(result.err).toContain('studio cut propose');
      expect(result.err).toContain('studio cut approve');
    }
  });

  it('verlangt eine Projektkennung', async () => {
    const result = await cut(['show']);
    expect(result.code).toBe(2);
    expect(result.err).toMatch(/Projektkennung/);
  });
});

describe('studio cut propose', () => {
  it('legt den Schnittplan an und nennt Ergebnis, Dateien und nächste Schritte', async () => {
    const slug = await newProject('Vorschlagen');
    const result = await cut(['propose', slug]);

    expect(result.code).toBe(0);
    expect(result.out).toContain(`Schnittplan für "${slug}" angelegt`);
    expect(result.out).toMatch(/1 Vorschlag \(1 offen, 0 entfernen, 0 behalten\)/);
    expect(result.out).toMatch(/Stille:\s+1 Stelle/);
    expect(result.out).toMatch(/Claude-Analyse:\s+nicht angefragt/);
    expect(result.out).toContain(projectPaths(root, slug).cutPlanFile);
    expect(result.out).toContain(projectPaths(root, slug).cutReviewFile);
    expect(result.out).toContain(`studio cut show ${slug}`);
    expect(await decisions(slug)).toEqual({s01: 'vorgeschlagen'});
  });

  it('sagt beim zweiten Lauf, dass der Plan aktualisiert wurde', async () => {
    const slug = await newProject('Zweimal');
    await cut(['propose', slug]);
    const result = await cut(['propose', slug]);
    expect(result.out).toContain(`Schnittplan für "${slug}" aktualisiert`);
  });

  it('fragt Claude nur mit --claude und kündigt an, was den Rechner verlässt', async () => {
    const slug = await newProject('Mit Claude');
    const prompts: string[] = [];
    const result = await cut(['propose', slug, '--claude'], async (prompt) => {
      prompts.push(prompt);
      return claudeAnswer({
        unnoetig: [{saetze: [2], grund: 'Floskel am Ende.'}],
        staerkste: [{satz: 1, grund: 'Freundlicher Einstieg.'}],
        dramaturgie: 'Begrüßung, Abschied.',
        einblendungen: [],
      });
    });

    expect(result.code).toBe(0);
    expect(prompts).toHaveLength(1);
    expect(result.out).toMatch(/nur der Text des Transkripts/);
    expect(result.out).toMatch(/Claude-Analyse:\s+1 Vorschlag/);
    expect(result.out).toMatch(/2 Vorschläge \(2 offen/);
  });

  it('bleibt bei den lokalen Regeln, wenn die Claude-Analyse scheitert, und nennt den Grund', async () => {
    const slug = await newProject('Claude scheitert');
    const result = await cut(['propose', slug, '--claude'], async () => {
      throw new Error('Zeitüberschreitung');
    });
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/Claude-Analyse:\s+fehlgeschlagen.*Zeitüberschreitung/s);
    expect(result.out).toMatch(/1 Vorschlag \(1 offen/);
  });

  it('ruft Claude ohne --claude nicht auf', async () => {
    const slug = await newProject('Ohne Claude');
    let called = false;
    await cut(['propose', slug], async () => {
      called = true;
      return '';
    });
    expect(called).toBe(false);
  });
});

describe('studio cut show', () => {
  it('zeigt den Plan als Text', async () => {
    const slug = await newProject('Zeigen');
    await cut(['propose', slug]);
    const result = await cut(['show', slug]);
    expect(result.code).toBe(0);
    expect(result.out).toContain(`Schnittplan "${slug}"`);
    expect(result.out).toContain('s01');
    expect(result.out).toContain('nicht freigegeben');
  });

  it('weist darauf hin, wenn der Plan zu einem älteren Transkript gehört', async () => {
    const slug = await newProject('Veraltet');
    await cut(['propose', slug]);
    await writeJsonAtomic(projectPaths(root, slug).transcriptJson, {...transcript, createdAt: '2026-12-07T12:00:00.000Z'});
    const result = await cut(['show', slug]);
    expect(result.out).toMatch(/älteren Transkript/);
    expect(result.out).toContain(`studio cut propose ${slug}`);
  });
});

describe('studio cut remove und keep', () => {
  it('merken einzelne Vorschläge vor, auch wenn nur die Zahl genannt ist', async () => {
    const slug = await newProject('Entscheiden');
    await cut(['propose', slug]);

    const removed = await cut(['remove', slug, '1']);
    expect(removed.code).toBe(0);
    expect(removed.out).toMatch(/1 Vorschlag \(0 offen, 1 entfernen, 0 behalten\)/);
    expect(await decisions(slug)).toEqual({s01: 'entfernt'});

    const kept = await cut(['keep', slug, 'S01']);
    expect(kept.code).toBe(0);
    expect(await decisions(slug)).toEqual({s01: 'behalten'});
  });

  it('entscheiden mit --all alle offenen Vorschläge', async () => {
    const slug = await newProject('Alle');
    await cut(['propose', slug]);
    const result = await cut(['remove', slug, '--all']);
    expect(result.code).toBe(0);
    expect(await decisions(slug)).toEqual({s01: 'entfernt'});
    expect(result.out).toContain(`studio cut approve ${slug}`);
  });

  it('verlangen Nummern oder --all', async () => {
    const slug = await newProject('Ohne Nummer');
    await cut(['propose', slug]);
    const result = await cut(['remove', slug]);
    expect(result.code).toBe(2);
    expect(result.err).toMatch(/Nummern.*--all/s);
    expect(await decisions(slug)).toEqual({s01: 'vorgeschlagen'});
  });

  it('melden eine unbekannte Nummer', async () => {
    const slug = await newProject('Unbekannt');
    await cut(['propose', slug]);
    await expect(cut(['remove', slug, 's09'])).rejects.toThrow(/s09/);
  });

  it('lehnen etwas anderes als eine Nummer ab', async () => {
    const slug = await newProject('Keine Nummer');
    await cut(['propose', slug]);
    const result = await cut(['remove', slug, 'pause']);
    expect(result.code).toBe(2);
    expect(result.err).toMatch(/pause/);
  });
});

describe('studio cut set und add', () => {
  it('ändert die Grenzen eines Vorschlags, mit Komma oder Punkt', async () => {
    const slug = await newProject('Grenzen');
    await cut(['propose', slug]);
    const result = await cut(['set', slug, 's01', '--start', '2,3', '--end', '3.7']);
    expect(result.code).toBe(0);
    const [proposal] = (await loadCutPlan(root, slug))!.proposals;
    expect(proposal).toMatchObject({id: 's01', startSec: 2.3, endSec: 3.7});
    expect(result.out).toMatch(/s01.*2,30 s.*3,70 s/s);
  });

  it('ändert auf Wunsch nur eine der beiden Grenzen', async () => {
    const slug = await newProject('Eine Grenze');
    await cut(['propose', slug]);
    const before = (await loadCutPlan(root, slug))!.proposals[0];
    await cut(['set', slug, 's01', '--end', '3,5']);
    const [proposal] = (await loadCutPlan(root, slug))!.proposals;
    expect(proposal).toMatchObject({startSec: before.startSec, endSec: 3.5});
  });

  it('lehnt Grenzen mitten in einem Wort ab', async () => {
    const slug = await newProject('Im Wort');
    await cut(['propose', slug]);
    await expect(cut(['set', slug, 's01', '--start', '1,5'])).rejects.toThrow(/So lässt sich nicht schneiden/);
  });

  it('verlangt bei set eine Nummer und mindestens eine Grenze', async () => {
    const slug = await newProject('Set unvollständig');
    await cut(['propose', slug]);
    expect((await cut(['set', slug, 's01'])).code).toBe(2);
    expect((await cut(['set', slug, '--start', '2,3'])).code).toBe(2);
    expect((await cut(['set', slug, 's01', '--start', 'bald'])).code).toBe(2);
  });

  it('nimmt einen eigenen Schnitt auf, der gleich zum Entfernen vorgemerkt ist', async () => {
    const slug = await newProject('Eigener Schnitt');
    await cut(['propose', slug]);
    const result = await cut(['add', slug, '--start', '5,7', '--end', '5,9', '--reason', 'Atmer am Ende']);
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/s02/);
    const added = (await loadCutPlan(root, slug))!.proposals.find((proposal) => proposal.id === 's02');
    expect(added).toMatchObject({kind: 'manuell', source: 'nutzer', decision: 'entfernt', startSec: 5.7, endSec: 5.9, reason: 'Atmer am Ende'});
  });

  it('verlangt bei add Anfang und Ende', async () => {
    const slug = await newProject('Add unvollständig');
    await cut(['propose', slug]);
    const result = await cut(['add', slug, '--start', '5,7']);
    expect(result.code).toBe(2);
    expect(result.err).toMatch(/--start.*--end/s);
  });
});

describe('studio cut approve', () => {
  it('gibt erst frei, wenn alles entschieden ist', async () => {
    const slug = await newProject('Freigeben');
    await cut(['propose', slug]);
    await expect(cut(['approve', slug])).rejects.toThrow(/noch nicht entschieden/);

    await cut(['remove', slug, '--all']);
    const result = await cut(['approve', slug]);
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/freigegeben/);
    expect(result.out).toMatch(/schnittplan-freigabe-v001\.json/);
    expect(result.out).toContain(`studio render ${slug}`);
    expect((await loadCutPlan(root, slug))!.approval.status).toBe('freigegeben');
  });
});
