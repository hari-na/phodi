/**
 * Procedural tileset.
 *
 * There is no tileset PNG in this repo. Every tile is painted once at
 * boot into an offscreen canvas and then blitted with drawImage, which
 * means the whole city costs zero art assets and zero network requests.
 *
 * Each tile type gets VARIANTS painted copies. Which copy a given map
 * cell uses is decided by a hash of its (x, y), so the variation is
 * stable across frames and across reloads - a road cell never shimmers,
 * but the road as a whole is not a repeating stamp.
 *
 * Swapping to hand-authored art later is a contained change: replace
 * `buildTileSheet` with an image load and keep `drawTile`'s signature.
 */

import { P } from "./palette";

export const TILE = 16;
/** Painted copies of each tile type. */
const VARIANTS = 4;

type Ctx = CanvasRenderingContext2D;

function px(c: Ctx, x: number, y: number, w: number, h: number, col: string) {
  c.fillStyle = col;
  c.fillRect(x, y, w, h);
}

/** Tiny deterministic PRNG so each variant paints differently but repeatably. */
function rng(seed: number) {
  let s = (seed * 2654435761 + 1013904223) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Scatter n single pixels of `col` across the tile. */
function speckle(c: Ctx, seed: number, col: string, n: number) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    px(c, Math.floor(r() * TILE), Math.floor(r() * TILE), 1, 1, col);
  }
}

export interface TileDef {
  key: string;
  /** Blocks movement. */
  solid: boolean;
  /** Drawn above the player instead of below (tree canopy, awning front). */
  overhead?: boolean;
  paint: (c: Ctx, variant: number) => void;
}

/* -------------------------------------------------------------------------- */
/* The tiles                                                                   */
/* -------------------------------------------------------------------------- */

