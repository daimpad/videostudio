import type {MontageBundle, MontageSourceBundle} from '../shared/api';
import {approvalContent, type Montage} from '../shared/montage';
import {montageSound} from '../shared/montageAudio';
import {checkMontage, type MontageCheck, type MontageMaterialInfo, type MontageSourceInfo} from '../shared/montageCheck';
import {buildMontageProps, type MontageClipSource, type MontageProps} from '../shared/montageProps';

/**
 * Was die Vorschau einer Montage zeigt. Sie rechnet mit denselben Funktionen wie Entwurf und Export
 * (checkMontage, montageSound, buildMontageProps, siehe prepareMontage), nur im Browser und aus dem Arbeitsstand:
 * Eine Änderung an der Schnittliste ist sofort zu sehen und zu hören, noch bevor sie gespeichert ist.
 * Musik, Geräusche und Lautstärken spielt die Komposition in der Vorschau selbst.
 */

export interface MontagePreview {
  /** Die Prüfung des Arbeitsstands: Befunde, Zeitleiste, das Gesprochene je Ausschnitt. */
  check: MontageCheck;
  /** Die Angaben für die Komposition. null, wenn sich die Schnittliste nicht zeigen lässt (leer, ein Clip fehlt). */
  props: MontageProps | null;
  warnings: string[];
  /**
   * Gilt die Freigabe für genau das, was zu sehen ist? Nur dann zeigt die Vorschau das Bild ohne Kennzeichnung,
   * so wie das fertige Video. Ein geänderter, noch nicht gespeicherter Stand und ein Stand mit Fehlern gelten nie als freigegeben.
   */
  approved: boolean;
}

type PreviewSource = Pick<MontageBundle, 'montage' | 'sources' | 'material' | 'design' | 'edit' | 'approval'>;

/** Hat der Arbeitsstand denselben Inhalt wie der gespeicherte Stand? Verglichen wird, wofür die Freigabe gilt. */
export function sameContent(a: Montage, b: Montage): boolean {
  return a === b || approvalContent(a) === approvalContent(b);
}

/**
 * `montage` ist der Arbeitsstand der Schnittliste, `bundle` der Stand vom Server. `extraSources` sind Clip-Projekte,
 * die die Oberfläche zum Aussuchen geladen hat und die der Server noch nicht als benutzt kennt.
 */
export function buildMontagePreview(bundle: PreviewSource, montage: Montage, extraSources: readonly MontageSourceBundle[], fps: number): MontagePreview {
  const known = new Map<string, MontageSourceBundle>();
  for (const source of extraSources) known.set(source.project, source);
  // Was der Server zur gespeicherten Schnittliste gemessen hat, ist der neuere Stand.
  for (const source of bundle.sources) known.set(source.project, source);

  const sources = new Map<string, MontageSourceInfo>();
  const clipSources = new Map<string, MontageClipSource>();
  const warnings: string[] = [];
  for (const [project, source] of known) {
    sources.set(project, {exists: source.exists, sourceFrames: source.sourceFrames, transcript: source.transcript});
    if (source.working === null || source.sourceFrames === null || source.videoUrl === null) continue;
    clipSources.set(project, {videoSrc: source.videoUrl, working: source.working, sourceFrames: source.sourceFrames, transcript: source.transcript});
  }

  const files = new Map(bundle.material.map((entry) => [entry.file, entry]));
  const material = new Map<string, MontageMaterialInfo>(
    bundle.material.map((entry) => [entry.file, {exists: true, durationSec: entry.durationSec, picture: entry.picture}]),
  );

  const check = checkMontage(montage, sources, fps, material);
  const approved = bundle.approval.approved && check.errors === 0 && sameContent(montage, bundle.montage);
  if (check.timeline === null) return {check, props: null, warnings, approved};

  for (const project of new Set(check.timeline.segments.map((segment) => segment.project))) {
    const video = clipSources.get(project)?.working.video;
    if (video && Math.abs(video.nominalFps - fps) > 0.001) {
      warnings.push(`Die Arbeitskopie von "${project}" hat ${video.nominalFps} Bilder pro Sekunde, gerendert wird mit ${fps}. Bewegungen können ruckeln.`);
    }
  }

  // Gespielt wird nur, was sich spielen lässt. Eine Tonspur mit Fehler meldet die Prüfung.
  const tracks = (montageSound(montage, check)?.tracks ?? []).flatMap((track) => {
    const file = files.get(track.file);
    return file === undefined || file.durationSec === null ? [] : [{...track, src: file.url}];
  });
  const built = buildMontageProps({
    montage,
    timeline: check.timeline,
    sources: clipSources,
    design: bundle.design,
    edit: bundle.edit,
    fps,
    review: !approved,
    audio: tracks,
    effects: check.effects,
    images: check.images,
    imageSrc: (file) => files.get(file)?.url ?? '',
  });
  return {check, props: built.props, warnings: [...warnings, ...built.warnings], approved};
}
