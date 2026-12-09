import type {Size} from './framing';
import {isFreezeClip, type Montage, type MontageAudio, type MontageClip, type MontageEffect, type MontageEffectKind, type MontageImage} from './montage';
import {imageBox, imageState, placeEffect, placeImage, type PlacedEffect, type PlacedImage} from './montageEffects';
import {buildMontageTimeline, nearestFrame, type MontageTimeline, type SpokenText} from './montageTimeline';
import type {Sentence, Word} from './transcript';

/**
 * Prüft eine Schnittliste, bevor aus ihr ein Video wird. Zwei Fragen: Lässt sie sich überhaupt zeigen
 * (Projekte und Arbeitskopien vorhanden, Bereiche innerhalb des Materials)? Und hält sie die Regel ein,
 * dass kein Schnitt mitten in einem Wort liegt? Eine Grenze im Wort ist ein Fehler, damit gibt es keine Freigabe
 * und kein fertiges Video. Eine Grenze mitten im Satz ist ein Hinweis: Ob die Aussage so stehen bleiben kann, entscheidet der Nutzer.
 * Für Musik und Geräusche wird außerdem berechnet, wo sie im fertigen Video liegen und wie lange sie zu hören sind,
 * für Effekte und Bilder, wann sie in ihrem Ausschnitt gelten. Mehr als drei Blitze in einer Sekunde sind ein Fehler.
 */

export type MontageFindingCode =
  | 'leer'
  | 'projekt-fehlt'
  | 'arbeitskopie-fehlt'
  | 'bereich'
  | 'wort'
  | 'satz'
  | 'kein-transkript'
  | 'einblendung'
  | 'ton'
  | 'effekt'
  | 'bild';

export interface MontageFinding {
  level: 'fehler' | 'hinweis';
  code: MontageFindingCode;
  /** Der betroffene Ausschnitt. null, wenn der Befund die ganze Liste oder ein Projekt betrifft. */
  clipId: string | null;
  message: string;
}

/** Was die Prüfung über ein Clip-Projekt wissen muss. */
export interface MontageSourceInfo {
  /** Gibt es das Projekt? */
  exists: boolean;
  /** Länge der Arbeitskopie in Bildern. null, wenn die Arbeitskopie fehlt. */
  sourceFrames: number | null;
  /** null, wenn der Clip nicht transkribiert ist. */
  transcript: SpokenText | null;
}

/** Was die Prüfung über eine Datei im Materialordner wissen muss. */
export interface MontageMaterialInfo {
  /** Liegt die Datei im Materialordner der Montage? */
  exists: boolean;
  /** Länge des Tons in Sekunden. null, wenn sich die Datei nicht als Ton lesen lässt. */
  durationSec: number | null;
  /** Größe des Bildes in Pixeln. null oder ohne Angabe, wenn sich die Datei nicht als Bild lesen lässt. */
  picture?: Size | null;
}

/** Ein Effekt mit seiner Stelle im fertigen Video. */
export interface MontageEffectReport {
  id: string;
  clip: string;
  kind: MontageEffectKind;
  /** Beginn im fertigen Video. null, wenn der Effekt entfällt. */
  startSec: number | null;
  /** Wie lange er gilt: höchstens bis zum Ende seines Ausschnitts. */
  durationSec: number | null;
  /** Der Effekt mit den Zeiten in seinem Ausschnitt, so wie er gespielt wird. null, wenn er entfällt. */
  placed: PlacedEffect | null;
  findings: MontageFinding[];
}

/** Ein Bild mit seiner Stelle im fertigen Video. */
export interface MontageImageReport {
  id: string;
  clip: string;
  file: string;
  note: string;
  /** Beginn im fertigen Video. null, wenn das Bild so nicht gezeigt werden kann. */
  startSec: number | null;
  durationSec: number | null;
  /** Das Bild mit Größe, Lage und Zeiten in seinem Ausschnitt, so wie es gezeigt wird. null, wenn es entfällt. */
  placed: PlacedImage | null;
  findings: MontageFinding[];
}

/** Auf dieses Bildformat beziehen sich Größe und Lage der Bilder, wie alle Pixelwerte der Gestaltung. */
export const MONTAGE_FRAME: Size = {width: 1080, height: 1920};

/** So viele Blitze dürfen in einer Sekunde liegen. */
export const MAX_FLASHES_PER_SECOND = 3;

