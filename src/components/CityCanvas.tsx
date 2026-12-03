"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { CityGame, VIEW_H, VIEW_W, type Prompt } from "@/game/engine";
import { loadMap } from "@/game/map";
import type { MapDoc, MapEntity, IdleLine } from "@/game/types";
import { currentDayFor, loadRun, type RunState } from "@/lib/player";
import { getAllChapters } from "@/lib/chapters/content";
import type { LanguageCode } from "@/lib/types";

interface Props {
  doc: MapDoc;
  langCode: string;
}

interface OpenDialogue {
  entity: MapEntity;
  line: IdleLine | null;
  chapterId: string | null;
  chapterTitle: string | null;
  chapterDay: number | null;
}

/**
 * The city screen.
 *
 * Owns everything the engine deliberately does not: which chapter is live
 * today, what the dialogue box says, and the on-screen pad for phones.
 * The canvas is a fixed 320x180 backing store stretched by CSS, so the
 * pixel grid stays honest at any window size.
 */
export function CityCanvas({ doc, langCode }: Props) {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<CityGame | null>(null);

  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [dialogue, setDialogue] = useState<OpenDialogue | null>(null);
  const [run, setRun] = useState<RunState | null>(null);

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
  }, []);

  const openDialogue = useCallback(
    (entity: MapEntity) => {
      const isToday = entity.day === currentDay && Boolean(entity.chapterId);
      const chapter = entity.chapterId
        ? chapters.find((c) => c.id === entity.chapterId) ?? null
        : null;
      const idle = entity.idle ?? [];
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

  /* Boot the engine once the canvas exists. ------------------------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const game = new CityGame(canvas, map, {
      onPrompt: setPrompt,
      onInteract: openDialogue,
    });
    gameRef.current = game;
    game.start();
    if (process.env.NODE_ENV !== "production") {
      (window as unknown as Record<string, unknown>).__phodiCity = game.debug();
    }
    return () => {
      game.stop();
      gameRef.current = null;
    };
  }, [map, openDialogue]);

  /* Light up whoever is holding today's chapter. --------------------- */
  useEffect(() => {
    gameRef.current?.setActive(todayGiver ? [todayGiver.id] : []);
  }, [todayGiver]);

  /* Escape closes the dialogue. ------------------------------------- */
  useEffect(() => {
    if (!dialogue) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") closeDialogue();
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (dialogue?.chapterId) {
          router.push(`/${langCode}/chapter/${dialogue.chapterId}`);
        } else {
          closeDialogue();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogue, closeDialogue, router, langCode]);

  const pad = (x: number, y: number) => () =>
    gameRef.current?.getInput().setTouchAxis(x, y);

  return (
    <div className="flex min-h-screen flex-col bg-[#070706]">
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
          style={{ aspectRatio: `${VIEW_W} / ${VIEW_H}` }}
        >
          <canvas
            ref={canvasRef}
            width={VIEW_W}
            height={VIEW_H}
            className="h-full w-full rounded-sm border border-cream/10"
            style={{ imageRendering: "pixelated" }}
          />

          {/* Objective line, inside the frame so it reads as HUD ----- */}
          <div className="pointer-events-none absolute left-0 right-0 top-0 flex justify-center p-2">
            <p className="rounded-sm bg-ink/80 px-3 py-1 text-[10px] uppercase tracking-[0.18em] text-cream-dim">
              {todayGiver ? (
                <>
                  Find <span className="text-accent">{todayGiver.label}</span>
                  {todayChapter ? ` - ${todayChapter.title}` : ""}
                </>
              ) : (
                <>
                  {todayChapter
                    ? `Day ${currentDay}: ${todayChapter.title} is not on this street yet`
                    : "Nothing waiting on this street"}
                </>
              )}
            </p>
          </div>

          {/* Interaction prompt -------------------------------------- */}
          {prompt && !dialogue && (
            <div className="pointer-events-none absolute bottom-0 left-0 right-0 flex justify-center p-3">
              <p
                className={cn(
                  "rounded-sm border px-3 py-1.5 text-[11px] uppercase tracking-[0.15em]",
                  prompt.isChapter
                    ? "border-accent/60 bg-ink/90 text-accent"
                    : "border-cream/20 bg-ink/90 text-cream-muted"
                )}
              >
                Space - talk to {prompt.label}
              </p>
            </div>
          )}

          {/* Dialogue box -------------------------------------------- */}
          {dialogue && (
            <div className="absolute inset-x-0 bottom-0 p-3">
              <div className="rounded-sm border-2 border-cream/25 bg-ink/95 p-4 shadow-[0_0_0_2px_#070706]">
                <p className="text-[10px] uppercase tracking-[0.2em] text-accent">
                  {dialogue.entity.label}
                </p>

                {dialogue.line && (
                  <div className="mt-2">
                    {dialogue.line.native && (
                      <p className="font-kn text-lg leading-snug text-cream">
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
                      onClick={() =>
                        router.push(`/${langCode}/chapter/${dialogue.chapterId}`)
                      }
                      className="rounded-sm bg-accent px-4 py-2 text-xs font-medium uppercase tracking-[0.12em] text-ink transition hover:bg-accent-deep"
                    >
                      Enter the day
                    </button>
                  ) : null}
                  <button
                    onClick={closeDialogue}
                    className="text-[10px] uppercase tracking-[0.18em] text-cream-dim transition hover:text-cream"
                  >
                    {dialogue.chapterId ? "Not yet" : "Walk on"}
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
          <PadButton label="^" onStart={pad(0, -1)} onEnd={pad(0, 0)} />
          <span />
          <PadButton label="&lt;" onStart={pad(-1, 0)} onEnd={pad(0, 0)} />
          <span />
          <PadButton label="&gt;" onStart={pad(1, 0)} onEnd={pad(0, 0)} />
          <span />
          <PadButton label="v" onStart={pad(0, 1)} onEnd={pad(0, 0)} />
          <span />
        </div>
        <button
          onPointerDown={() => gameRef.current?.getInput().pressConfirm()}
          className="h-16 w-16 rounded-full border-2 border-accent/50 bg-accent/10 text-xs uppercase tracking-[0.1em] text-accent"
        >
          Talk
        </button>
      </div>

      <p className="hidden px-6 pb-6 text-center text-[10px] uppercase tracking-[0.18em] text-cream-dim sm:block">
        Arrows or WASD to walk · Space to talk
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
      dangerouslySetInnerHTML={{ __html: label }}
    />
  );
}
