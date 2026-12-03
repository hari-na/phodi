/**
 * Map loading and collision.
 *
 * Maps are authored as character grids (see content/kn/maps/*.json) rather
 * than numeric tile arrays, because a street you can read in a text editor
 * is a street you will actually edit. The legend maps each character to a
 * tile key from src/game/tiles.ts.
 */

import { TILE, TILES, TILE_INDEX } from "./tiles";
import type { MapDoc } from "./types";

export interface LoadedMap {
  doc: MapDoc;
  width: number;
  height: number;
  /** Ground tile ids, row-major. */
  ground: Int16Array;
  /** Overlay tile ids, row-major. -1 means empty. */
  overlay: Int16Array;
  /** Per-cell solidity, derived from the ground layer. */
  solid: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
}

function resolve(legend: Record<string, string>, ch: string): number {
  const key = legend[ch];
  if (key === undefined) return TILE_INDEX.void;
  const id = TILE_INDEX[key];
  return id === undefined ? TILE_INDEX.void : id;
}

export function loadMap(doc: MapDoc): LoadedMap {
  const { width, height } = doc;
  const ground = new Int16Array(width * height);
  const overlay = new Int16Array(width * height).fill(-1);
  const solid = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    const row = doc.ground[y] ?? "";
    for (let x = 0; x < width; x++) {
      const id = resolve(doc.legend, row[x] ?? " ");
      ground[y * width + x] = id;
      solid[y * width + x] = TILES[id].solid ? 1 : 0;
    }
  }

  if (doc.overlay) {
    for (let y = 0; y < height; y++) {
      const row = doc.overlay[y] ?? "";
      for (let x = 0; x < width; x++) {
        const ch = row[x] ?? " ";
        if (ch === " ") continue;
        overlay[y * width + x] = resolve(doc.legend, ch);
      }
    }
  }

  return {
    doc,
    width,
    height,
    ground,
    overlay,
    solid,
    pixelWidth: width * TILE,
    pixelHeight: height * TILE,
  };
}

/** True when the given tile cell blocks movement. Out of bounds is solid. */
export function isSolidTile(map: LoadedMap, tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return true;
  return map.solid[ty * map.width + tx] === 1;
}

/**
 * True when the axis-aligned box in world pixels overlaps any solid tile.
 * The box is the character's feet, not their whole sprite - a head that
 * overlaps a wall above them is fine and is what sells the depth.
 */
export function boxHitsSolid(
  map: LoadedMap,
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  const x0 = Math.floor(x / TILE);
  const x1 = Math.floor((x + w - 1) / TILE);
  const y0 = Math.floor(y / TILE);
  const y1 = Math.floor((y + h - 1) / TILE);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (isSolidTile(map, tx, ty)) return true;
    }
  }
  return false;
}
