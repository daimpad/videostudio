import type {CutPlan} from './cutplan';
import type {CutPlanSummary} from './cutReview';
import type {Design} from './design';
import type {Edit} from './edit';
import type {Size} from './framing';
import type {MediaInfo} from './media';
import type {MaterialKind, Montage, MontageApprovalState} from './montage';
import type {Project} from './project';
import type {QcCheck, QcReport} from './qc';
import type {Transcript} from './transcript';

/**
 * Was Server und Oberfläche austauschen. Beide Seiten benutzen diese Typen,
 * damit eine Änderung am Format nicht nur auf einer Seite ankommt.
 */

export type JobKind = 'import' | 'transkription' | 'analyse' | 'schnittvorschlag' | 'export' | 'pruefung' | 'szenenbilder' | 'regelpruefung' | 'erklaerfilm' | 'szene' | 'sichern' | 'aktualisieren';
export type JobStatus = 'laeuft' | 'fertig' | 'fehler' | 'abgebrochen';

/** Ein länger laufender Auftrag (Import, Transkription, Export …) mit seinem Fortschritt. */
export interface JobState {
  id: string;
  kind: JobKind;
  /** Projektkennung. Beim Import steht sie erst fest, wenn das Projekt angelegt ist. */
  project: string | null;
  /** Was der Auftrag tut, so wie es in der Oberfläche steht. */
  label: string;
  status: JobStatus;
  /** Der Schritt, der gerade läuft. */
  stage: string | null;
  /** 0 bis 100, oder null, wenn sich der Fortschritt nicht messen lässt. */
  percent: number | null;
  startedAt: string;
  finishedAt: string | null;
  /** Der Auftrag lässt sich abbrechen, ohne etwas Halbes zu hinterlassen. */
  cancellable: boolean;
  /** Fehlermeldung, wenn der Auftrag gescheitert ist. */
  error: string | null;
  /** Ergebnis des Auftrags, je nach Art. */
  result: unknown;
}

/** Eine Textkorrektur am Transkript, zusammen mit dem, was die Spracherkennung verstanden hatte. */
export interface SentenceCorrection {
  sentenceId: number;
  /** Der korrigierte Wortlaut. */
  text: string;
  /** Der erkannte Wortlaut. */
  original: string;
  correctedAt: string;
}

/** Ein Projekt in der Übersicht. */
export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: string;
  /** Länge der Arbeitskopie. */
  durationSec: number | null;
  sourceFileName: string;
  transcribed: boolean;
  cutPlan: {approved: boolean; open: number; total: number} | null;
  /** Anzahl der fertigen Exporte in output/. */
  exports: number;
}

export interface CutPlanInfo {
  plan: CutPlan;
  summary: CutPlanSummary;
  /** Der Plan gehört zu einem älteren Stand des Transkripts und gilt deshalb nicht mehr. */
  outdated: boolean;
}

/** Das Ergebnis der Qualitätsprüfung eines fertigen Videos, ohne die Messwerte. Die stehen im Bericht in analysis/. */
export interface QcSummary {
  status: QcReport['status'];
  /** Das Gesamtergebnis in einem Satz. */
  headline: string;
  createdAt: string;
  checks: Pick<QcCheck, 'id' | 'label' | 'status' | 'summary' | 'findings'>[];
}

/** Was ein Export- oder Prüf-Auftrag als Ergebnis meldet. */
export interface RenderJobResult {
  fileName: string;
  /** Format, Bildrate, Ton und Länge der Datei stimmen. Beim Prüf-Auftrag fehlt die Angabe. */
  verified?: boolean;
  problems: string[];
  warnings: string[];
  /** null bei Entwürfen und wenn die Prüfung abgeschaltet ist oder nicht lief. */
  qc: Pick<QcSummary, 'status' | 'headline'> | null;
  /** Warum die Qualitätsprüfung nicht lief. */
  qcError: string | null;
}

/** Eine gerenderte Datei: fertiger Export oder Entwurf. */
export interface OutputFile {
  /** "final": fertiges Video in output/. "entwurf": verkleinerter Entwurf im Projektordner. "schnittvorschau": gekennzeichneter Entwurf mit geplanten Schnitten. */
  kind: 'final' | 'entwurf' | 'schnittvorschau';
  fileName: string;
  sizeBytes: number;
  modifiedAt: string;
  /** Adresse, unter der die Oberfläche die Datei abspielen kann. */
  url: string;
  /** Aus dem Exportbericht, falls vorhanden. */
  report: {
    width: number;
    height: number;
    durationSec: number;
    totalSec: number;
    verified: boolean;
    problems: string[];
    cuts: 'freigegeben' | 'vorschau' | 'ohne' | null;
    warnings: string[];
  } | null;
  /** Aus dem Bericht der Qualitätsprüfung, falls das Video geprüft wurde. */
  qc: QcSummary | null;
}

/** Alles, was die Oberfläche zu einem Projekt braucht. */
export interface ProjectBundle {
  project: Project;
  /** Frisch gemessene Angaben zur Arbeitskopie, dieselben, mit denen der Export rechnet. */
  working: MediaInfo;
  /** Adresse der Arbeitskopie für die Vorschau. Gilt, solange der Server läuft. */
  videoUrl: string;
  transcript: Transcript | null;
  /** Textkorrekturen am Transkript, nach Satznummer. Leer, solange nichts korrigiert wurde. */
  corrections: SentenceCorrection[];
  edit: Edit;
  /** Die zentrale Gestaltung, ohne die Abweichungen des Projekts. */
  design: Design;
  cutPlan: CutPlanInfo | null;
  outputs: OutputFile[];
  /** Dateien, die die Gestaltung nennt, die aber in assets/ fehlen. */
  missingAssets: string[];
}

