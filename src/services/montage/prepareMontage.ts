import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {resolveDesign} from '../../shared/design';
import {OUTPUT_FORMAT} from '../../shared/format';
import {montageSound, type MontageSound, type MontageSoundTrack} from '../../shared/montageAudio';
import type {MontageFinding} from '../../shared/montageCheck';
import {buildMontageProps, withoutSound, type MontageClipSource, type MontageProps} from '../../shared/montageProps';
import type {MontageTimeline, SpokenText} from '../../shared/montageTimeline';
import {findMissingAssets, loadDesign} from '../design';
import {startMediaServer, type MediaServer} from '../media/server';
import {loadEdit} from '../projects/edit';
import {inspectMontage, type MontageState} from './montage';

export interface PrepareMontageOptions {
  /**
   * Für das fertige Video: Ohne gültige Freigabe oder mit einem Fehler in der Prüfung bricht der Lauf ab.
   * Ohne diese Angabe (Vorschau, Standbild, Entwurf) wird die Schnittliste gezeigt, wie sie ist, und im Bild als
   * nicht freigegeben gekennzeichnet.
   */
  strict?: boolean;
}

/** Die Tongestaltung einer Montage mit den Dateien, aus denen nach dem Rendern gemischt wird. */
export interface PreparedSound {
  clipGains: MontageSound['clipGains'];
  /** Musik und Geräusche mit dem Ort ihrer Datei im Materialordner. */
  tracks: (MontageSoundTrack & {path: string; channels: number})[];
}

export interface PreparedMontage {
  slug: string;
  /** Schnittliste, Clips, Prüfung und Stand der Freigabe. */
  state: MontageState;
  /**
   * Fertig aufgelöste Angaben für die Komposition Montage, so wie gerendert wird: mit dem unveränderten Originalton.
   * Musik, Geräusche und Lautstärken mischt danach FFmpeg (`sound`).
   */
  props: MontageProps;
  /** Dieselben Angaben für die Vorschau: Dort spielt die Komposition Musik, Geräusche und Lautstärken selbst. */
  previewProps: MontageProps;
  warnings: string[];
  /** Gilt die Freigabe für den gezeigten Stand? */
  approved: boolean;
  /** Welcher Ausschnitt wo im fertigen Video liegt. */
  timeline: MontageTimeline;
  /** Das Gesprochene mit den Zeiten des fertigen Videos. null, wenn kein Clip transkribiert ist. */
  transcript: SpokenText | null;
  /** Hat das Video Ton? Ja, wenn wenigstens ein Clip Ton hat oder Musik und Geräusche dazukommen. */
  audio: boolean;
  /** Hat wenigstens ein Clip Ton? Sonst ist Stille die Grundlage der Mischung. */
  clipAudio: boolean;
  /** Was nach dem Rendern gemischt wird. null, wenn nur der unveränderte Originalton zu hören ist. */
  sound: PreparedSound | null;
  /** Liefert der Komposition die Arbeitskopien. Muss nach dem Rendern geschlossen werden. */
  server: MediaServer;
}

const findingLine = (finding: MontageFinding) => `${finding.clipId === null ? '' : `${finding.clipId}: `}${finding.message}`;

/**
 * Sammelt alles, was Vorschau, Standbild, Entwurf und Export einer Montage brauchen.
 * Hier fällt die Entscheidung, ob ein Lauf die Schnittliste zeigen darf: Das fertige Video gibt es nur mit einer Freigabe,
 * die für genau diesen Stand gilt, und ohne Fehler in der Prüfung. Alles andere zeigt den Stand gekennzeichnet.
 * Gelesen wird nur, geschrieben höchstens die Vorgabe für eine noch fehlende edit.json im Ordner der Montage.
 * Zeitlupe, Standbild, Effekte und Bilder zeichnet die Komposition selbst, sie stehen in beiden Fassungen der Angaben.
 * Beim Ton gibt es zwei Fassungen der Angaben: Gerendert wird der unveränderte Originalton (`props`), Musik, Geräusche und
 * Lautstärken mischt danach FFmpeg auf den Abtastwert genau (`sound`). Die Vorschau spielt alles selbst (`previewProps`).
 */
