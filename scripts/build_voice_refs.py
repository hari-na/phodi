"""
Build a zero-shot voice-cloning reference pack for the 19-speaker cast.

Why this exists
---------------
Sarvam's bulbul is one of the few TTS models trained on Indian code-mixed
speech, and 99 of the game's 140 spoken lines put Kannada script and Latin
English in the same sentence. Every free Kannada model is either
single-speaker or Kannada-script-only, which costs either the cast or the
English words.

A zero-shot cloning model (IndicF5 and its code-mixed fine-tunes) gets out
of both problems at once: it takes a short reference clip per speaker and
synthesises any text in that voice. The cast we already have IS the
reference material - 140 clips across 19 speakers, every one with its exact
transcript sitting next to it in the chapter JSON.

What it picks
-------------
One clip per speaker, 2.5-12s (the window F5-style models want), scored to
prefer a code-switched line, then the longest text, because the reference
is what teaches the clone both halves of this cast's register. Clips are
copied whole: trimming would break the transcript/audio match the model
depends on.

Output: build/voice-refs/<speaker_id>.wav plus manifest.json, which is the
only thing the GPU box needs besides the chapter content.

    python scripts/build_voice_refs.py
"""
from __future__ import annotations

import glob
import json
import os
import re
import shutil
import sys
import wave

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHAPTERS = os.path.join(ROOT, "content", "kn", "chapters", "*.json")
VOICES = os.path.join(ROOT, "content", "kn", "voices.json")
OUT = os.path.join(ROOT, "build", "voice-refs")

# The window F5-TTS and IndicF5 ask for. Below it the clone has too little
# to go on; above it, quality drops and inference slows.
MIN_S, MAX_S = 2.5, 12.0

KANNADA = re.compile(r"[\u0C80-\u0CFF]")
LATIN = re.compile(r"[A-Za-z]")


def duration(path: str) -> float | None:
    try:
        with wave.open(path) as w:
            return w.getnframes() / w.getframerate()
    except Exception:
        return None


def main() -> None:
    profiles = {
        p["id"]: p
        for p in json.load(open(VOICES, encoding="utf-8"))["profiles"]
    }

    best: dict[str, dict] = {}
    for f in sorted(glob.glob(CHAPTERS)):
        doc = json.load(open(f, encoding="utf-8"))
        for beat in doc["beats"]:
            audio, native = beat.get("audio"), beat.get("native")
            if not (audio and native):
                continue
            src = os.path.join(ROOT, "public" + audio)
            if not os.path.exists(src):
                continue
            dur = duration(src)
            if dur is None or not (MIN_S <= dur <= MAX_S):
                continue
            mixed = bool(KANNADA.search(native) and LATIN.search(native))
            score = (mixed, len(native))
            sid = beat["speakerId"]
            if sid not in best or score > best[sid]["score"]:
                best[sid] = {
                    "score": score,
                    "speakerId": sid,
                    "name": profiles.get(sid, {}).get("name", sid),
                    "ref_audio": f"{sid}.wav",
                    # The clone is conditioned on this text matching the
                    # clip word for word, so it is copied from the beat,
                    # never re-typed.
                    "ref_text": native,
                    "ref_translit": beat.get("translit"),
                    "seconds": round(dur, 2),
                    "code_switched": mixed,
                    "source": audio,
                    "chapter": os.path.basename(f),
                }
                best[sid]["_src"] = src

    missing = sorted(set(profiles) - set(best))
    os.makedirs(OUT, exist_ok=True)
    entries = []
    for sid in sorted(best):
        row = best.pop(sid)
        src = row.pop("_src")
        row.pop("score")
        shutil.copyfile(src, os.path.join(OUT, row["ref_audio"]))
        entries.append(row)

    manifest = {
        "note": (
            "Reference clips for zero-shot voice cloning. ref_text matches "
            "its clip word for word; keep them together."
        ),
        "window_seconds": [MIN_S, MAX_S],
        "speakers": entries,
    }
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
        fh.write("\n")

    mixed = sum(1 for e in entries if e["code_switched"])
    print(f"wrote {len(entries)} references to {os.path.relpath(OUT, ROOT)}")
    print(f"  code-switched references: {mixed}/{len(entries)}")
    if missing:
        print(f"  NO reference in window: {', '.join(missing)}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
