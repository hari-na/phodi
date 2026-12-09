"""
Measure whether a voiced clip actually says its English words.

Why this exists
---------------
99 of our 140 NPC lines mix Kannada script with Latin English, and the
local TTS models garble the English while sounding fine on pure Kannada.
Judging that by ear does not scale and cannot be automated, so this runs
the generated audio back through speech recognition and asks a flat
question: do the English words come out?

It is a proxy, not a verdict. Recognition can miss a word that a person
hears clearly, and can hallucinate one that is not there. So it reports
the transcript alongside the hit count rather than just a score, and it
is most useful comparatively: run it over the same line from several
models and the one whose English survives is visible in the numbers.

Usage:
    python scripts/check_voice_english.py build/samples/*/4-rangaswamy.wav
    python scripts/check_voice_english.py --words owner,busy,fix clip.wav
"""
from __future__ import annotations

import argparse
import difflib
import re
import sys
from pathlib import Path

# The English words in the Rangaswamy line, which is our standard probe
# because it is the line Hari flagged and it mixes six of them in.
DEFAULT_WORDS = ["owner", "busy", "small", "problems", "fix", "yes"]
LATIN_WORD = re.compile(r"[A-Za-z][A-Za-z'-]*")


def found(word: str, transcript: str, fuzzy: float) -> tuple[bool, str]:
    """Is `word` in the transcript, exactly or close enough to count?"""
    words = [w.lower() for w in LATIN_WORD.findall(transcript)]
    if word.lower() in words:
        return True, "exact"
    near = difflib.get_close_matches(word.lower(), words, n=1, cutoff=fuzzy)
    if near:
        return True, f"~{near[0]}"
    return False, ""


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("clips", nargs="+", help="wav files to check")
    ap.add_argument("--words", default=",".join(DEFAULT_WORDS),
                    help="comma-separated English words expected in the line")
    ap.add_argument("--model", default="large-v3",
                    help="faster-whisper model size")
    ap.add_argument("--language", default=None,
                    help="force a language code; default is auto-detect, "
                         "which is what lets English words come back as Latin")
    ap.add_argument("--fuzzy", type=float, default=0.75,
                    help="similarity cutoff for a near miss, 0 disables")
    a = ap.parse_args()

    words = [w.strip() for w in a.words.split(",") if w.strip()]
    clips = [Path(c) for c in a.clips]
    for c in clips:
        if not c.exists():
            sys.exit(f"no such file: {c}")

    from faster_whisper import WhisperModel

    print(f"loading faster-whisper {a.model} ...", flush=True)
    # int8 on CPU keeps this off the GPU entirely, so it cannot disturb a
    # TTS run using the card, and large-v3 is the smallest model that
    # reads Kannada reliably.
    model = WhisperModel(a.model, device="cpu", compute_type="int8")
    print(f"expecting: {', '.join(words)}\n")

    rows = []
    for clip in clips:
        segments, info = model.transcribe(
            str(clip), language=a.language, task="transcribe",
            beam_size=5, vad_filter=False,
        )
        text = " ".join(s.text for s in segments).strip()
        hits = []
        for w in words:
            ok, how = found(w, text, a.fuzzy)
            if ok:
                hits.append(f"{w}{'' if how == 'exact' else f' ({how})'}")
        rows.append((clip, info.language, info.language_probability, text, hits))

        print(f"{clip}")
        print(f"  detected language : {info.language} "
              f"({info.language_probability:.2f})")
        print(f"  transcript        : {text}")
        print(f"  english recovered : {len(hits)}/{len(words)}"
              + (f"  [{', '.join(hits)}]" if hits else ""))
        print()

    if len(rows) > 1:
        print("summary, best English recovery first:")
        for clip, lang, _, _, hits in sorted(
                rows, key=lambda r: -len(r[4])):
            print(f"  {len(hits)}/{len(words)}  {lang:3}  {clip}")


if __name__ == "__main__":
    main()
