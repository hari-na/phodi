"""
Re-voice the cast with a local zero-shot cloning model instead of Sarvam.

Runs on the GPU box. Takes the reference pack built by build_voice_refs.py
(one clip per speaker plus its exact transcript) and re-synthesises any
chapter line in that speaker's voice.

Why the output drops straight into public/audio
-----------------------------------------------
Clip filenames are sha1(speaker|emotion|text)[:10] - see hash_slug() in
generate_chapter_audio.py. The provider and voice name are deliberately
NOT in the hash, so a re-voiced clip lands on the same filename as the
Sarvam one it replaces and no chapter JSON has to change. That is the
whole reason a provider swap is cheap here.

Usage, on the box:

    source ~/ml/bin/activate
    python synth_indicf5.py --dry-run                 # resolve only
    python synth_indicf5.py --chapter kn-day-01-airport
    python synth_indicf5.py --speaker anika --limit 3
    python synth_indicf5.py                           # all 140

--dry-run resolves every reference and output path and prints what would
be written without loading the model, so the plumbing can be checked
without a GPU or model access.
"""
from __future__ import annotations

import argparse
import glob
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = os.path.dirname(HERE)
# The model card's own default; IndicF5 and its fine-tunes emit 24k.
SAMPLE_RATE = 24000
DEFAULT_REPO = "dheeyantra/dhee-indic-f5"


def hash_slug(speaker_id: str, emotion: str, text: str) -> str:
    """Must stay byte-identical to generate_chapter_audio.py's hash_slug."""
    return hashlib.sha1(
        f"{speaker_id}|{emotion}|{text}".encode("utf-8")
    ).hexdigest()[:10]


def load_jobs(root: str, refs: dict, chapter: str | None, speaker: str | None):
    jobs, skipped = [], []
    for f in sorted(glob.glob(os.path.join(root, "content/kn/chapters/*.json"))):
        doc = json.load(open(f, encoding="utf-8"))
        cid = doc["id"]
        if chapter and cid != chapter:
            continue
        for i, beat in enumerate(doc["beats"]):
            audio, native = beat.get("audio"), beat.get("native")
            if not (audio and native):
                continue
            sid = beat["speakerId"]
            if speaker and sid != speaker:
                continue
            emotion = beat.get("emotion", "neutral")
            # Recompute rather than trust the path: a mismatch means the
            # text was edited after the clip was cut, and re-voicing it
            # under the old name would quietly keep the stale audio.
            want = hash_slug(sid, emotion, native)
            have = os.path.basename(audio).rsplit("-", 1)[-1].removesuffix(".wav")
            if want != have:
                skipped.append((cid, i, sid, f"hash mismatch: json {have}, text {want}"))
                continue
            if sid not in refs:
                skipped.append((cid, i, sid, "no reference clip"))
                continue
            jobs.append({
                "chapter": cid, "beat": i, "speakerId": sid, "emotion": emotion,
                "text": native, "out_rel": audio.lstrip("/"),
                "ref_audio": refs[sid]["ref_audio"], "ref_text": refs[sid]["ref_text"],
            })
    return jobs, skipped


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=DEFAULT_ROOT, help="repo root (holds content/)")
    ap.add_argument("--refs", default=os.path.expanduser("~/voice-refs"))
    ap.add_argument("--out", default=os.path.expanduser("~/voiced"))
    ap.add_argument("--repo", default=DEFAULT_REPO)
    ap.add_argument("--chapter")
    ap.add_argument("--speaker")
    ap.add_argument("--limit", type=int)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    manifest = json.load(open(os.path.join(a.refs, "manifest.json"), encoding="utf-8"))
    refs = {s["speakerId"]: s for s in manifest["speakers"]}

    jobs, skipped = load_jobs(a.root, refs, a.chapter, a.speaker)
    if a.limit:
        jobs = jobs[: a.limit]

    print(f"{len(jobs)} lines to voice, {len(skipped)} skipped")
    for cid, i, sid, why in skipped:
        print(f"  SKIP {cid} beat {i} ({sid}): {why}")
    if not jobs:
        sys.exit(0 if not skipped else 1)

    by_speaker: dict[str, int] = {}
    for j in jobs:
        by_speaker[j["speakerId"]] = by_speaker.get(j["speakerId"], 0) + 1
    print("per speaker: " + ", ".join(f"{k}={v}" for k, v in sorted(by_speaker.items())))

    if a.dry_run:
        for j in jobs[:5]:
            print(f"  would write {os.path.join(a.out, j['out_rel'])}")
            print(f"    ref {j['ref_audio']} <- {j['ref_text'][:60]}")
            print(f"    say {j['text'][:60]}")
        if len(jobs) > 5:
            print(f"  ... and {len(jobs) - 5} more")
        return

    import numpy as np
    import soundfile as sf
    from transformers import AutoModel

    print(f"loading {a.repo} ...")
    model = AutoModel.from_pretrained(a.repo, trust_remote_code=True)
    try:
        import torch
        if torch.cuda.is_available():
            model = model.to("cuda")
            print("on cuda")
    except Exception as e:
        print(f"staying on cpu: {e}")

    failed = []
    for n, j in enumerate(jobs, 1):
        dest = os.path.join(a.out, j["out_rel"])
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        try:
            wav = model(
                j["text"],
                ref_audio_path=os.path.join(a.refs, j["ref_audio"]),
                ref_text=j["ref_text"],
            )
            wav = np.asarray(wav)
            if wav.dtype == np.int16:
                wav = wav.astype(np.float32) / 32768.0
            sf.write(dest, wav.astype(np.float32), samplerate=SAMPLE_RATE)
            print(f"[{n}/{len(jobs)}] {j['speakerId']:14} {len(wav)/SAMPLE_RATE:5.2f}s  {j['out_rel']}")
        except Exception as e:
            failed.append((j["out_rel"], repr(e)))
            print(f"[{n}/{len(jobs)}] FAILED {j['speakerId']}: {e}")

    print(f"\nwrote {len(jobs) - len(failed)} of {len(jobs)} to {a.out}")
    for rel, e in failed:
        print(f"  FAILED {rel}: {e}")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
