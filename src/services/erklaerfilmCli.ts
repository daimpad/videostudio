import {parseArgs} from 'node:util';
import type {StudioConfig} from '../shared/config';
import type {CommandIo} from './cutCli';
import {bereiteErklaerfilmVor, erklaerfilmEntwurf, erklaerfilmStandbilder, zeigeErklaerfilm, type ErklaerfilmVorbereitung} from './erklaerfilm/erklaerfilm';

/**
 * Die Befehle "studio erklaerfilm …": Erklärfilm im Querformat aus einem Clip-Ordner mit Szenenplan und Sprechertext.
 * Hier steht nur das Gespräch mit dem Nutzer, die Arbeit macht src/services/erklaerfilm/erklaerfilm.ts.
 */

export const ERKLAERFILM_USAGE = `  studio erklaerfilm vorbereiten <clip-ordner>   Szenenplan und Sprechertext lesen, Angaben und Untertitel (WebVTT)
                                                 nach analysis/<name>/ schreiben. Der Clip-Ordner wird nur gelesen.
  studio erklaerfilm preview <clip-ordner>       Im Remotion Studio ansehen (Ende mit Strg+C) [--no-open] [--port <nr>]
  studio erklaerfilm still <clip-ordner> --at <sek> ...
                                                 Einzelbilder nach analysis/<name>/bilder/
  studio erklaerfilm entwurf <clip-ordner>       Entwurf in halber Größe nach output/<name>/, Untertitel daneben
  Für alle:  [--name <name>]  eigene Kennung statt Serie und Ordnername
             [--logo <datei>] Logo unter assets/, zum Beispiel logos/marke.svg
`;

export interface ErklaerfilmArgs {
  aktion: 'vorbereiten' | 'preview' | 'still' | 'entwurf';
  clipOrdner: string;
  name?: string;
  logo?: string;
  zeiten: number[];
  open: boolean;
  port?: number;
}

const AKTIONEN = ['vorbereiten', 'preview', 'still', 'entwurf'] as const;

/** Liest die Angaben eines Befehls. Gibt eine Meldung zurück, wenn etwas fehlt oder nicht passt. */
export function leseErklaerfilmArgs(args: string[]): ErklaerfilmArgs | {fehler: string} {
  const [aktion, ...rest] = args;
  if (!AKTIONEN.includes(aktion as ErklaerfilmArgs['aktion'])) {
    return {fehler: aktion ? `Unbekannter Befehl "erklaerfilm ${aktion}".` : 'Bitte einen Befehl angeben.'};
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      options: {name: {type: 'string'}, logo: {type: 'string'}, at: {type: 'string', multiple: true}, 'no-open': {type: 'boolean'}, port: {type: 'string'}},
      allowPositionals: true,
    });
  } catch (error) {
    return {fehler: (error as Error).message};
  }
  const {values, positionals} = parsed;
  if (positionals.length !== 1) return {fehler: 'Bitte genau einen Clip-Ordner angeben.'};
  const zeiten = (values.at ?? []).map((wert) => Number(wert.replace(',', '.')));
  if (aktion === 'still' && (zeiten.length === 0 || zeiten.some((zeit) => !Number.isFinite(zeit) || zeit < 0))) {
    return {fehler: 'Bitte mindestens eine Zeit in Sekunden angeben, zum Beispiel: --at 3 --at 12,5'};
  }
  const port = values.port === undefined ? undefined : Number(values.port);
  if (port !== undefined && !Number.isInteger(port)) return {fehler: `Ungültiger Port: ${values.port}`};
  return {
    aktion: aktion as ErklaerfilmArgs['aktion'],
    clipOrdner: positionals[0],
    name: values.name,
    logo: values.logo,
    zeiten,
    open: !values['no-open'],
    port,
  };
}

function zusammenfassung(io: CommandIo, v: ErklaerfilmVorbereitung): void {
  const sek = v.props.durationInFrames / v.props.fps;
  const mitText = v.props.szenen.filter((szene) => szene.text).length;
  io.log(`Erklärfilm "${v.name}": Teil ${v.props.teil} von ${v.props.teileGesamt}, ${v.props.titel}`);
  io.log(`  ${v.props.szenen.length} Szenen, davon ${mitText} mit Sprechertext, Länge ${Math.floor(sek / 60)}:${String(Math.round(sek % 60)).padStart(2, '0')}`);
  io.log(`  Angaben:     ${v.propsFile}`);
  io.log(`  Untertitel:  ${v.vttFile}`);
  const ohneTon = v.props.szenen.filter((szene) => szene.text && !szene.tonSrc).length;
  if (ohneTon > 0) {
    const wer = ohneTon === 1 ? '1 Szene ohne Tondatei läuft' : `${ohneTon} Szenen ohne Tondatei laufen`;
    io.log(`  Hinweis: ${wer} mit der geplanten Dauer, die Untertitel sind geschätzt.`);
  }
}

export async function runErklaerfilmCommand(root: string, config: StudioConfig, args: string[], io: CommandIo): Promise<number> {
  const gelesen = leseErklaerfilmArgs(args);
  if ('fehler' in gelesen) {
    io.error(`${gelesen.fehler}\n\n${ERKLAERFILM_USAGE}`);
    return 2;
  }
  const vorbereitung = await bereiteErklaerfilmVor(root, gelesen.clipOrdner, {name: gelesen.name, logo: gelesen.logo});
  zusammenfassung(io, vorbereitung);
  switch (gelesen.aktion) {
    case 'vorbereiten':
      return 0;
    case 'preview':
      await zeigeErklaerfilm(root, vorbereitung, {open: gelesen.open, port: gelesen.port, onLine: (line) => io.log(line)});
      return 0;
    case 'still': {
      const bilder = await erklaerfilmStandbilder(root, config, vorbereitung, gelesen.zeiten);
      for (const bild of bilder) io.log(`  ${bild}`);
      return 0;
    }
    case 'entwurf': {
      io.log('Rendere Entwurf …');
      const {video, untertitel} = await erklaerfilmEntwurf(root, config, vorbereitung);
      io.log(`  Video:       ${video}`);
      io.log(`  Untertitel:  ${untertitel}`);
      return 0;
    }
  }
}