/** Antwort auf jede Änderung an einem Projekt: der neue Stand und Hinweise dazu. */
export interface BundleResponse {
  bundle: ProjectBundle;
  warnings: string[];
}

/** Eine Montage in der Übersicht. */
export interface MontageSummary {
  id: string;
  /** Der Name der Montage. Die Kennung, wenn sich die Schnittliste nicht lesen lässt. */
  name: string;
  createdAt: string | null;
  /** Anzahl der Ausschnitte. null, wenn sich die Schnittliste nicht lesen lässt. */
  clips: number | null;
  /** Anzahl der fertigen Exporte in output/. */
  exports: number;
  /** Warum sich die Schnittliste nicht lesen lässt. null, wenn sie in Ordnung ist. */
  problem: string | null;
}

/** Ein Clip-Projekt, so wie eine Montage es benutzt: Arbeitskopie und Transkript, beides nur zum Lesen. */
export interface MontageSourceBundle {
  project: string;
  /** Gibt es das Projekt? */
  exists: boolean;
  /** Adresse der Arbeitskopie für die Vorschau. null, wenn sie fehlt. */
  videoUrl: string | null;
  /** Frisch gemessene Angaben zur Arbeitskopie. null, wenn Projekt oder Arbeitskopie fehlen. */
  working: MediaInfo | null;
  /** Länge der Arbeitskopie in Bildern. */
  sourceFrames: number | null;
  transcript: Transcript | null;
}

/** Eine Datei im Materialordner einer Montage: Musik, Geräusch oder Bild. */
export interface MontageMaterialEntry {
  file: string;
  kind: MaterialKind;
  /** Länge des Tons. null bei einem Bild und wenn sich die Datei nicht als Ton lesen lässt. */
  durationSec: number | null;
  /** Größe des Bildes. null bei Ton und wenn sich die Datei nicht als Bild lesen lässt. */
  picture: Size | null;
  sizeBytes: number;
  /** Adresse der Datei für die Vorschau. Gilt, solange der Server läuft. */
  url: string;
}

/**
 * Der Teil der Schnittliste, den die Oberfläche ändert: alles, wofür die Freigabe gilt.
 * Kennung, Name und die Freigabe selbst gehören nicht dazu, die schreibt nur der Dienst.
 */
export type MontageContent = Pick<Montage, 'clips' | 'lowerThirds' | 'textOverlays' | 'audio' | 'effects' | 'images' | 'captions'>;

/** Alles, was die Oberfläche zu einer Montage braucht. */
export interface MontageBundle {
  montage: Montage;
  /**
   * Prüfsumme über den Inhalt der Schnittliste, so wie sie auf der Platte liegt. Jede Änderung und die Freigabe nennen sie:
   * So wird nichts überschrieben oder freigegeben, was inzwischen außerhalb der Oberfläche geändert wurde.
   */
  fingerprint: string;
  /** Gilt die gespeicherte Freigabe für diesen Stand? */
  approval: MontageApprovalState;
  /** Die Clip-Projekte, aus denen die Schnittliste Ausschnitte nimmt. */
  sources: MontageSourceBundle[];
  /** Alle Ton- und Bilddateien im Materialordner, auch die noch nicht benutzten. */
  material: MontageMaterialEntry[];
  edit: Edit;
  /** Die zentrale Gestaltung, ohne die Abweichungen der Montage. */
  design: Design;
  outputs: OutputFile[];
  /** Dateien, die die Gestaltung nennt, die aber in assets/ fehlen. */
  missingAssets: string[];
  /** Wo die Schnittliste liegt, für alles, was sich nur in der Datei ändern lässt. */
  file: string;
}

/** Antwort auf jede Änderung an einer Montage: der neue Stand und Hinweise dazu. */
export interface MontageResponse {
  bundle: MontageBundle;
  warnings: string[];
}

/** Was die Oberfläche beim Speichern der Schnittliste schickt. */
export interface MontageSaveRequest {
  /** Der Stand, auf dem die Änderung beruht (MontageBundle.fingerprint). */
  base: string;
  content: MontageContent;
}

/** Eine Videodatei in input/, die sich importieren lässt. */
export interface InputFile {
  fileName: string;
  path: string;
  sizeBytes: number;
  modifiedAt: string;
}

/** Was der Server zu einem Export-Auftrag meldet. */
export interface RenderRequest {
  /** "entwurf": verkleinert und schnell. "final": das fertige Video. */
  quality: 'entwurf' | 'final';
  cuts: 'freigegeben' | 'vorschau' | 'ohne';
}

export interface StudioStatus {
  name: 'VideoStudio';
  /** Datenordner, in dem Projekte und Ergebnisse liegen. */
  root: string;
  format: {width: number; height: number; fps: number};
  /** Ob Claude Code für die Analyse eingerichtet ist. */
  claudeAvailable: boolean;
}

export interface AssetList {
  /** Dateien in assets/logos. */
  logos: string[];
  /** Schriftfamilien: die mitgelieferten und eine Auswahl, die auf Windows installiert ist. */
  fonts: string[];
}

/** Antwort auf einen Fehler. */
export interface ApiError {
  error: string;
}