/** Eine Tonspur mit ihrer Stelle im fertigen Video. */
export interface MontageAudioReport {
  id: string;
  clip: string;
  file: string;
  note: string;
  /** Abstand zum Anfang des Ausschnitts, wie in der Schnittliste. */
  offsetSec: number;
  /** Ab dieser Stelle der Datei wird gespielt. */
  fromSec: number;
  gainDb: number;
  /** Beginn im fertigen Video. null, wenn die Spur so nicht gespielt werden kann. */
  startSec: number | null;
  /** Wie lange die Spur zu hören ist: höchstens bis zum Ende der Datei und des Videos. null, wenn sie nicht gespielt werden kann. */
  durationSec: number | null;
  /** Die Blenden, so wie sie gespielt werden: zusammen nie länger als die Spur. */
  fadeInSec: number;
  fadeOutSec: number;
  findings: MontageFinding[];
}

export interface MontageClipReport {
  id: string;
  project: string;
  /** Beginn und Ende in der Arbeitskopie. Bei einem Standbild beide die Stelle des Bildes, das stehen bleibt. */
  startSec: number;
  endSec: number;
  /** Tempo einer Zeitlupe. Fehlt bei normalem Tempo. */
  speed?: number;
  /** Standbild. */
  still?: true;
  note: string;
  /** Erstes Bild im fertigen Video. null, wenn sich die Liste nicht zeigen lässt. */
  fromFrame: number | null;
  durationInFrames: number | null;
  /** Was im Ausschnitt gesprochen wird. Leer, wenn nichts gesprochen wird, null ohne Transkript. */
  text: string | null;
  findings: MontageFinding[];
}

export interface MontageCheck {
  findings: MontageFinding[];
  errors: number;
  hints: number;
  /** Lässt sich aus der Liste ein Bild machen? Ein Entwurf geht auch mit Fehlern wie einer Grenze im Wort, damit man sie anhören kann. */
  renderable: boolean;
  /** null, wenn sich die Liste nicht zeigen lässt. */
  timeline: MontageTimeline | null;
  clips: MontageClipReport[];
  /** Musik und Geräusche in der Reihenfolge der Schnittliste. */
  audio: MontageAudioReport[];
  /** Effekte in der Reihenfolge der Schnittliste. */
  effects: MontageEffectReport[];
  /** Bilder in der Reihenfolge der Schnittliste. */
  images: MontageImageReport[];
}

/**
 * So weit darf eine Grenze in ein Wort hineinreichen, ohne als Schnitt im Wort zu gelten: ein halbes Bild.
 * Grenzen liegen auf ganzen Bildern, Wortgrenzen nicht. Folgen zwei Wörter ohne Pause aufeinander (in den sechs Transkripten
 * der Brücken-Clips 170 von 224 Übergängen), liegt das nächste Bild bis zu einem halben Bild neben der Wortgrenze.
 * Gemessen an der bestätigten Schnittliste des Brückenvideos (16 Grenzen in fünf Clips): Keine liegt in einem Wort,
 * der kleinste Abstand zum nächsten Wort beträgt 0,12 s.
 * Geprüft wird gegen die Wortzeiten des Transkripts. Die sind selbst nur auf einige Hundertstelsekunden genau,
 * das Anhören des Entwurfs ersetzt die Prüfung deshalb nicht.
 */
export function wordEdgeToleranceSec(fps: number): number {
  return 0.5 / fps + 1e-6;
}

/** So viel darf ein Ausschnitt über das letzte Bild hinausreichen: Die Tonspur läuft oft etwas länger als das Bild. */
const END_SLACK_SEC = 0.1;

/**
 * So viel darf eine verlangte Länge über das Ende der Tondatei hinausreichen, ohne dass es einen Hinweis gibt.
 * Die Länge einer MP3-Datei ist nur auf einige Hundertstelsekunden genau bekannt.
 */
const FILE_END_SLACK_SEC = 0.05;

const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');
const time = (value: number) => `${decimal(value, 2)} s`;

const midpoint = (word: Word) => (word.start + word.end) / 2;

/** Das Wort, in dem eine Grenze liegt, oder null. */
function wordAt(words: readonly Word[], boundarySec: number, toleranceSec: number): Word | null {
  return words.find((word) => word.start + toleranceSec < boundarySec && boundarySec < word.end - toleranceSec) ?? null;
}

interface ClipSpeech {
  text: string;
  /** Der Satz, in dem der Ausschnitt beginnt, wenn dessen Anfang fehlt. */
  cutAtStart: Sentence | null;
  /** Der Satz, in dem der Ausschnitt endet, wenn dessen Ende fehlt. */
  cutAtEnd: Sentence | null;
}

