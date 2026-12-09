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
# A local snapshot directory, not a hub id: see load_indicf5 below.
DEFAULT_REPO = os.path.expanduser("~/models/IndicF5")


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


def load_indicf5(model_dir: str):
    """
    Load IndicF5 from a local snapshot.

    Not AutoModel.from_pretrained, for three reasons found the hard way.

    1. IndicF5 targets transformers 4.49. Under 5.x, from_pretrained builds
       the model inside a meta-device context, and INF5Model.__init__
       constructs a real vocoder while it runs (vocos -> torchaudio
       MelSpectrogram). The filterbank then mixes a cpu tensor with a meta
       one and the load dies with "Tensor on device cpu is not on the
       expected device meta". low_cpu_mem_usage=False does not opt out.
       Constructing the class directly skips the mechanism entirely.

    2. This fork of f5_tts has load_checkpoint() commented out inside
       load_model(), so a freshly constructed model holds RANDOM weights.
       from_pretrained was the only thing loading model.safetensors, so
       doing without it means loading the weights here - and checking the
       result, because a silent mismatch yields a model that runs happily
       and emits noise.

    3. __init__ calls hf_hub_download for its vocab, which needs a token
       for this gated repo. The file is already in the snapshot, so
       resolve it from disk and keep the token off whatever machine this
       runs on.
    """
    import importlib.util
    import sys
    import torch
    from safetensors.torch import load_file

    # torchaudio 2.11 routes .load() through TorchCodec, which needs
    # FFmpeg shared libraries. Everything we hand it is PCM16 wav, which
    # soundfile reads natively.
    import soundfile as _sf
    import torchaudio
    def _load_via_soundfile(uri, *a, **kw):
        data, sr = _sf.read(str(uri), dtype="float32", always_2d=True)
        return torch.from_numpy(data.T).contiguous(), sr
    torchaudio.load = _load_via_soundfile

    import huggingface_hub
    _real_dl = huggingface_hub.hf_hub_download
    def _local_first(repo_id, filename=None, **kw):
        local = os.path.join(model_dir, filename or "")
        if filename and os.path.exists(local):
            return local
        return _real_dl(repo_id, filename=filename, **kw)
    huggingface_hub.hf_hub_download = _local_first

    sys.path.insert(0, model_dir)
    spec = importlib.util.spec_from_file_location(
        "inf5_model", os.path.join(model_dir, "model.py")
    )
    mod = importlib.util.module_from_spec(spec)
    sys.modules["inf5_model"] = mod
    spec.loader.exec_module(mod)
    mod.hf_hub_download = _local_first

    cfg = mod.INF5Config()
    cfg.name_or_path = model_dir
    print(f"constructing INF5Model from {model_dir} ...")
    model = mod.INF5Model(cfg)

    sd = load_file(os.path.join(model_dir, "model.safetensors"))
    missing, unexpected = model.load_state_dict(sd, strict=False)
    own = set(model.state_dict().keys())
    matched = len(own) - len(missing)
    print(f"weights: {matched}/{len(own)} matched, "
          f"{len(missing)} missing, {len(unexpected)} unexpected")
    if matched < 0.9 * len(own):
        raise SystemExit(
            "weights did not match the model; output would be noise"
        )
    return model


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=DEFAULT_ROOT, help="repo root (holds content/)")
    ap.add_argument("--refs", default=os.path.expanduser("~/voice-refs"))
    ap.add_argument("--out", default=os.path.expanduser("~/voiced"))
    ap.add_argument("--repo", default=DEFAULT_REPO,
                    help="local IndicF5 snapshot directory")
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
    import torch

    model = load_indicf5(a.repo)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    model = model.to(dev).eval()
    print(f"on {dev}")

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
