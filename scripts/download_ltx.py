"""Pre-download Lightricks LTX-Video to the HF cache.

LTX-Video is Lightricks' efficient open-weights image-to-video model
(~2B params, ~10GB on disk). Designed for fast iteration on consumer
GPUs — fits in ~6GB VRAM with sequential CPU offload, generates
~4-second clips in 3-5 minutes on an RTX 4060 mobile.

We pre-download before running the gen script so the first
`from_pretrained` call doesn't trigger network-flake retries (lesson
learned from the SVD download dance).

hf_transfer is deliberately OFF — its silent-failure mode on this
network bit us last time. snapshot_download falls back to plain
HTTP requests with their own retry budget.

Re-run is safe — snapshot_download skips files already cached.

Usage:
    python scripts/download_ltx.py
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except (AttributeError, OSError):
    pass

# OFF on purpose — see module docstring.
os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "0"
os.environ.setdefault("HF_HUB_ETAG_TIMEOUT", "60")
os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "600")
os.environ.setdefault("HF_HUB_VERBOSITY", "info")

try:
    from dotenv import load_dotenv  # type: ignore
    load_dotenv(Path(__file__).resolve().parent / ".env")
except ImportError:
    pass

from huggingface_hub import snapshot_download  # noqa: E402

REPO_ID = "Lightricks/LTX-Video"

# Pull bf16 weights only + all configs. Skips redundant fp32 / Q8
# variants that would otherwise double the download.
ALLOW_PATTERNS = [
    "*.json",
    "*.txt",
    "vae/diffusion_pytorch_model.safetensors",
    "transformer/diffusion_pytorch_model.safetensors",
    "transformer/diffusion_pytorch_model-*.safetensors",
    "text_encoder/model-*.safetensors",
    "text_encoder/model.safetensors",
    "tokenizer/*",
    "scheduler/*",
]


def main() -> None:
    token = os.environ.get("HF_TOKEN")
    print(f"HF_TOKEN: {'set' if token else 'unset (LTX is ungated, OK)'}")
    print(f"hf_transfer: {os.environ.get('HF_HUB_ENABLE_HF_TRANSFER')}")
    print(f"Downloading {REPO_ID}")
    print(f"  allow_patterns ({len(ALLOW_PATTERNS)}):")
    for p in ALLOW_PATTERNS:
        print(f"    - {p}")
    print()

    path = snapshot_download(
        repo_id=REPO_ID,
        allow_patterns=ALLOW_PATTERNS,
        token=token,
        max_workers=1,  # single connection — fewer drops on flaky network
    )
    print()
    print(f"Snapshot ready at: {path}")


if __name__ == "__main__":
    main()
