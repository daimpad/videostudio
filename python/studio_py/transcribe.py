"""Kommandozeilen-Werkzeug: transkribiert eine Tondatei lokal mit faster-whisper.

Aufruf (durch den Node-Dienst):
    python -m studio_py.transcribe --audio audio_16k.wav --out-json transcript.json --out-srt transcript.srt

Auf der Standardausgabe erscheint pro Zeile ein JSON-Ereignis (start, model_loaded, language,
progress, done, error). So kann die Oberfläche den Fortschritt anzeigen.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from .srt import build_cues, to_srt
from .transcript import build_transcript


def emit(event: str, **data) -> None:
    print(json.dumps({"event": event, **data}, ensure_ascii=False), flush=True)


def write_text_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(text, encoding="utf-8", newline="\n")
    os.replace(temporary, path)


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Lokale Transkription mit faster-whisper")
    parser.add_argument("--audio")
    parser.add_argument("--out-json")
    parser.add_argument("--out-srt")
    parser.add_argument("--model", default="large-v3-turbo")
    parser.add_argument("--language", default="de", help='Sprachkürzel oder "auto"')
    parser.add_argument("--compute-type", default="int8")
    parser.add_argument("--threads", type=int, default=0)
    parser.add_argument("--beam-size", type=int, default=5)
    parser.add_argument("--no-vad", action="store_true", help="Pausenerkennung abschalten")
    parser.add_argument("--initial-prompt", default="")
    parser.add_argument("--hotwords", default="")
    parser.add_argument("--download-only", action="store_true", help="Nur das Modell laden, nichts transkribieren")
    args = parser.parse_args(argv)
    if not args.download_only and not (args.audio and args.out_json and args.out_srt):
        parser.error("--audio, --out-json und --out-srt sind erforderlich")
    return args


def run(args: argparse.Namespace) -> int:
    if args.download_only:
        from faster_whisper import download_model

        emit("done", modelPath=download_model(args.model))
        return 0

    audio = Path(args.audio)
    if not audio.is_file():
        raise FileNotFoundError(f"Audiodatei nicht gefunden: {audio}")

    emit("start", model=args.model, computeType=args.compute_type)
    from faster_whisper import WhisperModel  # erst hier, damit Tests ohne Modell auskommen

    load_started = time.perf_counter()
    model = WhisperModel(args.model, device="cpu", compute_type=args.compute_type, cpu_threads=args.threads)
    model_load_sec = time.perf_counter() - load_started
    emit("model_loaded", seconds=round(model_load_sec, 2))

    transcribe_started = time.perf_counter()
    segment_stream, info = model.transcribe(
        str(audio),
        language=None if args.language == "auto" else args.language,
        beam_size=args.beam_size,
        word_timestamps=True,
        vad_filter=not args.no_vad,
        initial_prompt=args.initial_prompt or None,
        hotwords=args.hotwords or None,
    )
    emit("language", language=info.language, probability=round(float(info.language_probability), 3))

    segments = []
    for segment in segment_stream:
        segments.append(segment)
        percent = min(99, round(segment.end / info.duration * 100)) if info.duration > 0 else 0
        emit("progress", percent=percent, positionSec=round(float(segment.end), 2))
    transcribe_sec = time.perf_counter() - transcribe_started

    transcript = build_transcript(
        segments=segments,
        language=info.language,
        language_probability=info.language_probability,
        duration_sec=info.duration,
        model=args.model,
        compute_type=args.compute_type,
        model_load_sec=model_load_sec,
        transcribe_sec=transcribe_sec,
    )
    transcript["createdAt"] = datetime.now(timezone.utc).isoformat(timespec="seconds")

    cues = build_cues(transcript["words"], transcript["sentences"])
    write_text_atomic(Path(args.out_json), json.dumps(transcript, ensure_ascii=False, indent=2) + "\n")
    write_text_atomic(Path(args.out_srt), to_srt(cues))

    emit(
        "done",
        words=len(transcript["words"]),
        sentences=len(transcript["sentences"]),
        audioSec=transcript["durationSec"],
        transcribeSec=transcript["timing"]["transcribeSec"],
        realtimeFactor=transcript["timing"]["realtimeFactor"],
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    args = parse_args(argv)
    try:
        return run(args)
    except Exception as error:  # jede Ursache soll als lesbares Ereignis beim Aufrufer ankommen
        emit("error", message=f"{type(error).__name__}: {error}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
