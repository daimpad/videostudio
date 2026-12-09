from types import SimpleNamespace

from studio_py.srt import build_cues
from studio_py.transcript import build_transcript, words_from_segments


def segment(seg_id, start, end, text, words):
    return SimpleNamespace(
        id=seg_id,
        start=start,
        end=end,
        text=text,
        words=[SimpleNamespace(start=s, end=e, word=w, probability=p) for (w, s, e, p) in words],
    )


SEGMENTS = [
    segment(1, 0.0, 1.0, " Hallo zusammen.", [(" Hallo", 0.1234, 0.4, 0.98765), (" zusammen.", 0.45, 0.95, 0.9)]),
    segment(2, 1.2, 2.0, " Wie geht's?", [(" Wie", 1.2, 1.4, 0.8), (" ", 1.4, 1.4, 0.1), (" geht's?", 1.45, 1.9, 0.7)]),
]


def test_woerter_werden_durchnummeriert_und_von_leerzeichen_befreit():
    words = words_from_segments(SEGMENTS)
    assert [w["text"] for w in words] == ["Hallo", "zusammen.", "Wie", "geht's?"]
    assert [w["index"] for w in words] == [0, 1, 2, 3]


def test_zeiten_werden_auf_millisekunden_gerundet():
    first = words_from_segments(SEGMENTS)[0]
    assert first["start"] == 0.123
    assert first["probability"] == 0.988


def test_segmente_ohne_wortliste_werden_uebersprungen():
    without_words = SimpleNamespace(id=3, start=2.0, end=3.0, text=" Stille", words=None)
    assert len(words_from_segments(SEGMENTS + [without_words])) == 4


# So liefert faster-whisper zusammengesetzte Wörter (am echten Ton nachgesehen): Der Text des Segments stimmt,
# in der Wortliste beginnt der Teil hinter dem Bindestrich aber als eigenes Wort ohne führendes Leerzeichen.
COMPOUND = segment(
    1, 0.0, 2.0, " auf der Fluss-Brücke.",
    [(" auf", 0.0, 0.2, 0.9), (" der", 0.25, 0.4, 0.9), (" Fluss", 0.45, 0.8, 0.95), ("-Brücke.", 0.8, 1.3004, 0.7)],
)
SUSPENDED_HYPHEN = segment(
    2, 2.0, 5.0, " eine Fuß- und Radwegbrücke",
    [(" eine", 2.0, 2.2, 0.9), (" Fuß", 2.3, 2.6, 0.8), ("-", 2.6, 2.7, 0.6), (" und", 2.8, 3.0, 0.9), (" Radwegbrücke", 3.1, 4.0, 0.9)],
)


def test_zusammengesetzte_woerter_mit_bindestrich_bleiben_ein_wort():
    words = words_from_segments([COMPOUND])
    assert [w["text"] for w in words] == ["auf", "der", "Fluss-Brücke."]
    assert [w["index"] for w in words] == [0, 1, 2]


def test_ein_zusammengefuegtes_wort_reicht_vom_ersten_bis_zum_letzten_teil():
    compound = words_from_segments([COMPOUND])[-1]
    assert (compound["start"], compound["end"]) == (0.45, 1.3)
    # So sicher wie der unsicherste Teil.
    assert compound["probability"] == 0.7


def test_ein_ergaenzungsstrich_haengt_am_wort_davor():
    words = words_from_segments([SUSPENDED_HYPHEN])
    assert [w["text"] for w in words] == ["eine", "Fuß-", "und", "Radwegbrücke"]
    assert (words[1]["start"], words[1]["end"]) == (2.3, 2.7)


def test_saetze_und_untertitel_zeigen_das_zusammengesetzte_wort_ohne_luecke():
    transcript = build_transcript(
        segments=[COMPOUND, SUSPENDED_HYPHEN], language="de", language_probability=0.99, duration_sec=5.0,
        model="base", compute_type="int8", model_load_sec=1.0, transcribe_sec=1.0,
    )
    assert [s["text"] for s in transcript["sentences"]] == ["auf der Fluss-Brücke.", "eine Fuß- und Radwegbrücke"]
    cues = build_cues(transcript["words"], transcript["sentences"])
    assert [cue["lines"] for cue in cues] == [["auf der Fluss-Brücke."], ["eine Fuß- und Radwegbrücke"]]


def test_das_erste_wort_eines_segments_wird_nie_angehaengt():
    # Ohne Wort davor im selben Segment gibt es nichts, wozu der Teil gehören könnte.
    second = segment(2, 1.0, 2.0, "-Brücke hier", [("-Brücke", 1.0, 1.4, 0.8), (" hier", 1.5, 1.9, 0.9)])
    first = segment(1, 0.0, 0.9, " Hallo", [(" Hallo", 0.0, 0.5, 0.9)])
    assert [w["text"] for w in words_from_segments([first, second])] == ["Hallo", "-Brücke", "hier"]


def test_woerter_ohne_leerzeichen_bleiben_getrennt_wenn_kein_satzzeichen_vorn_steht():
    # Sprachen ohne Leerzeichen liefern jedes Wort ohne führendes Leerzeichen. Die dürfen nicht verkleben.
    seg = segment(1, 0.0, 1.0, "你好世界", [("你好", 0.0, 0.4, 0.9), ("世界", 0.4, 0.9, 0.9)])
    assert [w["text"] for w in words_from_segments([seg])] == ["你好", "世界"]


def test_transkript_enthaelt_woerter_saetze_und_laufzeiten():
    transcript = build_transcript(
        segments=SEGMENTS,
        language="de",
        language_probability=0.991234,
        duration_sec=2.0,
        model="base",
        compute_type="int8",
        model_load_sec=1.26,
        transcribe_sec=0.5,
    )
    assert transcript["version"] == 1
    assert transcript["language"] == "de"
    assert transcript["languageProbability"] == 0.991
    assert transcript["durationSec"] == 2.0
    assert len(transcript["words"]) == 4
    assert [s["text"] for s in transcript["sentences"]] == ["Hallo zusammen.", "Wie geht's?"]
    assert transcript["segments"] == [
        {"id": 1, "start": 0.0, "end": 1.0, "text": "Hallo zusammen."},
        {"id": 2, "start": 1.2, "end": 2.0, "text": "Wie geht's?"},
    ]
    assert transcript["timing"] == {"modelLoadSec": 1.26, "transcribeSec": 0.5, "realtimeFactor": 4.0}


def test_realtime_faktor_ist_null_wenn_keine_zeit_gemessen_wurde():
    transcript = build_transcript(
        segments=[], language="de", language_probability=0.0, duration_sec=0.0,
        model="base", compute_type="int8", model_load_sec=0.0, transcribe_sec=0.0,
    )
    assert transcript["timing"]["realtimeFactor"] == 0.0
    assert transcript["words"] == []
