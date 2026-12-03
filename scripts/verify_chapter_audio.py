#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Transcribe generated clips back and check they say what was written.

Bulbul samples rather than reading deterministically, so a clip can be
perfectly fluent and still contain the wrong word. That has happened on
this project more than once: a Day 27 apology turns on Anika saying
"ninu, sorry, nivu" and v3 produced "nivu" both times, which is fluent,
confident, and destroys both the joke and the lesson. Nobody listening
for pronunciation would catch it, because nothing is wrong with the
pronunciation.

So every clip goes back through speech-to-text and is scored against the
line it was supposed to be. This is not a pronunciation check, it is a
"did it say the words" check, and it only has to be good enough to catch
a substituted or dropped word.

Raising `temperature` raises sampling variance, so run this after any
regeneration that changes it.

Usage:
    python scripts/verify_chapter_audio.py --lang kn
    python scripts/verify_chapter_audio.py --lang kn --chapter-id kn-day-27-apology
"""
import argparse
import io
import json
import os
import re
import sys
import time
import wave
from pathlib import Path

import requests

try:
    from dotenv import load_dotenv
except ImportError:
    load_dotenv = None

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
CONTENT_DIR = ROOT / "content"
PUBLIC_AUDIO_DIR = ROOT / "public" / "audio"

class OutOfCredits(RuntimeError):
    """The Sarvam account has no credits left.

    Worth its own type because it is not a bug in anything: the run
    should stop cleanly and say so, not bury a 402 under a traceback
    halfway down a list of results.
    """


STT_URL = "https://api.sarvam.ai/speech-to-text"
STT_MODEL = "saaras:v4"
LANG_LOCALE = {"kn": "kn-IN"}

# Sarvam rejects anything past 30 seconds with a 502, so long clips are
# sent in halves and the transcripts joined.
MAX_SECONDS = 28.0

# Below this a clip is reported. Transliteration differences and the
# recognizer's own spelling choices cost a few points on their own, so
# this is set to catch substituted words rather than to grade accents.
FLOOR = 0.62


def normalize(s: str) -> str:
    """Drop everything that cannot change which words were said."""
    s = s.lower()
    s = re.sub(r"[​-‍﻿]", "", s)
    return re.sub(r"[^\wಀ-೿]", "", s, flags=re.UNICODE)


def edit_ratio(a: str, b: str) -> float:
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        row = [i]
        for j, cb in enumerate(b, 1):
            row.append(min(prev[j] + 1, row[j - 1] + 1,
                           prev[j - 1] + (0 if ca == cb else 1)))
        prev = row
    return max(0.0, 1 - prev[len(b)] / max(len(a), len(b)))


LATIN = re.compile(r"[A-Za-z]")


def similarity(heard: str, want: str) -> float:
    """Did the clip say the words, allowing for how they were spelled?

    Our lines code-switch constantly: "ಓ, engineering! Bangalore ನಲ್ಲಿ
    ಎಲ್ಲರೂ engineer." is one sentence with two English words in it, and
    the recognizer will write those in Kannada script. Straight edit
    distance reads that as a huge substitution and scores a perfect clip
    at 0.05, which is what the first run of this script did - every
    single clip it flagged belonged to one of the five heaviest
    code-switchers in the cast, and none of them were actually wrong.

    So: compare token by token, and when the transcript came back in
    pure Kannada, stop asking it for the Latin spelling of a loan word.
    Same rule src/lib/speech.ts uses on the player's own speech, for the
    same reason.
    """
    heard_flat = normalize(heard)
    heard_tokens = [normalize(t) for t in heard.split() if normalize(t)]
    want_tokens = [normalize(t) for t in want.split() if normalize(t)]
    if not heard_flat or not want_tokens:
        return 0.0

    if not LATIN.search(heard_flat):
        without_latin = [t for t in want_tokens if not LATIN.search(t)]
        if without_latin:
            want_tokens = without_latin

    # Weight by token length: getting ಹೋಗಬೇಕು right matters more than
    # getting the particle ಗೆ right.
    weighted = weight = 0.0
    for t in want_tokens:
        best = 1.0 if t in heard_flat else max(
            [edit_ratio(t, h) for h in heard_tokens] or [0.0])
        weighted += len(t) * best
        weight += len(t)
    return weighted / weight if weight else 0.0


def wav_seconds(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / float(w.getframerate())


def split_wav(path: Path, parts: int):
    """Yield in-memory wav chunks, so long clips clear the 30s cap."""
    with wave.open(str(path), "rb") as w:
        params = w.getparams()
        frames = w.getnframes()
        per = frames // parts
        for i in range(parts):
            w.setpos(i * per)
            n = per if i < parts - 1 else frames - i * per
            buf = io.BytesIO()
            with wave.open(buf, "wb") as out:
                out.setparams(params)
                out.writeframes(w.readframes(n))
            buf.seek(0)
            yield buf


def transcribe(fh, locale: str, api_key: str) -> str:
    for attempt in range(3):
        fh.seek(0)
        r = requests.post(
            STT_URL,
            headers={"api-subscription-key": api_key},
            files={"file": ("clip.wav", fh, "audio/wav")},
            data={"model": STT_MODEL, "language_code": locale},
            timeout=90,
        )
        if r.status_code == 200:
            return (r.json().get("transcript") or "").strip()
        if r.status_code in (429, 500, 502, 503, 504):
            time.sleep(2 ** attempt)
            continue
        if r.status_code == 402:
            raise OutOfCredits(r.text[:200])
        raise RuntimeError("STT %s: %s" % (r.status_code, r.text[:200]))
    raise RuntimeError("STT failed after retries")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--lang", required=True)
    ap.add_argument("--chapter-id", help="One chapter; default is all of them")
    ap.add_argument("--floor", type=float, default=FLOOR)
    args = ap.parse_args()

    if load_dotenv:
        load_dotenv(SCRIPT_DIR / ".env")
        load_dotenv(ROOT / ".env.local")
    api_key = os.environ.get("SARVAM_API_KEY")
    if not api_key:
        print("SARVAM_API_KEY must be set", file=sys.stderr)
        sys.exit(1)

    locale = LANG_LOCALE.get(args.lang)
    if not locale:
        print("No locale for %s" % args.lang, file=sys.stderr)
        sys.exit(1)

    chapters_dir = CONTENT_DIR / args.lang / "chapters"
    docs = []
    for f in sorted(chapters_dir.glob("*.json")):
        doc = json.loads(f.read_text(encoding="utf-8"))
        if args.chapter_id and doc.get("id") != args.chapter_id:
            continue
        docs.append(doc)

    checked = missing = 0
    stopped = False
    flagged = []
    for doc in docs:
        if stopped:
            break
        for i, beat in enumerate(doc["beats"]):
            if beat.get("kind") != "npc" or not beat.get("audio"):
                continue
            path = ROOT / "public" / beat["audio"].lstrip("/")
            if not path.exists():
                missing += 1
                flagged.append((doc["id"], i, beat.get("speakerId"), 0.0,
                                "FILE MISSING", beat["native"]))
                continue
            dur = wav_seconds(path)
            parts = max(1, int(dur // MAX_SECONDS) + 1)
            try:
                if parts == 1:
                    with open(path, "rb") as fh:
                        heard = transcribe(fh, locale, api_key)
                else:
                    heard = " ".join(transcribe(c, locale, api_key)
                                     for c in split_wav(path, parts))
            except OutOfCredits as e:
                print()
                print("STOPPED: Sarvam has no credits left. %s" % e)
                print("Checked %d clips before running out; "
                      "top up and run again to finish." % checked)
                stopped = True
                break
            score = similarity(heard, beat["native"])
            checked += 1
            mark = "ok " if score >= args.floor else "LOW"
            print("  %s %.2f %s b%d %s" % (mark, score, doc["id"], i,
                                           beat.get("speakerId")))
            if score < args.floor:
                flagged.append((doc["id"], i, beat.get("speakerId"), score,
                                heard, beat["native"]))
        if stopped:
            break

    print()
    print("checked %d clips, %d missing files, %d below %.2f"
          % (checked, missing, len(flagged) - missing, args.floor))
    for cid, i, spk, score, heard, want in flagged:
        print()
        print("  %s beat %d (%s) score %.2f" % (cid, i, spk, score))
        print("    wanted: %s" % want)
        print("    heard : %s" % heard)
    sys.exit(1 if flagged else 0)


if __name__ == "__main__":
    main()
