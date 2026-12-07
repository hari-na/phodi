"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { Chapter, PlayerChoice, VoiceProfile } from "@/lib/chapters/types";
import { useChapterRun } from "@/lib/chapters/useChapterRun";
import { stageDirection, withName } from "@/lib/chapters/text";
import { choiceOrder } from "@/lib/chapters/choiceOrder";
import {
  netFluency,
  type ChoicePickRecord,
  type RunState,
} from "@/lib/player";
import { HINTS, retireHint } from "@/lib/tutorial";
import { AudioButton } from "./AudioButton";
import { SPEECH_INPUT } from "@/lib/features";
import { PixelPortrait } from "./PixelPortrait";
import { AdvanceCaret, Key } from "./ui/Key";
import { SpeakRow, type SpeakTarget } from "./SpeakRow";
import { ScoreRow, TeachingPanels } from "./DayTeaching";

interface Props {
  chapter: Chapter;
  voiceProfiles: VoiceProfile[];
  playerName: string;
  onFinish: (run: RunState) => void;
  onClose: () => void;
}

export function CityDialogue({
  chapter,
  voiceProfiles,
  playerName,
  onFinish,
  onClose,
}: Props) {
  const run = useChapterRun(chapter, { onComplete: onFinish });
  /** True once the player has asked to leave and not yet confirmed. */
  const [confirmLeave, setConfirmLeave] = useState(false);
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

  /**
   * Which ROW the keyboard cursor is on, not which choice. The replies
   * are drawn in a shuffled order (see `choiceOrder`), so the cursor has
   * to move down the list the player can see; `order[cursor]` is the
   * choice it is actually pointing at.
   */
  const [cursor, setCursor] = useState(0);
  /** Reply a successful utterance landed on, highlighted before it applies. */
  const [matchedIdx, setMatchedIdx] = useState<number | null>(null);
  /** True while the microphone is live, so Enter does not fire mid-answer. */
  const [micBusy, setMicBusy] = useState(false);

  const profilesById = useMemo(() => {
    const m: Record<string, VoiceProfile> = {};
    for (const p of voiceProfiles) m[p.id] = p;
    return m;
  }, [voiceProfiles]);

  useEffect(() => {
    setMatchedIdx(null);
    setCursor(0);
  }, [beatIdx]);

  const choices = beat?.kind === "choice" ? beat.choices : null;
  const busy = micBusy;

  /**
   * Render order only. The content is authored best-answer-first, which
   * makes every beat a quiz with the answer circled; the scoring, the
   * pick records and the speech matcher all still work in the authored
   * order. `order[slot]` is the real index of the row drawn at `slot`.
   */
  const order = useMemo(
    () => choiceOrder(chapter.id, beatIdx, choices?.length ?? 0),
    [chapter.id, beatIdx, choices?.length]
  );

  /**
   * A spoken reply is shown landing on its row before it is applied.
   *
   * Going straight from "listening" to the next beat gives the player no
   * confirmation of what the game thought they said, which is the one
   * thing they most want to know when they are not sure of the words.
   */
  const applySpoken = useCallback(
    (index: number, accuracy: number, heard: string) => {
      const picked = choices?.[index];
      if (!picked) return;
      setMatchedIdx(index);
      window.setTimeout(() => {
        applyChoice(picked, index, "spoken", { accuracy, heard });
      }, 750);
    },
    [choices, applyChoice]
  );

  const speakTarget: SpeakTarget | null = choices
    ? { kind: "answer", choices }
    : beat?.kind === "npc"
    ? { kind: "practice", line: beat }
    : null;

  /* ------------------------------------------------------------------ */
  /* keyboard                                                            */
  /* ------------------------------------------------------------------ */

  /** @param slot position in the drawn list, not the index in `choices`. */
  const pick = useCallback(
    (slot: number) => {
      if (!choices || busy) return;
      const index = order[slot];
      const choice = index === undefined ? undefined : choices[index];
      if (!choice) return;
      retireHint(HINTS.choose);
      applyChoice(choice, index);
    },
    [choices, order, busy, applyChoice]
  );

  useEffect(() => {
    if (done) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        /*
         * Escape used to abandon the day on the first press, warned
         * only by a title tooltip on the button beside it. The run
         * lives in component state and is recorded on the last beat,
         * so this is destructive and reflexive at the same time. Ask,
         * then let the second press through.
         */
        if (confirmLeave) onClose();
        else setConfirmLeave(true);
        return;
      }
      if (confirmLeave && e.key !== "Escape") setConfirmLeave(false);
      // While the microphone is live every other key is the player
      // fumbling, not answering: swallow it rather than advancing the
      // conversation out from under them.
      if (busy) return;

      if (choices) {
        if (e.key === "ArrowDown" || e.code === "KeyS") {
          e.preventDefault();
          setCursor((c) => (c + 1) % order.length);
          return;
        }
        if (e.key === "ArrowUp" || e.code === "KeyW") {
          e.preventDefault();
          setCursor((c) => (c - 1 + order.length) % order.length);
          return;
        }
        const n = Number(e.key);
        if (Number.isInteger(n) && n >= 1 && n <= order.length) {
          e.preventDefault();
          pick(n - 1);
          return;
        }
        if (e.key === "Enter" || e.code === "Space") {
          e.preventDefault();
          pick(cursor);
        }
        return;
      }

      if (e.key === "Enter" || e.code === "Space") {
        e.preventDefault();
        retireHint(HINTS.advance);
        advance();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [done, choices, order, cursor, busy, advance, pick, onClose, confirmLeave]);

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
        flags={run.flags}
        picks={run.pickList}
        playerName={playerName}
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
                {stageDirection(beat, run.flags) && (
                  <p className="mt-1 text-[10px] italic text-cream-dim">
                    {withName(stageDirection(beat, run.flags)!, playerName)}
                  </p>
                )}
                <p lang="kn" className="font-kn mt-2 text-xl leading-snug text-cream">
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
                {order.map((i, slot) => (
                  <ChoiceRow
                    key={i}
                    choice={beat.choices[i]}
                    index={slot}
                    playerName={playerName}
                    selected={cursor === slot}
                    matched={matchedIdx === i}
                    dimmed={matchedIdx !== null && matchedIdx !== i}
                    onHover={() => setCursor(slot)}
                    onPick={() => pick(slot)}
                  />
                ))}
              </div>
            </div>
          )}

          {speakTarget && (
            <SpeakRow
              target={speakTarget}
              onAnswer={applySpoken}
              onBusyChange={setMicBusy}
              compact
            />
          )}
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
            {confirmLeave ? (
              <span className="flex items-center gap-2 text-[10px] uppercase tracking-[0.15em]">
                <span className="normal-case tracking-normal text-cream-muted">
                  Leave? Today is lost.
                </span>
                <button
                  onClick={onClose}
                  className="uppercase tracking-[0.15em] text-bad hover:underline"
                >
                  Leave
                </button>
                <button
                  onClick={() => setConfirmLeave(false)}
                  className="uppercase tracking-[0.15em] text-accent hover:underline"
                >
                  Stay
                </button>
              </span>
            ) : (
              <button
                onClick={() => setConfirmLeave(true)}
                className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.15em] text-cream-dim transition hover:text-cream"
              >
                <Key>Esc</Key>
                <span>Walk away</span>
              </button>
            )}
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
      {/* The glyph is only rendered for the selected row. Painting it
          transparent on the others would keep it in the accessibility
          tree, so every reply would announce itself as the chosen one. */}
      <span
        aria-hidden
        className={cn(
          "mt-0.5 w-3 shrink-0 text-xs text-accent",
          selected && !matched && "cursor-nudge"
        )}
      >
        {selected && !matched ? "▶" : " "}
      </span>
      <Key
        tone={selected || matched ? "accent" : "default"}
        className="mt-0.5 shrink-0"
      >
        {index + 1}
      </Key>
      <span className="min-w-0 flex-1">
        {choice.native && (
          <span lang="kn" className="font-kn block text-base leading-snug text-cream">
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
      {choice.native && SPEECH_INPUT && (
        <span className="mt-0.5 shrink-0 text-[9px] uppercase tracking-[0.12em] text-cream-dim">
          can be spoken
        </span>
      )}
    </button>
  );
}

