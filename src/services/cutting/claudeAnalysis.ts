import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {
  ANALYSIS_JSON_SCHEMA,
  ANALYSIS_SYSTEM_PROMPT,
  buildAnalysisPrompt,
  parseAnalysisResponse,
  type AnalysisResponse,
} from '../../shared/cutAnalysis';
import type {Transcript} from '../../shared/transcript';
import {ProcessError, run} from '../exec';

/**
 * Lässt Claude das Transkript beurteilen. Das ist der einzige Schritt des Studios, bei dem Daten den Rechner verlassen,
 * und zwar ausschließlich der Text der Sätze. Er läuft nur auf ausdrücklichen Wunsch (studio cut propose --claude)
 * und nutzt die vorhandene Anmeldung von Claude Code.
 */

type ClaudeSettings = StudioConfig['cutting']['claude'];

/** Schickt eine Anfrage an Claude Code und liefert dessen Ausgabe. In Tests durch eine Attrappe ersetzt. */
export type ClaudeInvoke = (prompt: string) => Promise<string>;

export type AnalysisResult =
  | {ok: true; response: AnalysisResponse; attempts: number}
  | {ok: false; message: string; attempts: number};

/**
 * Claude Code als reiner Textdienst: keine Werkzeuge, keine MCP-Server, keine Einstellungen und Erweiterungen des Nutzers,
 * keine gespeicherte Sitzung. Die Anfrage kommt über die Standardeingabe.
 */
export function buildClaudeArgs(settings: ClaudeSettings): string[] {
  const args = [
    '-p',
    '--output-format', 'json',
    '--json-schema', JSON.stringify(ANALYSIS_JSON_SCHEMA),
    '--system-prompt', ANALYSIS_SYSTEM_PROMPT,
    '--tools', '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--setting-sources', '',
  ];
  if (settings.model !== '') args.push('--model', settings.model);
  return args;
}

/** Startet Claude Code in einem leeren Ordner, damit es weder das Projekt noch dessen Anweisungen sieht. */
export function claudeInvoker(settings: ClaudeSettings): ClaudeInvoke {
  return async (prompt) => {
    const emptyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-claude-'));
    try {
      const {stdout} = await run(settings.command, buildClaudeArgs(settings), {
        cwd: emptyDir,
        input: prompt,
        timeoutMs: settings.timeoutSec * 1000,
      });
      return stdout;
    } catch (error) {
      if (error instanceof ProcessError && error.code === null && /nicht gefunden/.test(error.message)) {
        throw new Error(
          `${error.message}\nClaude Code ist nicht installiert oder nicht im Suchpfad. ` +
            'Unter Windows muss cutting.claude.command in config/studio.json auf eine .exe zeigen, notfalls mit vollem Pfad.',
        );
      }
      throw error;
    } finally {
      await fs.rm(emptyDir, {recursive: true, force: true});
    }
  };
}

/**
 * Fragt Claude nach Kürzungen. Passt die Antwort nicht ins verlangte Format, gibt es genau einen weiteren Versuch,
 * der den Fehler nennt. Scheitert der Aufruf selbst, wird nicht wiederholt.
 */
export async function analyzeTranscript(transcript: Transcript, invoke: ClaudeInvoke): Promise<AnalysisResult> {
  if (transcript.sentences.length === 0) {
    return {ok: false, message: 'Das Transkript enthält keine Sätze, es gibt nichts zu analysieren.', attempts: 0};
  }
  const prompt = buildAnalysisPrompt(transcript.sentences);
  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const request =
      attempt === 1
        ? prompt
        : `${prompt}\n\nDein erster Versuch war nicht verwertbar: ${lastError}\nAntworte genau im verlangten Format und nur mit Satznummern aus dem Transkript.`;
    let stdout: string;
    try {
      stdout = await invoke(request);
    } catch (error) {
      return {ok: false, message: `Der Aufruf von Claude Code ist gescheitert: ${(error as Error).message}`, attempts: attempt};
    }
    const parsed = parseAnalysisResponse(stdout, transcript.sentences);
    if (parsed.ok) return {ok: true, response: parsed.response, attempts: attempt};
    lastError = parsed.error;
  }
  return {ok: false, message: `Claude hat zweimal keine verwertbare Antwort geliefert. Zuletzt: ${lastError}`, attempts: 2};
}
