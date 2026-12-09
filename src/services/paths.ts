import path from 'node:path';
import {SLUG_PATTERN} from '../shared/slug';

/** Liegt `child` echt unterhalb von `parent`? */
export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  const escapes = relative === '' || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
  return !escapes;
}

/** Wirft, wenn `child` nicht echt unterhalb von `parent` liegt. Schützt vor Schreibzugriffen außerhalb des Studios. */
export function assertInside(parent: string, child: string): void {
  if (!isInside(parent, child)) {
    throw new Error(`Pfad liegt außerhalb von "${parent}": ${child}`);
  }
}

export interface ProjectPaths {
  dir: string;
  projectFile: string;
  /** Gestaltungsentscheidungen zum Video: Ausschnitt, Zoom, Bauchbinden, Logo. */
  editFile: string;
  mediaDir: string;
  workingVideo: string;
  audio16k: string;
  /** Das wirksame Transkript: das Erkannte samt Textkorrekturen. */
  transcriptJson: string;
  transcriptSrt: string;
  /** Das unveränderte Ergebnis der Spracherkennung. Entsteht mit der ersten Textkorrektur. */
  transcriptRawJson: string;
  /** Die Textkorrekturen des Nutzers, getrennt vom Erkannten. */
  correctionsFile: string;
  analysisDir: string;
  probeJson: string;
  /** Fertige Exporte. */
  outputDir: string;
  /** Entwürfe und Standbilder zur Kontrolle. */
  rendersDir: string;
  /** Schnittvorschläge, Entscheidungen dazu und die Freigabe. */
  cutPlanFile: string;
  /** Gemessene stille Stellen im Ton, Grundlage der Pausenvorschläge. */
  quietJson: string;
  /** Der Schnittplan als lesbarer Text zum Prüfen. */
  cutReviewFile: string;
  /** Die Schnittliste einer Montage. Ein Ordner mit dieser Datei ist eine Montage und kein Clip-Projekt. */
  montageFile: string;
  /** Die Schnittliste als lesbarer Text zum Prüfen. */
  montageReviewFile: string;
  /** Musik und Geräusche einer Montage, als Kopie. */
  materialDir: string;
}

/** Alle Dateien eines Projekts. Die Kennung muss ein bereinigter Name sein (siehe slugify). */
export function projectPaths(root: string, slug: string): ProjectPaths {
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(`Ungültige Projektkennung: "${slug}"`);
  }
  const dir = path.join(root, 'projects', slug);
  const mediaDir = path.join(dir, 'media');
  const analysisDir = path.join(root, 'analysis', slug);
  return {
    dir,
    projectFile: path.join(dir, 'project.json'),
    editFile: path.join(dir, 'edit.json'),
    mediaDir,
    workingVideo: path.join(mediaDir, 'working.mp4'),
    audio16k: path.join(mediaDir, 'audio_16k.wav'),
    transcriptJson: path.join(dir, 'transcript.json'),
    transcriptSrt: path.join(dir, 'transcript.srt'),
    transcriptRawJson: path.join(dir, 'transcript.roh.json'),
    correctionsFile: path.join(dir, 'transcript.korrekturen.json'),
    analysisDir,
    probeJson: path.join(analysisDir, 'probe.json'),
    outputDir: path.join(root, 'output', slug),
    rendersDir: path.join(dir, 'renders'),
    cutPlanFile: path.join(dir, 'cutplan.json'),
    quietJson: path.join(analysisDir, 'stille.json'),
    cutReviewFile: path.join(analysisDir, 'schnittplan.txt'),
    montageFile: path.join(dir, 'montage.json'),
    montageReviewFile: path.join(analysisDir, 'schnittliste.txt'),
    materialDir: path.join(dir, 'material'),
  };
}
