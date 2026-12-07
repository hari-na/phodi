"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { PlayerChoice } from "@/lib/chapters/types";
import { HINTS, noteHintShown, retireHint, shouldShowHint } from "@/lib/tutorial";
import { Key } from "./ui/Key";
import { toLatin, hasKannada as isKannada } from "@/lib/translit";
import {
  matchUtterance,
  missedWords,
  probeSpeechSupport,
  scoreLine,
  transcribe,
  TranscribeError,
  Utterance,
  type SpeechSupport,
} from "@/lib/speech";

/**
 * Speaking Kannada, wherever a Kannada line is on screen.
 *
 * This is the only implementation of press-to-talk in the app. The city
 * and the full-page reader both mount it, for the same reason they share
 * `useChapterRun`: two copies of a scoring rule drift, and a rule that
 * drifts between two screens of the same game is worse than no rule.
 */

/** What the player might be saying right now. */
export type SpeakTarget =
  | { kind: "answer"; choices: PlayerChoice[] }
  | { kind: "practice"; line: { native?: string; translit?: string } };

interface Props {
  target: SpeakTarget;
  /** A reply was recognized. Only fired for "answer" targets. */
  onAnswer?: (index: number, accuracy: number, heard: string) => void;
  /** Raised while the microphone is live, so the host can ignore keys. */
  onBusyChange?: (busy: boolean) => void;
  /** Tighter padding for the in-world box. */
  compact?: boolean;
}

/**
 * Microphone states.
 *
 * "starting" is its own state on purpose: the gap between pressing and
 * actually recording is where a player says the first syllable into
 * nothing and concludes the feature is broken. On the very first press
 * that gap contains the browser's permission prompt and can last
 * seconds.
 */
type MicState =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "listening" }
  | { kind: "thinking" }
  | { kind: "missed"; heard: string }
  | { kind: "scored"; accuracy: number; heard: string; missed: string[] }
  | { kind: "error"; message: string };

/** Stop listening on our own after this, so a stuck key cannot hang. */
const MAX_UTTERANCE_MS = 15000;
/** Below this, the press was a tap and no recording worth sending exists. */
const MIN_UTTERANCE_MS = 350;
/** Push-to-talk key. Never Space: Space already advances the dialogue. */
const TALK_KEY = "KeyV";

/**
 * Say what actually went wrong.
 *
 * One catch-all apology for every failure teaches the player nothing and
 * reads as a broken feature. A clip the service would not take is a
 * different problem from a dead connection, and only one of them is
 * worth trying again straight away.
 */
function failureMessage(err: unknown): string {
  const reason = err instanceof TranscribeError ? err.reason : "network";
  switch (reason) {
    case "unconfigured":
      return "Speaking is switched off on this server. Pick a reply instead.";
    case "no_quota":
      return "Speaking is unavailable right now - nothing to do with your pronunciation. Pick a reply.";
    case "rejected":
      return "That clip did not come through clearly. Hold the key, speak, then let go.";
    case "busy":
      return "The listener is busy right now. Try again in a moment.";
    default:
      return "Could not reach the listener. Pick a reply instead.";
  }
}

