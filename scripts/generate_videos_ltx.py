"""Animate scene stills into looping MP4s via LTX-Video (image-to-video).

LTX-Video (Lightricks) is a ~2B-param i2v model designed for fast
iteration on consumer GPUs. Compared to SVD-1.1 (which we tried first
and abandoned):

  - Better at "ambient" motion since we prompt explicitly + anchor on
    the existing painterly still.
  - Faster per-clip (3-5 min vs SVD's 7-13 min with offload).
  - Fits in ~6GB VRAM with sequential offload — comfortable on the
    RTX 4060 mobile's 8GB budget.

Each painterly still becomes a 97-frame, ~4-second clip at 24fps.
Browser plays it via <video loop muted autoplay>.

The prompt is built per-scene from the rich `note` field already in
`src/lib/scenes.ts` — keeps the aesthetic anchored to what the still
already shows, rather than letting the model invent new content.

Usage:
    # One chapter first (always start here):
    python scripts/generate_videos_ltx.py --only kn-day-01-airport
    # All 30 stills (overnight batch):
    python scripts/generate_videos_ltx.py
    # Force regen even if MP4 exists:
    python scripts/generate_videos_ltx.py --force --only kn-day-01-airport
    # Tune motion / quality:
    python scripts/generate_videos_ltx.py --only kn-day-01-airport \
        --frames 65 --steps 40 --motion 0.6
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except (AttributeError, OSError):
    pass

# Stay offline once cached — no ETag round-trips to flaky HF endpoints.
os.environ.setdefault("HF_HUB_OFFLINE", "1")

try:
    from dotenv import load_dotenv  # type: ignore
except ImportError:
    load_dotenv = None

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
SCENES_DIR = REPO_ROOT / "public" / "scenes" / "painterly"
VIDEOS_OUT = REPO_ROOT / "public" / "scenes" / "painterly-video"

# LTX-Video constraints:
#  - height/width must be divisible by 32
#  - num_frames should be 8n + 1 (33, 65, 97, 129, ...)
# 768x432 = good 16:9 fit, well under VRAM ceiling with offload.
WIDTH, HEIGHT = 768, 432
NUM_FRAMES = 97   # 4.0 sec at 24fps — short enough to iterate, long enough to feel
FPS = 24


# Per-scene motion prompts. The painterly still already nails composition,
# colors, and style — these prompts ONLY describe what should MOVE.
# Hand-tuned to enforce ambient-only motion (no people, no vehicles,
# no camera moves).
SCENE_PROMPTS: dict[str, str] = {
    "kn-day-01-airport": (
        "Heavy monsoon rain falling diagonally across the entire frame. "
        "Sodium streetlamps flicker subtly with warm amber pulses. "
        "Concentric ripples form in puddles. "
        "Tall palm fronds in the distance sway gently in the wind. "
        "The yellow-and-green auto rickshaw stays completely still — parked, empty, no driver. "
        "Locked camera, no pan or zoom. Painterly oil-painting style preserved."
    ),
    "kn-day-02-hotel": (
        "Slow dust motes drifting through the warm pool of pendant-lamp light. "
        "The pendant lamp sways almost imperceptibly. "
        "Ceiling fan rotates very slowly above the lobby. "
        "Calendar paper at the bottom corner flutters once. "
        "Empty lobby, no people, no movement at the reception desk. "
        "Locked camera, no pan or zoom. Painterly oil-painting style preserved."
    ),
    "kn-day-03-chai": (
        "Continuous wisps of steam rising slowly from the brass kettle spout. "
        "Kerosene flame flickers softly under the kettle. "
        "Magenta bougainvillea petals sway in a faint dawn breeze. "
        "One petal drifts down to the sidewalk. "
        "Empty chai stall, no chaiwala, no customers, no auto-rickshaws passing. "
        "Locked camera, no pan or zoom. Painterly oil-painting style preserved."
    ),
}

# Fallback prompt for any chapter we haven't authored explicit motion for.
DEFAULT_PROMPT = (
    "Subtle ambient motion only — gentle air drift, slow light flicker, "
    "faint atmospheric haze. No people, no vehicles, no camera movement. "
    "Painterly oil-painting style preserved throughout."
)

# Negative prompt — what we explicitly DON'T want.
NEGATIVE_PROMPT = (
    "people walking, person, human figure, vehicle driving, car moving, "
    "camera pan, camera zoom, dolly, tilt, photorealistic, blurry, "
    "text, watermark, logo, distorted, low quality, jittery, choppy"
)


def load_pipe():
    """Load LTX-Video pipeline in low-power mode.

    Sequential CPU offload keeps peak VRAM under ~6GB. Slower than
    naive full-GPU but the 4060 mobile has 8GB and we want headroom
    for the browser dev server alongside.
    """
    import torch
    from diffusers import LTXImageToVideoPipeline

    if load_dotenv:
        load_dotenv(SCRIPT_DIR / ".env")

    # Half cores — keep the laptop responsive during the long batch.
    torch.set_num_threads(4)

    print("  loading Lightricks/LTX-Video (bf16)...")
    pipe = LTXImageToVideoPipeline.from_pretrained(
        "Lightricks/LTX-Video",
        torch_dtype=torch.bfloat16,
    )
    pipe.enable_sequential_cpu_offload()
    return pipe


def generate_one(pipe, image_path: Path, prompt: str, *,
                 seed: int, num_frames: int, steps: int, guidance: float):
    """Generate frames for one scene. Returns a list of PIL Images."""
    import torch
    from PIL import Image

    image = Image.open(image_path).convert("RGB")
    if image.size != (WIDTH, HEIGHT):
        image = image.resize((WIDTH, HEIGHT))

    generator = torch.manual_seed(seed)
    result = pipe(
        image=image,
        prompt=prompt,
        negative_prompt=NEGATIVE_PROMPT,
        width=WIDTH,
        height=HEIGHT,
        num_frames=num_frames,
        num_inference_steps=steps,
        guidance_scale=guidance,
        decode_timestep=0.03,
        decode_noise_scale=0.025,
        generator=generator,
    )
    return result.frames[0]


def write_mp4(frames, out_path: Path):
    """Write frames to an MP4 using diffusers' helper."""
    from diffusers.utils import export_to_video

    out_path.parent.mkdir(parents=True, exist_ok=True)
    export_to_video(frames, str(out_path), fps=FPS)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", help="Generate only this chapter id")
    parser.add_argument("--force", action="store_true",
                        help="Regenerate even if the MP4 already exists")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--frames", type=int, default=NUM_FRAMES,
                        help="Number of frames (must be 8n+1)")
    parser.add_argument("--steps", type=int, default=50,
                        help="Inference steps (more = better quality, slower)")
    parser.add_argument("--guidance", type=float, default=3.0,
                        help="Classifier-free guidance scale (LTX default 3)")
    args = parser.parse_args()

    if not SCENES_DIR.exists():
        print(f"No painterly scenes found at {SCENES_DIR}", file=sys.stderr)
        sys.exit(1)

    stills = sorted(SCENES_DIR.glob("*.jpg"))
    if args.only:
        stills = [s for s in stills if s.stem == args.only]
        if not stills:
            print(f"No still matches {args.only!r}", file=sys.stderr)
            sys.exit(1)

    print(f"Stills to animate: {len(stills)}")
    print(f"  {WIDTH}x{HEIGHT}, {args.frames} frames @ {FPS}fps, "
          f"{args.steps} steps, guidance={args.guidance}")
    print()

    pipe = None
    for still in stills:
        out = VIDEOS_OUT / f"{still.stem}.mp4"
        if out.exists() and not args.force:
            print(f"  skip {still.stem} (exists)")
            continue

        if pipe is None:
            t0 = time.time()
            pipe = load_pipe()
            print(f"  pipeline ready in {time.time() - t0:.1f}s")
            print()

        prompt = SCENE_PROMPTS.get(still.stem, DEFAULT_PROMPT)
        print(f"  animate {still.stem}")
        print(f"    prompt: {prompt[:120]}...")
        t0 = time.time()
        try:
            frames = generate_one(
                pipe, still, prompt,
                seed=args.seed,
                num_frames=args.frames,
                steps=args.steps,
                guidance=args.guidance,
            )
        except Exception as e:
            print(f"    FAILED: {e}", file=sys.stderr)
            continue
        dt = time.time() - t0

        write_mp4(frames, out)
        size_kb = out.stat().st_size // 1024
        print(f"    saved {out.relative_to(REPO_ROOT)} ({size_kb} KB, {dt:.1f}s)")
        print()

    print("Done.")


if __name__ == "__main__":
    main()
