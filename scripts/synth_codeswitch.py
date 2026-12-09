"""
Voice the chapter lines with Tharshan/indicf5_hindi-english_code_switch.

Why this model rather than plain IndicF5
----------------------------------------
IndicF5 clones the nineteen character voices well but garbles the English
words inside a code-mixed line, and 99 of our 140 NPC lines mix Kannada
script with Latin English. It is not a tokenizer gap: every character of
those lines is already in IndicF5's vocab, and this fine-tune ships that
same vocab file byte for byte. The base model simply renders Latin badly,
with only 82 ASCII letter entries in a 2546-entry vocabulary.

This is IndicF5 with an adapter trained on Hindi-English speech for the
single purpose of pronouncing embedded English correctly. It is Apache
2.0 and ungated, unlike dheeyantra/dhee-indic-f5, whose own repo gives
three different licenses (MIT in the metadata, CC-BY-NC-4.0 in the
README, "MIT (inherited from base)" in model_card.json). phodi is public
and the demo is in a job application, so that mattered.

It takes our own reference clips, so the cloned voices survive. It also
ships its own model code and its own from_pretrained, which means none of
the IndicF5 loading workarounds in synth_indicf5.py are needed here.

Filenames hash from speaker, emotion and text exactly as
generate_chapter_audio.py does, so output drops into public/audio/
alongside the Sarvam clips with no front end change.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

REPO_DEFAULT = "Tharshan/indicf5_hindi-english_code_switch"
KANNADA = re.compile(r"[ಀ-೿]")
LATIN = re.compile(r"[A-Za-z]")

# This prints Kannada, and a Windows console defaults to cp1252, where
# the first speaker name crashes the run with UnicodeEncodeError. Doing
# it here rather than asking for PYTHONIOENCODING=utf-8 on the command
# line keeps the command a plain "python scripts/...", which is what a
# permission rule can match on.
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass


def load_local_f5(model_dir: str):
    """
    Load a local IndicF5 fine-tune as a package, not through AutoModel.

    transformers' trust_remote_code path copies the model's code into
    ~/.cache/huggingface/modules/transformers_modules and resolves
    relative imports against that copy. It only copies the first level:
    model.py pulls in cfm.py, dit.py and utils.py, so those arrive, and
    then cfm.py's own "from .modules import MelSpec" is looked up in the
    cache, where modules.py was never written. The load dies with
    FileNotFoundError on modules.py. The hyphen in a directory name is a
    red herring; transformers rewrites it to _hyphen_ and the same
    failure follows the renamed directory.

    Importing the directory as a real package resolves every level from
    the directory itself, and these models carry their own
    from_pretrained, which checks that the weights actually matched
    instead of leaving a randomly initialised model that emits noise.
    """
    import importlib

    path = Path(model_dir).resolve()
    if not path.name.isidentifier():
        sys.exit(f"model dir name must be importable, got {path.name!r}")
    (path / "__init__.py").touch()
    if str(path.parent) not in sys.path:
        sys.path.insert(0, str(path.parent))
    mod = importlib.import_module(f"{path.name}.model")
    cfg = json.loads((path / "config.json").read_text(encoding="utf-8"))
    cls = cfg["auto_map"]["AutoModel"].rsplit(".", 1)[-1]
    return getattr(mod, cls).from_pretrained(str(path))


def _load_hub(repo: str):
    """A hub id still goes through AutoModel; its code arrives flattened."""
    from transformers import AutoModel

    return AutoModel.from_pretrained(repo, trust_remote_code=True)


def hash_slug(speaker_id: str, emotion: str, text: str) -> str:
    """Must stay byte-identical to generate_chapter_audio.py's hash_slug."""
    return hashlib.sha1(
        f"{speaker_id}|{emotion}|{text}".encode("utf-8")
    ).hexdigest()[:10]


