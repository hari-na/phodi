"""
Is this recording usable as a voice-cloning reference?

Why this exists
---------------
A zero-shot cloner copies whatever is in the reference clip, including
the things you did not mean to give it: room noise, a fan, clipping, a
hum. The failure is quiet. The model does not complain, it just produces
a voice that carries the same problems, and you only find out by
listening to every generated line afterwards.

So check the reference first. A re-record costs a minute. A bad
reference costs a render and teaches nothing, because you cannot tell
whether a poor result came from the model or the input.

Thresholds come from IndicF5's own card (3-10s) and from the Sarvam
clips this cast already uses, which sit at about 0.89 peak.

    python scripts/check_voice_ref.py build/my-refs/mine.wav
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass

# The model's card asks for 3-10s. Outside it the clone has too little to
# go on, or quality drops and inference slows.
PREFER_S = (3.0, 10.0)
HARD_S = (2.0, 15.0)
MIN_SR = 24000
# Above this a sample is at or next to full scale. A handful is normal on
# a plosive; a lot means the take is clipped and the distortion is now
# part of the voice.
CLIP_AT = 0.995
CLIP_FRAC_WARN = 0.0001
# Speech much below this is too quiet to have used the mic's range, which
# means more of what is left is noise.
RMS_QUIET = 0.02
# Rough speech-to-silence ratio, in two tiers because the middle band is
# genuinely a judgement call: under 20 dB the room is plainly audible in
# every pause and gets cloned with the voice, while 20-30 dB is usable
# but will be noticeable on a quiet line. Over 30 dB stops mattering.
SNR_FAIL = 20.0
SNR_WARN = 30.0
# The ratio alone gives a false alarm on a take with no pauses in it,
# where the quietest frame is still speech, so the floor looks as loud as
# the signal. Only complain when the floor is also loud in absolute
# terms, which is what an audible room actually means. About -54 dBFS.
FLOOR_AUDIBLE = 0.002


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("clips", nargs="+")
    a = ap.parse_args()

    try:
        import numpy as np
        import soundfile as sf
    except ImportError as e:
        sys.exit(f"needs numpy and soundfile: {e}")

    worst = 0
    for path in a.clips:
        p = Path(path)
        print(f"\n{p}")
        if not p.exists():
            print("  FAIL  file not found")
            worst = max(worst, 2)
            continue

        try:
            data, sr = sf.read(str(p), always_2d=True, dtype="float32")
        except Exception as e:
            print(f"  FAIL  cannot read as audio: {e}")
            print("        if this is .m4a or .mp3, convert to WAV first")
            worst = max(worst, 2)
            continue

        chans = data.shape[1]
        mono = data.mean(axis=1)
        secs = len(mono) / sr
        peak = float(np.abs(mono).max())
        rms = float(np.sqrt((mono ** 2).mean()))
        dc = float(mono.mean())

        # Frame the signal and read the level distribution: loud frames
        # are speech, the quietest are the room. Their ratio estimates
        # how much of this clip is signal.
        win = max(1, int(0.02 * sr))
        n = len(mono) // win
        frames = mono[: n * win].reshape(n, win) if n else mono.reshape(1, -1)
        fr = np.sqrt((frames ** 2).mean(axis=1)) + 1e-12
        speech = float(np.percentile(fr, 90))
        floor = float(np.percentile(fr, 10))
        snr = 20.0 * float(np.log10(speech / floor))
        clipped = float((np.abs(mono) >= CLIP_AT).mean())

        print(f"  {secs:.2f}s, {sr} Hz, {chans} channel{'s' if chans > 1 else ''}")
        print(f"  peak {peak:.3f}   rms {rms:.4f} ({20 * np.log10(rms + 1e-12):.1f} dBFS)")
        print(f"  speech-to-room {snr:.1f} dB   clipped samples {clipped * 100:.3f}%")

        notes: list[tuple[int, str]] = []
        if not (HARD_S[0] <= secs <= HARD_S[1]):
            notes.append((2, f"length {secs:.2f}s is outside {HARD_S[0]}-{HARD_S[1]}s; "
                             f"re-record aiming for {PREFER_S[0]}-{PREFER_S[1]}s"))
        elif not (PREFER_S[0] <= secs <= PREFER_S[1]):
            notes.append((1, f"length {secs:.2f}s is outside the preferred "
                             f"{PREFER_S[0]}-{PREFER_S[1]}s; usable, not ideal"))
        if sr < MIN_SR:
            notes.append((2, f"{sr} Hz is below {MIN_SR}; record at 44100 "
                             f"rather than upsampling this"))
        if chans > 1:
            notes.append((1, "stereo; it will be mixed to mono, which is fine"))
        if clipped > CLIP_FRAC_WARN:
            notes.append((2, f"{clipped * 100:.3f}% of samples are at full scale; "
                             f"the take is clipped, back off the mic or input gain"))
        if rms < RMS_QUIET:
            notes.append((1, "quiet take; move closer rather than normalising, "
                             "since normalising raises the room with the voice"))
        if floor > FLOOR_AUDIBLE and snr < SNR_FAIL:
            notes.append((2, f"only {snr:.1f} dB above the room; that background "
                             f"gets cloned into every line. Find a quieter space"))
        elif floor > FLOOR_AUDIBLE and snr < SNR_WARN:
            notes.append((1, f"{snr:.1f} dB above the room; usable, but the "
                             f"background will be audible under quiet lines"))
        if abs(dc) > 0.01:
            notes.append((1, f"DC offset {dc:+.4f}; harmless but suggests the "
                             f"interface added it"))

        if not notes:
            print("  PASS  usable as a reference")
        for level, msg in sorted(notes, key=lambda t: -t[0]):
            print(f"  {'FAIL' if level == 2 else 'WARN'}  {msg}")
            worst = max(worst, level)

    print()
    if worst == 2:
        print("Re-record before using this. The notes above say what to change.")
    elif worst == 1:
        print("Usable, with the caveats above.")
    else:
        print("Good to clone from.")
    # Warnings alone are not a failure: the caller can decide.
    return 1 if worst == 2 else 0


if __name__ == "__main__":
    raise SystemExit(main())
