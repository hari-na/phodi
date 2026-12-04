"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { CityGame, VIEW_H, VIEW_W, type Prompt } from "@/game/engine";
import { loadMap } from "@/game/map";
import type { MapDoc, MapEntity, IdleLine } from "@/game/types";
import { currentDayFor, loadProfile, loadRun, type RunState } from "@/lib/player";
import { getAllChapters } from "@/lib/chapters/content";
import { HINTS, noteHintShown, retireHint, shouldShowHint } from "@/lib/tutorial";
import type { Chapter, VoiceProfile } from "@/lib/chapters/types";
import type { LanguageCode } from "@/lib/types";
import { CityDialogue } from "./CityDialogue";
import { ThemeMusic } from "./ThemeMusic";
import { Key } from "./ui/Key";

interface Props {
  doc: MapDoc;
  langCode: string;
  voiceProfiles: VoiceProfile[];
}

interface OpenDialogue {
  entity: MapEntity;
  line: IdleLine | null;
  chapterId: string | null;
  chapterTitle: string | null;
  chapterDay: number | null;
}

/** Which of the three things the street has to teach is still unlearned. */
type Coach = "walk" | "find" | "talk" | null;

const ARROWS = {
  up: "\u2191",
  down: "\u2193",
  left: "\u2190",
  right: "\u2192",
} as const;

/**
 * The city screen.
 *
 * Owns everything the engine deliberately does not: which chapter is live
 * today, what the dialogue box says, the first-run coaching, and the
 * on-screen pad for phones. The canvas backing store is a whole number of
 * world pixels stretched by CSS, so the pixel grid stays honest at any
 * window size - but which number depends on the shape of the window, see
 * PORTRAIT_VIEW.
 */

/**
 * The camera window, in world pixels.
 *
 * The landscape pair is 16:9 and that is right on a laptop. On a 375x812
 * phone held upright it rendered 359x202 CSS px starting 228px down the
 * page: a quarter of the viewport was the game, the rest black above and
 * buttons below, and the dead-end banner wrapped to two lines across the
 * strip. Portrait gets a taller window of the same street instead. The
 * tile grid is 16px, so both pairs are exact multiples and the art still
 * lands on whole pixels.
 */
