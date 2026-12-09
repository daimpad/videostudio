import {clipGainDb, isFreezeClip, usedProjects, type Montage, type MontageApprovalState, type MontageEffect, type MontageImage} from './montage';
import type {MontageCheck, MontageFinding} from './montageCheck';

/**
 * Die Schnittliste als lesbarer Text: zum Prüfen in der Kommandozeile und als Datei in analysis/<name>/.
 * Zu jedem Ausschnitt steht, woher er kommt, wo er im fertigen Video liegt und was darin gesprochen wird.
 * So lässt sich vor der Freigabe sehen, welche Aussage wo steht.
 */

const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');
const time = (value: number) => `${decimal(value, 2)} s`;
const duration = (value: number) => `${decimal(value, 1)} s`;
/** Kurze Dauern wie die eines Blitzes brauchen zwei Stellen, sonst stünde dort "0,1 s". */
const span = (value: number) => (value < 1 ? time(value) : duration(value));
const dateTime = (iso: string) => new Date(iso).toLocaleString('de-DE', {dateStyle: 'medium', timeStyle: 'short'});
/** "+3,0 dB", "-9,0 dB", "0,0 dB". */
const level = (db: number) => `${db > 0 ? '+' : ''}${decimal(db, 1)} dB`;
const percent = (value: number) => `${Math.round(value * 100)} %`;
/** Eine Länge oder Stelle in Pixeln: ganze Zahlen ohne Nachkommastelle, sonst eine mit Komma. */
const pixel = (value: number) => (Number.isInteger(value) ? String(value) : decimal(value, 1));

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "1 Fehler, 2 Hinweise" oder "keine Befunde". */
export function findingCounts(check: Pick<MontageCheck, 'errors' | 'hints'>): string {
  if (check.errors === 0 && check.hints === 0) return 'keine Befunde';
  const parts: string[] = [];
  if (check.errors > 0) parts.push(`${check.errors} Fehler`);
  if (check.hints > 0) parts.push(counted(check.hints, 'Hinweis', 'Hinweise'));
  return parts.join(', ');
}

const findingLine = (finding: MontageFinding) => `${finding.level === 'fehler' ? 'FEHLER' : 'Hinweis'}: ${finding.message}`;

const EFFECT_NAMES: Record<MontageEffect['kind'], string> = {
  zoomfahrt: 'Zoomfahrt',
  'zoom-schlag': 'Zoom-Schlag',
  blitz: 'Blitz',
  farbversatz: 'Farbversatz',
  schwarzweiss: 'Schwarzweiß',
  farbkraft: 'Farbkraft',
  vignette: 'Vignette',
};

const IMAGE_MOTIONS: Record<MontageImage['motion'], string> = {
  keine: '',
  erscheinen: 'springt ins Bild',
  fallen: 'fällt von oben herein',
  'von-links': 'fährt von links herein',
  'von-rechts': 'fährt von rechts herein',
};

/** Um welche Stelle im Bild gezoomt wird. Die Bildmitte ist die Vorgabe und wird nicht eigens genannt. */
const origin = (effect: {originX: number; originY: number}) =>
  effect.originX === 0.5 && effect.originY === 0.5 ? '' : `, um die Stelle ${percent(effect.originX)} / ${percent(effect.originY)}`;

/** Die Werte eines Effekts in Worten. Leer, wenn es nichts einzustellen gibt. */
function effectValues(effect: MontageEffect): string {
  switch (effect.kind) {
    case 'zoomfahrt':
      return `von ${decimal(effect.fromScale, 2)} auf ${decimal(effect.toScale, 2)}${effect.ease === 'beschleunigt' ? ', beschleunigt' : ''}${origin(effect)}`;
    case 'zoom-schlag':
      return `Stärke ${decimal(effect.strength, 2)}${origin(effect)}`;
    case 'blitz':
      return `Deckkraft ${decimal(effect.opacity, 2)}`;
    case 'farbversatz':
      return `${effect.shiftPx} px`;
    case 'schwarzweiss':
      return '';
    case 'farbkraft': {
      const parts: string[] = [];
      if (effect.saturation !== 1) parts.push(`Sättigung ${decimal(effect.saturation, 2)}`);
      if (effect.contrast !== 1) parts.push(`Kontrast ${decimal(effect.contrast, 2)}`);
      if (effect.brightness !== 1) parts.push(`Helligkeit ${decimal(effect.brightness, 2)}`);
      return parts.join(', ');
    }
    case 'vignette':
      return `Stärke ${decimal(effect.strength, 2)}`;
  }
}

