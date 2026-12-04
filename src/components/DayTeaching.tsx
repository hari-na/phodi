"use client";

/**
 * Everything the end of a day teaches, in one place.
 *
 * This used to live inside `ChapterPlayer`, which meant the pixel city
 * played the same chapter through the same engine and then ended it with
 * a title, a verdict and three numbers. The door pitched as the fun one
 * taught nothing, and nothing warned the player they were trading that
 * away. `useChapterRun` is shared precisely so the two surfaces cannot
 * drift; the teaching has to be shared for the same reason.
 *
 * Two things changed on the way out of ChapterPlayer:
 *
 * The transliteration no longer disappears. The debrief and the journal
 * both used to drop raw Kannada into an English sentence - on Day 2,
 * where nobody can read it yet - while the panel three inches above got
 * it right. Every Kannada line here carries its Latin reading, authored
 * where the content has one and derived from lib/translit otherwise.
 *
 * And the debrief says why. It used to show what you said, what would
 * have landed, and a point delta, with a note in the source admitting
 * the gloss was missing. A number is not a reason, and "link the lesson"
 * is not available as a fix: the course has exactly one lesson in it and
 * all thirty chapters name that one. So the explanation is authored onto
 * the choice itself (`why` in the chapter JSON) and surfaces here, for
 * the line that would have worked - and, on a day where nothing went
 * wrong, for the line that did.
 */

import { useMemo } from "react";
import { cn } from "@/lib/utils";
import type { Chapter, PlayerChoice } from "@/lib/chapters/types";
import type { ChoicePickRecord } from "@/lib/player";
import { glossFlags } from "@/lib/flags";
import { generateReflection } from "@/lib/reflection";
import { hasKannada, toLatin } from "@/lib/translit";
import { withName } from "@/lib/chapters/text";

/** How many "this worked" notes to show on a clean day. */
const MAX_LANDED = 2;

/**
 * A Kannada line with its Latin reading underneath, always.
 *
 * `translit` is authored for most content but not all, and the reading
 * matters most exactly where the authoring is thinnest. Falling back to
 * the transliterator costs nothing and means the rule holds everywhere
 * rather than almost everywhere.
 */
export function KannadaLine({
  native,
  playerName,
  translit,
  size = "sm",
}: {
  native: string;
  playerName: string;
  translit?: string;
  size?: "sm" | "lg";
}) {
  const text = withName(native, playerName);
  const latin = translit ?? (hasKannada(text) ? toLatin(text) : null);
  return (
    <>
      <p
        className={cn(
          "font-kn text-cream",
          size === "lg" ? "text-lg" : "text-sm"
        )}
        lang="kn"
      >
        {text}
      </p>
      {latin && (
        <p className="mt-0.5 text-xs italic text-cream-dim">{latin}</p>
      )}
    </>
  );
}

/**
 * A run of Kannada with internal spaces, but not trailing punctuation:
 * the period after ಶುಭ ರಾತ್ರಿ belongs to the English sentence around it.
 */
const KN_RUN = /[ಀ-೿]+(?:[\sಀ-೿]*[ಀ-೿])?/g;

/**
 * English prose with its Kannada read aloud.
 *
 * Both the journal and the explanations quote Kannada mid-sentence,
 * which is the right voice and the wrong thing to hand someone on Day 2.
 * Rather than ban the quoting or hand-write a reading into every string,
 * transliterate the runs where they sit: "ಪರವಾಗಿಲ್ಲ (paravāgilla) means
 * 'it's alright'". The house rule is that the reading never disappears,
 * and this is the one place it kept disappearing.
 */
export function GlossedText({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: React.ReactNode[] = [];
    let last = 0;
    for (const m of text.matchAll(KN_RUN)) {
      const at = m.index ?? 0;
      if (at > last) out.push(text.slice(last, at));
      const run = m[0];
      const latin = toLatin(run);
      out.push(
        <span key={at} lang="kn" className="font-kn">
          {run}
        </span>
      );
      if (latin && latin !== run) {
        out.push(
          <span key={`${at}-l`} className="italic text-cream-dim">
            {` (${latin})`}
          </span>
        );
      }
      last = at + run.length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }, [text]);

  return <>{parts}</>;
}

function Why({ text }: { text: string }) {
  return (
    <p className="mt-2 border-l-2 border-accent/30 pl-3 text-xs leading-relaxed text-cream-muted">
      <GlossedText text={text} />
    </p>
  );
}

/* -------------------------------------------------------------------------- */

function Panel({
  title,
  note,
  tone = "plain",
  children,
}: {
  title: string;
  note?: string;
  tone?: "plain" | "accent";
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "my-4 w-full rounded-md border p-5 text-left",
        tone === "accent"
          ? "border-accent/15 bg-accent/[0.04]"
          : "border-cream/10 bg-ink-soft/60"
      )}
    >
      <p
        className={cn(
          "text-xs uppercase tracking-[0.2em]",
          tone === "accent" ? "text-accent" : "text-cream-dim"
        )}
      >
        {title}
      </p>
      {note && <p className="mt-2 text-xs italic text-cream-dim">{note}</p>}
      {children}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-md border border-cream/10 bg-ink-soft px-4 py-4">
      <p className="text-[10px] uppercase tracking-[0.18em] text-cream-dim">
        {label}
      </p>
      <p className="serif mt-1.5 text-2xl text-cream">{value}</p>
      {sub && <p className="mt-0.5 text-[10px] italic text-cream-dim">{sub}</p>}
    </div>
  );
}

