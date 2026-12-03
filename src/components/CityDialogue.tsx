"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { Chapter, PlayerChoice, VoiceProfile } from "@/lib/chapters/types";
import { useChapterRun } from "@/lib/chapters/useChapterRun";
import { withName } from "@/lib/chapters/text";
import { netFluency, type RunState } from "@/lib/player";
import { HINTS, noteHintShown, retireHint, shouldShowHint } from "@/lib/tutorial";
import { AudioButton } from "./AudioButton";
import { PixelPortrait } from "./PixelPortrait";
import { AdvanceCaret, Key } from "./ui/Key";
import {
  matchUtterance,
  probeSpeechSupport,
  scoreLine,
  transcribe,
  Utterance,
  type SpeechSupport,
} from "@/lib/speech";

interface Props {
  chapter: Chapter;
  voiceProfiles: VoiceProfile[];
  playerName: string;
  onFinish: (run: RunState) => void;
  onClose: () => void;
}

/**
 * Microphone states.
 *
 * "starting" is its own state on purpose: the gap between pressing and
 * actually recording is where a user says the first syllable into
 * nothing and concludes the feature is broken.
 */
type MicState =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "listening" }
  | { kind: "thinking" }
  | { kind: "missed"; heard: string }
  | { kind: "practice"; accuracy: number; heard: string }
  | { kind: "error"; message: string };

/** Stop listening on our own after this, so a stuck key cannot hang. */
const MAX_UTTERANCE_MS = 15000;
/** Push-to-talk key. Shown on the button, never only in a help screen. */
const TALK_KEY = "KeyV";