def collect_jobs(root: Path) -> list[dict]:
    """Every npc beat that carries an audio path, with its hash rechecked."""
    jobs: list[dict] = []
    skipped = 0
    chapters = sorted((root / "content" / "kn" / "chapters").glob("*.json"))
    for path in chapters:
        data = json.loads(path.read_text(encoding="utf-8"))
        chapter_id = data.get("id") or path.stem
        for beat in data.get("beats", []):
            if beat.get("kind") != "npc":
                continue
            audio = beat.get("audio")
            native = beat.get("native")
            speaker = beat.get("speakerId")
            if not (audio and native and speaker):
                continue
            emotion = beat.get("emotion") or "neutral"
            want = hash_slug(speaker, emotion, native)
            # The filename encodes a hash of the text it was voiced from.
            # If the text has been edited since, the stored path is stale,
            # and voicing under it would quietly put new audio behind an
            # old name. Skip and report rather than guess.
            if want not in Path(audio).name:
                skipped += 1
                continue
            jobs.append(
                {
                    "chapter": chapter_id,
                    "speaker": speaker,
                    "emotion": emotion,
                    "text": native,
                    "audio": audio,
                    "code_switched": bool(
                        KANNADA.search(native) and LATIN.search(native)
                    ),
                }
            )
    if skipped:
        print(f"skipped {skipped} beats whose audio name no longer matches their text")
    return jobs


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root", default=".", help="repo root")
    ap.add_argument("--refs", default="build/voice-refs",
                    help="reference pack from build_voice_refs.py")
    ap.add_argument("--out", default="public", help="writes <out>/audio/...")
    ap.add_argument("--repo", default=REPO_DEFAULT,
                    help="local snapshot directory or hub id")
    ap.add_argument("--chapter", help="only this chapter id")
    ap.add_argument("--speaker", help="only this speaker id")
    ap.add_argument("--limit", type=int, help="stop after N lines")
    ap.add_argument("--seed", type=int, default=0,
                    help="base seed; line N draws with seed+N so a run is "
                         "reproducible and a bad line can be re-drawn alone")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    root = Path(a.root).resolve()
    refs_dir = Path(a.refs).resolve()
    out_dir = Path(a.out).resolve()

    jobs = collect_jobs(root)
    if a.chapter:
        jobs = [j for j in jobs if j["chapter"] == a.chapter]
    if a.speaker:
        jobs = [j for j in jobs if j["speaker"] == a.speaker]
    if a.limit:
        jobs = jobs[: a.limit]

    manifest = json.loads((refs_dir / "manifest.json").read_text(encoding="utf-8"))
    refs = {s["speakerId"]: s for s in manifest["speakers"]}
    # The model takes no emotion parameter: whatever intonation the
    # reference clip has is the intonation the line comes out with. So
    # prefer a reference recorded in this line's own emotion, and fall
    # back to the speaker's strongest clip only when there is none.
    by_emotion = {
        (e["speakerId"], e["emotion"]): e
        for e in manifest.get("by_emotion", [])
    }

    missing = sorted({j["speaker"] for j in jobs} - set(refs))
    if missing:
        sys.exit(f"no reference clip for: {', '.join(missing)}")

    mixed = sum(1 for j in jobs if j["code_switched"])
    print(f"{len(jobs)} lines to voice, {mixed} of them code-mixed")
    borrowed = [j for j in jobs
                if (j["speaker"], j["emotion"]) not in by_emotion]
    print(f"{len(jobs) - len(borrowed)} with a reference in their own "
          f"emotion, {len(borrowed)} borrowing another")
    counts: dict[str, int] = {}
    for j in jobs:
        counts[j["speaker"]] = counts.get(j["speaker"], 0) + 1
    print("per speaker: " + ", ".join(
        f"{k}={v}" for k, v in sorted(counts.items())))

    if a.dry_run:
        for j in jobs[:3]:
            r = (by_emotion.get((j["speaker"], j["emotion"]))
                 or refs[j["speaker"]])
            print(f"  would write {out_dir / j['audio'].lstrip('/')}")
            print(f"    {j['speaker']}/{j['emotion']} "
                  f"<- ref {r['ref_audio']}")
        return

    import numpy as np
    import soundfile as sf
    import torch

    print(f"loading {a.repo} ...")
    model = load_local_f5(a.repo) if Path(a.repo).is_dir() else _load_hub(a.repo)
    print(f"loaded {type(model).__name__} on "
          f"{'cuda' if torch.cuda.is_available() else 'cpu'}")

    for i, j in enumerate(jobs, 1):
        r = by_emotion.get((j["speaker"], j["emotion"])) or refs[j["speaker"]]
        dest = out_dir / j["audio"].lstrip("/")
        dest.parent.mkdir(parents=True, exist_ok=True)
        # generate() never passes a seed and cfm.sample() falls back to
        # unseeded torch.randn, so every render of a line is a different
        # draw. Measured on one line: four draws scored 84.0, 83.2, 81.4
        # and 67.4 percent against its Sarvam original, and roughly one
        # draw in eight comes out badly degraded. Seeding globally here
        # makes a run repeatable without touching the model, so a line
        # that lands badly can be re-drawn on its own with --seed rather
        # than by re-rolling the whole batch and hoping.
        torch.manual_seed(a.seed + i)
        audio, sr = model.generate(
            j["text"],
            ref_audio=str(refs_dir / r["ref_audio"]),
            ref_text=r["ref_text"],
        )
        wav = np.asarray(audio, dtype=np.float32)
        peak = float(np.max(np.abs(wav))) or 1.0
        # The Sarvam clips sit at 0.89 peak; match them so a half-replaced
        # public/audio does not jump in level between lines.
        wav = wav / peak * 0.89
        sf.write(str(dest), wav, sr)
        tag = "mixed" if j["code_switched"] else "     "
        print(f"  {i:3}/{len(jobs)} {j['speaker']:14} {tag} "
              f"{len(wav)/sr:5.2f}s  {dest.name}", flush=True)

    print(f"done -> {out_dir}")


if __name__ == "__main__":
    main()
