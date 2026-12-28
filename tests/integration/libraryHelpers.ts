import fs from 'node:fs/promises';
import path from 'node:path';
import {writeJsonAtomic} from '../../src/services/files';

/** Ein kleiner Ordner mit Erklärfilmen: eine Serie mit einer gebauten und einer geplanten Folge. */
export const EPISODE = 'fluss-bruecke/clips/clip-01';

const HEAD = ['szene', 'abschnitt', 'dauer_geplant_s', 'bild', 'animation', 'inhalt', 'datei_vertonung', 'szenendatei', 'karte'];
const ROWS = [
  ['T', 'Titel', '4', '', '', 'Brücken bauen · Teil 1 von 2 | Der *Fluss*.', '', '', 'titel'],
  ['01a', 'Einstieg', '4', 'Ufer', '', 'Erika Beispiel steht am Ufer [E-024]', '', 'szenen/s01a.szene.json', ''],
  ['01b', 'Einstieg', '4', 'Boot', '', 'Ein Boot legt ab', '', 'szenen/s01b.szene.json', ''],
];

export async function writeLibraryFolder(folder: string): Promise<string> {
  const episode = path.join(folder, ...EPISODE.split('/'));
  await fs.mkdir(path.join(episode, 'szenen'), {recursive: true});
  await fs.writeFile(path.join(episode, 'szenenliste.tsv'), [HEAD, ...ROWS].map((row) => row.join('\t')).join('\r\n'), 'utf8');
  await writeJsonAtomic(path.join(episode, 'szenen', 's01a.json'), {stimme: {saetze: [{text: 'Das Wasser steigt.'}, {text: 'Seit gestern.'}]}});
  await writeJsonAtomic(path.join(episode, 'szenen', 's01b.json'), {stimme: {saetze: [{text: 'Das Boot fährt los.'}]}});
  await writeJsonAtomic(path.join(folder, 'animationssystem', 'vorschau', 'bilder.json'), {
    reihen: {'fluss-bruecke': 'Brücken\u00ADbauen'},
    bilder: {
      'fluss-bruecke/konzept/clip-01': {titel: ['Folge 1', 'Der *Fluss*.'], beschreibung: 'Wie man an das andere Ufer kommt.'},
      'fluss-bruecke/clips/clip-02': {titel: ['Folge 2', 'Die *Brücke*.'], beschreibung: 'Wer sie bezahlt.'},
    },
  });
  return episode;
}

/** Legt einen fertigen Film so ab, wie `studio erklaer` es tut, gerendert auf einem anderen Rechner. */
export async function writeFilm(root: string, version: string, options: {draft?: boolean; createdAt: string}): Promise<void> {
  const name = `fluss-vorschau-${version}`;
  await writeJsonAtomic(path.join(root, 'analysis', 'fluss', `${name}.bericht.json`), {
    createdAt: options.createdAt,
    draft: options.draft ?? false,
    durationSec: 11,
    scenes: [{id: 'T', startFrame: 0, frames: 90}, {id: '01a', startFrame: 90, frames: 120}, {id: '01b', startFrame: 210, frames: 120}],
    provenance: {sources: [{file: `D:\\filme\\${EPISODE.replaceAll('/', '\\')}\\szenenliste.tsv`}, {file: 'D:\\filme\\ton.mp3'}]},
  });
  await fs.mkdir(path.join(root, 'output', 'fluss'), {recursive: true});
  await fs.writeFile(path.join(root, 'output', 'fluss', `${name}.mp4`), `film ${version}`);
}
