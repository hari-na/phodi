"use client";

/**
 * The rules of playing one chapter, independent of how it is drawn.
 *
 * Both surfaces run the same chapter content: the full-page reader
 * (`ChapterPlayer`) and the in-world dialogue box in the pixel city
 * (`CityDialogue`). Scoring, branching, hint costs, flags, affection and
 * completion all live here so the two can never drift apart - a bug
 * fixed in one is fixed in both, and a chapter plays identically
 * whichever way you entered it.
 *
 * The one subtlety worth knowing: every transition computes its new
 * totals as plain locals *before* dispatching the state setters, because
 * a choice whose `next` is "end" has to record the completed run in the
 * same event, and React state has not flushed by then. Reading from the
 * closure there would silently drop the last choice's points.
 */

import { useCallback, useMemo, useState } from "react";
import type { Chapter, PlayerChoice } from "./types";
import {
  hintTierForDay,
  recordChapterRun,
  type ChoicePickRecord,
  type RunState,
} from "@/lib/player";

/** Fluency points lost per "Show meaning" tap. */
export const HINT_COST = 2;

/** How the player produced a line, for the end-of-day tally. */
export type DeliveryMode = "tapped" | "spoken";

export interface SpokenRecord {
  beatIdx: number;
  /** 0..1 similarity between what they said and the line they picked. */
  accuracy: number;
  /** What the recognizer heard, kept for the debrief. */
  heard: string;
}

export interface ChapterRunApi {
  beatIdx: number;
  beat: Chapter["beats"][number] | undefined;
  progress: number;
  tier: 1 | 2 | 3;

  fluency: number;
  vibes: number;
  hintCost: number;
  /** Points earned by speaking lines aloud rather than tapping them. */
  speechBonus: number;
  flags: string[];
  picks: Record<number, ChoicePickRecord>;
  pickList: ChoicePickRecord[];
  spoken: SpokenRecord[];
  affectionDelta: Record<string, number>;

  done: boolean;
  finalRun: RunState | null;

  isRevealed: (idx: number) => boolean;
  reveal: (idx: number) => void;
  advance: () => void;
  applyChoice: (choice: PlayerChoice, choiceIdx: number, delivery?: DeliveryMode, spoken?: Omit<SpokenRecord, "beatIdx">) => void;
}

/** Points added for saying a line aloud and being understood. */
export function speechBonusFor(accuracy: number): number {
  if (accuracy >= 0.9) return 2;
  if (accuracy >= 0.7) return 1;
  return 0;
}

