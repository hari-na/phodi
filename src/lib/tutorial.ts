"use client";

/**
 * First-run hints.
 *
 * The teaching rule this encodes: show a control at the moment it first
 * matters, and stop showing it once the player has clearly got it. Each
 * hint has its own counter, so learning to walk does not use up the
 * budget for learning to speak.
 */

const KEY = "phodi.hints.v1";
/** After this many sightings, assume they know. */
const DEFAULT_CAP = 3;

type Counts = Record<string, number>;

function read(): Counts {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Counts;
  } catch {
    return {};
  }
}

function write(counts: Counts) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(counts));
  } catch {
    // A full or blocked store must never break play.
  }
}

export function hintSeen(id: string): number {
  return read()[id] ?? 0;
}

export function shouldShowHint(id: string, cap = DEFAULT_CAP): boolean {
  return hintSeen(id) < cap;
}

/** Count one sighting. Call when the hint actually appears on screen. */
export function noteHintShown(id: string) {
  const counts = read();
  counts[id] = (counts[id] ?? 0) + 1;
  write(counts);
}

/** Retire a hint immediately, because the player just did the thing. */
export function retireHint(id: string, cap = DEFAULT_CAP) {
  const counts = read();
  if ((counts[id] ?? 0) >= cap) return;
  counts[id] = cap;
  write(counts);
}

export function resetHints() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(KEY);
}

export const HINTS = {
  walk: "city.walk",
  findMarker: "city.find-marker",
  talk: "city.talk",
  advance: "dialogue.advance",
  choose: "dialogue.choose",
  speak: "dialogue.speak",
  micPermission: "dialogue.mic-permission",
} as const;
