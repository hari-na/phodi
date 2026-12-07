"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { SPEECH_INPUT } from "@/lib/features";
import type {
  Chapter,
  NpcLine,
  PlayerChoice,
  PlayerChoiceBeat,
  VoiceProfile,
} from "@/lib/chapters/types";
import { getAllChapters } from "@/lib/chapters/content";
import { choiceOrder } from "@/lib/chapters/choiceOrder";
import type { LanguageCode } from "@/lib/types";
import {
  Phonetic,
  PhoneticProvider,
  PhoneticText,
  type PhoneticDict,
} from "./Phonetic";
import { AudioButton } from "./AudioButton";
import { SpeakRow, type SpeakTarget } from "./SpeakRow";
import { SceneBackground } from "./SceneBackground";
import { AmbientPlayer } from "./AmbientPlayer";
import { ThemeMusic } from "./ThemeMusic";
import { CharacterPortrait } from "./CharacterPortrait";
import { StyleToggle } from "./StyleToggle";
import {
  loadArtStyle,
  loadProfile,
  loadRun,
  netFluency,
  recordChapterRun,
  recordEnding,
  currentDayFor,
  type ArtStylePreference,
  type ChoicePickRecord,
  type PlayerProfile,
  type RunState,
} from "@/lib/player";
import { HINT_COST, useChapterRun } from "@/lib/chapters/useChapterRun";
import { stageDirection, withName } from "@/lib/chapters/text";
import { resolveEnding, renderEndingBody, type Ending } from "@/lib/endings";
import { ScoreRow, TeachingPanels } from "./DayTeaching";

interface Props {
  chapter: Chapter;
  voiceProfiles: VoiceProfile[];
  langCode: string;
}