export function useChapterRun(
  chapter: Chapter,
  opts: { onComplete?: (run: RunState) => void } = {}
): ChapterRunApi {
  const [beatIdx, setBeatIdx] = useState(0);
  const [fluency, setFluency] = useState(0);
  const [vibes, setVibes] = useState(0);
  const [flags, setFlags] = useState<string[]>([]);
  const [hintCost, setHintCost] = useState(0);
  const [speechBonus, setSpeechBonus] = useState(0);
  const [spoken, setSpoken] = useState<SpokenRecord[]>([]);
  const [revealedBeats, setRevealedBeats] = useState<Set<number>>(new Set());
  const [picks, setPicks] = useState<Record<number, ChoicePickRecord>>({});
  const [affectionDelta, setAffectionDelta] = useState<Record<string, number>>({});
  const [done, setDone] = useState(false);
  const [finalRun, setFinalRun] = useState<RunState | null>(null);

  const { onComplete } = opts;
  const tier = hintTierForDay(chapter.day);
  const beat = chapter.beats[beatIdx];
  const progress = ((beatIdx + 1) / chapter.beats.length) * 100;

  const complete = useCallback(
    (stats: {
      fluency: number;
      vibes: number;
      hintCost: number;
      speechBonus: number;
      flags: string[];
      picks: Record<number, ChoicePickRecord>;
      affectionDelta: Record<string, number>;
    }) => {
      const picksArr = Object.keys(stats.picks)
        .map(Number)
        .sort((a, b) => a - b)
        .map((i) => stats.picks[i]);
      const result = recordChapterRun({
        chapterId: chapter.id,
        day: chapter.day,
        fluency: stats.fluency + stats.speechBonus,
        vibes: stats.vibes,
        hintCost: stats.hintCost,
        flags: stats.flags,
        picks: picksArr,
        affectionDelta: stats.affectionDelta,
        completedAtISO: new Date().toISOString(),
      });
      setFinalRun(result);
      setDone(true);
      onComplete?.(result);
    },
    [chapter.id, chapter.day, onComplete]
  );

  /**
   * Resolve where a `next` field points.
   * "end" finishes, a known beat-id jumps, anything else advances linearly.
   */
  const resolveNext = useCallback(
    (next: string | undefined): number | "end" | "linear" => {
      if (next === "end") return "end";
      if (typeof next === "string" && next !== "next") {
        const target = chapter.beatIds?.[next];
        if (target !== undefined && target < chapter.beats.length) return target;
      }
      return "linear";
    },
    [chapter]
  );

  const advance = useCallback(() => {
    const cur = chapter.beats[beatIdx];
    const dest = resolveNext(cur && cur.kind === "npc" ? cur.next : undefined);

    if (dest === "end") {
      complete({ fluency, vibes, hintCost, speechBonus, flags, picks, affectionDelta });
      return;
    }
    if (typeof dest === "number") {
      setBeatIdx(dest);
      return;
    }
    if (beatIdx < chapter.beats.length - 1) {
      setBeatIdx((i) => i + 1);
    } else {
      complete({ fluency, vibes, hintCost, speechBonus, flags, picks, affectionDelta });
    }
  }, [
    chapter,
    beatIdx,
    resolveNext,
    complete,
    fluency,
    vibes,
    hintCost,
    speechBonus,
    flags,
    picks,
    affectionDelta,
  ]);

  const applyChoice = useCallback(
    (
      c: PlayerChoice,
      choiceIdx: number,
      delivery: DeliveryMode = "tapped",
      spokenInfo?: Omit<SpokenRecord, "beatIdx">
    ) => {
      const newFluency = fluency + (c.effects.fluency ?? 0);
      const newVibes = vibes + (c.effects.vibes ?? 0);
      const newFlags = c.setFlag ? [...flags, c.setFlag] : flags;

      let newBonus = speechBonus;
      let newSpoken = spoken;
      if (delivery === "spoken" && spokenInfo) {
        newBonus = speechBonus + speechBonusFor(spokenInfo.accuracy);
        newSpoken = [...spoken, { beatIdx, ...spokenInfo }];
      }

      let newPicks = picks;
      const cur = chapter.beats[beatIdx];
      if (cur && cur.kind === "choice") {
        const scoreOf = (ch: PlayerChoice) =>
          (ch.effects.fluency ?? 0) + (ch.effects.vibes ?? 0);
        let bestIdx = 0;
        let bestScore = scoreOf(cur.choices[0]);
        cur.choices.forEach((ch, i) => {
          const s = scoreOf(ch);
          if (s > bestScore) {
            bestScore = s;
            bestIdx = i;
          }
        });
        newPicks = {
          ...picks,
          [beatIdx]: {
            beatIdx,
            pickedIdx: choiceIdx,
            pickedScore: scoreOf(c),
            bestIdx,
            bestScore,
          },
        };
      }

      let newAffection = affectionDelta;
      if (c.effects.affection) {
        newAffection = { ...affectionDelta };
        for (const [speakerId, delta] of Object.entries(c.effects.affection)) {
          newAffection[speakerId] = (newAffection[speakerId] ?? 0) + delta;
        }
      }

      setFluency(newFluency);
      setVibes(newVibes);
      if (c.setFlag) setFlags(newFlags);
      setPicks(newPicks);
      if (newBonus !== speechBonus) setSpeechBonus(newBonus);
      if (newSpoken !== spoken) setSpoken(newSpoken);
      if (c.effects.affection) setAffectionDelta(newAffection);

      const dest = resolveNext(c.next);
      if (dest === "end") {
        complete({
          fluency: newFluency,
          vibes: newVibes,
          hintCost,
          speechBonus: newBonus,
          flags: newFlags,
          picks: newPicks,
          affectionDelta: newAffection,
        });
        return;
      }
      if (typeof dest === "number") {
        setBeatIdx(dest);
        return;
      }

      // Linear: mirror `advance` but with the values we just computed, since
      // the state setters above have not flushed yet.
      if (beatIdx < chapter.beats.length - 1) {
        setBeatIdx((i) => i + 1);
      } else {
        complete({
          fluency: newFluency,
          vibes: newVibes,
          hintCost,
          speechBonus: newBonus,
          flags: newFlags,
          picks: newPicks,
          affectionDelta: newAffection,
        });
      }
    },
    [
      chapter,
      beatIdx,
      fluency,
      vibes,
      flags,
      hintCost,
      speechBonus,
      spoken,
      picks,
      affectionDelta,
      resolveNext,
      complete,
    ]
  );

  const reveal = useCallback(
    (idx: number) => {
      setRevealedBeats((prev) => {
        if (prev.has(idx)) return prev;
        const next = new Set(prev);
        next.add(idx);
        setHintCost((h) => h + HINT_COST);
        return next;
      });
    },
    []
  );

  const isRevealed = useCallback(
    (idx: number) => revealedBeats.has(idx),
    [revealedBeats]
  );

  const pickList = useMemo(
    () => Object.values(picks).sort((a, b) => a.beatIdx - b.beatIdx),
    [picks]
  );

  return {
    beatIdx,
    beat,
    progress,
    tier,
    fluency,
    vibes,
    hintCost,
    speechBonus,
    flags,
    picks,
    pickList,
    spoken,
    affectionDelta,
    done,
    finalRun,
    isRevealed,
    reveal,
    advance,
    applyChoice,
  };
}
