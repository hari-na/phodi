"use client";

/**
 * The three things that make noise, and whether the player wants them.
 *
 * These used to be owned by whichever component happened to render the
 * toggle: AmbientPlayer held the speaker, ThemeMusic held the note, and
 * dialogue autoplay held nothing at all because it had no toggle. All
 * three only existed inside a chapter, so the course page and
 * onboarding had no audio controls whatsoever - and the music default
 * is on, written to localStorage as "0" without the player ever
 * choosing, so there was no way to arrive quiet.
 *
 * Pulling the preferences out here lets one labelled panel in the root
 * layout own all three, and lets the players of the sound read them
 * without owning any UI.
 *
 * Defaults: ambience and dialogue on, because they are the game.
 * The backing theme is on too, but nothing is audible until the player
 * touches the page, so the panel is reachable before any sound is.
 */

import { useSyncExternalStore } from "react";

export type AudioChannel = "ambient" | "music" | "voices";

/** Pre-existing keys, kept so nobody's mute silently flips back on. */
const KEYS: Record<AudioChannel, string> = {
  ambient: "phodi.ambient.muted",
  music: "phodi.music.muted",
  voices: "phodi.voices.muted",
};

const listeners = new Set<() => void>();

/**
 * Mirrors localStorage. Reading through a cache rather than straight
 * from storage matters for useSyncExternalStore: getSnapshot has to
 * return a stable value between changes or React re-renders forever.
 */
let cache: Record<AudioChannel, boolean> | null = null;

function read(): Record<AudioChannel, boolean> {
  if (cache) return cache;
  if (typeof window === "undefined") {
    return { ambient: false, music: false, voices: false };
  }
  cache = {
    ambient: window.localStorage.getItem(KEYS.ambient) === "1",
    music: window.localStorage.getItem(KEYS.music) === "1",
    voices: window.localStorage.getItem(KEYS.voices) === "1",
  };
  return cache;
}

function emit() {
  for (const l of listeners) l();
}

export function setMuted(channel: AudioChannel, muted: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(KEYS[channel], muted ? "1" : "0");
  cache = { ...read(), [channel]: muted };
  emit();
}

export function isMuted(channel: AudioChannel): boolean {
  return read()[channel];
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  // Another tab, or the player editing storage by hand.
  const onStorage = (e: StorageEvent) => {
    if (e.key && Object.values(KEYS).includes(e.key)) {
      cache = null;
      emit();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(fn);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

/**
 * Server-rendered pass reports nothing muted, which matches the
 * defaults, so the first client render does not flip any sound on.
 */
const SERVER = { ambient: false, music: false, voices: false };

export function useAudioPrefs(): Record<AudioChannel, boolean> {
  return useSyncExternalStore(subscribe, read, () => SERVER);
}

export function useMuted(channel: AudioChannel): boolean {
  return useAudioPrefs()[channel];
}