/** Was in einem Bereich der Arbeitskopie gesprochen wird. Ein Wort zählt dazu, wenn seine Mitte im Bereich liegt. */
function speechIn(transcript: SpokenText, fromSec: number, toSec: number): ClipSpeech {
  const inside = (word: Word) => midpoint(word) >= fromSec && midpoint(word) < toSec;
  const kept = transcript.words.filter(inside);
  let cutAtStart: Sentence | null = null;
  let cutAtEnd: Sentence | null = null;
  for (const sentence of transcript.sentences) {
    const words = transcript.words.slice(sentence.firstWord, sentence.lastWord + 1);
    if (!words.some(inside)) continue;
    if (!inside(words[0]) && cutAtStart === null) cutAtStart = sentence;
    if (!inside(words[words.length - 1])) cutAtEnd = sentence;
  }
  return {text: kept.map((word) => word.text).join(' '), cutAtStart, cutAtEnd};
}

/**
 * Prüft eine Tonspur und rechnet aus, wo sie im fertigen Video liegt. Ohne Zeitleiste (die Schnittliste lässt sich nicht zeigen)
 * wird nur das Material geprüft.
 */
function checkAudio(
  item: MontageAudio,
  montageId: string,
  timeline: MontageTimeline | null,
  material: ReadonlyMap<string, MontageMaterialInfo>,
  fps: number,
): MontageAudioReport {
  const findings: MontageFinding[] = [];
  const add = (level: MontageFinding['level'], message: string) => findings.push({level, code: 'ton', clipId: item.clip, message});
  const report: MontageAudioReport = {
    id: item.id,
    clip: item.clip,
    file: item.file,
    note: item.note,
    offsetSec: item.offsetSec,
    fromSec: item.fromSec,
    gainDb: item.gainDb,
    startSec: null,
    durationSec: null,
    fadeInSec: item.fadeInSec,
    fadeOutSec: item.fadeOutSec,
    findings,
  };

  const info = material.get(item.file);
  let availableSec: number | null = null;
  if (!info || !info.exists) {
    add(
      'fehler',
      `Die Tondatei "${item.file}" der Tonspur "${item.id}" liegt nicht im Materialordner der Montage. ` +
        `Hineinkopieren mit: studio montage material ${montageId} "<Datei>"`,
    );
  } else if (info.durationSec === null) {
    add('fehler', `Die Datei "${item.file}" der Tonspur "${item.id}" lässt sich nicht als Ton lesen.`);
  } else if (item.fromSec >= info.durationSec - FILE_END_SLACK_SEC) {
    add('fehler', `Die Tonspur "${item.id}" soll bei ${time(item.fromSec)} in "${item.file}" beginnen, die Datei ist aber nur ${time(info.durationSec)} lang.`);
  } else {
    availableSec = info.durationSec - item.fromSec;
  }

  const segment = timeline?.segments.find((candidate) => candidate.clipId === item.clip);
  if (!timeline || !segment) return report;
  const frameSec = 1 / fps;
  const clipSec = segment.durationInFrames / fps;
  if (item.offsetSec >= clipSec - frameSec / 2) {
    add('fehler', `Die Tonspur "${item.id}" beginnt ${time(item.offsetSec)} nach dem Anfang von ${item.clip}, der Ausschnitt ist aber nur ${time(clipSec)} lang.`);
    return report;
  }
  if (availableSec === null) return report;

  const startSec = segment.fromFrame / fps + item.offsetSec;
  const untilEndSec = timeline.durationInFrames / fps - startSec;
  const durationSec = Math.min(item.durationSec ?? Infinity, availableSec, untilEndSec);
  if (item.durationSec !== undefined && item.durationSec > availableSec + FILE_END_SLACK_SEC) {
    add(
      'hinweis',
      `Die Tonspur "${item.id}" soll ${time(item.durationSec)} lang sein, "${item.file}" ist aber nur ${time(availableSec + item.fromSec)} lang. Gespielt wird bis zum Ende der Datei.`,
    );
  } else if (item.durationSec !== undefined && item.durationSec > untilEndSec + frameSec) {
    add('hinweis', `Die Tonspur "${item.id}" reicht über das Ende des Videos hinaus und endet dort.`);
  }
  const fadeInSec = Math.min(item.fadeInSec, durationSec);
  const fadeOutSec = Math.min(item.fadeOutSec, durationSec - fadeInSec);
  if (item.fadeInSec + item.fadeOutSec > durationSec + 1e-9) {
    add('hinweis', `Die Blenden der Tonspur "${item.id}" sind zusammen länger als die Spur (${time(durationSec)}) und werden gekürzt.`);
  }
  return {...report, startSec, durationSec, fadeInSec, fadeOutSec};
}

