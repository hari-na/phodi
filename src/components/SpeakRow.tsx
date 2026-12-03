"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { PlayerChoice } from "@/lib/chapters/types";
import { HINTS, noteHintShown, retireHint, shouldShowHint } from "@/lib/tutorial";
import { Key } from "./ui/Key";
import {
  matchUtterance,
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
  | { kind: "scored"; accuracy: number; heard: string }
  | { kind: "error"; message: string };

/** Stop listening on our own after this, so a stuck key cannot hang. */
const MAX_UTTERANCE_MS = 15000;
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
  const [mic, setMic] = useState<MicState>({ kind: "idle" });
  const [level, setLevel] = useState(0);

  const utteranceRef = useRef<Utterance | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const levelRaf = useRef(0);

  const sayable =
    target.kind === "answer"
      ? target.choices.some((c) => c.native)
      : Boolean(target.line.native);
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
    const blob = await stopListening();
    if (!blob || blob.size === 0) {
      setMic({ kind: "idle" });
      return;
    }
    setMic({ kind: "thinking" });

    let heard = "";
    try {
      heard = (await transcribe(blob)).transcript.trim();
    } catch (err) {
      setMic({ kind: "error", message: failureMessage(err) });
      return;
    }
    if (!heard) {
      setMic({ kind: "missed", heard: "" });
      return;
    }

    const now = targetRef.current;

    if (now.kind === "practice") {
      setMic({ kind: "scored", accuracy: scoreLine(heard, now.line), heard });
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
    setMic({ kind: "scored", accuracy: result.accuracy, heard });
    retireHint(HINTS.speak);
    answerRef.current?.(picked.index, result.accuracy, heard);
  }, [stopListening]);

  const finishRef = useRef(finishListening);
  useEffect(() => {
    finishRef.current = finishListening;
  }, [finishListening]);

  const beginListening = useCallback(async () => {
    if (!ready || utteranceRef.current) return;
    setMic({ kind: "starting" });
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

  /* The hint is counted when it appears, not when it is obeyed. ------ */
  const showPermissionNote = shouldShowHint(HINTS.micPermission, 2);
  useEffect(() => {
    if (!sayable || !ready) return;
    if (shouldShowHint(HINTS.speak)) noteHintShown(HINTS.speak);
    if (showPermissionNote) noteHintShown(HINTS.micPermission);
    // Counted once per beat; the deps are that beat's own conditions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sayable, ready]);

  if (!sayable || !support) return null;

  if (!ready) {
    return (
      <p
        className={cn(
          "text-[10px] uppercase tracking-[0.15em] text-cream-dim",
          compact ? "mt-3" : "mt-4"
        )}
      >
        {!support.recording
          ? "This browser will not record audio. Replies are tap-only here."
          : "Speaking needs a Sarvam key on the server. Replies are tap-only here."}
      </p>
    );
  }

  const answering = target.kind === "answer";
  const label =
    mic.kind === "starting"
      ? "Starting microphone..."
      : mic.kind === "listening"
      ? "Listening - release to send"
      : mic.kind === "thinking"
      ? "Working out what you said..."
      : answering
      ? "Hold to say it in Kannada"
      : "Hold to practice this line";

  return (
    <div
      className={cn(
        "rounded-sm border border-cream/10 bg-ink-soft/50",
        compact ? "mt-3 p-2.5" : "mt-4 p-3"
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            void beginListening();
          }}
          onPointerUp={(e) => {
            e.preventDefault();
            if (utteranceRef.current) void finishRef.current();
          }}
          onPointerLeave={() => {
            if (utteranceRef.current) void finishRef.current();
          }}
          disabled={mic.kind === "thinking"}
          className={cn(
            "flex items-center gap-2 rounded-sm border px-3 py-2 text-[10px] uppercase tracking-[0.12em] transition",
            listening
              ? "border-accent bg-accent/20 text-accent"
              : "border-cream/25 bg-ink-soft text-cream-muted hover:border-accent/50 hover:text-accent",
            mic.kind === "thinking" && "opacity-60"
          )}
        >
          <Key tone={listening ? "accent" : "default"}>V</Key>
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
          Your browser will ask for the microphone the first time. Keep holding
          while you answer it. The clip is sent once to be transcribed and is
          not kept.
        </p>
      )}

      {mic.kind === "missed" && (
        <p className="mt-2 text-[10px] text-cream-dim">
          {mic.heard ? (
            <>
              Heard <span className="font-kn text-cream-muted">{mic.heard}</span>
              {answering
                ? " - that is not any of these. Try again, or tap a reply."
                : " - not quite this line yet."}
            </>
          ) : (
            "Did not catch anything. Hold the key a little longer."
          )}
        </p>
      )}

      {mic.kind === "scored" && (
        <p className="mt-2 text-[10px] text-cream-dim">
          {mic.accuracy >= 0.75
            ? "Close enough. That would land."
            : mic.accuracy >= 0.5
            ? "Nearly. Once more."
            : "Not quite yet."}{" "}
          Heard <span className="font-kn text-cream-muted">{mic.heard}</span>
        </p>
      )}

      {mic.kind === "error" && (
        <p className="mt-2 text-[10px] text-cream-dim">{mic.message}</p>
      )}
    </div>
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