export function SpeakRow({ target, onAnswer, onBusyChange, compact }: Props) {
  const [support, setSupport] = useState<SpeechSupport | null>(null);
  const idBase = useId();
  const [mic, setMic] = useState<MicState>({ kind: "idle" });
  // The button is aria-disabled rather than disabled while the clip is in
  // flight, so focus is not dumped to <body> mid-interaction. That means it
  // still receives events, so the guard has to live here.
  const thinkingRef = useRef(false);
  /** When the current press started, so a tap can be told from a hold. */
  const heldSinceRef = useRef(0);
  thinkingRef.current = mic.kind === "thinking";
  const [level, setLevel] = useState(0);

  const utteranceRef = useRef<Utterance | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const levelRaf = useRef(0);

  /*
   * A line counts as sayable only if it actually contains Kannada. Ten lines
   * in the corpus - all of day 23, the chapter where you phone home and speak
   * your own mother tongue - carry English in the `native` field. Testing for
   * a non-empty string offered "hold to practice this line" on "Hi kanna. ate
   * already?", shipped it to a Kannada recognizer, and scored the result 1.00
   * with "Close enough. That would land."
   */
  const hasKannada = (s?: string) => Boolean(s && /[ಀ-೿]/.test(s));
  const sayable =
    target.kind === "answer"
      ? target.choices.some((c) => hasKannada(c.native))
      : hasKannada(target.line.native);
  const ready = Boolean(support?.recording && support?.transcription);
  const listening = mic.kind === "listening" || mic.kind === "starting";
  const busy = listening || mic.kind === "thinking";

  useEffect(() => {
    let alive = true;
    probeSpeechSupport().then((s) => alive && setSupport(s));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  /* Tear down on unmount: a live microphone must not outlive the box. */
  useEffect(
    () => () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      cancelAnimationFrame(levelRaf.current);
      utteranceRef.current?.release();
    },
    []
  );

  const stopListening = useCallback(async (): Promise<Blob | null> => {
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    cancelAnimationFrame(levelRaf.current);
    setLevel(0);
    const u = utteranceRef.current;
    if (!u) return null;
    utteranceRef.current = null;
    try {
      return await u.stop();
    } catch {
      u.release();
      return null;
    }
  }, []);

  const targetRef = useRef(target);
  useEffect(() => {
    targetRef.current = target;
  }, [target]);

  const answerRef = useRef(onAnswer);
  useEffect(() => {
    answerRef.current = onAnswer;
  }, [onAnswer]);

  const finishListening = useCallback(async () => {
    const heldMs = heldSinceRef.current
      ? performance.now() - heldSinceRef.current
      : 0;
    heldSinceRef.current = 0;
    const blob = await stopListening();
    if (!blob || blob.size === 0) {
      /*
       * Clicking is the natural first thing to try on any button, and a
       * click used to land here and reset to idle - no label change, no
       * error, nothing. Worse, on a blocked microphone this reset raced
       * beginListening's own catch and erased the one message that
       * explained what was wrong. So: never overwrite a real error, and
       * say what a hold is when the press was plainly a tap.
       */
      setMic((cur) => {
        if (cur.kind === "error") return cur;
        if (heldMs > 0 && heldMs < MIN_UTTERANCE_MS) {
          return {
            kind: "error",
            message: "Hold it down while you speak, then let go.",
          };
        }
        return { kind: "idle" };
      });
      return;
    }
    setMic({ kind: "thinking" });

    let heard = "";
    try {
      heard = (await transcribe(blob)).transcript.trim();
    } catch (err) {
      setMic({ kind: "error", message: failureMessage(err) });
      // Out of credits is not a per-clip problem, so stop offering the
      // mic for the rest of the session instead of asking again.
      if (err instanceof TranscribeError && err.reason === "no_quota") {
        setSupport((s) =>
          s ? { ...s, transcription: false, outOfQuota: true } : s
        );
      }
      return;
    }
    if (!heard) {
      setMic({ kind: "missed", heard: "" });
      return;
    }

    const now = targetRef.current;

    if (now.kind === "practice") {
      setMic({
        kind: "scored",
        accuracy: scoreLine(heard, now.line),
        heard,
        missed: missedWords(heard, now.line.native ?? now.line.translit ?? ""),
      });
      return;
    }

    const candidates = now.choices
      .map((choice, index) => ({ choice, index }))
      .filter((c) => Boolean(c.choice.native));
    const result = matchUtterance(
      heard,
      candidates.map((c) => c.choice)
    );
    if (result.index < 0) {
      setMic({ kind: "missed", heard });
      return;
    }
    const picked = candidates[result.index];
    setMic({
      kind: "scored",
      accuracy: result.accuracy,
      heard,
      missed: missedWords(
        heard,
        picked.choice.native ?? picked.choice.translit ?? ""
      ),
    });
    retireHint(HINTS.speak);
    answerRef.current?.(picked.index, result.accuracy, heard);
  }, [stopListening]);

  const finishRef = useRef(finishListening);
  useEffect(() => {
    finishRef.current = finishListening;
  }, [finishListening]);

  const beginListening = useCallback(async () => {
    if (!ready || utteranceRef.current || thinkingRef.current) return;
    if (shouldShowHint(HINTS.micPermission, 2)) {
      noteHintShown(HINTS.micPermission);
    }
    setMic({ kind: "starting" });
    heldSinceRef.current = performance.now();
    try {
      const u = new Utterance();
      utteranceRef.current = u;
      await u.start();
      // A release during the permission prompt already cleared the ref
      // and asked us to stop; do not reopen the meter behind it.
      if (utteranceRef.current !== u) return;
      setMic({ kind: "listening" });

      const sample = () => {
        setLevel(u.level());
        levelRaf.current = requestAnimationFrame(sample);
      };
      sample();

      timeoutRef.current = window.setTimeout(() => {
        void finishRef.current();
      }, MAX_UTTERANCE_MS);
    } catch {
      utteranceRef.current = null;
      setMic({
        kind: "error",
        message:
          "The microphone was blocked. Allow it in the address bar, or pick a reply.",
      });
    }
  }, [ready]);

  /* Hold V. ---------------------------------------------------------- */
  useEffect(() => {
    if (!ready || !sayable) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.code !== TALK_KEY || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName))) {
        return;
      }
      e.preventDefault();
      void beginListening();
    }
    function onKeyUp(e: KeyboardEvent) {
      if (e.code !== TALK_KEY) return;
      e.preventDefault();
      if (utteranceRef.current) void finishRef.current();
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [ready, sayable, beginListening]);

  /*
   * The "press V" hint is counted when it appears, because seeing it is the
   * point. The permission note is not: it explains what happens when you
   * first press the key, so counting it on sight meant tapping through two
   * npc beats spent it before the player had ever held the key, and the one
   * piece of copy explaining the browser prompt was gone by the time it
   * mattered. It is counted in beginListening instead.
   */
  const showPermissionNote = shouldShowHint(HINTS.micPermission, 2);
  useEffect(() => {
    if (!sayable || !ready) return;
    if (shouldShowHint(HINTS.speak)) noteHintShown(HINTS.speak);
    // Counted once per beat; the deps are that beat's own conditions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sayable, ready]);

  if (!sayable || !support) return null;

  if (!ready) {
    /*
     * Three reasons the microphone is unavailable, and only two of them
     * are the player's business.
     *
     * A browser that will not record, and a quota we have exhausted, both
     * explain something the player would otherwise blame on their own
     * pronunciation - worth saying out loud, and the second one says
     * explicitly that it is not their fault.
     *
     * "No key configured on the server" is ours, not theirs. On a build
     * without one that note would sit under every Kannada line in the
     * game, naming a vendor the player has never heard of, which reads as
     * a half-finished feature. Saying nothing leaves exactly the game that
     * was always intended without a microphone: tap to answer.
     */
    const reason = !support.recording
      ? "This browser will not record audio. Replies are tap-only here."
      : support.outOfQuota
      ? "Speaking is unavailable right now, and it is not your pronunciation. Replies are tap-only today."
      : null;
    if (!reason) return null;
    return (
      <p
        className={cn(
          "text-[10px] uppercase tracking-[0.15em] text-cream-dim",
          compact ? "mt-3" : "mt-4"
        )}
      >
        {reason}
      </p>
    );
  }

  const answering = target.kind === "answer";
  const statusId = `${idBase}-status`;
  const label =
    mic.kind === "starting"
      ? "Starting microphone..."
      : mic.kind === "listening"
      ? "Listening - release to send"
      : mic.kind === "thinking"
      ? "Working out what you said..."
      : answering
      ? "Hold to say it in Kannada"
      : "Hold to say this line in Kannada";

  return (
    <div
      className={cn(
        "rounded-sm border border-cream/10 bg-ink-soft/50",
        compact ? "mt-3 p-2.5" : "mt-4 p-3"
      )}
    >
      {/*
       * Everything this component says lived in ordinary <p>s, so a player
       * using a screen reader held the key, spoke, let go, and was told
       * nothing at all - they could not tell a dead microphone from a wrong
       * answer. The level meter proves we are listening visually and is
       * correctly aria-hidden; this is its spoken equivalent.
       */}
      <p id={statusId} className="sr-only" role="status" aria-live="polite">
        {mic.kind === "starting"
          ? "Starting microphone. If your browser asks, let go and click Allow."
          : mic.kind === "listening"
          ? "Listening. Release to send."
          : mic.kind === "thinking"
          ? "Working out what you said."
          : mic.kind === "scored"
          ? `Heard ${toLatin(mic.heard)}.${
              mic.missed.length > 0
                ? ` Lost ${mic.missed.map(toLatin).join(", ")}.`
                : ""
            }`
          : mic.kind === "missed"
          ? mic.heard
            ? `Heard ${toLatin(mic.heard)}. That is not one of these replies.`
            : "Nothing was recorded. Hold the key a little longer."
          : mic.kind === "error"
          ? mic.message
          : ""}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-keyshortcuts="V"
          aria-describedby={statusId}
          /*
           * Capture the pointer for the whole hold. Without it a finger
           * that drifts a few pixels off a 10px-tall button fires
           * pointerleave, which ended the recording mid-word - on the one
           * control in the app that a phone user has to hold down. With
           * capture, pointerup lands here wherever the finger has got to,
           * and pointerleave is not needed at all.
           */
          onPointerDown={(e) => {
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* Safari refuses capture on some synthetic events. */
            }
            void beginListening();
          }}
          onPointerUp={(e) => {
            e.preventDefault();
            if (utteranceRef.current) void finishRef.current();
          }}
          onPointerCancel={() => {
            if (utteranceRef.current) void finishRef.current();
          }}
          /*
           * Hold-to-talk was pointer-only, so the control a keyboard user
           * tabs to - and the one a screen reader reads out - did nothing at
           * all. Space and Enter now hold while held and send on release,
           * matching the V shortcut. Browsers repeat keydown while a key is
           * down, so ignore the repeats.
           */
          onKeyDown={(e) => {
            if (e.key !== " " && e.key !== "Enter") return;
            e.preventDefault();
            if (e.repeat) return;
            void beginListening();
          }}
          onKeyUp={(e) => {
            if (e.key !== " " && e.key !== "Enter") return;
            e.preventDefault();
            if (utteranceRef.current) void finishRef.current();
          }}
          onBlur={() => {
            if (utteranceRef.current) void finishRef.current();
          }}
          aria-disabled={mic.kind === "thinking"}
          className={cn(
            // touch-none and select-none: a hold on a phone was also a
            // scroll gesture and a text selection.
            "flex min-h-[2.75rem] touch-none select-none items-center gap-2 rounded-sm border px-4 py-2 text-[11px] uppercase tracking-[0.12em] transition",
            listening
              ? "border-accent bg-accent/20 text-accent"
              : "border-cream/25 bg-ink-soft text-cream-muted hover:border-accent/50 hover:text-accent",
            mic.kind === "thinking" && "opacity-60"
          )}
        >
          {/* No point advertising a keyboard shortcut on a phone. */}
          <span className="hidden sm:inline-flex">
            <Key tone={listening ? "accent" : "default"}>V</Key>
          </span>
          <span className={cn(mic.kind === "listening" && "mic-pulse")}>
            {label}
          </span>
        </button>

        {mic.kind === "listening" && <LevelMeter level={level} />}

        {answering && mic.kind === "idle" && (
          <span className="text-[10px] text-cream-dim">
            Worth more than tapping. Getting it wrong costs nothing.
          </span>
        )}
      </div>

      {showPermissionNote && mic.kind === "idle" && (
        <p className="mt-2 text-[10px] text-cream-dim">
          The first time, your browser will ask for the microphone. Let go,
          click Allow, then hold again. The clip is sent once to be
          transcribed and is not kept.
        </p>
      )}

      {mic.kind === "missed" && (
        <p className="mt-2 text-[10px] text-cream-dim">
          {mic.heard ? (
            <>
              Heard <Said text={mic.heard} />
              {answering
                ? " - that is not any of these. Try again, or tap a reply."
                : " - not quite this line yet."}
            </>
          ) : (
            "Did not catch anything. Hold the key a little longer."
          )}
        </p>
      )}

      {/*
       * The bands are the ones useChapterRun actually pays on (0.9 -> +2,
       * 0.7 -> +1). They used to be 0.75 and 0.5, so the game could say
       * "Close enough" and pay the same as "Nearly", and on an answer beat
       * it could say "Not quite yet" while awarding the reply in full.
       * When a word is genuinely missing, name it: coverage() has always
       * known which one, and throwing that away left the player to guess.
       */}
      {mic.kind === "scored" && (
        <p className="mt-2 text-[10px] text-cream-dim">
          {mic.accuracy >= 0.9
            ? "That would land anywhere."
            : mic.accuracy >= 0.7
            ? "Understood. A little rounder next time."
            : "Understood, but only just."}{" "}
          {mic.missed.length > 0 && (
            <>
              Lost{" "}
              {mic.missed.map((w, i) => (
                <span key={w + i}>
                  {i > 0 && ", "}
                  <Said text={w} />
                </span>
              ))}
              .{" "}
            </>
          )}
          Heard <Said text={mic.heard} />
        </p>
      )}

      {mic.kind === "error" && (
        <p className="mt-2 text-[10px] text-cream-dim">{mic.message}</p>
      )}
    </div>
  );
}