/** "an c01, 0,50 s nach dessen Beginn" oder "an c01, ab dessen Beginn". */
const anchor = (clip: string, offsetSec: number) => `an ${clip}, ${offsetSec === 0 ? 'ab dessen Beginn' : `${time(offsetSec)} nach dessen Beginn`}`;

/** " (im Video ab 2,90 s), 1,5 s lang". Leer, wenn der Eintrag so nicht gezeigt werden kann. */
const placement = (startSec: number | null, durationSec: number | null) =>
  startSec === null || durationSec === null ? '' : ` (im Video ab ${time(startSec)}), ${span(durationSec)} lang`;

export function formatMontage(montage: Montage, check: MontageCheck, state: MontageApprovalState, fps: number): string {
  const lines: string[] = [];
  lines.push(`Schnittliste "${montage.name}" (${montage.id})`);
  lines.push(state.approved ? `Freigabe:     freigegeben am ${dateTime(state.approvedAt)}` : 'Freigabe:     nicht freigegeben');
  if (!state.approved && state.reason !== 'offen') lines.push(`              ${state.message}`);
  lines.push(
    `Ausschnitte:  ${counted(montage.clips.length, 'Ausschnitt', 'Ausschnitte')} aus ${counted(usedProjects(montage).length, 'Clip', 'Clips')}`,
  );
  if (check.timeline !== null) lines.push(`Länge:        ${duration(check.timeline.durationInFrames / fps)}`);
  if (montage.captions !== undefined) {
    const {maxWords, maxChars, colors, keywords, clipColors} = montage.captions;
    lines.push(
      `Untertitel:   Schlagzeilen, höchstens ${counted(maxWords, 'Wort', 'Wörter')} und ${maxChars} Zeichen je Block, ` +
        `${colors.length === 1 ? 'Farbe' : 'Farben'} ${colors.join(', ')}` +
        `${keywords.length === 0 ? '' : `, ${counted(keywords.length, 'Stichwort-Regel', 'Stichwort-Regeln')}`}` +
        `${clipColors.length === 0 ? '' : `, eigene Farben für ${clipColors.map((entry) => entry.clip).join(', ')}`}`,
    );
  }
  lines.push(`Prüfung:      ${findingCounts(check)}`);

  lines.push('', 'Ausschnitte');
  if (check.clips.length > 0) {
    const projectWidth = Math.max(4, ...check.clips.map((clip) => clip.project.length)) + 2;
    const idWidth = Math.max(7, ...check.clips.map((clip) => clip.id.length)) + 2;
    lines.push(`  ${'Nr'.padStart(3)}  ${'Kennung'.padEnd(idWidth)}${'Clip'.padEnd(projectWidth)}${'Von'.padEnd(11)}${'Bis'.padEnd(11)}${'Dauer'.padEnd(9)}Im Video ab`);
    check.clips.forEach((clip, position) => {
      const entry = montage.clips[position];
      const sourceSec = clip.endSec - clip.startSec;
      const plannedSec = entry !== undefined && isFreezeClip(entry) ? entry.durationSec : sourceSec / (clip.speed ?? 1);
      const lengthSec = clip.durationInFrames === null ? plannedSec : clip.durationInFrames / fps;
      lines.push(
        `  ${String(position + 1).padStart(3)}  ${clip.id.padEnd(idWidth)}${clip.project.padEnd(projectWidth)}${time(clip.startSec).padEnd(11)}` +
          `${(clip.still ? 'Standbild' : time(clip.endSec)).padEnd(11)}` +
          `${duration(lengthSec).padEnd(9)}${clip.fromFrame === null ? '–' : time(clip.fromFrame / fps)}`,
      );
      if (clip.note !== '') lines.push(`       Notiz: ${clip.note}`);
      if (clip.speed !== undefined) {
        lines.push(`       Zeitlupe: Tempo ${decimal(clip.speed, 2)} (${duration(sourceSec)} Material werden ${duration(lengthSec)})`);
      }
      const gainDb = entry === undefined ? 0 : clipGainDb(entry);
      if (gainDb !== 0) lines.push(`       Originalton: ${level(gainDb)}`);
      // Ein Standbild hat keinen Ton, dort wird nichts gesprochen.
      if (!clip.still) lines.push(`       Gesprochen: ${clip.text === null ? 'nicht transkribiert' : clip.text === '' ? 'nichts' : `„${clip.text}“`}`);
      for (const finding of clip.findings) lines.push(`       ${findingLine(finding)}`);
    });
  }

  // Befunde zu Ton, Effekten und Bildern stehen bei ihrem Eintrag.
  const general = check.findings.filter((finding) => finding.clipId === null || finding.code === 'einblendung');
  if (montage.lowerThirds.length > 0 || montage.textOverlays.length > 0) {
    lines.push('', 'Einblendungen');
    for (const item of montage.lowerThirds) {
      lines.push(
        `  Bauchbinde "${item.id}" an ${item.clip}, ${time(item.offsetSec)} nach dessen Beginn, ${duration(item.durationSec)} lang: ` +
          `${item.title}${item.subtitle === '' ? '' : ` · ${item.subtitle}`}`,
      );
    }
    for (const item of montage.textOverlays) {
      lines.push(`  Texteinblendung "${item.id}" an ${item.clip}, ${time(item.offsetSec)} nach dessen Beginn, ${duration(item.durationSec)} lang: „${item.text}“`);
    }
  }
  if (check.effects.length > 0) {
    lines.push('', 'Effekte');
    check.effects.forEach((report, position) => {
      const effect = montage.effects[position];
      const values = effectValues(effect);
      lines.push(
        `  ${EFFECT_NAMES[effect.kind]} "${effect.id}" ${anchor(effect.clip, effect.offsetSec)}${placement(report.startSec, report.durationSec)}${values === '' ? '' : `: ${values}`}`,
      );
      for (const finding of report.findings) lines.push(`       ${findingLine(finding)}`);
    });
  }
  if (check.images.length > 0) {
    lines.push('', 'Bilder');
    check.images.forEach((report, position) => {
      const image = montage.images[position];
      const size = report.placed === null ? `${pixel(image.width)} px breit` : `${pixel(report.placed.width)} × ${Math.round(report.placed.height)} px, Mitte bei ${pixel(image.centerX)} / ${pixel(image.centerY)}`;
      const extras = report.placed === null ? [] : [IMAGE_MOTIONS[image.motion], image.borderPx > 0 ? `weißer Rand ${image.borderPx} px` : '', image.withZoom ? 'macht den Zoom mit' : ''];
      lines.push(
        `  Bild "${image.id}" ${anchor(image.clip, image.offsetSec)}${placement(report.startSec, report.durationSec)}: ` +
          [image.file, size, ...extras].filter((part) => part !== '').join(', '),
      );
      if (image.note !== '') lines.push(`       Notiz: ${image.note}`);
      for (const finding of report.findings) lines.push(`       ${findingLine(finding)}`);
    });
  }
  if (check.audio.length > 0) {
    lines.push('', 'Ton');
    for (const track of check.audio) {
      const placed = track.startSec === null || track.durationSec === null ? '' : ` (im Video ab ${time(track.startSec)}), ${duration(track.durationSec)} lang`;
      lines.push(
        `  Tonspur "${track.id}" an ${track.clip}, ${time(track.offsetSec)} nach dessen Beginn${placed}: ` +
          `${track.file}${track.fromSec > 0 ? ` ab ${time(track.fromSec)}` : ''}, ${level(track.gainDb)}` +
          `${track.fadeInSec > 0 ? `, einblenden ${duration(track.fadeInSec)}` : ''}${track.fadeOutSec > 0 ? `, ausblenden ${duration(track.fadeOutSec)}` : ''}`,
      );
      if (track.note !== '') lines.push(`       Notiz: ${track.note}`);
      for (const finding of track.findings) lines.push(`       ${findingLine(finding)}`);
    }
  }
  if (general.length > 0) {
    lines.push('', 'Weitere Befunde');
    for (const finding of general) lines.push(`  ${findingLine(finding)}`);
  }
  return lines.join('\n');
}
