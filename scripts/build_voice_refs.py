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
One clip per speaker AND emotion, scored to prefer a duration the model
actually asks for, then a code-switched line, then the longest text,
because the reference is what teaches the clone both halves of this
cast's register. Clips are copied whole: trimming would break the
transcript/audio match the model depends on.

Why per emotion: these models take no emotion parameter. Intonation is
copied wholesale from the reference clip, so one reference per speaker
makes all nine of the content's emotions come out sounding the same.
Rangaswamy's first reference was a "warm" clip, which is exactly why his
stern and pushy lines came out warm. Matching the reference's emotion to
the line's is the only intonation control this architecture offers.

Output: build/voice-refs/<speaker_id>-<emotion>.wav plus manifest.json,
which is the only thing the GPU box needs besides the chapter content.
The manifest also keeps a per-speaker list, so a caller with no emotion
to offer, or a line whose emotion has no clip of its own, still finds a
voice.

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

# IndicF5's own card asks for 3-10s: below it the clone has too little to
# go on, above it quality drops and inference slows. Two speakers have no
# clip in that range at all (narrator has 3 lines, ravi_auto 4), so rather
# than leave them with no voice we fall back to a wider window and let the
# scoring prefer anything inside the good one. Measured: 17 of 19 land in
# PREFER, the other two in FALLBACK.
PREFER_S = (3.0, 10.0)
FALLBACK_S = (2.5, 12.0)

KANNADA = re.compile(r"[\u0C80-\u0CFF]")
LATIN = re.compile(r"[A-Za-z]")

# Same reason as synth_codeswitch.py: this prints Kannada, and a Windows
# console defaults to cp1252.
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass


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

    # Keyed by (speakerId, emotion). The reference's emotion is the only
    # lever on the clone's intonation, so it belongs to the identity of a
    # reference, not to its metadata.
    best: dict[tuple[str, str], dict] = {}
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
            if dur is None or not (FALLBACK_S[0] <= dur <= FALLBACK_S[1]):
                continue
            ideal = PREFER_S[0] <= dur <= PREFER_S[1]
            mixed = bool(KANNADA.search(native) and LATIN.search(native))
            score = (ideal, mixed, len(native))
            sid = beat["speakerId"]
            emotion = beat.get("emotion") or "neutral"
            key = (sid, emotion)
            if key not in best or score > best[key]["score"]:
                best[key] = {
                    "score": score,
                    "speakerId": sid,
                    "emotion": emotion,
                    "name": profiles.get(sid, {}).get("name", sid),
                    "ref_audio": f"{sid}-{emotion}.wav",
                    # The clone is conditioned on this text matching the
                    # clip word for word, so it is copied from the beat,
                    # never re-typed.
                    "ref_text": native,
                    "ref_translit": beat.get("translit"),
                    "seconds": round(dur, 2),
                    "ideal_length": ideal,
                    "code_switched": mixed,
                    "source": audio,
                    "chapter": os.path.basename(f),
                }
                best[key]["_src"] = src

    missing = sorted(set(profiles) - {k[0] for k in best})
    os.makedirs(OUT, exist_ok=True)
    entries = []
    for key in sorted(best):
        row = dict(best[key])
        src = row.pop("_src")
        row.pop("score")
        shutil.copyfile(src, os.path.join(OUT, row["ref_audio"]))
        entries.append(row)

    # The per-speaker fallback: each speaker's strongest reference by the
    # same score, for a caller with no emotion to offer or a line whose
    # emotion has no clip of its own.
    strongest: dict[str, dict] = {}
    for (sid, _), row in best.items():
        if sid not in strongest or row["score"] > strongest[sid]["score"]:
            strongest[sid] = row
    speakers = [
        {k: v for k, v in strongest[sid].items() if k not in ("score", "_src")}
        for sid in sorted(strongest)
    ]

    manifest = {
        "note": (
            "Reference clips for zero-shot voice cloning. ref_text matches "
            "its clip word for word; keep them together. These models take "
            "no emotion parameter: intonation is copied from the reference, "
            "so voice each line with the by_emotion entry whose speakerId "
            "and emotion both match it, and fall back to speakers only when "
            "there is no such entry."
        ),
        "preferred_window_seconds": list(PREFER_S),
        "fallback_window_seconds": list(FALLBACK_S),
        "by_emotion": entries,
        "speakers": speakers,
    }
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
        fh.write("\n")

    mixed = sum(1 for e in entries if e["code_switched"])
    ideal = sum(1 for e in entries if e["ideal_length"])
    print(f"wrote {len(entries)} references to {os.path.relpath(OUT, ROOT)}")
    print(f"  across {len(speakers)} speakers")
    print(f"  code-switched references: {mixed}/{len(entries)}")
    print(f"  inside {PREFER_S[0]}-{PREFER_S[1]}s: {ideal}/{len(entries)}")
    for e in entries:
        if not e["ideal_length"]:
            print(f"    outside it: {e['speakerId']}-{e['emotion']} "
                  f"at {e['seconds']}s")

    # The number that matters: how many spoken lines get a reference in
    # their own emotion, and how many have to borrow another one's.
    want: dict[tuple[str, str], int] = {}
    for f in sorted(glob.glob(CHAPTERS)):
        for beat in json.load(open(f, encoding="utf-8"))["beats"]:
            if beat.get("kind") != "npc" or not beat.get("native"):
                continue
            k = (beat["speakerId"], beat.get("emotion") or "neutral")
            want[k] = want.get(k, 0) + 1
    matched = sum(n for k, n in want.items() if k in best)
    total = sum(want.values())
    print(f"  lines with a reference in their own emotion: {matched}/{total}")
    for k, n in sorted(want.items(), key=lambda kv: -kv[1]):
        if k not in best:
            print(f"    borrows another emotion: {k[0]}-{k[1]} ({n} lines)")
    if missing:
        print(f"  NO reference in window: {', '.join(missing)}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