const PORTRAIT_VIEW = { w: 224, h: 288 } as const;
const LANDSCAPE_VIEW = { w: VIEW_W, h: VIEW_H } as const;
export function CityCanvas({ doc, langCode, voiceProfiles }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<CityGame | null>(null);

  /*
   * Decided on the client, after mount, because the server has no window
   * to measure. Landscape until then, which is what every desktop gets
   * and what the first paint of a phone shows for one frame.
   */
  const [view, setView] = useState<{ w: number; h: number }>(LANDSCAPE_VIEW);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px) and (orientation: portrait)");
    const apply = () => setView(mq.matches ? PORTRAIT_VIEW : LANDSCAPE_VIEW);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [dialogue, setDialogue] = useState<OpenDialogue | null>(null);
  const [run, setRun] = useState<RunState | null>(null);
  /** The chapter being played in-world, if any. */
  const [playing, setPlaying] = useState<Chapter | null>(null);
  const [playerName, setPlayerName] = useState("You");
  /** Set once the player takes a step, so the walk hint can stand down. */
  const [walked, setWalked] = useState(false);
  /** Which way today's giver lies from here, for the HUD compass. */
  const [bearing, setBearing] = useState<keyof typeof ARROWS | null>(null);
  /**
   * Hint counts live in localStorage, which the server cannot see. Holding
   * the coaching back until after mount keeps the first client render
   * identical to the server's instead of hydrating into a mismatch.
   */
  const [mounted, setMounted] = useState(false);

  const map = useMemo(() => loadMap(doc), [doc]);
  const chapters = useMemo(
    () => getAllChapters(langCode as LanguageCode),
    [langCode]
  );

  const currentDay = run ? currentDayFor(run) : 1;
  const todayChapter = useMemo(
    () => chapters.find((c) => c.day === currentDay) ?? null,
    [chapters, currentDay]
  );

  /** The entity on this map who is holding today's chapter, if any. */
  const todayGiver = useMemo(
    () => doc.entities.find((e) => e.day === currentDay) ?? null,
    [doc.entities, currentDay]
  );

  useEffect(() => {
    setRun(loadRun());
    setPlayerName(loadProfile()?.name ?? "You");
    setMounted(true);
  }, []);

  const openDialogue = useCallback(
    (entity: MapEntity) => {
      const isToday = entity.day === currentDay && Boolean(entity.chapterId);
      const chapter = entity.chapterId
        ? chapters.find((c) => c.id === entity.chapterId) ?? null
        : null;
      const idle = entity.idle ?? [];
      retireHint(HINTS.talk);
      setDialogue({
        entity,
        line: isToday ? null : idle[Math.floor(Math.random() * idle.length)] ?? null,
        chapterId: isToday ? entity.chapterId ?? null : null,
        chapterTitle: isToday ? chapter?.title ?? null : null,
        chapterDay: isToday ? chapter?.day ?? null : null,
      });
      gameRef.current?.setPaused(true);
    },
    [chapters, currentDay]
  );

  const closeDialogue = useCallback(() => {
    setDialogue(null);
    gameRef.current?.setPaused(false);
  }, []);

  /** Swap the greeting box for the chapter itself, still in the street. */
  const startChapter = useCallback(
    (chapterId: string) => {
      const chapter = chapters.find((c) => c.id === chapterId);
      if (!chapter) return;
      setDialogue(null);
      setPlaying(chapter);
      gameRef.current?.setPaused(true);
    },
    [chapters]
  );

  /** The day is recorded; pick up the new run so the marker moves on. */
  const finishChapter = useCallback((next: RunState) => {
    setRun(next);
  }, []);

  const leaveChapter = useCallback(() => {
    setPlaying(null);
    setRun(loadRun());
    gameRef.current?.setPaused(false);
  }, []);

  /**
   * The engine is built once per map and never rebuilt.
   *
   * `openDialogue` changes identity whenever the current day changes, and
   * the current day changes the moment a chapter is recorded. Depending on
   * it here would tear down the running game and construct a new one at
   * the spawn point, teleporting the player across the street the instant
   * they finished a conversation. The handler goes through a ref instead,
   * so the engine always calls the latest one without being recreated.
   */
  const walkedRef = useRef(false);

  const interactRef = useRef(openDialogue);
  useEffect(() => {
    interactRef.current = openDialogue;
  }, [openDialogue]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const game = new CityGame(
      canvas,
      map,
      {
        onPrompt: setPrompt,
        onInteract: (entity) => interactRef.current(entity),
      },
      view
    );
    gameRef.current = game;
    game.start();
    if (process.env.NODE_ENV !== "production") {
      (window as unknown as Record<string, unknown>).__phodiCity = game.debug();
    }
    return () => {
      game.stop();
      gameRef.current = null;
    };
  }, [map, view]);

  /* Light up whoever is holding today's chapter. --------------------- */
  useEffect(() => {
    gameRef.current?.setActive(todayGiver ? [todayGiver.id] : []);
  }, [todayGiver]);

  /**
   * Poll the engine for the two things the HUD needs.
   *
   * Four times a second is far below the frame rate and well above what
   * the eye reads as laggy, and it keeps the render loop free of React.
   */
  useEffect(() => {
    const id = window.setInterval(() => {
      const game = gameRef.current;
      if (!game) return;
      if (game.hasWalked() && !walkedRef.current) {
        walkedRef.current = true;
        retireHint(HINTS.walk);
        setWalked(true);
      }
      if (!todayGiver) {
        setBearing(null);
        return;
      }
      const me = game.playerTile();
      const dx = todayGiver.x - me.x;
      const dy = todayGiver.y - me.y;
      if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5) {
        setBearing(null);
      } else if (Math.abs(dx) > Math.abs(dy)) {
        setBearing(dx < 0 ? "left" : "right");
      } else {
        setBearing(dy < 0 ? "up" : "down");
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [todayGiver]);

  /* Greeting box keys. ---------------------------------------------- */
  useEffect(() => {
    if (!dialogue) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") closeDialogue();
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (dialogue?.chapterId) {
          startChapter(dialogue.chapterId);
        } else {
          closeDialogue();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogue, closeDialogue, startChapter]);

  /**
   * One lesson at a time, in the order the street teaches them.
   *
   * Walk, then find the person with the mark, then press the key. Each
   * drops out as soon as the player has done it, and each is capped so a
   * returning player is not lectured.
   */
  const coach: Coach =
    !mounted || dialogue || playing
      ? null
      : !walked && shouldShowHint(HINTS.walk)
      ? "walk"
      : prompt
      ? shouldShowHint(HINTS.talk)
        ? "talk"
        : null
      : todayGiver && shouldShowHint(HINTS.findMarker)
      ? "find"
      : null;

  useEffect(() => {
    if (coach === "walk") noteHintShown(HINTS.walk);
    if (coach === "find") noteHintShown(HINTS.findMarker);
    if (coach === "talk") noteHintShown(HINTS.talk);
  }, [coach]);

  const pad = (x: number, y: number) => () =>
    gameRef.current?.getInput().setTouchAxis(x, y);

  /*
   * The street said nothing to a screen reader. The canvas has a name and
   * a role now, but a name is static: who you are standing next to, what
   * they just said and whether the day is over all happen inside a
   * bitmap. Say them here, once each, as they change.
   */
  const announcement = dialogue
    ? [
        dialogue.entity.label,
        dialogue.chapterTitle
          ? `wants to talk. Day ${dialogue.chapterDay}: ${dialogue.chapterTitle}.`
          : "says:",
        dialogue.line?.en ?? "",
      ]
        .filter(Boolean)
        .join(" ")
    : prompt
    ? `${prompt.label} is within reach. Press space to talk.`
    : todayGiver
    ? `Walking Indiranagar. Looking for ${todayGiver.label}.`
    : "Walking Indiranagar.";

  return (
    <div className="flex min-h-screen flex-col bg-[#070706]">
      <ThemeMusic />
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {/* Top bar ---------------------------------------------------- */}
      <header className="flex items-center justify-between gap-3 px-4 py-3">
        <Link
          href={`/${langCode}`}
          className="text-[10px] uppercase tracking-[0.2em] text-cream-dim transition hover:text-accent"
        >
          &lt; Exit
        </Link>
        <p className="text-[10px] uppercase tracking-[0.2em] text-cream-dim">
          {doc.name}
        </p>
        <p className="text-[10px] uppercase tracking-[0.2em] text-accent">
          Day {String(currentDay).padStart(2, "0")}
        </p>
      </header>

      {/* The screen ------------------------------------------------- */}
      <div className="relative flex flex-1 items-center justify-center px-2 pb-4">
        <div
          className="relative w-full max-w-[1120px]"
          style={{ aspectRatio: `${view.w} / ${view.h}` }}
        >
          {/*
            * The canvas had no role, no name and empty fallback
            * content, which left the whole street with no text
            * equivalent: where you are, who is near you, and whether
            * anyone is holding today's chapter were all pixels only.
            * The objective line below is the same information in
            * words, so point at it rather than duplicating it.
            */}
          <canvas
            ref={canvasRef}
            width={view.w}
            height={view.h}
            role="img"
            aria-label="Indiranagar street, seen from above. The line below says who you are looking for."
            className="h-full w-full rounded-sm border border-cream/10"
            style={{ imageRendering: "pixelated" }}
          />

          {/*
            * Objective, with a compass so "find" is answerable.
            *
            * The street has givers for five of the thirty days, so on
            * the other twenty-five this line is the whole response: it
            * used to say "is not on this street yet" and stop, leaving
            * the small < EXIT in the corner as the only way on. Since
            * the day is perfectly playable in the reader, say so and
            * link it. The container cannot stay pointer-events-none
            * once there is something here to click.
            */}
          <div
            className={cn(
              "absolute left-0 right-0 top-0 flex justify-center p-2",
              !todayGiver && todayChapter
                ? "pointer-events-auto"
                : "pointer-events-none",
              (playing || dialogue) && "opacity-0"
            )}
          >
            <p className="flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-sm bg-ink/85 px-3 py-1 text-[10px] uppercase tracking-[0.18em] text-cream-dim">
              {todayGiver ? (
                <>
                  <span>
                    Find <span className="text-accent">{todayGiver.label}</span>
                    {todayChapter ? ` - ${todayChapter.title}` : ""}
                  </span>
                  {bearing && (
                    <span className="text-sm leading-none text-accent">
                      {ARROWS[bearing]}
                    </span>
                  )}
                </>
              ) : todayChapter ? (
                <>
                  <span>
                    Day {currentDay} happens elsewhere: {todayChapter.title}
                  </span>
                  <Link
                    href={`/${langCode}/chapter/${todayChapter.id}`}
                    className="rounded-sm border border-accent/50 bg-accent/15 px-2 py-0.5 text-accent transition hover:bg-accent/25"
                  >
                    Play it →
                  </Link>
                </>
              ) : (
                <span>Nothing waiting on this street</span>
              )}
            </p>
          </div>

          {/* A chapter, played in the street ------------------------- */}
          {playing && (
            <CityDialogue
              chapter={playing}
              voiceProfiles={voiceProfiles}
              playerName={playerName}
              onFinish={finishChapter}
              onClose={leaveChapter}
            />
          )}

          {/* The bottom stack: coaching above, the live prompt below.
              Both live in one column so a hint can never sit on top of
              the key the player is being told to press. ------------- */}
          {!playing && !dialogue && (coach || prompt) && (
            <div className="pointer-events-none absolute bottom-0 left-0 right-0 flex flex-col items-center gap-2 p-3">
              {coach === "walk" && (
                <p className="flex flex-wrap items-center justify-center gap-2 rounded-sm border border-cream/20 bg-ink/92 px-3 py-2 text-[11px] text-cream-muted">
                  <Key>W</Key>
                  <Key>A</Key>
                  <Key>S</Key>
                  <Key>D</Key>
                  <span className="uppercase tracking-[0.14em]">
                    or the arrow keys to walk
                  </span>
                </p>
              )}

              {coach === "find" && (
                <p className="flex items-center gap-2 rounded-sm border border-cream/20 bg-ink/92 px-3 py-2 text-[11px] text-cream-muted">
                  {/* The engine draws a bar over a dot: an exclamation mark.
                      This hint's only job is "find this shape", so it has to
                      be the shape the engine actually draws. */}
                  <span className="text-accent">{"!"}</span>
                  <span className="uppercase tracking-[0.14em]">
                    Walk up to the person with the mark over their head
                  </span>
                  {bearing && (
                    <span className="text-sm leading-none text-accent">
                      {ARROWS[bearing]}
                    </span>
                  )}
                </p>
              )}

              {prompt && (
                <p
                  className={cn(
                    "flex items-center gap-2 rounded-sm border px-3 py-2 text-[11px] uppercase tracking-[0.14em]",
                    prompt.isChapter
                      ? "border-accent/60 bg-ink/92 text-accent"
                      : "border-cream/20 bg-ink/92 text-cream-muted"
                  )}
                >
                  <Key tone={prompt.isChapter ? "accent" : "default"}>
                    Space
                  </Key>
                  <span>
                    Talk to {prompt.label}
                    {prompt.isChapter && todayChapter
                      ? ` - start day ${currentDay}`
                      : ""}
                  </span>
                </p>
              )}
            </div>
          )}

          {/* Greeting box -------------------------------------------- */}
          {dialogue && !playing && (
            <div className="pointer-events-none absolute inset-0 flex flex-col justify-end p-3">
              <div className="pointer-events-auto max-h-full overflow-y-auto rounded-sm border-2 border-cream/25 bg-ink/95 p-4 shadow-[0_0_0_2px_#070706]">
                <p className="text-[10px] uppercase tracking-[0.2em] text-accent">
                  {dialogue.entity.label}
                </p>

                {dialogue.line && (
                  <div className="mt-2">
                    {dialogue.line.native && (
                      <p lang="kn" className="font-kn text-lg leading-snug text-cream">
                        {dialogue.line.native}
                      </p>
                    )}
                    {dialogue.line.translit && (
                      <p className="mt-0.5 text-xs italic text-cream-dim">
                        {dialogue.line.translit}
                      </p>
                    )}
                    <p className="mt-1.5 text-sm text-cream-muted">
                      {dialogue.line.en}
                    </p>
                  </div>
                )}

                {dialogue.chapterId && (
                  <p className="mt-2 text-sm text-cream-muted">
                    Day {dialogue.chapterDay} - {dialogue.chapterTitle}
                  </p>
                )}

                {!dialogue.line && !dialogue.chapterId && (
                  <p className="mt-2 text-sm italic text-cream-dim">
                    They nod at you and go back to what they were doing.
                  </p>
                )}

                <div className="mt-4 flex items-center gap-3">
                  {dialogue.chapterId ? (
                    <button
                      onClick={() => startChapter(dialogue.chapterId!)}
                      className="flex items-center gap-2 rounded-sm bg-accent px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink transition hover:bg-accent-deep"
                    >
                      <span>Enter the day</span>
                      <Key className="border-ink/30 bg-ink/20 text-ink">
                        Enter
                      </Key>
                    </button>
                  ) : null}
                  <button
                    onClick={closeDialogue}
                    className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.18em] text-cream-dim transition hover:text-cream"
                  >
                    <Key>Esc</Key>
                    <span>{dialogue.chapterId ? "Not yet" : "Walk on"}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Touch controls --------------------------------------------- */}
      <div className="flex items-center justify-between gap-6 px-6 pb-6 sm:hidden">
        <div className="grid grid-cols-3 gap-1">
          <span />
          <PadButton label={ARROWS.up} onStart={pad(0, -1)} onEnd={pad(0, 0)} />
          <span />
          <PadButton label={ARROWS.left} onStart={pad(-1, 0)} onEnd={pad(0, 0)} />
          <span />
          <PadButton label={ARROWS.right} onStart={pad(1, 0)} onEnd={pad(0, 0)} />
          <span />
          <PadButton label={ARROWS.down} onStart={pad(0, 1)} onEnd={pad(0, 0)} />
          <span />
        </div>
        <button
          onPointerDown={() => gameRef.current?.getInput().pressConfirm()}
          className={cn(
            "h-16 w-16 rounded-full border-2 text-xs uppercase tracking-[0.1em]",
            prompt
              ? "border-accent bg-accent/20 text-accent"
              : "border-cream/25 bg-cream/5 text-cream-dim"
          )}
        >
          Talk
        </button>
      </div>

      {/* The standing legend, for anyone who wants it in one place --- */}
      <p className="hidden items-center justify-center gap-2 px-6 pb-6 text-[10px] uppercase tracking-[0.14em] text-cream-dim sm:flex">
        <Key>W</Key>
        <Key>A</Key>
        <Key>S</Key>
        <Key>D</Key>
        <span>walk</span>
        <span className="text-cream/20">|</span>
        <Key>Space</Key>
        <span>talk</span>
        <span className="text-cream/20">|</span>
        <Key>V</Key>
        <span>hold to speak Kannada</span>
        <span className="text-cream/20">|</span>
        <Key>Esc</Key>
        <span>back out</span>
      </p>
    </div>
  );
}

function PadButton({
  label,
  onStart,
  onEnd,
}: {
  label: string;
  onStart: () => void;
  onEnd: () => void;
}) {
  return (
    <button
      onPointerDown={onStart}
      onPointerUp={onEnd}
      onPointerLeave={onEnd}
      onPointerCancel={onEnd}
      className="h-12 w-12 rounded-sm border border-cream/20 bg-ink-soft text-sm text-cream-muted active:bg-ink-muted"
    >
      {label}
    </button>
  );
}