export const TILES: TileDef[] = [
  {
    key: "void",
    solid: true,
    paint: (c) => px(c, 0, 0, 16, 16, P.void),
  },
  {
    key: "asphalt",
    solid: false,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.ink3);
      speckle(c, v + 1, P.asphalt, 12);
      speckle(c, v + 90, P.ink2, 7);
      if (v === 2) {
        // tar patch
        px(c, 2, 5, 9, 7, P.ink2);
        px(c, 3, 4, 7, 1, P.ink2);
      }
      if (v === 3) {
        // manhole cover
        px(c, 5, 6, 7, 6, P.slate);
        px(c, 6, 7, 5, 4, P.ink2);
        px(c, 6, 8, 5, 1, P.slate);
        px(c, 6, 10, 5, 1, P.slate);
      }
    },
  },
  {
    key: "roadline",
    solid: false,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.ink3);
      speckle(c, v + 1, P.asphalt, 9);
      px(c, 2, 7, 11, 2, P.amber);
      px(c, 2, 7, 11, 1, P.accent);
    },
  },
  {
    key: "drain",
    solid: false,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.stone);
      px(c, 1, 1, 14, 14, P.ink2);
      for (let i = 2; i < 14; i += 3) px(c, i, 2, 1, 12, P.slate);
      speckle(c, v + 7, P.slateLit, 3);
    },
  },
  {
    key: "sidewalk",
    solid: false,
    paint: (c, v) => {
      // Cool grey paving against warm plaster walls: without that split
      // the whole street reads as one brown smear at a glance.
      px(c, 0, 0, 16, 16, P.stone);
      speckle(c, v + 11, P.stoneLit, 7);
      speckle(c, v + 55, P.ink3, 5);
      // Slab seams on a fixed grid so paving lines run straight down the
      // street. Two slabs per tile, offset course by course.
      px(c, 0, 0, 16, 1, P.ink3);
      px(c, 0, 8, 16, 1, P.ink3);
      px(c, v % 2 === 0 ? 0 : 8, 0, 1, 8, P.ink3);
      px(c, v % 2 === 0 ? 8 : 0, 8, 1, 8, P.ink3);
      px(c, 0, 1, 16, 1, P.stoneLit);
    },
  },
  {
    key: "kerb",
    solid: false,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.asphalt);
      px(c, 0, 0, 16, 9, P.stone);
      speckle(c, v + 21, P.stoneLit, 5);
      px(c, 0, 9, 16, 2, P.stoneLit);
      px(c, 0, 11, 16, 2, P.ink3);
      // the painted kerb stripe every Indian street has
      if (v % 2 === 0) px(c, 0, 9, 8, 2, P.cream);
      else px(c, 8, 9, 8, 2, P.rust);
    },
  },
  {
    key: "kerbSouth",
    solid: false,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.stone);
      px(c, 0, 0, 16, 5, P.asphalt);
      px(c, 0, 5, 16, 2, P.ink3);
      px(c, 0, 7, 16, 2, P.stoneLit);
      speckle(c, v + 23, P.stoneLit, 5);
      if (v % 2 === 0) px(c, 0, 5, 8, 2, P.cream);
      else px(c, 8, 5, 8, 2, P.rust);
    },
  },
  {
    key: "grass",
    solid: false,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.green);
      speckle(c, v + 31, P.green2, 16);
      const r = rng(v + 300);
      for (let i = 0; i < 5; i++) {
        const x = Math.floor(r() * 15);
        const y = Math.floor(r() * 14);
        px(c, x, y, 1, 2, P.green3);
      }
    },
  },
  {
    key: "dirt",
    solid: false,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.brown2);
      speckle(c, v + 41, P.tan, 14);
      speckle(c, v + 77, P.brown, 10);
    },
  },
  {
    key: "wall",
    solid: true,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.tan);
      speckle(c, v + 51, P.sandLit, 8);
      speckle(c, v + 61, P.brown2, 5);
      // damp streaks down the plaster
      if (v % 2 === 1) px(c, 4 + v, 0, 1, 16, P.brown2);
    },
  },
  {
    key: "wallTop",
    solid: true,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.brown2);
      speckle(c, v + 71, P.brown, 10);
      px(c, 0, 13, 16, 3, P.brown);
      px(c, 0, 13, 16, 1, P.tan);
    },
  },
  {
    key: "window",
    solid: true,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.tan);
      speckle(c, v + 51, P.sandLit, 6);
      px(c, 2, 3, 12, 10, P.brown);
      px(c, 3, 4, 10, 8, v % 3 === 0 ? P.night : P.accent);
      if (v % 3 !== 0) px(c, 3, 4, 10, 3, P.accentHot);
      px(c, 8, 4, 1, 8, P.brown);
      px(c, 3, 8, 10, 1, P.brown);
    },
  },
  {
    key: "door",
    solid: true,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.tan);
      speckle(c, v + 51, P.sandLit, 5);
      px(c, 3, 2, 10, 14, P.brown);
      px(c, 4, 3, 8, 13, P.ink2);
      px(c, 10, 9, 1, 2, P.accent);
      px(c, 3, 1, 10, 1, P.amber);
    },
  },
  {
    key: "shutter",
    solid: true,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.tan);
      px(c, 1, 2, 14, 14, P.slate);
      for (let y = 3; y < 16; y += 2) px(c, 1, y, 14, 1, P.slateLit);
      px(c, 1, 1, 14, 2, P.ink2);
      if (v % 2 === 0) px(c, 2, 12, 12, 1, P.rust);
    },
  },
  {
    key: "awning",
    solid: true,
    overhead: true,
    paint: (c, v) => {
      for (let x = 0; x < 16; x += 4) {
        px(c, x, 0, 2, 16, v % 2 === 0 ? P.rust : P.red);
        px(c, x + 2, 0, 2, 16, P.cream);
      }
      px(c, 0, 13, 16, 3, P.ink2);
      px(c, 0, 13, 16, 1, P.brown);
    },
  },
  {
    key: "treeTrunk",
    solid: true,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.stone);
      speckle(c, v + 11, P.stoneLit, 5);
      px(c, 5, 0, 6, 16, P.brown);
      px(c, 6, 0, 2, 16, P.brown2);
      px(c, 4, 13, 8, 3, P.brown);
      px(c, 3, 15, 10, 1, P.ink2);
    },
  },
  {
    key: "treeCanopy",
    solid: false,
    overhead: true,
    paint: (c, v) => {
      const r = rng(v + 500);
      for (let i = 0; i < 26; i++) {
        const x = Math.floor(r() * 14);
        const y = Math.floor(r() * 14);
        px(c, x, y, 3, 3, P.green);
      }
      for (let i = 0; i < 16; i++) {
        const x = Math.floor(r() * 14);
        const y = Math.floor(r() * 12);
        px(c, x, y, 2, 2, P.green2);
      }
      for (let i = 0; i < 7; i++) {
        px(c, Math.floor(r() * 15), Math.floor(r() * 10), 1, 1, P.green3);
      }
    },
  },
  {
    key: "compound",
    solid: true,
    paint: (c, v) => {
      // Boundary wall seen from above and slightly in front: a capping
      // course, a plastered face, then the shadow it throws on the ground.
      px(c, 0, 0, 16, 16, P.sand);
      speckle(c, v + 81, P.sandLit, 6);
      px(c, 0, 0, 16, 3, P.stoneLit);
      px(c, 0, 3, 16, 1, P.ink3);
      px(c, 0, 12, 16, 2, P.brown);
      px(c, 0, 14, 16, 2, P.ink2);
      if (v % 2 === 0) px(c, 3, 6, 1, 5, P.brown2);
    },
  },
  {
    key: "gate",
    solid: true,
    paint: (c) => {
      px(c, 0, 0, 16, 16, P.ink2);
      for (let x = 1; x < 16; x += 3) px(c, x, 2, 1, 14, P.slateLit);
      px(c, 0, 0, 16, 3, P.slate);
      px(c, 0, 8, 16, 1, P.slate);
    },
  },
  {
    key: "stall",
    solid: true,
    paint: (c, v) => {
      px(c, 0, 0, 16, 16, P.stone);
      px(c, 0, 4, 16, 12, P.brown2);
      px(c, 0, 4, 16, 2, P.tan);
      px(c, 2, 8, 3, 3, P.slateLit);
      px(c, 7, 8, 3, 3, P.accent);
      px(c, 12, 7, 3, 4, P.rust);
      speckle(c, v + 91, P.brown, 6);
    },
  },
];

