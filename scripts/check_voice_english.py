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

# It prints Indic-script transcripts, and a Windows console defaults to
# cp1252, where the first one ends the run with UnicodeEncodeError after
# the recognition work is already spent.
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass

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


# Indic blocks all follow the same ISCII-derived layout, one block per
# script at a fixed offset, so a code point can be shifted from one script
# to another and keep its sound. Recognition picks the script it thinks it
# heard, and for these clips it variously chose Kannada and Telugu for the
# same Kannada sentence. Comparing those as text would report a total
# mismatch between two clips that sound alike, so normalize to one block
# first and compare sounds rather than spellings.
BLOCKS = {
    "deva": 0x0900, "beng": 0x0980, "guru": 0x0A00, "gujr": 0x0A80,
    "orya": 0x0B00, "taml": 0x0B80, "telu": 0x0C00, "knda": 0x0C80,
    "mlym": 0x0D00,
}
CANON = 0x0C80  # normalize everything to the Kannada block


def to_common_script(s: str) -> str:
    out = []
    for ch in s:
        cp = ord(ch)
        for base in BLOCKS.values():
            if base <= cp < base + 0x80:
                out.append(chr(CANON + (cp - base)))
                break
        else:
            out.append(ch)
    return "".join(out)


def similarity(a: str, b: str) -> float:
    """How alike two transcripts sound, once script is normalized away."""
    return difflib.SequenceMatcher(
        None, to_common_script(a), to_common_script(b)
    ).ratio()


def diverging_tokens(control: str, candidate: str) -> list[str]:
    """Control-side words the candidate failed to reproduce."""
    c_tokens = to_common_script(control).split()
    k_tokens = to_common_script(candidate).split()
    lost = []
    for t in c_tokens:
        if not difflib.get_close_matches(t, k_tokens, n=1, cutoff=0.6):
            lost.append(t)
    return lost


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
    ap.add_argument("--model-dir", default="build/models/whisper",
                    help="where to keep the recognition model")
    a = ap.parse_args()

    words = [w.strip() for w in a.words.split(",") if w.strip()]
    clips = [Path(c) for c in a.clips]
    for c in clips:
        if not c.exists():
            sys.exit(f"no such file: {c}")

    from faster_whisper import WhisperModel
    from huggingface_hub import snapshot_download

    # Letting faster-whisper fetch by name puts the model in the shared HF
    # cache, which stores files as symlinks into a blob store. Creating a
    # symlink on Windows needs Developer Mode or admin, so that download
    # dies with WinError 1314. Fetching into a plain directory copies the
    # files instead and needs no privilege.
    repo = f"Systran/faster-whisper-{a.model}"
    model_dir = Path(a.model_dir) / a.model
    if not (model_dir / "model.bin").exists():
        print(f"fetching {repo} -> {model_dir} ...", flush=True)
        snapshot_download(repo, local_dir=str(model_dir))

    print(f"loading faster-whisper {a.model} ...", flush=True)
    # int8 on CPU keeps this off the GPU entirely, so it cannot disturb a
    # TTS run using the card, and large-v3 is the smallest model that
    # reads Kannada reliably.
    model = WhisperModel(str(model_dir), device="cpu", compute_type="int8")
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
        if hits:
            print(f"  latin english     : {len(hits)}/{len(words)}  "
                  f"[{', '.join(hits)}]")
        print()

    # Recognition writes these clips in Indic script, so a Latin word
    # count scores even a known-good clip zero. What actually separates
    # the models is whether a clip sounds like the control, so the first
    # clip given is treated as the reference and the rest are scored
    # against it.
    if len(rows) > 1:
        control = rows[0]
        print(f"control: {control[0]}")
        print("scored against it, closest first:\n")
        scored = [
            (similarity(control[3], r[3]), r) for r in rows[1:]
        ]
        for score, r in sorted(scored, key=lambda s: -s[0]):
            lost = diverging_tokens(control[3], r[3])
            print(f"  {score*100:5.1f}%  {r[0]}")
            if lost:
                print(f"           lost or mangled: {' '.join(lost)}")
        print("\nA clip that reproduces the control's words scores high. "
              "Words listed as lost are\nthe ones a listener will notice, "
              "and in a code-mixed line they are usually the English.")


if __name__ == "__main__":
    main()
