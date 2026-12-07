# phodi

**[Play it](https://phodi.vercel.app)**

A narrative game that teaches you Kannada by making you live thirty days in Bangalore.

You've moved to the city for your first engineering job. You need a flat, a cook, a gas cylinder, and some idea of whether this place is yours. Everyone around you speaks Kannada. Each chapter is a real situation (haggling with a broker, getting your pronunciation corrected in a bookstore, giving a six-line Ugadi speech to a room of twelve adults) and you play it by choosing what to say in Kannada.

Two scores track you. **Fluency** is whether you were correct. **Vibes** is whether you were appropriate, which in Kannada means getting ನೀವು and ನೀನು right in front of someone's mother. They move independently, and the ending you get reads both.

| ![Day 1, painterly](docs/screenshots/21-day-01-painterly.png) | ![Day 1, comic](docs/screenshots/22-day-01-comic.png) |
|:--:|:--:|
| Painterly | Comic |

Same chapter, one toggle in the header. Every scene and every character portrait has both.

## What's in here

Complete and playable end to end. Not a vertical slice.

| | |
|---|---|
| Chapters | 30, covering a 100-day narrative arc |
| Dialogue beats | 217 |
| Character voices | 19 profiles, built from **7** base TTS speakers |
| Recurring characters | 17, with locked-seed portraits so faces stay consistent |
| Scene art | 60 renders (30 chapters × 2 art styles) |
| Character portraits | 34 (17 × 2 styles) |
| Ambient audio loops | 24 |
| Endings | 6, selected from your whole run |
| Lesson mode | 1 lesson. See [What isn't here](#what-isnt-here) |

## The part I'd want to talk about

The content is generated, but the interesting work was in the constraints, not the prompting.

**19 voices out of 7 speakers.** Sarvam's Bulbul-v2 ships seven Kannada speakers. The story needs an auto driver, a hotel receptionist, a broker, a watchman, a Mysuru uncle who speaks slow formal Kannada, a love interest, and a mother who will absolutely catch your register mistake. Each one gets a base speaker plus deltas on pace, pitch and loudness, and then per-line intonation modifiers stack on top of that for six emotional registers. `content/kn/voices.json` is the registry. The result is that Rangaswamy the broker and Lokesh the watchman share a speaker and don't sound like the same person.

**Consistent faces across 30 chapters.** Diffusion models give you a different person every call. `scripts/character_prompts.py` holds a template and a locked seed per character, so Anika in Day 16 is the same Anika in Day 30. This is the thing that makes generated art usable for narrative rather than decorative.

**All of it on an 8GB laptop GPU.** 60 scene renders and 34 portraits via DreamShaper XL Lightning on an RTX 4060 mobile, about 60 to 70 seconds per image, no cloud spend. Hugging Face kept dropping connections fetching SDXL base configs, so `scripts/generate_scenes_local.py` loads the cached SDXL Turbo pipeline as a scaffold and swaps in DreamShaper's UNet and VAE weights through diffusers' LDM converters. Fully offline once the safetensors is cached.

**Hints as a currency.** Days 1 to 10 show you the English meaning. Days 11 to 20 hide it behind a button that costs 2 Fluency. Days 21 to 30 hide the L1 bridge hint too. The transliteration never disappears, because the goal is speaking and not reading the script. The difficulty curve is the same content with progressively less scaffolding, which costs nothing to author and means a replay at tier 3 is a genuinely different game.

## Stack

Next.js 15 App Router, React 19, TypeScript strict, Tailwind. No state library: run state is `localStorage` under `phodi.run.v1`, player profile under `phodi.player.v1`.

Content is JSON on disk (`content/kn/`), not a database. One file per chapter. The generation scripts write into that directory and the app reads it, so adding a language means adding `content/<lang>/` and nothing else.

```
content/kn/           chapters, course, voice registry
src/lib/              scenes, characters, endings, player state, progress
src/components/       ChapterPlayer, LessonPlayer, exercises, portraits, audio
scripts/              the generation pipeline (Python) + screenshot capture (Node)
docs/story-bible.md   the narrative source of truth
docs/build-log.md     milestone-by-milestone build history
```

`docs/story-bible.md` is worth a look if you only read one file. It's the canon the chapters are generated against, and the rule is that it gets updated *before* a chapter is written, never after.

## Running it

```bash
npm install
npm run dev
```

That gets you the game with scene art, portraits and ambient audio.

Two switches, both off by default where they cannot work:

| Variable | Default | Does |
|---|---|---|
| `NEXT_PUBLIC_VOICE_CLIPS` | auto | Whether to show the per-line play buttons. Detected at build time from whether `public/audio/kn` exists, so a clone without the clips hides them instead of offering a button that cannot play. Set `0` to force silence, `1` to override. |
| `SPEECH_INPUT` | `0` | Whether press-to-talk is offered. Needs `SARVAM_API_KEY` as well, and a funded account behind it: a key with no credits produces a microphone that fails on first use, which the key alone cannot tell you. Set `1` once speaking actually works. |

For the generation scripts:

```bash
pip install -r scripts/requirements.txt        # cloud: Sarvam TTS, FLUX
pip install -r scripts/requirements_local.txt  # local: diffusers, torch
cp scripts/.env.example scripts/.env           # then fill in your keys
```

| Script | Does |
|---|---|
| `generate_lesson.py` | Drafts lesson content against `scripts/prompts/lesson_system.md` |
| `generate_chapter_audio.py` | Voices a chapter's beats through Sarvam Bulbul-v3 |
| `build_voice_refs.py` | Pulls a 19-speaker voice-cloning reference pack out of the existing clips |
| `synth_indicf5.py` | Re-voices those lines locally with a zero-shot cloning model, no credits |
| `generate_scenes_local.py` | Scene art, `--style painterly\|comic`, local GPU |
| `generate_portraits_local.py` | Character portraits with locked seeds |
| `generate_videos_ltx.py` | Animates stills into looping clips via LTX-Video |
| `capture_screenshots.mjs` | Refreshes `docs/screenshots/` at iPhone 15 Pro Max viewport |

## What isn't here

Being straight about the gaps, because they're all visible the moment you clone it.

- **No audio in the repo.** `public/audio/` is gitignored, so the 140 voiced lines aren't checked in, and no deployment of this repo has them. Run `generate_chapter_audio.py` with a Sarvam key to produce them, or `synth_indicf5.py` to clone them locally off a GPU. A build without them hides the play buttons rather than showing one per line that cannot play.
- **Speaking is switched off.** Press-to-talk is built and works, but the Sarvam account behind it is out of credits, so `SPEECH_INPUT` defaults to `0` and the game is tap-to-answer. Speech was always an alternative way to answer rather than the only one, so nothing is unreachable without it.
- **Lesson mode is one lesson.** The vocabulary-drill side of the app (`LessonPlayer`, the three exercise types, the Dravidian bridge hints) is built and working, but only Lesson 1 is authored. Chapters got the content budget because chapters are the idea; lessons are the supporting training mode.
- **No video shipped.** `generate_videos_ltx.py` works and the chapter player would use the clips, but no MP4s are committed. 30 clips at 3 to 5 minutes each on this GPU is an overnight run I haven't done.
- **Ambient SFX are synthesized.** The 24 loops are filtered noise from `generate_placeholder_sfx.py`, not field recordings. Dropping real CC0 recordings in at the same filenames upgrades them with no code change.
- **Kannada only.** The content directory is per-language and nothing in `src/` is hardcoded to `kn`, but no second language exists.
- **No tests.** Playwright is installed and used only for screenshot capture.

## The wider idea

The landing page frames it as "Indian languages, broken down": the premise is that if you already speak one Indian language, you are not a beginner at the next one. Where Kannada grammar carries over from Tamil or Malayalam, the lessons say so and use it, instead of teaching you from zero as though the thing you already speak were irrelevant. Onboarding asks which languages you have, and that answer picks which bridge hints appear.

The protagonist's origin is deliberately never stated. No home town, no surname, no caste, no politics. The only thing the game knows about you is which languages you brought with you.

---

Built solo. 42 commits. `docs/build-log.md` has the milestone-by-milestone history, including the things that didn't work (Pollinations dropping its free tier mid-build, SVD-1.1 abandoned for LTX-Video, the Pixabay SFX downloader blocked by anti-leech).