/** Legt einen Effekt in seinen Ausschnitt. Ohne Zeitleiste gibt es nichts zu berechnen. */
function checkEffect(item: MontageEffect, timeline: MontageTimeline | null, fps: number): MontageEffectReport {
  const findings: MontageFinding[] = [];
  const report: MontageEffectReport = {id: item.id, clip: item.clip, kind: item.kind, startSec: null, durationSec: null, placed: null, findings};
  const segment = timeline?.segments.find((candidate) => candidate.clipId === item.clip);
  if (!timeline || !segment) return report;
  const frameSec = 1 / fps;
  const clipSec = segment.durationInFrames / fps;
  const placed = placeEffect(item, clipSec, fps);
  if (placed === null) {
    findings.push({
      level: 'fehler',
      code: 'effekt',
      clipId: item.clip,
      message: `Der Effekt "${item.id}" (${item.kind}) beginnt ${time(item.offsetSec)} nach dem Anfang von ${item.clip}, der Ausschnitt ist aber nur ${time(clipSec)} lang.`,
    });
    return report;
  }
  if (item.durationSec !== undefined && item.offsetSec + item.durationSec > clipSec + frameSec) {
    findings.push({
      level: 'hinweis',
      code: 'effekt',
      clipId: item.clip,
      message: `Der Effekt "${item.id}" (${item.kind}) soll länger dauern als sein Ausschnitt ${item.clip} und endet mit ihm.`,
    });
  }
  return {...report, startSec: segment.fromFrame / fps + placed.startSec, durationSec: placed.durationSec, placed};
}

/** Mehr als drei Blitze in einer Sekunde gibt es nicht: Jeder Blitz, der der vierte in einer Sekunde wäre, ist ein Fehler. */
function checkFlashRate(effects: readonly MontageEffectReport[]): void {
  const flashes = effects
    .filter((effect): effect is MontageEffectReport & {startSec: number} => effect.kind === 'blitz' && effect.startSec !== null)
    .sort((a, b) => a.startSec - b.startSec);
  flashes.forEach((flash, position) => {
    const earlier = flashes[position - MAX_FLASHES_PER_SECOND];
    if (earlier === undefined || flash.startSec - earlier.startSec >= 1 - 1e-6) return;
    flash.findings.push({
      level: 'fehler',
      code: 'effekt',
      clipId: flash.clip,
      message:
        `Der Blitz "${flash.id}" bei ${time(flash.startSec)} im Video ist der vierte innerhalb einer Sekunde (seit ${time(earlier.startSec)}). ` +
        `Mehr als drei Blitze in einer Sekunde gibt es nicht.`,
    });
  });
}

/** Prüft ein Bild und legt es in seinen Ausschnitt. Ohne Zeitleiste wird nur das Material geprüft. */
function checkImage(
  item: MontageImage,
  montageId: string,
  timeline: MontageTimeline | null,
  material: ReadonlyMap<string, MontageMaterialInfo>,
  fps: number,
): MontageImageReport {
  const findings: MontageFinding[] = [];
  const add = (level: MontageFinding['level'], message: string) => findings.push({level, code: 'bild', clipId: item.clip, message});
  const report: MontageImageReport = {id: item.id, clip: item.clip, file: item.file, note: item.note, startSec: null, durationSec: null, placed: null, findings};

  const info = material.get(item.file);
  const picture = info?.picture ?? null;
  if (!info || !info.exists) {
    add(
      'fehler',
      `Die Bilddatei "${item.file}" des Bildes "${item.id}" liegt nicht im Materialordner der Montage. ` +
        `Hineinkopieren mit: studio montage material ${montageId} "<Datei>"`,
    );
  } else if (picture === null) {
    add('fehler', `Die Datei "${item.file}" des Bildes "${item.id}" lässt sich nicht als Bild lesen.`);
  }

  const segment = timeline?.segments.find((candidate) => candidate.clipId === item.clip);
  if (!timeline || !segment) return report;
  const frameSec = 1 / fps;
  const clipSec = segment.durationInFrames / fps;
  if (item.offsetSec >= clipSec - frameSec / 2) {
    add('fehler', `Das Bild "${item.id}" beginnt ${time(item.offsetSec)} nach dem Anfang von ${item.clip}, der Ausschnitt ist aber nur ${time(clipSec)} lang.`);
    return report;
  }
  if (picture === null) return report;
  const placed = placeImage(item, clipSec, fps, picture);
  if (placed === null) return report;
  if (item.durationSec !== undefined && item.offsetSec + item.durationSec > clipSec + frameSec) {
    add('hinweis', `Das Bild "${item.id}" soll länger stehen als sein Ausschnitt ${item.clip} und verschwindet mit ihm.`);
  }
  const still = placed.motion === 'keine' || placed.motion === 'erscheinen';
  const resting = imageState({...placed, motion: 'keine'}, placed.startSec, MONTAGE_FRAME);
  if (still && resting !== null) {
    const box = imageBox(placed, resting);
    if (box.x >= MONTAGE_FRAME.width || box.y >= MONTAGE_FRAME.height || box.x + box.width <= 0 || box.y + box.height <= 0) {
      add('hinweis', `Das Bild "${item.id}" liegt ganz außerhalb des Rahmens (${MONTAGE_FRAME.width} × ${MONTAGE_FRAME.height}) und ist nie zu sehen.`);
    }
  }
  return {...report, startSec: segment.fromFrame / fps + placed.startSec, durationSec: placed.durationSec, placed};
}

