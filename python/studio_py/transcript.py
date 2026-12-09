"""Baut aus dem Ergebnis von faster-whisper das Transkript-Format des Studios."""

from __future__ import annotations

import string

from .sentences import build_sentences


def _continues_previous_word(raw: str) -> bool:
    """Ob ein Wort der Spracherkennung der Rest des Wortes davor ist.

    faster-whisper beginnt jedes neue Wort mit einem Leerzeichen, trennt aber zusätzlich an Satzzeichen.
    Aus "Fluss-Brücke" werden so " Fluss" und "-Brücke", aus "Fuß- und" werden " Fuß", "-" und " und".
    Fehlt das Leerzeichen und steht vorn ein Satzzeichen, gehört das Stück also noch zum Wort davor.
    Das Satzzeichen ist Bedingung, weil Sprachen ohne Leerzeichen jedes Wort ohne Leerzeichen liefern.
    """
    return raw[:1] in string.punctuation


def words_from_segments(segments) -> list[dict]:
    """Flache, durchnummerierte Wortliste. Zeiten in Sekunden, auf Millisekunden gerundet."""
    words: list[dict] = []
    for segment in segments:
        has_word_in_segment = False
        for word in segment.words or []:
            text = word.word.strip()
            if not text:
                continue
            start = round(float(word.start), 3)
            end = round(float(word.end), 3)
            probability = round(float(word.probability), 3)
            if has_word_in_segment and _continues_previous_word(word.word):
                previous = words[-1]
                previous["text"] += text
                previous["end"] = max(previous["end"], end)
                # Ein zusammengesetztes Wort ist so sicher erkannt wie sein unsicherster Teil.
                previous["probability"] = min(previous["probability"], probability)
                continue
            words.append({"index": len(words), "start": start, "end": end, "text": text, "probability": probability})
            has_word_in_segment = True
    return words


def build_transcript(
    *,
    segments,
    language: str,
    language_probability: float,
    duration_sec: float,
    model: str,
    compute_type: str,
    model_load_sec: float,
    transcribe_sec: float,
) -> dict:
    words = words_from_segments(segments)
    realtime_factor = round(duration_sec / transcribe_sec, 2) if transcribe_sec > 0 else 0.0
    return {
        "version": 1,
        "language": language,
        "languageProbability": round(float(language_probability), 3),
        "durationSec": round(float(duration_sec), 3),
        "model": model,
        "computeType": compute_type,
        "timing": {
            "modelLoadSec": round(model_load_sec, 2),
            "transcribeSec": round(transcribe_sec, 2),
            "realtimeFactor": realtime_factor,
        },
        "words": words,
        "sentences": build_sentences(words),
        "segments": [
            {
                "id": segment.id,
                "start": round(float(segment.start), 3),
                "end": round(float(segment.end), 3),
                "text": segment.text.strip(),
            }
            for segment in segments
        ],
    }