export function ChapterPlayer({ chapter, voiceProfiles, langCode }: Props) {
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [runBeforeChapter, setRunBeforeChapter] = useState<RunState | null>(null);
  const [artStyle, setArtStyle] = useState<ArtStylePreference>("painterly");
  /** Set when this day is ahead of where the run actually is. */
  const [blockedAt, setBlockedAt] = useState<number | null>(null);

  // Scoring, branching and completion all live in the shared hook, so this
  // page and the in-world dialogue box in the city play a chapter the same
  // way. See lib/chapters/useChapterRun.ts.
  const {
    beatIdx,
    beat,
    progress,
    tier,
    fluency,
    vibes,
    hintCost,
    speechBonus,
    flags,
    pickList,
    done,
    finalRun,
    isRevealed,
    reveal,
    advance,
    applyChoice,
  } = useChapterRun(chapter);

  useEffect(() => {
    setProfile(loadProfile());
    const r = loadRun();
    setRunBeforeChapter(r);
    setArtStyle(loadArtStyle());

    // Linear progression guard: if the player navigated to a future day's
    // URL (bookmark, share link, manual edit), bounce them back to the
    // chapter they're actually allowed to enter. Replays of past days are
    // fine — they're reading their own history.
    /*
     * This used to be a silent router.replace to /kn. A bookmark or a
     * shared link to a later day bounced the player to the course page
     * with no explanation of what had happened or why, which reads as a
     * broken link rather than a locked door. Say it instead.
     */
    const allowedDay = currentDayFor(r);
    if (chapter.day > allowedDay) {
      setBlockedAt(allowedDay);
      return;
    }

    function onStorage(e: StorageEvent) {
      if (e.key === "phodi.artStyle.v1") setArtStyle(loadArtStyle());
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [chapter.day]);

  // Compute the next chapter (by day order) so the scorecard can chain.
  const nextChapter = useMemo(() => {
    const allChapters = getAllChapters(langCode as LanguageCode);
    const sorted = [...allChapters].sort((a, b) => a.day - b.day);
    const idx = sorted.findIndex((c) => c.id === chapter.id);
    if (idx === -1 || idx === sorted.length - 1) return null;
    return sorted[idx + 1];
  }, [chapter.id, langCode]);

  const profilesById = useMemo(() => {
    const m: Record<string, VoiceProfile> = {};
    for (const p of voiceProfiles) m[p.id] = p;
    return m;
  }, [voiceProfiles]);

  const dict: PhoneticDict = useMemo(() => {
    const d: PhoneticDict = {};
    for (const b of chapter.beats) {
      if (b.kind === "npc") {
        if (b.native && b.translit) d[b.native] = b.translit;
      } else if (b.kind === "choice") {
        for (const c of b.choices) {
          if (c.native && c.translit) d[c.native] = c.translit;
        }
      } else if (b.kind === "build") {
        if (b.target && b.targetTranslit) d[b.target] = b.targetTranslit;
        b.wordTranslits?.forEach((t, i) => {
          const w = b.words[i];
          if (w && t) d[w] = t;
        });
      }
    }
    return d;
  }, [chapter]);

  const playerName = profile?.name ?? "You";

  /* Exiting mid-day asks first; on beat 0 or the scorecard it does not. */
  const [leaving, setLeaving] = useState(false);
  const midDay = !done && beatIdx > 0;
  useEffect(() => {
    setLeaving(false);
  }, [beatIdx, done]);

  /*
   * Space or Enter advances a line.
   *
   * The reader had no key for this at all: the only global handler was
   * the digits, and only on choice beats, so every NPC line had to be
   * clicked or reached with Tab. Choice beats are deliberately left
   * out - Space there would commit whichever reply held focus, which is
   * the reason the first reply is not autofocused in the first place.
   */
  useEffect(() => {
    if (done || beat?.kind !== "npc") return;
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code !== "Space" && e.key !== "Enter") return;
      const el = document.activeElement;
      // A focused control handles its own Space and Enter.
      if (
        el instanceof HTMLButtonElement ||
        el instanceof HTMLAnchorElement ||
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        (el instanceof HTMLElement && el.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      advance();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [done, beat?.kind, advance]);

  /*
   * What a screen reader is told when the page changes under it.
   *
   * Advancing a beat, a reply landing and the scorecard appearing all
   * rewrote the column silently: the only live region on the page was
   * the mic row's. Nothing moves focus, so without this the player
   * presses Continue and hears nothing at all.
   */
  /*
   * What you are answering, kept on screen while you answer it.
   *
   * The reader replaced the NPC's line with the reply buttons, so the
   * sentence the player is responding to vanished at the exact moment
   * they needed it, and neither front end has a backscroll. The city has
   * always kept its dialogue box in place; this gives the reader the same
   * courtesy, quieter, above the prompt.
   */
  const answering = useMemo(() => {
    if (!beat || beat.kind !== "choice") return null;
    for (let i = beatIdx - 1; i >= 0; i--) {
      const b = chapter.beats[i];
      if (b.kind === "npc") return { line: b, idx: i };
    }
    return null;
  }, [beat, beatIdx, chapter.beats]);

  if (blockedAt !== null) {
    return (
      <main className="relative z-10 mx-auto max-w-lg px-6 py-20">
        <p className="text-xs uppercase tracking-[0.2em] text-cream-dim">
          Not yet
        </p>
        <h1 className="serif mt-3 text-3xl text-cream">
          Day {chapter.day} is further along than you are.
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-cream-muted">
          The thirty days run in order, because each one leans on the one
          before it. You are on Day {blockedAt}.
        </p>
        <Link
          href={`/${langCode}`}
          className="mt-8 inline-block rounded-md bg-accent px-5 py-2.5 text-sm font-medium text-ink transition hover:bg-accent-deep"
        >
          Go to Day {blockedAt} &rarr;
        </Link>
      </main>
    );
  }

  const announcement = done
    ? `Day ${chapter.day} complete. ${chapter.title}.`
    : beat?.kind === "npc"
    ? `${profilesById[beat.speakerId]?.name ?? "They"} says: ${beat.translit}. ${
        beat.en
      }`
    : beat?.kind === "choice"
    ? `Your turn. ${beat.choices.length} replies.`
    : "";

  return (
    <PhoneticProvider dict={dict}>
      <SceneBackground chapterId={chapter.id} layout="full" />
      <AmbientPlayer chapterId={chapter.id} />
      <ThemeMusic />
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <main className="relative z-10 mx-auto max-w-2xl px-6 py-10">
        {/*
          * The header had no scrim while the beat column below it did, so
          * on a bright chapter backdrop (Day 2's deity calendar, Day 11 in
          * Comic) the day pill and the score line washed out to
          * near-invisible. Same panel treatment, lighter.
          */}
        <div className="mb-6 flex items-center justify-between gap-3 rounded-md bg-ink/75 px-3 py-2 backdrop-blur-[2px]">
          {/*
            * Leaving mid-day throws the day away: `useChapterRun` keeps
            * beatIdx in state with no persistence and only records the
            * run on the last beat. This used to be a plain link whose
            * only warning was a title tooltip, which is invisible on
            * touch and to the keyboard. Ask once, in place.
            */}
          {leaving ? (
            <p className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-cream-dim">
              <span className="normal-case tracking-normal text-cream-muted">
                Leave? Today&apos;s progress is lost.
              </span>
              <Link href={`/${langCode}`} className="text-bad hover:underline">
                Leave
              </Link>
              <button
                type="button"
                onClick={() => setLeaving(false)}
                className="text-accent hover:underline"
              >
                Stay
              </button>
            </p>
          ) : midDay ? (
            <button
              type="button"
              onClick={() => setLeaving(true)}
              className="text-xs uppercase tracking-[0.2em] text-cream-dim hover:text-accent"
            >
              ← Exit
            </button>
          ) : (
            <Link
              href={`/${langCode}`}
              className="text-xs uppercase tracking-[0.2em] text-cream-dim hover:text-accent"
            >
              ← Exit
            </Link>
          )}
          <div className="flex items-center gap-3">
            <StyleToggle />
            <p className="text-xs text-cream-dim">Day {chapter.day}</p>
          </div>
        </div>

        <div className="mb-8 h-1 w-full overflow-hidden rounded-full bg-ink-soft">
          <div
            className="h-full bg-accent transition-all duration-500"
            style={{ width: `${done ? 100 : progress}%` }}
          />
        </div>

        {!done && beatIdx === 0 && (
          <div className="mb-8 rounded-lg bg-ink/75 p-5 backdrop-blur-[2px]">
            <p className="text-xs uppercase tracking-[0.2em] text-cream-dim">
              Day {chapter.day} · Tier {tier}
            </p>
            <h1 className="serif mt-2 text-4xl text-cream">{chapter.title}</h1>
            {chapter.titleNative && (
              <p lang="kn" className="font-kn mt-2 text-base text-accent">
                {chapter.titleNative}
              </p>
            )}
            <p className="mt-4 max-w-lg text-sm italic leading-relaxed text-cream-muted">
              {chapter.setting}
            </p>
            {runBeforeChapter && (runBeforeChapter.totalFluency > 0 || runBeforeChapter.totalVibes > 0) && (
              <p className="mt-6 text-xs text-cream-dim">
                Coming in: <span className="text-accent">{netFluency(runBeforeChapter)} fluency</span>
                {" · "}
                <span className="text-accent">{runBeforeChapter.totalVibes} vibes</span>
              </p>
            )}
            {/*
              * "TIER 1" was on screen from the first frame of the game and
              * the only sentence explaining what a tier is rendered on
              * Tier 2 and above. Say it on every day, including the ones
              * where the answer is "nothing is hidden from you yet".
              */}
            <p className="mt-3 text-xs italic leading-relaxed text-cream-dim">
              {tier === 1
                ? "Tier 1: every line comes with its English. The tiers take that away later, a little at a time."
                : `Tier ${tier}: the English is hidden until you ask for it, and asking costs ${HINT_COST} fluency. The Kannada and its reading always stay.`}
            </p>
          </div>
        )}

        {/*
         * The beat column sits on its own panel rather than straight on the
         * painting. Cream-dim tops out at 5.69:1 against pure black, so over
         * the backdrop's lit areas (measured around #38392F) the
         * transliteration fell to 3.2:1 and the stage direction to 3.05:1 -
         * both under AA, on all 140 npc beats and all 109 speakable replies.
         * The scene's own vignette cannot fix it: it darkens the edges, and
         * the text column is centred, which is the one part it leaves lit.
         * The city has always drawn its dialogue on bg-ink/95 and measures
         * 5.4:1 with the same colours and the same strings. This gives the
         * reader the same floor without touching a palette token.
         */}
        <div className="min-h-[20rem] rounded-lg border border-cream/15 bg-ink/90 p-6 backdrop-blur-[2px]">
          {!done && beat?.kind === "npc" && (
            <NpcBeatView
              beat={beat}
              profile={profilesById[beat.speakerId]}
              tier={tier}
              revealed={isRevealed(beatIdx)}
              flags={flags}
              onReveal={() => reveal(beatIdx)}
              onAdvance={advance}
              playerName={playerName}
              artStyle={artStyle}
            />
          )}
          {!done && beat?.kind === "choice" && (
            <ChoiceBeatView
              beat={beat}
              beatIdx={beatIdx}
              chapterId={chapter.id}
              onChoose={applyChoice}
              answering={
                answering
                  ? {
                      line: answering.line,
                      profile: profilesById[answering.line.speakerId],
                      showEnglish: tier === 1 || isRevealed(answering.idx),
                    }
                  : null
              }
              onSpeak={(index, accuracy, heard) =>
                applyChoice(beat.choices[index], index, "spoken", {
                  accuracy,
                  heard,
                })
              }
              playerName={playerName}
            />
          )}
          {done && finalRun && (
            <Scorecard
              chapter={chapter}
              fluency={fluency}
              vibes={vibes}
              hintCost={hintCost}
              speechBonus={speechBonus}
              flags={flags}
              picks={pickList}
              run={finalRun}
              langCode={langCode}
              playerName={playerName}
              nextChapterId={nextChapter?.id ?? null}
              nextChapterTitle={nextChapter?.title ?? null}
              nextChapterDay={nextChapter?.day ?? null}
            />
          )}
        </div>
      </main>
    </PhoneticProvider>
  );
}

function NpcBeatView({
  beat,
  profile,
  tier,
  revealed,
  flags,
  onReveal,
  onAdvance,
  playerName,
  artStyle,
}: {
  beat: NpcLine;
  profile?: VoiceProfile;
  tier: 1 | 2 | 3;
  revealed: boolean;
  /** Flags set so far today, so a stage direction can react to them. */
  flags: string[];
  onReveal: () => void;
  onAdvance: () => void;
  playerName: string;
  artStyle: ArtStylePreference;
}) {
  const showEnglish = tier === 1 || revealed;
  const direction = stageDirection(beat, flags);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <CharacterPortrait speakerId={beat.speakerId} style={artStyle} size="md" />
        {profile && (
          <p className="text-xs uppercase tracking-[0.2em] text-accent">
            {profile.name}
          </p>
        )}
      </div>
      {direction && (
        <p className="text-xs italic text-cream-dim">— {withName(direction, playerName)}</p>
      )}

      <div className="flex items-start gap-4">
        <div className="flex-1">
          <p className="serif text-3xl leading-tight text-cream">
            <PhoneticText text={beat.native} className="font-kn" />
          </p>
          <p className="mt-2 text-sm italic text-cream-dim">{beat.translit}</p>
          {/*
            * This was a 16px-tall caption in #8A8678 with no border and no
            * background: below every minimum target size, and it read as a
            * label rather than a control. Revealing also gave no feedback
            * that two points had just left, so the only place the player
            * learned about the charge was a "-2 hints" sub-label at the end
            * of the day. Make it a button, and say what it cost where it
            * cost it.
            */}
          {showEnglish ? (
            <div className="mt-4">
              <p className="text-sm text-cream-muted">
                {withName(beat.en, playerName)}
              </p>
              {revealed && (
                <p className="mt-1 text-[0.65rem] uppercase tracking-[0.14em] text-bad">
                  &minus;{HINT_COST} fluency
                </p>
              )}
            </div>
          ) : (
            <button
              onClick={onReveal}
              className="mt-4 inline-flex min-h-[2.5rem] items-center gap-2 rounded-md border border-cream/25 bg-ink-soft px-4 py-2 text-xs uppercase tracking-[0.14em] text-cream-muted transition hover:border-accent/50 hover:text-cream"
            >
              Show meaning
              <span className="rounded-sm border border-cream/20 px-1.5 py-0.5 text-[0.6rem] normal-case tracking-normal text-cream-dim">
                costs {HINT_COST} fluency
              </span>
            </button>
          )}
        </div>
        <AudioButton src={beat.audio} autoPlay size="md" />
      </div>

      <SpeakRow target={{ kind: "practice", line: beat }} />

      {/*
        * At 1024x768 the Continue button's rect was y:780 on the first
        * beat of a chapter: offscreen, with no scroll cue. Sticky keeps it
        * on the last line of the panel when the panel fits and pins it to
        * the bottom of the viewport when it does not.
        */}
      <div className="sticky bottom-2 mt-4 flex items-center gap-3 rounded-md bg-ink/85 py-2 backdrop-blur-[2px]">
        <button
          onClick={onAdvance}
          className="self-start rounded-md bg-accent px-5 py-2.5 text-sm font-medium text-ink transition hover:bg-accent-deep"
        >
          Continue →
        </button>
        <span className="text-[0.65rem] uppercase tracking-[0.14em] text-cream-dim">
          or press space
        </span>
      </div>
    </div>
  );
}

function ChoiceBeatView({
  beat,
  beatIdx,
  chapterId,
  onChoose,
  onSpeak,
  answering,
  playerName,
}: {
  beat: PlayerChoiceBeat;
  beatIdx: number;
  chapterId: string;
  onChoose: (c: PlayerChoice, choiceIdx: number) => void;
  onSpeak: (index: number, accuracy: number, heard: string) => void;
  /** The NPC line this beat is a reply to, so it stays readable. */
  answering: {
    line: NpcLine;
    profile?: VoiceProfile;
    showEnglish: boolean;
  } | null;
  playerName: string;
}) {
  const [spokenIdx, setSpokenIdx] = useState<number | null>(null);

  /**
   * Render order only. `order[n]` is the real index of the nth button, so
   * the number keys, the scoring and the pick records all stay in the
   * authored order while the best answer stops always being on top.
   */
  const order = useMemo(
    () => choiceOrder(chapterId, beatIdx, beat.choices.length),
    [chapterId, beatIdx, beat.choices.length]
  );

  /**
   * Show the reply landing on its row before it is applied.
   *
   * Going straight from "listening" to the next beat leaves the player
   * with no confirmation of which line the game thought they said, which
   * is the one thing they most want to know when they are unsure of the
   * words.
   */
  const applySpoken = useCallback(
    (index: number, accuracy: number, heard: string) => {
      setSpokenIdx(index);
      window.setTimeout(() => onSpeak(index, accuracy, heard), 750);
    },
    [onSpeak]
  );

  const target: SpeakTarget = { kind: "answer", choices: beat.choices };

  /**
   * The city front end has had number keys since it shipped; the reader
   * had no keydown handler at all, so the whole painterly half of the
   * game was mouse-only. Same mapping as the city: the digit matches the
   * badge drawn on the button, which is its slot, not its real index.
   */
  /*
   * Deliberately no autofocus on the first reply. Moving focus onto a
   * button would make Space and Enter commit that reply, and the beat
   * before this one is advanced with a button the player may well still
   * be hammering - one stray keypress would answer for them. The number
   * keys below are global, so the keyboard still works without putting a
   * live control under the player's thumb.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement;
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        (el instanceof HTMLElement && el.isContentEditable)
      ) {
        return;
      }
      const n = Number(e.key);
      if (!Number.isInteger(n) || n < 1 || n > order.length) return;
      e.preventDefault();
      if (spokenIdx !== null) return;
      const real = order[n - 1];
      onChoose(beat.choices[real], real);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [order, beat.choices, onChoose, spokenIdx]);

  return (
    <div className="flex flex-col gap-5">
      {answering && (
        <div className="border-l-2 border-cream/20 pl-4">
          <p className="text-[0.65rem] uppercase tracking-[0.18em] text-cream-dim">
            {answering.profile ? `${answering.profile.name} said` : "Just now"}
          </p>
          <p
            lang="kn"
            className="font-kn mt-1 text-base leading-snug text-cream-muted"
          >
            {answering.line.native}
          </p>
          {answering.line.translit && (
            <p className="mt-0.5 text-xs italic text-cream-dim">
              {answering.line.translit}
            </p>
          )}
          {answering.showEnglish && (
            <p className="mt-1 text-xs text-cream-dim">
              {withName(answering.line.en, playerName)}
            </p>
          )}
        </div>
      )}
      {beat.prompt && (
        <p className="text-xs uppercase tracking-[0.2em] text-cream-dim">
          {beat.prompt}
        </p>
      )}
      <div className="flex flex-col gap-3">
        {order.map((i, slot) => {
          const c = beat.choices[i];
          return (
            <button
              key={i}
              onClick={() => onChoose(c, i)}
              className={cn(
                "group rounded-md border px-5 py-4 text-left transition",
                "focus:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/50",
                spokenIdx === i
                  ? "border-accent bg-accent/15"
                  : "border-cream/10 bg-ink-soft hover:border-accent/40 hover:bg-ink-muted",
                spokenIdx !== null && spokenIdx !== i && "opacity-40"
              )}
            >
              <span className="mb-1 flex items-center gap-2">
                <span className="rounded border border-cream/20 px-1.5 text-[0.65rem] font-medium text-cream-dim">
                  {slot + 1}
                </span>
                {c.native && SPEECH_INPUT && (
                  <span className="text-[0.65rem] uppercase tracking-[0.14em] text-cream-dim">
                    can be spoken
                  </span>
                )}
              </span>
              {c.native ? (
                <p lang="kn" className="font-kn text-lg text-cream">
                  {withName(c.native, playerName)}
                </p>
              ) : null}
              {c.translit && (
                <p className="mt-0.5 text-xs italic text-cream-dim">
                  {c.translit}
                </p>
              )}
              <p
                className={cn(
                  "text-sm",
                  c.native ? "mt-2 text-cream-muted" : "text-cream"
                )}
              >
                {withName(c.en, playerName)}
              </p>
            </button>
          );
        })}
      </div>
      {/*
        * Only the number keys are promised here. SpeakRow carries its own
        * V chip and shows it exactly when speaking is actually available,
        * so naming V in this line as well both duplicated it and, on a
        * build with no speech, advertised a key that does nothing.
        */}
      <p className="text-[0.65rem] uppercase tracking-[0.14em] text-cream-dim">
        Press 1-{order.length} to answer
      </p>

      <SpeakRow target={target} onAnswer={applySpoken} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Scorecards                                                                  */
/* -------------------------------------------------------------------------- */

function Scorecard({
  chapter,
  fluency,
  vibes,
  hintCost,
  speechBonus,
  flags,
  picks,
  run,
  langCode,
  playerName,
  nextChapterId,
  nextChapterTitle,
  nextChapterDay,
}: {
  chapter: Chapter;
  fluency: number;
  vibes: number;
  hintCost: number;
  speechBonus: number;
  flags: string[];
  picks: ChoicePickRecord[];
  run: RunState;
  langCode: string;
  playerName: string;
  nextChapterId: string | null;
  nextChapterTitle: string | null;
  nextChapterDay: number | null;
}) {
  // Day 30 → named ending screen (no debrief, no next-day link)
  if (chapter.day === 30) {
    return (
      <EndingScreen
        run={run}
        langCode={langCode}
        playerName={playerName}
      />
    );
  }

  const score = fluency + speechBonus - hintCost + vibes;
  /*
   * Banded against what the day was worth, not against a fixed number.
   * Chapters pay out very differently - Day 23 tops out at 10 points and
   * Day 29 at 25 - so fixed cutoffs read as praise all through the short
   * chapters and as a scolding all through the long ones. Same reasoning
   * as `openerForScore` in lib/reflection.
   */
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
    <div className="flex flex-col items-center gap-6 py-10 text-center">
      <p className="text-xs uppercase tracking-[0.2em] text-cream-dim">
        Day {chapter.day} complete
      </p>
      <h2 className="serif text-4xl text-cream">{chapter.title}</h2>
      <p className="serif italic text-cream-muted">{verdict}</p>

      <ScoreRow
        fluency={fluency}
        vibes={vibes}
        hintCost={hintCost}
        speechBonus={speechBonus}
        picks={picks}
        runFluency={netFluency(run)}
        runVibes={run.totalVibes}
      />

      <TeachingPanels
        chapter={chapter}
        picks={picks}
        flags={flags}
        fluency={fluency}
        vibes={vibes}
        hintCost={hintCost}
        playerName={playerName}
      />

      <div className="flex flex-col items-center gap-3">
        {nextChapterId && nextChapterTitle && nextChapterDay !== null ? (
          <Link
            href={`/${langCode}/chapter/${nextChapterId}`}
            className="rounded-md bg-accent px-7 py-3 text-sm font-medium text-ink transition hover:bg-accent-deep"
          >
            Continue to Day {nextChapterDay} — {nextChapterTitle} →
          </Link>
        ) : (
          <Link
            href={`/${langCode}`}
            className="rounded-md bg-accent px-6 py-3 text-sm font-medium text-ink transition hover:bg-accent-deep"
          >
            ← Back to course
          </Link>
        )}
      </div>
    </div>
  );
}

/**
 * Day 30 ending screen.
 *
 * The ending is computed by `resolveEnding(run)` from lib/endings.ts —
 * a priority-ordered list of named endings, each with their own qualify
 * predicate over (Fluency, Vibes, per-character affection, flags). The
 * first match wins; the catch-all "Just a Tenant" guarantees we always
 * resolve to something.
 *
 * Once an ending is decided, we persist it via `recordEnding(ending.id)`
 * so the player's "Replay Day 30" CTA on the course page can read which
 * ending they reached. Re-running the chapter may resolve a different
 * ending if their choices change — that's intentional, the ending is
 * always a snapshot of the current run.
 */
function EndingScreen({
  run,
  langCode,
  playerName,
}: {
  run: RunState;
  langCode: string;
  playerName: string;
}) {
  const ending: Ending = useMemo(() => resolveEnding(run), [run]);
  const body = useMemo(
    () => renderEndingBody(ending.body, playerName),
    [ending.body, playerName]
  );

  // Persist the resolved ending on the run record (used by course page CTA).
  useEffect(() => {
    if (run.endingId !== ending.id) {
      recordEnding(ending.id);
    }
  }, [ending.id, run.endingId]);

  const net = netFluency(run);
  const score = net + run.totalVibes;

  const toneAccent =
    ending.tone === "good"
      ? "text-accent"
      : ending.tone === "bad"
      ? "text-cream-dim"
      : "text-cream-muted";

  return (
    <div className="flex flex-col gap-6 py-10">
      <p className="text-xs uppercase tracking-[0.2em] text-cream-dim">
        The morning · your ending
      </p>

      <h2 className={cn("serif text-5xl", toneAccent)}>{ending.name}</h2>
      <p className="serif text-base italic text-cream-muted">
        {ending.tagline}
      </p>

      <p className="serif text-xl italic leading-relaxed text-cream-muted">
        {body}
      </p>

      <div className="mt-8 grid w-full grid-cols-3 gap-3">
        <Stat label="Fluency" value={String(net)} />
        <Stat label="Vibes" value={String(run.totalVibes)} />
        <Stat label="Total" value={String(score)} />
      </div>

      <p className="mt-2 text-xs text-cream-dim">
        {Object.keys(run.runs).length} chapters played · {run.flags.length} flags ·{" "}
        {Object.keys(run.affection ?? {}).length} characters known
      </p>

      <div className="mt-6 flex gap-3">
        <Link
          href={`/${langCode}`}
          className="rounded-md bg-accent px-6 py-3 text-sm font-medium text-ink transition hover:bg-accent-deep"
        >
          ← Course
        </Link>
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md border border-cream/10 bg-ink-soft px-4 py-5">
      <p className="text-xs uppercase tracking-[0.2em] text-cream-dim">
        {label}
      </p>
      <p className="serif mt-2 text-3xl text-cream">{value}</p>
      {sub && <p className="mt-1 text-[10px] italic text-cream-dim">{sub}</p>}
    </div>
  );
}
