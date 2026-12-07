/**
 * What this build can actually do.
 *
 * The game is designed so that every optional capability degrades to
 * something playable: no microphone means tap to answer, no clips means
 * read the line. The rule is that an absent capability should be
 * invisible, not visibly broken - a dead control teaches the player that
 * the game is unfinished, which is a worse lie than silence.
 */

/**
 * Are the voice clips in this deployment?
 *
 * Set by next.config.mjs from whether public/audio/kn exists at build
 * time. Defaults to true when the variable is missing entirely (tests,
 * tooling) so nothing silently loses audio; only an explicit "0" turns
 * it off.
 */
export const VOICE_CLIPS = process.env.NEXT_PUBLIC_VOICE_CLIPS !== "0";

/**
 * Is press-to-talk offered at all?
 *
 * Off unless explicitly switched on, because a Sarvam key is necessary
 * but not sufficient: the account behind it also needs credits, and ours
 * has none. Nothing readable from the key says so, so this is a
 * deliberate decision rather than a detection.
 *
 * The /api/stt route requires this AND a key, so the existing capability
 * probe already hides SpeakRow when it is off. This constant exists for
 * the places that advertise speaking before any probe has run, like the
 * "can be spoken" badge on a reply.
 */
export const SPEECH_INPUT = process.env.NEXT_PUBLIC_SPEECH_INPUT === "1";