export function CityDialogue({
  chapter,
  voiceProfiles,
  playerName,
  onFinish,
  onClose,
}: Props) {
  const run = useChapterRun(chapter, { onComplete: onFinish });
  const {
    beat,
    beatIdx,
    tier,
    progress,
    done,
    fluency,
    vibes,
    hintCost,
    speechBonus,
    spoken,
    isRevealed,
    reveal,
    advance,
    applyChoice,
  } = run;

  const [support, setSupport] = useState<SpeechSupport | null>(null);
  const [mic, setMic] = useState<MicState>({ kind: "idle" });
  const [level, setLevel] = useState(0);
  /** Which reply the keyboard cursor is on. */
  const [cursor, setCursor] = useState(0);
  /** Reply a successful utterance landed on, highlighted before it applies. */
  const [matchedIdx, setMatchedIdx] = useState<number | null>(null);

  const utteranceRef = useRef<Utterance | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const levelRaf = useRef(0);

  const profilesById = useMemo(() => {
    const m: Record<string, VoiceProfile> = {};
    for (const p of voiceProfiles) m[p.id] = p;
    return m;
  }, [voiceProfiles]);

  useEffect(() => {
    let alive = true;
    probeSpeechSupport().then((s) => alive && setSupport(s));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setMic({ kind: "idle" });
    setMatchedIdx(null);
    setCursor(0);
  }, [beatIdx]);

  useEffect(
    () => () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      cancelAnimationFrame(levelRaf.current);
      utteranceRef.current?.release();
    },
    []
  );

  const speechReady = Boolean(support?.recording && support?.transcription);
  const choices = beat?.kind === "choice" ? beat.choices : null;
  const sayableCount = choices
    ? choices.filter((c) => c.native).length
    : beat?.kind === "npc" && beat.native
    ? 1
    : 0;
  const listening = mic.kind === "listening" || mic.kind === "starting";
  const busy = listening || mic.kind === "thinking";

  /* ------------------------------------------------------------------ */
  /* speech                                                              */
  /* ------------------------------------------------------------------ */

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
    } catch {
      setMic({
        kind: "error",
        message: "Could not reach the listener. Pick a reply instead.",
      });
      return;
    }
    if (!heard) {
      setMic({ kind: "missed", heard: "" });
      return;
    }

    const current = chapter.beats[beatIdx];

    if (current?.kind === "npc") {
      setMic({ kind: "practice", accuracy: scoreLine(heard, current), heard });
      return;
    }

    if (current?.kind === "choice") {
      const candidates = current.choices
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
      setMatchedIdx(picked.index);
      setMic({ kind: "idle" });
      retireHint(HINTS.speak);
      window.setTimeout(() => {
        applyChoice(picked.choice, picked.index, "spoken", {
          accuracy: result.accuracy,
          heard,
        });
      }, 750);
    }
  }, [stopListening, chapter, beatIdx, applyChoice]);

  const finishRef = useRef(finishListening);
  useEffect(() => {
    finishRef.current = finishListening;
  }, [finishListening]);

  const beginListening = useCallback(async () => {
    if (!speechReady || utteranceRef.current) return;
    setMatchedIdx(null);
    setMic({ kind: "starting" });
    retireHint(HINTS.micPermission, 2);
    try {
      const u = new Utterance();
      utteranceRef.current = u;
      await u.start();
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
        message: "No microphone available. Pick a reply instead.",
      });
    }
  }, [speechReady]);

  /* ------------------------------------------------------------------ */
  /* keyboard                                                            */
  /* ------------------------------------------------------------------ */

  const pick = useCallback(
    (index: number) => {
      if (!choices || busy) return;
      const choice = choices[index];
      if (!choice) return;
      retireHint(HINTS.choose);
      applyChoice(choice, index);
    },
    [choices, busy, applyChoice]
  );

  useEffect(() => {
    if (done) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.code === TALK_KEY && !e.repeat) {
        e.preventDefault();
        if (speechReady && sayableCount > 0 && !busy) void beginListening();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (busy) return;

      if (choices) {
        if (e.key === "ArrowDown" || e.code === "KeyS") {
          e.preventDefault();
          setCursor((c) => (c + 1) % choices.length);
          return;
        }
        if (e.key === "ArrowUp" || e.code === "KeyW") {
          e.preventDefault();
          setCursor((c) => (c - 1 + choices.length) % choices.length);
          return;
        }
        const n = Number(e.key);
        if (Number.isInteger(n) && n >= 1 && n <= choices.length) {
          e.preventDefault();
          pick(n - 1);
          return;
        }
        if (e.key === "Enter" || e.code === "Space") {
          e.preventDefault();
          pick(cursor);
          return;
        }
        return;
      }

      if (e.key === "Enter" || e.code === "Space") {
        e.preventDefault();
        retireHint(HINTS.advance);
        advance();
      }
    }

    function onKeyUp(e: KeyboardEvent) {
      if (e.code === TALK_KEY) {
        e.preventDefault();
        if (utteranceRef.current) void finishRef.current();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [
    done,
    choices,
    cursor,
    busy,
    speechReady,
    sayableCount,
    beginListening,
    advance,
    pick,
    onClose,
  ]);

  /* ------------------------------------------------------------------ */

  if (done) {
    return (
      <DayCard
        chapter={chapter}
        fluency={fluency}
        vibes={vibes}
        hintCost={hintCost}
        speechBonus={speechBonus}
        spokenCount={spoken.length}
        run={run.finalRun}
        onClose={onClose}
      />
    );
  }
  if (!beat) return null;

  const speaker = beat.kind === "npc" ? profilesById[beat.speakerId] : undefined;

  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-end p-2 sm:p-3">
      <div className="pointer-events-auto max-h-full overflow-y-auto rounded-sm border-2 border-cream/25 bg-ink/95 shadow-[0_0_0_2px_#070706]">
        <div className="h-0.5 w-full bg-ink-soft">
          <div
            className="h-full bg-accent transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="p-3 sm:p-4">
          {beat.kind === "npc" && (
            <div className="flex gap-3">
              <PixelPortrait speakerId={beat.speakerId} scale={2} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-accent">
                    {speaker?.name ?? beat.speakerId}
                  </p>
                  <AudioButton src={beat.audio} autoPlay size="sm" />
                </div>
                {beat.beat && (
                  <p className="mt-1 text-[10px] italic text-cream-dim">
                    {withName(beat.beat, playerName)}
                  </p>
                )}
                <p className="font-kn mt-2 text-xl leading-snug text-cream">
                  {beat.native}
                </p>
                <p className="mt-0.5 text-xs italic text-cream-dim">
                  {beat.translit}
                </p>
                {tier === 1 || isRevealed(beatIdx) ? (
                  <p className="mt-1.5 text-sm text-cream-muted">
                    {withName(beat.en, playerName)}
                  </p>
                ) : (
                  <button
                    onClick={() => reveal(beatIdx)}
                    className="mt-1.5 text-[10px] uppercase tracking-[0.16em] text-cream-dim transition hover:text-accent"
                  >
                    Show meaning &middot; costs fluency
                  </button>
                )}
              </div>
            </div>
          )}

          {beat.kind === "choice" && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] uppercase tracking-[0.2em] text-cream-dim">
                  {beat.prompt ? withName(beat.prompt, playerName) : "You say:"}
                </p>
                <p className="flex items-center gap-1.5 text-[10px] text-cream-dim">
                  <Key>&uarr;</Key>
                  <Key>&darr;</Key>
                  <span>move</span>
                  <Key tone="accent">Enter</Key>
                  <span>say it</span>
                </p>
              </div>

              <div className="mt-2 flex flex-col gap-1.5">
                {beat.choices.map((c, i) => (
                  <ChoiceRow
                    key={i}
                    choice={c}
                    index={i}
                    playerName={playerName}
                    selected={cursor === i}
                    matched={matchedIdx === i}
                    dimmed={matchedIdx !== null && matchedIdx !== i}
                    onHover={() => setCursor(i)}
                    onPick={() => pick(i)}
                  />
                ))}
              </div>
            </div>
          )}

          <MicRow
            state={mic}
            level={level}
            ready={speechReady}
            support={support}
            mode={beat.kind === "choice" ? "answer" : "practice"}
            sayable={sayableCount > 0}
            onStart={beginListening}
            onStop={() => void finishRef.current()}
          />
        </div>

        {/* Footer: what the player can do, right where they are doing it. */}
        <div className="flex items-center justify-between gap-3 border-t border-cream/10 px-3 py-2 sm:px-4">
          <div className="flex items-center gap-2">
            {beat.kind === "npc" ? (
              <button
                onClick={() => {
                  retireHint(HINTS.advance);
                  advance();
                }}
                className="flex items-center gap-2 rounded-sm bg-accent px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink transition hover:bg-accent-deep"
              >
                <span>Continue</span>
                <Key className="border-ink/30 bg-ink/20 text-ink">Enter</Key>
              </button>
            ) : (
              <span className="text-[10px] uppercase tracking-[0.15em] text-cream-dim">
                Choose a reply
              </span>
            )}
            <button
              onClick={onClose}
              title="Leaves the conversation. The day is only recorded when you finish it."
              className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.15em] text-cream-dim transition hover:text-cream"
            >
              <Key>Esc</Key>
              <span>Walk away</span>
            </button>
          </div>
          {beat.kind === "npc" && <AdvanceCaret />}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function ChoiceRow({
  choice,
  index,
  playerName,
  selected,
  matched,
  dimmed,
  onHover,
  onPick,
}: {
  choice: PlayerChoice;
  index: number;
  playerName: string;
  selected: boolean;
  matched: boolean;
  dimmed: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  return (
    <button
      onClick={onPick}
      onMouseEnter={onHover}
      onFocus={onHover}
      className={cn(
        "flex w-full items-start gap-2 rounded-sm border px-2.5 py-2 text-left transition",
        matched
          ? "border-accent bg-accent/20"
          : selected
          ? "border-accent/70 bg-ink-muted"
          : "border-cream/10 bg-ink-soft hover:border-accent/40",
        dimmed && "opacity-40"
      )}
    >
      {/* Selection cursor: the player should never have to guess which
          line Enter is about to commit them to. */}
      <span
        className={cn(
          "mt-0.5 w-3 shrink-0 text-xs",
          selected && !matched ? "cursor-nudge text-accent" : "text-transparent"
        )}
      >
        &#9654;
      </span>
      <Key
        tone={selected || matched ? "accent" : "default"}
        className="mt-0.5 shrink-0"
      >
        {index + 1}
      </Key>
      <span className="min-w-0 flex-1">
        {choice.native && (
          <span className="font-kn block text-base leading-snug text-cream">
            {withName(choice.native, playerName)}
          </span>
        )}
        {choice.translit && (
          <span className="block text-[10px] italic text-cream-dim">
            {choice.translit}
          </span>
        )}
        <span
          className={cn(
            "block text-xs",
            choice.native ? "mt-0.5 text-cream-muted" : "text-cream"
          )}
        >
          {withName(choice.en, playerName)}
        </span>
      </span>
      {choice.native && (
        <span className="mt-0.5 shrink-0 text-[9px] uppercase tracking-[0.12em] text-cream-dim">
          sayable
        </span>
      )}
    </button>
  );
}

/* -------------------------------------------------------------------------- */

function LevelMeter({ level }: { level: number }) {
  const bars = 12;
  const lit = Math.round(level * bars);
  return (
    <span className="flex items-end gap-[2px]" aria-hidden>
      {Array.from({ length: bars }).map((_, i) => (
        <span
          key={i}
          className={cn(
            "w-[3px] rounded-[1px] transition-[height,background-color] duration-75",
            i < lit ? "bg-accent" : "bg-cream/15"
          )}
          style={{ height: 4 + i }}
        />
      ))}
    </span>
  );
}

function MicRow({
  state,
  level,
  ready,
  support,
  mode,
  sayable,
  onStart,
  onStop,
}: {
  state: MicState;
  level: number;
  ready: boolean;
  support: SpeechSupport | null;
  mode: "answer" | "practice";
  sayable: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  /**
   * The permission note is a one-off reassurance, not a status line, so
   * it is counted the moment it appears rather than when the microphone
   * is first used. Left on the use counter it would sit under every
   * single beat of a player who never presses the key.
   */
  const firstTime = shouldShowHint(HINTS.micPermission, 2);
  const showSpeakHint = shouldShowHint(HINTS.speak);

  useEffect(() => {
    if (!sayable || !ready) return;
    if (showSpeakHint) noteHintShown(HINTS.speak);
    if (firstTime) noteHintShown(HINTS.micPermission);
    // Counted once per beat: the deps are the beat's own conditions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sayable, ready]);

  if (!sayable || !support) return null;

  if (!ready) {
    return (
      <p className="mt-3 text-[10px] uppercase tracking-[0.15em] text-cream-dim">
        {!support.recording
          ? "This browser will not record audio. Replies are tap-only here."
          : "Speaking needs a Sarvam key on the server. Replies are tap-only here."}
      </p>
    );
  }

  const listening = state.kind === "listening";
  const starting = state.kind === "starting";
  const thinking = state.kind === "thinking";

  const label = starting
    ? "Starting microphone..."
    : listening
    ? "Listening - release to send"
    : thinking
    ? "Working out what you said..."
    : mode === "answer"
    ? "Hold to say it in Kannada"
    : "Hold to practice this line";

  return (
    <div className="mt-3 rounded-sm border border-cream/10 bg-ink-soft/50 p-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          onPointerDown={(e) => {
            e.preventDefault();
            onStart();
          }}
          onPointerUp={(e) => {
            e.preventDefault();
            if (listening || starting) onStop();
          }}
          onPointerLeave={() => {
            if (listening || starting) onStop();
          }}
          disabled={thinking}
          className={cn(
            "flex items-center gap-2 rounded-sm border px-3 py-2 text-[10px] uppercase tracking-[0.12em] transition",
            listening || starting
              ? "border-accent bg-accent/20 text-accent"
              : "border-cream/25 bg-ink-soft text-cream-muted hover:border-accent/50 hover:text-accent",
            thinking && "opacity-60"
          )}
        >
          <Key tone={listening || starting ? "accent" : "default"}>V</Key>
          <span className={cn(listening && "mic-pulse")}>{label}</span>
        </button>

        {listening && <LevelMeter level={level} />}

        {mode === "answer" && state.kind === "idle" && (
          <span className="text-[10px] text-cream-dim">
            Worth more than tapping. Getting it wrong costs nothing.
          </span>
        )}
      </div>

      {firstTime && state.kind === "idle" && (
        <p className="mt-2 text-[10px] text-cream-dim">
          Your browser will ask for the microphone the first time. The clip is
          sent once to be transcribed and is not kept.
        </p>
      )}

      {state.kind === "missed" && (
        <p className="mt-2 text-[10px] text-cream-dim">
          {state.heard ? (
            <>
              Heard <span className="font-kn text-cream-muted">{state.heard}</span>
              {" - that is not any of these. Try again, or tap a reply."}
            </>
          ) : (
            "Did not catch anything. Hold the key a little longer."
          )}
        </p>
      )}

      {state.kind === "practice" && (
        <p className="mt-2 text-[10px] text-cream-dim">
          {state.accuracy >= 0.75
            ? "Close enough. That would land."
            : state.accuracy >= 0.5
            ? "Nearly. Once more."
            : "Not quite yet."}{" "}
          Heard <span className="font-kn text-cream-muted">{state.heard}</span>
        </p>
      )}

      {state.kind === "error" && (
        <p className="mt-2 text-[10px] text-cream-dim">{state.message}</p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function DayCard({
  chapter,
  fluency,
  vibes,
  hintCost,
  speechBonus,
  spokenCount,
  run,
  onClose,
}: {
  chapter: Chapter;
  fluency: number;
  vibes: number;
  hintCost: number;
  speechBonus: number;
  spokenCount: number;
  run: RunState | null;
  onClose: () => void;
}) {
  /**
   * The scorecard deliberately ignores the keyboard for a moment.
   *
   * The last beat is dismissed with the same key that closes this card.
   * Without the delay a player tapping through a conversation never sees
   * what the day cost them: the keypress that ended it also ends this.
   */
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setArmed(true), 500);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!armed) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Enter" || e.code === "Space" || e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [armed, onClose]);

  const netF = fluency + speechBonus - hintCost;
  const score = netF + vibes;
  const verdict =
    score >= 12
      ? "Clean. They'll remember the right things about you."
      : score >= 6
      ? "You stayed in it."
      : "Rough day. Tomorrow's a new one.";

  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-end p-2 sm:p-3">
      <div className="pointer-events-auto max-h-full overflow-y-auto rounded-sm border-2 border-cream/25 bg-ink/95 p-4 shadow-[0_0_0_2px_#070706]">
        <p className="text-[10px] uppercase tracking-[0.2em] text-cream-dim">
          Day {chapter.day} complete
        </p>
        <p className="serif mt-1 text-2xl text-cream">{chapter.title}</p>
        <p className="serif mt-1 text-sm italic text-cream-muted">{verdict}</p>

        <div className="mt-3 flex flex-wrap gap-5">
          <Stat
            label="Fluency"
            value={netF}
            note={hintCost > 0 ? `-${hintCost} hints` : undefined}
          />
          <Stat label="Vibes" value={vibes} />
          {spokenCount > 0 && (
            <Stat
              label="Spoken"
              value={spokenCount}
              note={speechBonus > 0 ? `+${speechBonus} fluency` : undefined}
            />
          )}
          {run && <Stat label="Run" value={netFluency(run) + run.totalVibes} />}
        </div>

        <button
          onClick={onClose}
          className="mt-4 flex items-center gap-2 rounded-sm bg-accent px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink transition hover:bg-accent-deep"
        >
          <span>Back to the street</span>
          <Key className="border-ink/30 bg-ink/20 text-ink">Enter</Key>
        </button>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  note,
}: {
  label: string;
  value: number;
  note?: string;
}) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-[0.18em] text-cream-dim">
        {label}
      </p>
      <p className="serif text-xl text-cream">{value}</p>
      {note && <p className="text-[9px] italic text-cream-dim">{note}</p>}
    </div>
  );
}
