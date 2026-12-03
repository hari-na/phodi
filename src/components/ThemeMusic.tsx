"use client";

import { useEffect, useState } from "react";
import { theme } from "@/lib/chiptune";

const KEY = "phodi.music.muted";

/**
 * The background theme and its toggle.
 *
 * Mounted by both front ends. The synth itself is a module-level
 * singleton (see lib/chiptune) so walking from the city into a chapter
 * does not restart the loop; this component only decides whether it
 * should be running and keeps the button in sync.
 *
 * Browsers will not let a page make noise before the player has touched
 * it, so the first start is deferred to the first real gesture rather
 * than attempted on mount and silently swallowed.
 */
export function ThemeMusic() {
  const [muted, setMuted] = useState(true);
  const [loaded, setLoaded] = useState(false);

  // Restore the preference. Default is on - the player asked for a
  // backing track - but nothing is audible until they interact anyway.
  useEffect(() => {
    if (typeof window === "undefined") return;
    setMuted(window.localStorage.getItem(KEY) === "1");
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded || typeof window === "undefined") return;
    window.localStorage.setItem(KEY, muted ? "1" : "0");

    const music = theme();
    if (muted) {
      music.stop();
      return;
    }

    // Try immediately: on every navigation after the first, the page has
    // already been interacted with and this just works.
    void music.start();
    if (music.active) return;

    const unlock = () => void music.start();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [muted, loaded]);

  // Duck under dialogue, using the same signal AudioButton already
  // raises for the ambient bed.
  useEffect(() => {
    if (typeof window === "undefined") return;
    function onTts(e: Event) {
      const detail = (e as CustomEvent<{ playing: boolean }>).detail;
      theme().setDucked(Boolean(detail?.playing));
    }
    window.addEventListener("phodi:tts", onTts as EventListener);
    return () => window.removeEventListener("phodi:tts", onTts as EventListener);
  }, []);

  // Stop when the last mount goes away (closing the tab, leaving the
  // game) so the synth is not left running against a dead page.
  useEffect(() => {
    return () => theme().stop();
  }, []);

  return (
    <button
      type="button"
      onClick={() => setMuted((m) => !m)}
      aria-label={muted ? "Play the background theme" : "Stop the background theme"}
      title={muted ? "Music on" : "Music off"}
      aria-pressed={!muted}
      className="fixed bottom-4 right-16 z-30 rounded-full border border-cream/20 bg-ink-soft/80 px-3 py-2 text-xs text-cream-dim backdrop-blur transition hover:border-accent/40 hover:text-cream"
    >
      {muted ? "♪̸" : "♪"}
    </button>
  );
}
