import fs from "node:fs";
import path from "node:path";

/*
 * public/audio/ is gitignored and always has been, so the 74MB of voice
 * clips exist only on the machine that generated them. Every deploy is
 * therefore silent, and the play button on each line used to render
 * anyway - dimmed, dead, once per spoken line - which reads as a broken
 * feature rather than an absent one.
 *
 * Checking for the clips at build time rather than hardcoding a flag
 * means this corrects itself: commit the audio, or generate it in CI, and
 * voice comes back on with no code change. It also stays on in local dev,
 * where the clips are present.
 */
const clipsOnDisk = fs.existsSync(
  path.join(process.cwd(), "public", "audio", "kn")
);

// An explicit setting wins, so a silent build can be forced without
// moving 74MB of audio around, and so this can be tested either way.
const voiceClips =
  process.env.NEXT_PUBLIC_VOICE_CLIPS !== undefined
    ? process.env.NEXT_PUBLIC_VOICE_CLIPS !== "0"
    : clipsOnDisk;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // `env` is inlined into the client bundle at build time, which is what
  // we want: the answer cannot change at runtime.
  env: {
    NEXT_PUBLIC_VOICE_CLIPS: voiceClips ? "1" : "0",
  },
};

export default nextConfig;
