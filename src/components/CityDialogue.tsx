"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { Chapter, PlayerChoice, VoiceProfile } from "@/lib/chapters/types";
import { useChapterRun, speechBonusFor } from "@/lib/chapters/useChapterRun";
import { withName } from "@/lib/chapters/text";
import { netFluency, type RunState } from "@/lib/player";
import { AudioButton } from "./AudioButton";
import { PixelPortrait } from "./PixelPortrait";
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
  /** Called once the chapter is recorded, so the city can advance the day. */
  onFinish: (run: RunState) => void;
  /** Called when the player leaves the box and goes back to walking. */
  onClose: () => void;
}

type MicState =
  | { kind: "idle" }
  | { kind: "listening" }
  | { kind: "thinking" }
  | { kind: "missed"; heard: string }
  | { kind: "practice"; accuracy: number; heard: string }
  | { kind: "error"; message: string };

/** Stop listening on our own after this, so a stuck pointer cannot hang. */
const MAX_UTTERANCE_MS = 15000;

/**
 * A whole chapter, played without leaving the street.
 *
 * Same content and the same scoring as the full-page reader: both call
 * `useChapterRun`. What is different is that you are standing in front of
 * the person, the box sits over the city, and you can answer by saying
 * the line out loud instead of tapping it.
 */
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
  /** Index of the choice a successful utterance landed on, for the flash. */
  const [matchedIdx, setMatchedIdx] = useState<number | null>(null);
  const utteranceRef = useRef<Utterance | null>(null);
  const timeoutRef = useRef<number | null>(null);

  const profilesById = useMemo(() => {
    const m: Record<string, VoiceProfile> = {};
    for (const p of voiceProfiles) m[p.id] = p;
    return m;
  }, [voiceProfiles]);

  useEffect(() => {
    let alive = true;
    probeSpeechSupport().then((s) => {
      if (alive) setSupport(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Reset the microphone chrome whenever the beat changes, so feedback
  // from the previous line never lingers over the next one.
  useEffect(() => {
    setMic({ kind: "idle" });
    setMatchedIdx(null);
  }, [beatIdx]);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      utteranceRef.current?.release();
    };
  }, []);

  const speechReady = Boolean(support?.recording && support?.transcription);

  /** Choices the player could plausibly say: the ones with Kannada in them. */
  const spokenChoices = useMemo(() => {
    if (!beat || beat.kind !== "choice") return [];
    return beat.choices
      .map((c, index) => ({ choice: c, index }))
      .filter((c) => Boolean(c.choice.native));
  }, [beat]);

  const stopListening = useCallback(async (): Promise<Blob | null> => {
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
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

  const beginListening = useCallback(async () => {
    if (!speechReady) return;
    setMatchedIdx(null);
    try {
      const u = new Utterance();
      utteranceRef.current = u;
      await u.start();
      setMic({ kind: "listening" });
      timeoutRef.current = window.setTimeout(() => {
        void finishListening();
      }, MAX_UTTERANCE_MS);
    } catch {
      utteranceRef.current = null;
      setMic({
        kind: "error",
        message: "No microphone. Tap a reply instead.",
      });
    }
    // finishListening is defined below; it is stable for our purposes
    // because it only reads refs and current beat state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speechReady]);

  /**
   * Stop recording, transcribe, and decide what the player said.
   *
   * On a choice beat the utterance picks a reply. On an NPC beat it is
   * pure practice: you repeat the line back and get told how close you
   * were, with nothing riding on it.
   */
  const finishListening = useCallback(async () => {
    const blob = await stopListening();
    if (!blob || blob.size === 0) {
      setMic({ kind: "idle" });
      return;
    }
    setMic({ kind: "thinking" });

    let heard = "";
    try {
      const res = await transcribe(blob);
      heard = res.transcript.trim();
    } catch {
      setMic({
        kind: "error",
        message: "Could not reach the listener. Tap a reply instead.",
      });
      return;
    }

    if (!heard) {
      setMic({ kind: "missed", heard: "" });
      return;
    }

    const current = chapter.beats[beatIdx];

    if (current?.kind === "npc") {
      setMic({
        kind: "practice",
        accuracy: scoreLine(heard, current),
        heard,
      });
      return;
    }

    if (current?.kind === "choice") {
      const candidates = current.choices
        .map((c, index) => ({ choice: c, index }))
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
      // Let the player see which line they said before the beat turns over.
      window.setTimeout(() => {
        applyChoice(picked.choice, picked.index, "spoken", {
          accuracy: result.accuracy,
          heard,
        });
      }, 700);
    }
  }, [stopListening, chapter, beatIdx, applyChoice]);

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
      <div className="pointer-events-auto max-h-full overflow-y-auto rounded-sm border-2 border-cream/25 bg-ink/95 p-3 shadow-[0_0_0_2px_#070706] sm:p-4">
        {/* progress through the day */}
        <div className="mb-3 h-0.5 w-full bg-ink-soft">
          <div
            className="h-full bg-accent transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>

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
            {beat.prompt && (
              <p className="text-[10px] uppercase tracking-[0.2em] text-cream-dim">
                {withName(beat.prompt, playerName)}
              </p>
            )}
            <div className="mt-2 flex flex-col gap-1.5">
              {beat.choices.map((c, i) => (
                <ChoiceRow
                  key={i}
                  choice={c}
                  index={i}
                  playerName={playerName}
                  matched={matchedIdx === i}
                  dimmed={matchedIdx !== null && matchedIdx !== i}
                  onPick={() => applyChoice(c, i)}
                />
              ))}
            </div>
          </div>
        )}

        {/* microphone row ------------------------------------------- */}
        <MicRow
          state={mic}
          ready={speechReady}
          support={support}
          mode={beat.kind === "choice" ? "answer" : "practice"}
          sayable={
            beat.kind === "choice"
              ? spokenChoices.length > 0
              : beat.kind === "npc" && Boolean(beat.native)
          }
          onStart={beginListening}
          onStop={finishListening}
        />

        {beat.kind === "npc" && (
          <button
            onClick={advance}
            className="mt-3 rounded-sm bg-accent px-4 py-2 text-xs font-medium uppercase tracking-[0.12em] text-ink transition hover:bg-accent-deep"
          >
            Continue
          </button>
        )}

        <button
          onClick={onClose}
          title="Leaves the conversation. The day is only recorded when you finish it."
          className="ml-3 text-[10px] uppercase tracking-[0.18em] text-cream-dim transition hover:text-cream"
        >
          Walk away
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function ChoiceRow({
  choice,
  index,
  playerName,
  matched,
  dimmed,
  onPick,
}: {
  choice: PlayerChoice;
  index: number;
  playerName: string;
  matched: boolean;
  dimmed: boolean;
  onPick: () => void;
}) {
  return (
    <button
      onClick={onPick}
      className={cn(
        "rounded-sm border px-3 py-2 text-left transition",
        matched
          ? "border-accent bg-accent/15"
          : "border-cream/10 bg-ink-soft hover:border-accent/40 hover:bg-ink-muted",
        dimmed && "opacity-40"
      )}
    >
      <span className="mr-2 text-[10px] text-cream-dim">{index + 1}</span>
      {choice.native && (
        <span className="font-kn text-base text-cream">
          {withName(choice.native, playerName)}
        </span>
      )}
      {choice.translit && (
        <span className="ml-2 text-[10px] italic text-cream-dim">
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
    </button>
  );
}

function MicRow({
  state,
  ready,
  support,
  mode,
  sayable,
  onStart,
  onStop,
}: {
  state: MicState;
  ready: boolean;
  support: SpeechSupport | null;
  mode: "answer" | "practice";
  sayable: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  if (!sayable) return null;

  if (support && !ready) {
    // Say why once, quietly, and never block play on it.
    const why = !support.recording
      ? "This browser will not record audio."
      : "Speech needs a Sarvam key on the server.";
    return (
      <p className="mt-3 text-[10px] uppercase tracking-[0.15em] text-cream-dim">
        {why}
      </p>
    );
  }

  if (!support) return null;

  const listening = state.kind === "listening";
  const thinking = state.kind === "thinking";

  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button
        onPointerDown={(e) => {
          e.preventDefault();
          onStart();
        }}
        onPointerUp={(e) => {
          e.preventDefault();
          if (listening) onStop();
        }}
        onPointerLeave={() => {
          if (listening) onStop();
        }}
        disabled={thinking}
        className={cn(
          "rounded-sm border px-3 py-2 text-[10px] uppercase tracking-[0.14em] transition",
          listening
            ? "border-accent bg-accent/20 text-accent"
            : "border-cream/25 bg-ink-soft text-cream-muted hover:border-accent/50 hover:text-accent",
          thinking && "opacity-60"
        )}
      >
        {listening
          ? "Listening - let go when done"
          : thinking
          ? "Listening back..."
          : mode === "answer"
          ? "Hold to say it"
          : "Hold to repeat it"}
      </button>

      {state.kind === "missed" && (
        <p className="text-[10px] text-cream-dim">
          {state.heard
            ? `Heard "${state.heard}" - not quite any of these.`
            : "Did not catch that."}
        </p>
      )}
      {state.kind === "practice" && (
        <p className="text-[10px] text-cream-dim">
          {state.accuracy >= 0.75
            ? "Close enough. That would land."
            : state.accuracy >= 0.5
            ? "Nearly. Say it once more."
            : `Heard "${state.heard}".`}
        </p>
      )}
      {state.kind === "error" && (
        <p className="text-[10px] text-cream-dim">{state.message}</p>
      )}
      {mode === "answer" && state.kind === "idle" && (
        <p className="text-[10px] text-cream-dim">
          Saying it is worth more than tapping it.
        </p>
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

        <div className="mt-3 flex flex-wrap gap-4">
          <Stat label="Fluency" value={netF} note={hintCost > 0 ? `-${hintCost} hints` : undefined} />
          <Stat label="Vibes" value={vibes} />
          {spokenCount > 0 && (
            <Stat
              label="Spoken"
              value={spokenCount}
              note={speechBonus > 0 ? `+${speechBonus} fluency` : undefined}
            />
          )}
          {run && (
            <Stat label="Run" value={netFluency(run) + run.totalVibes} />
          )}
        </div>

        <button
          onClick={onClose}
          className="mt-4 rounded-sm bg-accent px-4 py-2 text-xs font-medium uppercase tracking-[0.12em] text-ink transition hover:bg-accent-deep"
        >
          Back to the street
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

export { speechBonusFor };
