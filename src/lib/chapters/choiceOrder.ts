/**
 * Display order for a beat's choices.
 *
 * The content files are authored best-answer-first: across the 30
 * chapters the highest-scoring option sits in slot 1 of 74 of the 77
 * choice beats. Rendered in file order that turns every decision into a
 * quiz with the answer already circled - a playtester who speaks no
 * Kannada can clear the game by clicking the top option, or the longest
 * block of Kannada script, every time.
 *
 * So the buttons are laid out in a shuffled order while the content, the
 * scoring, the pick records and the speech matcher all keep working in
 * the authored order. `choiceOrder` returns the real indices in the order
 * they should appear; callers render `order.map(i => choices[i])` and
 * hand the real `i` back to `applyChoice`.
 *
 * The permutation is derived from the chapter id and the beat position,
 * never from `Math.random()`:
 *
 *   - it is identical on the server and on the client, so React does not
 *     hydrate a different layout than it rendered;
 *   - it does not change while the beat is on screen, so the buttons do
 *     not jump underneath a cursor or a screen reader;
 *   - it does not change between the pixel city and the reader, so the
 *     two front ends describe the same world;
 *   - it does not change on replay, so "the second one" stays a thing a
 *     player can say to themselves about a day they have played before.
 *
 * It is shuffled, not sorted: there is deliberately no rule a player can
 * learn that points at the best answer without reading it.
 */

/** FNV-1a over a short ASCII key. Small, stable, no dependencies. */
function hash(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32 - a tiny seeded PRNG, enough for shuffling three buttons. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Real choice indices in the order they should be rendered.
 *
 * @param chapterId e.g. "01-airport" - any stable per-chapter string.
 * @param beatIdx   position of the beat in `chapter.beats`.
 * @param count     number of choices in the beat.
 */
export function choiceOrder(
  chapterId: string,
  beatIdx: number,
  count: number
): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  if (count < 2) return order;
  const next = rng(hash(`${chapterId}#${beatIdx}`));
  // Fisher-Yates, from the end.
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