/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */

function DayCard({
  chapter,
  fluency,
  vibes,
  hintCost,
  speechBonus,
  spokenCount,
  flags,
  picks,
  playerName,
  run,
  onClose,
}: {
  chapter: Chapter;
  fluency: number;
  vibes: number;
  hintCost: number;
  speechBonus: number;
  spokenCount: number;
  flags: string[];
  picks: ChoicePickRecord[];
  playerName: string;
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
        // Stop it reaching the city's own handler, which would read the
        // same press as "talk to the NPC you are standing next to".
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [armed, onClose]);

  const score = fluency + speechBonus - hintCost + vibes;
  const ceiling = picks.reduce((sum, p) => sum + p.bestScore, 0);
  const ratio = ceiling > 0 ? score / ceiling : null;
  const verdict =
    ratio !== null
      ? ratio >= 0.9
        ? "Clean. They'll remember the right things about you."
        : ratio >= 0.6
        ? "You stayed in it."
        : "Rough day. Tomorrow's a new one."
      : score >= 12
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

        {/*
         * The same numbers, in the same format, as the reader. These two
         * read the same run state and used to print it two different
         * ways: "TOTAL RUN 13 + 11" against "RUN 15", neither labelled.
         */}
        <div className="mt-3">
          <ScoreRow
            fluency={fluency}
            vibes={vibes}
            hintCost={hintCost}
            speechBonus={speechBonus}
            spokenCount={spokenCount}
            picks={picks}
            runFluency={run ? netFluency(run) : null}
            runVibes={run ? run.totalVibes : null}
          />
        </div>

        {/*
         * Finishing a day on foot used to end here, on three numbers.
         * Same engine, same chapter, same picks - so the same debrief,
         * journal and reasons the reader gives. The card already
         * scrolls, which is what makes this affordable.
         */}
        <TeachingPanels
          chapter={chapter}
          picks={picks}
          flags={flags}
          fluency={fluency}
          vibes={vibes}
          hintCost={hintCost}
          playerName={playerName}
        />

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