/**
 * Kannada with its reading attached.
 *
 * Everything the microphone says back used to be printed in Kannada
 * script and nothing else. The player this app is written for is still
 * learning to read that script, so "Heard ನಮಸ್ಕಾರ ಗುರು, ಉಂಗುಚೆ" told
 * them nothing they could check against what they had just said. The
 * reading goes in parentheses rather than under the line, because this
 * row is a status strip, not a dialogue box.
 */
function Said({ text }: { text: string }) {
  const latin = isKannada(text) ? toLatin(text) : null;
  return (
    <>
      <span lang="kn" className="font-kn text-cream-muted">{text}</span>
      {latin && <span className="text-cream-dim italic"> ({latin})</span>}
    </>
  );
}

/**
 * A live loudness bar.
 *
 * Silence that looks identical to a broken microphone is the single most
 * common way voice input loses a user's trust, so the bar moves with the
 * room even before a word is said.
 */
function LevelMeter({ level }: { level: number }) {
  const bars = 12;
  const lit = Math.round(level * bars);
  return (
    <span className="flex items-end gap-[2px]" aria-hidden>
      {Array.from({ length: bars }).map((_, i) => (
        <span
          key={i}
          className={cn(
            "w-[3px] rounded-[1px] transition-colors duration-75",
            i < lit ? "bg-accent" : "bg-cream/15"
          )}
          style={{ height: 4 + i }}
        />
      ))}
    </span>
  );
}
