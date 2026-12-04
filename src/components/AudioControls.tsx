"use client";

/**
 * The audio panel, on every page.
 *
 * Replaces two 12px glyphs in the bottom-right corner of a chapter. They
 * were unlabelled, they used different idioms from each other (emoji for
 * the speaker, a combining-slash note for the music), and the music's
 * two states both measured six pixels wide because U+0338 overlays the
 * note instead of widening it. They were also the first two tab stops on
 * the page, so keyboard focus jumped to the corner and back on every
 * beat, and they did not exist at all on the course page or in
 * onboarding - the player could not arrive quiet or leave quiet.
 *
 * So: one collapsed button that says SOUND, opening three named rows.
 * Dialogue gets a row now too; it used to autoplay on every beat with no
 * off switch anywhere in the app.
 *
 * It sits after the page content in DOM order and is positioned with
 * CSS, which is what keeps it out of the way of the keyboard.
 */

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import {
  setMuted,
  useAudioPrefs,
  type AudioChannel,
} from "@/lib/audioPrefs";

const ROWS: { channel: AudioChannel; label: string; hint: string }[] = [
  { channel: "voices", label: "Dialogue", hint: "The cast, spoken aloud" },
  { channel: "ambient", label: "Ambience", hint: "Street, rain, the room" },
  { channel: "music", label: "Theme", hint: "The backing track" },
];

export function AudioControls() {
  const prefs = useAudioPrefs();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  const allMuted = ROWS.every((r) => prefs[r.channel]);

  // Click-away and Escape, so an open panel is never in the way.
  useEffect(() => {
    if (!open) return;
    function onDown(e: PointerEvent) {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        // Do not let this reach the city, where Escape abandons the day.
        e.stopPropagation();
        setOpen(false);
      }
    }
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div
      ref={boxRef}
      className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2"
    >
      {open && (
        <div
          role="group"
          aria-label="Sound"
          className="w-56 rounded-md border border-cream/20 bg-ink/95 p-2 shadow-lg backdrop-blur"
        >
          {ROWS.map(({ channel, label, hint }) => {
            const on = !prefs[channel];
            return (
              <button
                key={channel}
                type="button"
                onClick={() => setMuted(channel, on)}
                aria-pressed={on}
                className="flex w-full items-center justify-between gap-3 rounded px-2 py-2 text-left transition hover:bg-ink-soft"
              >
                <span>
                  <span className="block text-xs text-cream">{label}</span>
                  <span className="block text-[10px] text-cream-dim">
                    {hint}
                  </span>
                </span>
                {/* A word, not a glyph: "off" is unmistakable at 10px. */}
                <span
                  className={cn(
                    "shrink-0 rounded-sm border px-1.5 py-0.5 text-[10px] uppercase tracking-[0.12em]",
                    on
                      ? "border-accent/50 bg-accent/15 text-accent"
                      : "border-cream/20 text-cream-dim"
                  )}
                >
                  {on ? "On" : "Off"}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={allMuted ? "Sound settings, all muted" : "Sound settings"}
        className="rounded-full border border-cream/20 bg-ink-soft/80 px-3 py-1.5 text-[10px] uppercase tracking-[0.14em] text-cream-dim backdrop-blur transition hover:border-accent/40 hover:text-cream"
      >
        {allMuted ? "Sound off" : "Sound"}
      </button>
    </div>
  );
}