export async function prepareMontage(root: string, config: StudioConfig, slug: string, options: PrepareMontageOptions = {}): Promise<PreparedMontage> {
  const strict = options.strict ?? false;
  const state = await inspectMontage(root, config, slug);
  const {check, approval, montage, paths} = state;
  const errors = check.findings.filter((finding) => finding.level === 'fehler');

  if (check.timeline === null) {
    throw new Error(
      [`Die Schnittliste von "${slug}" lässt sich so nicht zeigen:`, ...errors.map((finding) => `- ${findingLine(finding)}`), `Die Schnittliste steht in ${paths.montageFile}.`].join('\n'),
    );
  }
  if (strict && errors.length > 0) {
    throw new Error(
      [
        `Aus der Schnittliste von "${slug}" entsteht kein fertiges Video, die Prüfung meldet ${errors.length === 1 ? 'einen Fehler' : `${errors.length} Fehler`}:`,
        ...errors.map((finding) => `- ${findingLine(finding)}`),
        `- Anhören geht als gekennzeichneter Entwurf: studio render ${slug} --draft`,
        `- Beheben in ${paths.montageFile}`,
      ].join('\n'),
    );
  }
  if (strict && !approval.approved) {
    throw new Error(
      [
        approval.message,
        'Ein fertiges Video entsteht erst nach der Freigabe.',
        `- Ansehen: studio montage show ${slug}   oder als Entwurf: studio render ${slug} --draft`,
        `- Freigeben: studio montage approve ${slug}`,
      ].join('\n'),
    );
  }

  const design = await loadDesign(root);
  const edit = await loadEdit(root, slug);
  const missing = await findMissingAssets(path.join(root, 'assets'), resolveDesign(design, edit.designOverrides), edit.logo.enabled);
  if (missing.length > 0) {
    throw new Error(`Für das Rendern fehlen Dateien:\n${missing.map((asset) => `- ${asset.kind}: ${asset.file}`).join('\n')}`);
  }

  // Ein Stand mit Fehlern wird nie für freigegeben gehalten, auch wenn die Freigabe in der Datei noch dazu passt.
  const approved = approval.approved && errors.length === 0;
  const server = await startMediaServer(root);
  try {
    const sources = new Map<string, MontageClipSource>();
    let clipAudio = false;
    const warnings: string[] = [];
    for (const [project, source] of state.sources) {
      if (source.working === null || source.sourceFrames === null) continue;
      sources.set(project, {videoSrc: server.workingVideoUrl(project), working: source.working, sourceFrames: source.sourceFrames, transcript: source.transcript});
      if (source.working.audio !== null) clipAudio = true;
      if (source.working.video && Math.abs(source.working.video.nominalFps - OUTPUT_FORMAT.fps) > 0.001) {
        warnings.push(
          `Die Arbeitskopie von "${project}" hat ${source.working.video.nominalFps} Bilder pro Sekunde, gerendert wird mit ${OUTPUT_FORMAT.fps}. Bewegungen können ruckeln.`,
        );
      }
    }
    // Gemischt wird nur, was sich spielen lässt. Eine Tonspur mit Fehler meldet die Prüfung, ein Entwurf entsteht ohne sie.
    const planned = montageSound(montage, check);
    let sound: PreparedSound | null = null;
    if (planned !== null) {
      const tracks: PreparedSound['tracks'] = [];
      for (const track of planned.tracks) {
        const material = state.material.get(track.file);
        if (material === undefined || material.channels === null) continue;
        tracks.push({...track, path: material.path, channels: material.channels});
      }
      // Ohne Ton in den Clips gibt es auch nichts, was lauter oder leiser werden könnte.
      if (tracks.length > 0 || (clipAudio && planned.clipGains.some((entry) => entry.gainDb !== 0))) sound = {clipGains: planned.clipGains, tracks};
    }
    const built = buildMontageProps({
      montage,
      timeline: check.timeline,
      sources,
      design,
      edit,
      fps: OUTPUT_FORMAT.fps,
      review: !approved,
      audio: (sound?.tracks ?? []).map((track) => ({...track, src: server.materialUrl(slug, track.file)})),
      // Effekte und Bilder kommen so in die Komposition, wie die Prüfung sie in ihre Ausschnitte gelegt hat.
      effects: check.effects,
      images: check.images,
      imageSrc: (file) => server.materialUrl(slug, file),
    });
    if (!approval.approved) {
      warnings.unshift(`${approval.message} Gezeigt wird der jetzige Stand, im Bild als nicht freigegeben gekennzeichnet.`);
    }
    // Befunde der Prüfung gehören in jeden Lauf: Fehler mit ihrem Gewicht, Hinweise als Hinweise.
    for (const finding of check.findings) {
      warnings.push(finding.level === 'fehler' ? `FEHLER in der Schnittliste: ${findingLine(finding)}` : findingLine(finding));
    }
    warnings.push(...built.warnings);
    return {
      slug,
      state,
      props: withoutSound(built.props),
      previewProps: built.props,
      warnings,
      approved,
      timeline: check.timeline,
      transcript: built.transcript,
      audio: clipAudio || (sound?.tracks.length ?? 0) > 0,
      clipAudio,
      sound,
      server,
    };
  } catch (error) {
    await server.close();
    throw error;
  }
}