export const TILE_INDEX: Record<string, number> = Object.fromEntries(
  TILES.map((t, i) => [t.key, i])
);

/* -------------------------------------------------------------------------- */
/* Sheet building + drawing                                                    */
/* -------------------------------------------------------------------------- */

let sheet: HTMLCanvasElement | null = null;

/** Paint every tile x variant once. Idempotent. */
export function buildTileSheet(): HTMLCanvasElement {
  if (sheet) return sheet;
  const cv = document.createElement("canvas");
  cv.width = VARIANTS * TILE;
  cv.height = TILES.length * TILE;
  const c = cv.getContext("2d")!;
  c.imageSmoothingEnabled = false;
  TILES.forEach((def, i) => {
    for (let v = 0; v < VARIANTS; v++) {
      c.save();
      c.translate(v * TILE, i * TILE);
      c.beginPath();
      c.rect(0, 0, TILE, TILE);
      c.clip();
      def.paint(c, v);
      c.restore();
    }
  });
  sheet = cv;
  return cv;
}

/** Stable per-cell variant pick. */
export function variantFor(x: number, y: number): number {
  const h = (x * 73856093) ^ (y * 19349663);
  return (h >>> 3) % VARIANTS;
}

export function drawTile(
  c: Ctx,
  tileId: number,
  dx: number,
  dy: number,
  mapX: number,
  mapY: number
) {
  const s = buildTileSheet();
  const v = variantFor(mapX, mapY);
  c.drawImage(s, v * TILE, tileId * TILE, TILE, TILE, dx, dy, TILE, TILE);
}