export function checkMontage(
  montage: Montage,
  sources: ReadonlyMap<string, MontageSourceInfo>,
  fps: number,
  material: ReadonlyMap<string, MontageMaterialInfo> = new Map(),
): MontageCheck {
  const findings: MontageFinding[] = [];
  const tolerance = wordEdgeToleranceSec(fps);
  const reports: MontageClipReport[] = [];
  /** Die Ausschnitte, die sich zeigen lassen. Nur wenn es alle sind, gibt es eine Zeitleiste. */
  const showable: MontageClip[] = [];

  if (montage.clips.length === 0) {
    findings.push({level: 'fehler', code: 'leer', clipId: null, message: 'Die Schnittliste enthält noch keinen Ausschnitt.'});
  }

  for (const clip of montage.clips) {
    const own: MontageFinding[] = [];
    const add = (level: MontageFinding['level'], code: MontageFindingCode, message: string) => own.push({level, code, clipId: clip.id, message});
    const source = sources.get(clip.project);
    const still = isFreezeClip(clip);
    const report: MontageClipReport = {
      id: clip.id,
      project: clip.project,
      startSec: still ? clip.freezeAtSec : clip.startSec,
      endSec: still ? clip.freezeAtSec : clip.endSec,
      ...(still ? {still: true as const} : clip.speed !== undefined && clip.speed < 1 ? {speed: clip.speed} : {}),
      note: clip.note,
      fromFrame: null,
      durationInFrames: null,
      text: null,
      findings: own,
    };
    reports.push(report);

    if (!source || !source.exists) {
      add('fehler', 'projekt-fehlt', `Das Projekt "${clip.project}" gibt es nicht (siehe "studio list").`);
    } else if (source.sourceFrames === null) {
      add('fehler', 'arbeitskopie-fehlt', `Die Arbeitskopie von "${clip.project}" fehlt. Bitte das Video neu importieren.`);
    } else if (still) {
      // Ein Standbild hat keinen Ton: Wo es im Gesprochenen liegt, spielt keine Rolle.
      const lengthSec = source.sourceFrames / fps;
      showable.push(clip);
      if (source.transcript !== null) report.text = '';
      if (clip.freezeAtSec > lengthSec + END_SLACK_SEC) {
        add(
          'fehler',
          'bereich',
          `Das Standbild soll das Bild bei ${time(clip.freezeAtSec)} zeigen, die Arbeitskopie von "${clip.project}" ist aber nur ${time(lengthSec)} lang. Gezeigt würde ihr letztes Bild.`,
        );
      }
    } else {
      const lengthSec = source.sourceFrames / fps;
      const from = nearestFrame(clip.startSec, fps);
      const to = Math.min(source.sourceFrames, nearestFrame(clip.endSec, fps));
      if (to <= from) {
        add('fehler', 'bereich', `Der Ausschnitt beginnt bei ${time(clip.startSec)}, die Arbeitskopie von "${clip.project}" ist aber nur ${time(lengthSec)} lang.`);
      } else {
        showable.push(clip);
        if (clip.endSec > lengthSec + END_SLACK_SEC) {
          add(
            'fehler',
            'bereich',
            `Der Ausschnitt endet bei ${time(clip.endSec)}, die Arbeitskopie von "${clip.project}" ist aber nur ${time(lengthSec)} lang. Gezeigt würde er nur bis dorthin.`,
          );
        }
        if (source.transcript !== null) {
          const fromSec = from / fps;
          const toSec = to / fps;
          for (const [label, boundarySec] of [['Der Anfang', fromSec], ['Das Ende', toSec]] as const) {
            const word = wordAt(source.transcript.words, boundarySec, tolerance);
            if (word !== null) {
              add(
                'fehler',
                'wort',
                `${label} bei ${time(boundarySec)} liegt mitten im Wort „${word.text}“ (${decimal(word.start, 2)} bis ${time(word.end)}). ` +
                  `Die Grenze gehört davor oder danach.`,
              );
            }
          }
          const speech = speechIn(source.transcript, fromSec, toSec);
          report.text = speech.text;
          if (speech.cutAtStart !== null) add('hinweis', 'satz', `Beginnt mitten im Satz „${speech.cutAtStart.text}“.`);
          if (speech.cutAtEnd !== null) add('hinweis', 'satz', `Endet mitten im Satz „${speech.cutAtEnd.text}“.`);
        }
      }
    }
    findings.push(...own);
  }

  const renderable = montage.clips.length > 0 && showable.length === montage.clips.length;
  let timeline: MontageTimeline | null = null;
  if (renderable) {
    const frames = new Map<string, number>();
    for (const [project, source] of sources) {
      if (source.sourceFrames !== null) frames.set(project, source.sourceFrames);
    }
    timeline = buildMontageTimeline(montage.clips, fps, frames);
    timeline.segments.forEach((segment, position) => {
      reports[position].fromFrame = segment.fromFrame;
      reports[position].durationInFrames = segment.durationInFrames;
    });
  }

  const untranscribed = new Set<string>();
  for (const clip of showable) {
    if (isFreezeClip(clip)) continue;
    if (sources.get(clip.project)?.transcript === null && !untranscribed.has(clip.project)) {
      untranscribed.add(clip.project);
      findings.push({
        level: 'hinweis',
        code: 'kein-transkript',
        clipId: null,
        message:
          `Das Projekt "${clip.project}" ist nicht transkribiert. Ob dort ein Schnitt in einem Wort liegt, ist ungeprüft, ` +
          `und es gibt keine Untertitel. Nachholen mit: studio transcribe ${clip.project}`,
      });
    }
  }

  if (timeline !== null) {
    const totalSec = timeline.durationInFrames / fps;
    const frameSec = 1 / fps;
    const anchored: {label: string; id: string; clip: string; offsetSec: number; durationSec: number}[] = [
      ...montage.lowerThirds.map((item) => ({...item, label: 'Bauchbinde'})),
      ...montage.textOverlays.map((item) => ({...item, label: 'Texteinblendung'})),
    ];
    for (const item of anchored) {
      const segment = timeline.segments.find((candidate) => candidate.clipId === item.clip);
      if (!segment) continue;
      const clipSec = segment.durationInFrames / fps;
      if (item.offsetSec >= clipSec - frameSec / 2) {
        findings.push({
          level: 'fehler',
          code: 'einblendung',
          clipId: item.clip,
          message: `Die ${item.label} "${item.id}" beginnt ${time(item.offsetSec)} nach dem Anfang von ${item.clip}, der Ausschnitt ist aber nur ${time(clipSec)} lang.`,
        });
      } else if (segment.fromFrame / fps + item.offsetSec + item.durationSec > totalSec + frameSec) {
        findings.push({
          level: 'hinweis',
          code: 'einblendung',
          clipId: item.clip,
          message: `Die ${item.label} "${item.id}" reicht über das Ende des Videos hinaus und endet dort.`,
        });
      }
    }
  }

  const audio = montage.audio.map((item) => checkAudio(item, montage.id, timeline, material, fps));
  for (const track of audio) findings.push(...track.findings);

  const effects = montage.effects.map((item) => checkEffect(item, timeline, fps));
  checkFlashRate(effects);
  for (const effect of effects) findings.push(...effect.findings);

  const images = montage.images.map((item) => checkImage(item, montage.id, timeline, material, fps));
  for (const image of images) findings.push(...image.findings);

  return {
    findings,
    errors: findings.filter((finding) => finding.level === 'fehler').length,
    hints: findings.filter((finding) => finding.level === 'hinweis').length,
    renderable,
    timeline,
    clips: reports,
    audio,
    effects,
    images,
  };
}