/**
 * The day's numbers, the same way on both surfaces, with the words that
 * say what they are.
 *
 * The reader printed "FLUENCY 5 · VIBES 5 · TOTAL RUN 13 + 11" and the
 * city printed "FLUENCY 3 · VIBES 4 · RUN 15" from the same run state:
 * two formats, no legend saying which half of "13 + 11" was which, and
 * nothing anywhere defining a Vibe. Day 1 ended on a bare "5" with no
 * denominator, so a player who had in fact picked perfectly had no way
 * to know it.
 *
 * The ceiling comes from the pick records, which already carry the
 * best-scoring option of every beat the player answered. That is the
 * day's own maximum rather than a fixed cutoff, which matters: the best
 * run of Day 23 is worth 10 points and the best run of Day 29 is worth
 * 25.
 */
export function ScoreRow({
  fluency,
  vibes,
  hintCost,
  speechBonus,
  spokenCount,
  picks,
  runFluency,
  runVibes,
}: {
  fluency: number;
  vibes: number;
  hintCost: number;
  speechBonus: number;
  spokenCount?: number;
  picks: ChoicePickRecord[];
  runFluency: number | null;
  runVibes: number | null;
}) {
  const netF = fluency + speechBonus - hintCost;
  const today = netF + vibes;
  const ceiling = picks.reduce((sum, p) => sum + p.bestScore, 0);

  const fluencyNote = [
    speechBonus > 0 ? `+${speechBonus} spoken` : null,
    hintCost > 0 ? `-${hintCost} hints` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="w-full">
      <div className="grid grid-cols-3 gap-3">
        <Stat
          label="Fluency"
          value={String(netF)}
          sub={fluencyNote || "Right words"}
        />
        <Stat label="Vibes" value={String(vibes)} sub="Right way to say them" />
        <Stat
          label="Today"
          value={ceiling > 0 ? `${today} / ${ceiling}` : String(today)}
          sub={ceiling > 0 ? "of what today was worth" : undefined}
        />
      </div>
      {runFluency !== null && runVibes !== null && (
        <p className="mt-2 text-center text-[10px] uppercase tracking-[0.14em] text-cream-dim">
          Run so far: {runFluency + runVibes}
          <span className="normal-case tracking-normal">
            {" "}
            ({runFluency} fluency, {runVibes} vibes)
          </span>
          {spokenCount ? (
            <span className="normal-case tracking-normal">
              {" · "}
              {spokenCount} line{spokenCount === 1 ? "" : "s"} spoken aloud
            </span>
          ) : null}
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function WhatStuck({ flags }: { flags: string[] }) {
  const labels = glossFlags(flags);
  if (labels.length === 0) return null;
  return (
    <div className="w-full max-w-md text-left">
      <p className="text-[0.65rem] uppercase tracking-[0.18em] text-cream-dim">
        What stuck
      </p>
      <ul className="mt-1.5 flex flex-col gap-0.5">
        {labels.map((label) => (
          <li key={label} className="text-xs text-cream-muted">
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The player's inner monologue, synthesised by `generateReflection` from
 * the chapter's choice data, the flags set during play, and the scores.
 * Reads like a journal entry, code-switched the way someone two months
 * into the city would actually think.
 */
function ReflectionPanel({
  chapter,
  picks,
  flags,
  fluency,
  vibes,
  hintCost,
  playerName,
}: {
  chapter: Chapter;
  picks: ChoicePickRecord[];
  flags: string[];
  fluency: number;
  vibes: number;
  hintCost: number;
  playerName: string;
}) {
  const reflection = useMemo(
    () => generateReflection({ chapter, picks, flags, fluency, vibes, hintCost }),
    [chapter, picks, flags, fluency, vibes, hintCost]
  );

  if (reflection.lines.length === 0) return null;

  return (
    <Panel title="Looking back" tone="accent">
      <div className="mt-3 space-y-3">
        {reflection.lines.map((line, i) => (
          <p key={i} className="serif text-base italic leading-relaxed text-cream">
            <GlossedText text={line} />
          </p>
        ))}
      </div>

      {/*
       * The journal quotes Kannada inside an English sentence, which is
       * the right voice but unreadable on Day 2. The quoted line is
       * repeated here with its reading and its gloss, so the sentence
       * above can stay in the player's own head-voice.
       */}
      {reflection.phraseToLearn && (
        <div className="mt-5 border-t border-cream/10 pt-4">
          <p className="text-[10px] uppercase tracking-[0.18em] text-cream-dim">
            For next time
          </p>
          <div className="mt-2">
            <KannadaLine
              native={reflection.phraseToLearn.native}
              translit={reflection.phraseToLearn.translit}
              playerName={playerName}
              size="lg"
            />
          </div>
          <p className="mt-1 text-sm text-cream-muted">
            {withName(reflection.phraseToLearn.en, playerName)}
          </p>
        </div>
      )}
    </Panel>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Where it went sideways: for each beat the player under-scored, what
 * they said, what would have landed, the delta, and why.
 */
function Debrief({
  chapter,
  picks,
  playerName,
}: {
  chapter: Chapter;
  picks: ChoicePickRecord[];
  playerName: string;
}) {
  return (
    <Panel
      title="Where it went sideways"
      note={
        picks.length === 1
          ? "One moment that could've gone differently."
          : `${picks.length} moments that could've gone differently.`
      }
    >
      <ul className="mt-4 space-y-5">
        {picks.map((pick) => {
          const beat = chapter.beats[pick.beatIdx];
          if (!beat || beat.kind !== "choice") return null;
          const yours = beat.choices[pick.pickedIdx];
          const better = beat.choices[pick.bestIdx];
          if (!yours || !better) return null;
          const delta = pick.bestScore - pick.pickedScore;
          return (
            <li key={pick.beatIdx} className="space-y-2">
              <p className="text-[10px] uppercase tracking-[0.15em] text-cream-dim">
                You said
              </p>
              {yours.native && (
                <KannadaLine
                  native={yours.native}
                  translit={yours.translit}
                  playerName={playerName}
                />
              )}
              <p className="text-sm text-cream-muted">
                {withName(yours.en, playerName)}
              </p>

              <p className="pt-3 text-[10px] uppercase tracking-[0.15em] text-accent">
                Would&apos;ve worked
              </p>
              {better.native && (
                <KannadaLine
                  native={better.native}
                  translit={better.translit}
                  playerName={playerName}
                />
              )}
              <p className="text-sm text-cream-muted">
                {withName(better.en, playerName)}
              </p>
              {better.why && <Why text={better.why} />}
              <p className="text-[10px] italic text-cream-dim">
                +{delta} {delta === 1 ? "point" : "points"} if you&apos;d said it
                that way.
              </p>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/**
 * Why it landed: the same teaching, for a day with nothing to correct.
 *
 * Playing well used to make the scorecard emptier - the debrief, the
 * journal's regret line and most of the flags all key off a mistake, so
 * a clean day ended on three numbers and a compliment. The reasons the
 * good lines were good exist either way; this shows them.
 */
function WhyItLanded({
  chapter,
  picks,
  playerName,
}: {
  chapter: Chapter;
  picks: ChoicePickRecord[];
  playerName: string;
}) {
  const landed = useMemo(() => {
    const out: { beatIdx: number; choice: PlayerChoice }[] = [];
    for (const p of picks) {
      if (p.pickedIdx !== p.bestIdx) continue;
      const beat = chapter.beats[p.beatIdx];
      if (!beat || beat.kind !== "choice") continue;
      const c = beat.choices[p.pickedIdx];
      if (c?.why) out.push({ beatIdx: p.beatIdx, choice: c });
    }
    return out.slice(0, MAX_LANDED);
  }, [chapter, picks]);

  if (landed.length === 0) return null;

  return (
    <Panel
      title="Why that landed"
      note={
        landed.length === 1
          ? "The read you got right today."
          : "The reads you got right today."
      }
    >
      <ul className="mt-4 space-y-5">
        {landed.map(({ beatIdx, choice }) => (
          <li key={beatIdx} className="space-y-1">
            {choice.native && (
              <KannadaLine
                native={choice.native}
                translit={choice.translit}
                playerName={playerName}
              />
            )}
            <p className="text-sm text-cream-muted">
              {withName(choice.en, playerName)}
            </p>
            {choice.why && <Why text={choice.why} />}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The whole teaching layer for one finished day. Mounted by the reader's
 * scorecard and by the city's end-of-day card, so finishing a day on
 * foot costs the player nothing but the painting.
 */
export function TeachingPanels({
  chapter,
  picks,
  flags,
  fluency,
  vibes,
  hintCost,
  playerName,
}: {
  chapter: Chapter;
  picks: ChoicePickRecord[];
  flags: string[];
  fluency: number;
  vibes: number;
  hintCost: number;
  playerName: string;
}) {
  const suboptimal = picks.filter((p) => p.pickedIdx !== p.bestIdx);
  return (
    <>
      <WhatStuck flags={flags} />
      <ReflectionPanel
        chapter={chapter}
        picks={picks}
        flags={flags}
        fluency={fluency}
        vibes={vibes}
        hintCost={hintCost}
        playerName={playerName}
      />
      {suboptimal.length > 0 ? (
        <Debrief chapter={chapter} picks={suboptimal} playerName={playerName} />
      ) : (
        <WhyItLanded chapter={chapter} picks={picks} playerName={playerName} />
      )}
    </>
  );
}
