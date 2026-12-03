"""Generate expressive audio for a Phodi chapter.

Unlike `generate_audio.py` (which voices lessons in one neutral voice),
this script reads `voices.json` for the language and synthesizes each
NPC line with the speaker's *base profile* plus an *emotion modifier*
stacked on top:

    final_pace      = base.pace      + emotion.paceDelta
    final_pitch     = base.pitch     + emotion.pitchDelta
    final_loudness  = base.loudness  + emotion.loudnessDelta

So Ravi the pushy auto driver pricing his rip-off is the same speaker
voice as Ravi accepting your meter request — but rendered with different
Sarvam intonation parameters.

Usage:
    python scripts/generate_chapter_audio.py \\
        --lang kn --chapter-id kn-day-01-airport

Reads:   content/{lang}/voices.json
         content/{lang}/chapters/{chapter-id stripped to file}.json
Writes:  public/audio/{lang}/chapters/{chapter-id}/{slug}.wav
Patches: the chapter JSON in-place with audio paths.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import sys
import time
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except (AttributeError, OSError):
    pass

try:
    from dotenv import load_dotenv  # type: ignore
except ImportError:
    load_dotenv = None

try:
    import requests
except ImportError:
    print("Missing dependency: pip install -r scripts/requirements.txt", file=sys.stderr)
    sys.exit(1)


SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
CONTENT_DIR = REPO_ROOT / "content"
PUBLIC_AUDIO_DIR = REPO_ROOT / "public" / "audio"


LANG_LOCALE = {
    "kn": "kn-IN",
    "ta": "ta-IN",
    "ml": "ml-IN",
    "te": "te-IN",
    "hi": "hi-IN",
    "mr": "mr-IN",
    "bn": "bn-IN",
}


# Sarvam retires TTS models, and the only warning is a 400 on the next
# run. Keeping the current model in one named place here means a future
# bump is one edit, and `explain_tts_failure` turns the refusal into
# something that says what to do about it.
TTS_MODEL = "bulbul:v3"

NEWLINE = chr(10)

# Prosody limits are per model, and v3's are tighter than v2's: pitch
# went from +/-0.75 to +/-0.5 and loudness from 0.3..3.0 to 0.1..2.5.
# Clamping to the wrong set does not warn, it just 400s on whichever
# line first exceeds it, so the ranges live here beside the model.
#
# The v3 pace bound was carried over from v2 and was wrong: Sarvam
# documents 0.5..2.0 for both models, not 0.3..3.0. Nothing had failed
# yet only because the slowest character in the cast lands at 0.60 after
# its emotion delta. One more slow speaker and the run would have 400d
# on a line with no explanation.
PROSODY_LIMITS = {
    "bulbul:v2": {
        "pace": (0.5, 2.0),
        "pitch": (-0.75, 0.75),
        "loudness": (0.3, 3.0),
        "temperature": (0.01, 1.0),
    },
    "bulbul:v3": {
        "pace": (0.5, 2.0),
        "pitch": (-0.5, 0.5),
        "loudness": (0.1, 2.5),
        "temperature": (0.01, 1.0),
    },
}

# Temperature is v3's only expressiveness control: there is no emotion
# field and no SSML, so this is the single dial between "reads the words"
# and "performs the line". The type declared it and nobody ever sent it,
# which is most of why the cast sounds deadpan. Sarvam's default is 0.6;
# above about 0.85 the docs warn about artifacts, and our own transcribe
# -back check already caught v3 saying the wrong word at 0.6, so the
# ceiling here is deliberate rather than cautious.
TEMPERATURE_BASE = 0.68
TEMPERATURE_CEILING = 0.85

# v3 renders measurably quieter than v2 did: across the 152 clips that
# exist in both casts, v3 averages 2.9 dB down with a 4.2 dB lower peak.
# Some of v2's extra loudness was clipping (39% of its clips hit 0 dBFS)
# so this does not chase the whole gap, only the headroom v3 leaves on
# the table.
LOUDNESS_TRIM = 0.25

# The same comparison found v3 running 21.8% slower, and the divergence
# is concentrated below pace 1.0 - the slow, heavy characters, which is
# exactly where characterisation lives. amma went from 6.1s to 11.2s on
# the same line. The per-character pace values in voices.json were tuned
# by ear against the v2 actors and then carried onto a completely
# different v3 cast untouched, so the slow end is corrected here rather
# than by rewriting 19 numbers that were right for the voices they were
# written for.
SLOW_PACE_TRIM = 1.15


def explain_tts_failure(response) -> str:
    """Turn a Sarvam 400 into a sentence worth reading."""
    try:
        message = response.json()["error"]["message"]
    except Exception:
        message = response.text[:300]
    if "deprecated" in message.lower():
        return (
            f"Sarvam has retired {TTS_MODEL}. Set TTS_MODEL to the model it "
            f"names and re-cast content/kn/voices.json: speakers do not "
            f"carry across models. Sarvam said: {message}"
        )
    if "not compatible" in message.lower() or "not recognized" in message.lower():
        return (
            f"A speaker in voices.json is not available on {TTS_MODEL}. "
            f"Sarvam said: {message}"
        )
    return message


def clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def synthesize_sarvam(
    text: str,
    profile: dict,
    emotion: dict,
    locale: str,
    api_key: str,
) -> bytes:
    """Synthesize one line through Sarvam Bulbul-v3 with intonation."""
    model = profile.get("model", TTS_MODEL)
    limits = PROSODY_LIMITS.get(model, PROSODY_LIMITS[TTS_MODEL])
    base_pace = profile.get("pace", 1.0)
    if base_pace < 1.0:
        base_pace *= SLOW_PACE_TRIM
    pace = clamp(base_pace + emotion.get("paceDelta", 0), *limits["pace"])
    pitch = clamp(
        profile.get("pitch", 0.0) + emotion.get("pitchDelta", 0), *limits["pitch"]
    )
    loudness = clamp(
        profile.get("loudness", 1.0) + LOUDNESS_TRIM + emotion.get("loudnessDelta", 0),
        *limits["loudness"],
    )
    temperature = clamp(
        profile.get("temperature", TEMPERATURE_BASE)
        + emotion.get("temperatureDelta", 0),
        limits["temperature"][0],
        min(limits["temperature"][1], TEMPERATURE_CEILING),
    )

    payload = {
        "text": text,
        "target_language_code": locale,
        "speaker": profile["speaker"],
        "model": model,
        "speech_sample_rate": "44100",
        "output_audio_codec": "wav",
        "enable_preprocessing": True,
        "pace": pace,
        "pitch": pitch,
        "loudness": loudness,
        "temperature": temperature,
    }
    headers = {
        "api-subscription-key": api_key,
        "Content-Type": "application/json",
    }
    for attempt in range(3):
        r = requests.post(
            "https://api.sarvam.ai/text-to-speech",
            headers=headers,
            json=payload,
            timeout=60,
        )
        if r.status_code == 200:
            data = r.json()
            audios = data.get("audios") or []
            if not audios:
                raise RuntimeError(f"Sarvam returned no audio: {data}")
            return base64.b64decode(audios[0])
        if r.status_code in (429, 500, 502, 503, 504):
            time.sleep(2**attempt)
            continue
        raise RuntimeError(f"Sarvam TTS {r.status_code}: {explain_tts_failure(r)}")
    raise RuntimeError("Sarvam TTS failed after retries")


def hash_slug(speaker_id: str, emotion: str, text: str) -> str:
    """Deterministic filename per (speaker, emotion, text)."""
    h = hashlib.sha1(f"{speaker_id}|{emotion}|{text}".encode("utf-8")).hexdigest()[:10]
    return f"{speaker_id}-{emotion}-{h}"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lang", required=True)
    parser.add_argument("--chapter-id", required=True)
    parser.add_argument(
        "--force",
        action="store_true",
        help="Regenerate even if audio file already exists",
    )
    args = parser.parse_args()

    if load_dotenv:
        load_dotenv(SCRIPT_DIR / ".env")
    api_key = os.environ.get("SARVAM_API_KEY")
    if not api_key:
        print("SARVAM_API_KEY must be set (see scripts/.env.example)", file=sys.stderr)
        sys.exit(1)

    locale = LANG_LOCALE.get(args.lang)
    if not locale:
        print(f"No locale mapped for {args.lang}", file=sys.stderr)
        sys.exit(1)

    voices_path = CONTENT_DIR / args.lang / "voices.json"
    voices_doc = json.loads(voices_path.read_text(encoding="utf-8"))
    profiles_by_id = {p["id"]: p for p in voices_doc["profiles"]}
    emotion_mods = voices_doc.get("emotionModifiers", {})

    # Chapter file is named after the chapter id with the lang prefix stripped
    # (kn-day-01-airport.json lives at chapters/01-airport.json, for example).
    chapters_dir = CONTENT_DIR / args.lang / "chapters"
    chapter_path = None
    for f in chapters_dir.glob("*.json"):
        try:
            doc = json.loads(f.read_text(encoding="utf-8"))
            if doc.get("id") == args.chapter_id:
                chapter_path = f
                chapter = doc
                break
        except json.JSONDecodeError:
            continue
    if not chapter_path:
        print(f"Chapter {args.chapter_id} not found in {chapters_dir}", file=sys.stderr)
        sys.exit(1)

    out_dir = PUBLIC_AUDIO_DIR / args.lang / "chapters" / args.chapter_id
    out_dir.mkdir(parents=True, exist_ok=True)

    npc_beats = [b for b in chapter["beats"] if b.get("kind") == "npc"]
    print(f"Chapter: {chapter['title']} ({len(npc_beats)} NPC lines)")
    print(f"Voices: {', '.join(p['id'] for p in voices_doc['profiles'])}")
    print()

    for beat in chapter["beats"]:
        if beat.get("kind") != "npc":
            continue
        speaker_id = beat["speakerId"]
        profile = profiles_by_id.get(speaker_id)
        if not profile:
            print(f"  WARN: no profile for {speaker_id}, skipping line", file=sys.stderr)
            continue
        emotion = beat.get("emotion", "neutral")
        modifier = emotion_mods.get(emotion, {})
        slug = hash_slug(speaker_id, emotion, beat["native"])
        wav_path = out_dir / f"{slug}.wav"
        public_url = f"/audio/{args.lang}/chapters/{args.chapter_id}/{slug}.wav"

        if wav_path.exists() and not args.force:
            print(f"  skip {slug} ({profile['name']}, {emotion})")
        else:
            print(
                f"  synth {slug} ({profile['name']}, {emotion}) "
                f"pace={profile.get('pace', 1.0) + modifier.get('paceDelta', 0):.2f} "
                f"pitch={profile.get('pitch', 0) + modifier.get('pitchDelta', 0):.2f} "
                f"loud={profile.get('loudness', 1.0) + modifier.get('loudnessDelta', 0):.2f}"
            )
            print(f"      <- {beat['native']}")
            audio_bytes = synthesize_sarvam(
                beat["native"], profile, modifier, locale, api_key
            )
            wav_path.write_bytes(audio_bytes)

        beat["audio"] = public_url

    # Trailing newline: without it every regenerated chapter shows up in
    # a diff as "\ No newline at end of file" on top of its real change.
    chapter_path.write_text(
        json.dumps(chapter, ensure_ascii=False, indent=2) + NEWLINE, encoding="utf-8"
    )
    print(f"\nDone. Audio in {out_dir}.")
    print(f"Updated {chapter_path}.")


if __name__ == "__main__":
    main()
