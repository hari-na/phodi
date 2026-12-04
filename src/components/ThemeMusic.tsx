"use client";

import { useEffect } from "react";
import { theme } from "@/lib/chiptune";
import { useMuted } from "@/lib/audioPrefs";

/**
 * The background theme and its toggle.
 *
 * Mounted by both front ends. The synth itself is a module-level
 * singleton (see lib/chiptune) so walking from the city into a chapter
 * does not restart the loop; this component only decides whether it
 * should be running. The toggle lives in the app-wide audio panel.
 *
 * Browsers will not let a page make noise before the player has touched
 * it, so the first start is deferred to the first real gesture rather
 * than attempted on mount and silently swallowed.
 */
export function ThemeMusic() {
  const muted = useMuted("music");

  useEffect(() => {
    if (typeof window === "undefined") return;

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
  }, [muted]);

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

  // Nothing to draw: the toggle lives in AudioControls now.
  return null;
}
