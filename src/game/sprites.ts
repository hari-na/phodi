/**
 * Procedural character sprites.
 *
 * Same bargain as the tileset: no art files. A character is four colours
 * (skin, hair, shirt, legs) plus a silhouette flag, and `buildCharSheet`
 * paints the twelve cells (4 facings x 3 walk frames) that the engine
 * needs. Seventeen recurring cast members become seventeen colour rows in
 * `LOOKS` rather than seventeen sprite sheets somebody has to draw.
 *
 * Sheet layout: columns are walk frames, rows are facings.
 *   row 0 down, row 1 up, row 2 left, row 3 right
 *   col 0 stand, col 1 step A, col 2 step B
 *
 * Cell is 16x24: a 16x16 footprint plus 8px of headroom, which is the
 * usual top-down trick for making characters read as standing on a tile
 * rather than lying on it.
 */

import { P } from "./palette";

export const CHAR_W = 16;
export const CHAR_H = 24;

export type Facing = "down" | "up" | "left" | "right";
export const FACINGS: Facing[] = ["down", "up", "left", "right"];

type Ctx = CanvasRenderingContext2D;

function px(c: Ctx, x: number, y: number, w: number, h: number, col: string) {
  c.fillStyle = col;
  c.fillRect(x, y, w, h);
}

export interface CharLook {
  skin: string;
  hair: string;
  shirt: string;
  /** Second shirt colour: a stripe, a shawl edge, a sari border. */
  trim: string;
  legs: string;
  /** Long garment: lungi, sari, long kurta. Legs render as one block. */
  drape?: boolean;
  /** Hair that reaches the shoulders. */
  longHair?: boolean;
  /** Cap, topi or helmet. */
  cap?: string;
}

/* -------------------------------------------------------------------------- */
/* The cast                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * One entry per speakerId in content/kn/voices.json. These are the only
 * place a character's appearance is defined - the same registry idea as
 * the voice profiles, so a character stays recognisable across chapters
 * for exactly the same reason their voice does.
 */
export const LOOKS: Record<string, CharLook> = {
  player: { skin: "#a9754e", hair: "#1d1511", shirt: "#3c5a6e", trim: P.cream, legs: "#2b2f3a" },

  ravi_auto: { skin: "#8c5c3a", hair: "#15100c", shirt: "#8a7d4a", trim: P.rust, legs: "#4a4036", drape: true },
  hotel_clerk: { skin: "#a9754e", hair: "#1d1511", shirt: P.cream, trim: P.slate, legs: "#2b2f3a" },
  chai_anna: { skin: "#8c5c3a", hair: "#2a2320", shirt: "#7a9a6a", trim: P.cream, legs: "#5a4430", drape: true },
  rangaswamy: { skin: "#a9754e", hair: "#15100c", shirt: "#6d4f7a", trim: P.accent, legs: "#2b2f3a" },
  mysuru_uncle: { skin: "#9c6a45", hair: "#d8d4c8", shirt: P.cream, trim: P.amber, legs: P.cream, drape: true },
  lokesh: { skin: "#7d5033", hair: "#4a4036", shirt: "#4a6a4a", trim: P.amber, legs: "#3d4a3d", cap: "#3a4a38" },
  neighbor: { skin: "#b07f55", hair: "#1d1511", shirt: "#b4502c", trim: P.accent, legs: "#8a3b24", drape: true, longHair: true },
  vendor_aunty: { skin: "#8c5c3a", hair: "#4a4036", shirt: "#4a7c43", trim: P.accentHot, legs: "#23341f", drape: true, longHair: true },
  latha_hr: { skin: "#b07f55", hair: "#1d1511", shirt: "#5a6a8a", trim: P.cream, legs: "#2b2f3a", drape: true, longHair: true },
  karthik: { skin: "#a9754e", hair: "#15100c", shirt: "#2f5233", trim: P.accent, legs: "#39434a" },
  cook_aunty: { skin: "#9c6a45", hair: "#2a2320", shirt: "#8a3b24", trim: P.accentHot, legs: "#5a2a1c", drape: true, longHair: true },
  gas_uncle: { skin: "#8c5c3a", hair: "#4a4036", shirt: "#7a674c", trim: P.rust, legs: "#4a4036", drape: true },
  pharmacist: { skin: "#b07f55", hair: "#1d1511", shirt: P.cream, trim: "#4a7c43", legs: "#39434a" },
  anika: { skin: "#b07f55", hair: "#15100c", shirt: "#c9683f", trim: P.accentHot, legs: "#8a3b24", longHair: true },
  amma: { skin: "#9c6a45", hair: "#8a8678", shirt: "#4a7c43", trim: P.accentHot, legs: "#23341f", drape: true, longHair: true },
  appa: { skin: "#8c5c3a", hair: "#d8d4c8", shirt: P.cream, trim: P.slate, legs: P.cream, drape: true },
  temple_auntie: { skin: "#9c6a45", hair: "#8a8678", shirt: "#d9a441", trim: P.rust, legs: "#8a3b24", drape: true, longHair: true },
};

export function lookFor(id: string): CharLook {
  return LOOKS[id] ?? LOOKS.player;
}

/* -------------------------------------------------------------------------- */
/* Painting                                                                    */
/* -------------------------------------------------------------------------- */

function paintChar(c: Ctx, look: CharLook, facing: Facing, frame: number) {
  const shade = "rgba(7,7,6,0.30)";

  // Walk cycle: legs and arms swing in opposition. Frame 0 is the rest
  // pose, so a standing NPC never looks mid-stride.
  const swing = frame === 0 ? 0 : frame === 1 ? 1 : -1;

  // Contact shadow. Drawn first so everything else sits on top of it.
  px(c, 4, 22, 8, 2, shade);

  /* legs ------------------------------------------------------------- */
  if (look.drape) {
    // One garment block: lungi, sari, dhoti. Hem sways a pixel.
    px(c, 4, 17, 8, 6, look.legs);
    px(c, 4, 17, 8, 1, look.trim);
    px(c, 4 + (swing > 0 ? 1 : 0), 22, 8, 1, look.trim);
    px(c, 5, 23, 2, 1, P.ink2);
    px(c, 9, 23, 2, 1, P.ink2);
  } else {
    px(c, 5, 18, 3, 4 + swing, look.legs);
    px(c, 8, 18, 3, 4 - swing, look.legs);
    px(c, 5, 22 + swing, 3, 1, P.ink2);
    px(c, 8, 22 - swing, 3, 1, P.ink2);
  }

  /* torso ------------------------------------------------------------ */
  px(c, 4, 11, 8, 7, look.shirt);
  px(c, 4, 16, 8, 1, look.trim);
  if (facing === "down") px(c, 7, 11, 2, 5, look.trim);

  /* arms ------------------------------------------------------------- */
  const armL = 12 - swing;
  const armR = 12 + swing;
  px(c, 3, armL, 1, 5, look.shirt);
  px(c, 12, armR, 1, 5, look.shirt);
  px(c, 3, armL + 5, 1, 2, look.skin);
  px(c, 12, armR + 5, 1, 2, look.skin);

  /* head ------------------------------------------------------------- */
  px(c, 4, 3, 8, 8, look.skin);
  px(c, 4, 10, 8, 1, look.skin);

  // Hair. The back of the head is a solid cap; the front shows a hairline.
  if (facing === "up") {
    px(c, 4, 3, 8, 7, look.hair);
  } else {
    px(c, 4, 3, 8, 3, look.hair);
    px(c, 4, 3, 1, 5, look.hair);
    px(c, 11, 3, 1, 5, look.hair);
  }
  if (look.longHair) {
    px(c, 3, 5, 1, 7, look.hair);
    px(c, 12, 5, 1, 7, look.hair);
    if (facing === "up") px(c, 4, 9, 8, 3, look.hair);
  }
  if (look.cap) {
    px(c, 3, 2, 10, 3, look.cap);
    px(c, 3, 5, 10, 1, P.ink2);
  }

  /* face ------------------------------------------------------------- */
  const eye = P.ink;
  if (facing === "down") {
    px(c, 6, 7, 1, 2, eye);
    px(c, 9, 7, 1, 2, eye);
  } else if (facing === "left") {
    px(c, 5, 7, 1, 2, eye);
  } else if (facing === "right") {
    px(c, 10, 7, 1, 2, eye);
  }
}


/**
 * One-pixel dark keyline around the silhouette.
 *
 * Characters are small, dark and standing on mid-tone paving, so without
 * this they dissolve into the background the moment the scene gets busy.
 * It is the single cheapest readability win in the whole renderer.
 *
 * Only strongly opaque pixels cast an outline, which keeps the soft
 * contact shadow under the feet from growing a hard border.
 */
function outline(c: Ctx) {
  const w = c.canvas.width;
  const h = c.canvas.height;
  const img = c.getImageData(0, 0, w, h);
  const src = img.data;
  const out = new Uint8ClampedArray(src);
  const solidAt = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < w && y < h && src[(y * w + x) * 4 + 3] > 200;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (src[i + 3] !== 0) continue;
      if (
        solidAt(x - 1, y) ||
        solidAt(x + 1, y) ||
        solidAt(x, y - 1) ||
        solidAt(x, y + 1)
      ) {
        out[i] = 7;
        out[i + 1] = 7;
        out[i + 2] = 6;
        out[i + 3] = 225;
      }
    }
  }
  c.putImageData(new ImageData(out, w, h), 0, 0);
}

const charCache = new Map<string, HTMLCanvasElement>();

/** Build (and memoise) the 12-cell sheet for one character id. */
export function buildCharSheet(id: string): HTMLCanvasElement {
  const hit = charCache.get(id);
  if (hit) return hit;

  const look = lookFor(id);
  const cv = document.createElement("canvas");
  cv.width = CHAR_W * 3;
  cv.height = CHAR_H * 4;
  const c = cv.getContext("2d")!;
  c.imageSmoothingEnabled = false;

  // Paint each cell on its own canvas so the outline pass cannot bleed
  // from one walk frame into the next.
  const cell = document.createElement("canvas");
  cell.width = CHAR_W;
  cell.height = CHAR_H;
  const cc = cell.getContext("2d")!;
  cc.imageSmoothingEnabled = false;

  FACINGS.forEach((facing, row) => {
    for (let frame = 0; frame < 3; frame++) {
      cc.clearRect(0, 0, CHAR_W, CHAR_H);
      paintChar(cc, look, facing, frame);
      outline(cc);
      c.drawImage(cell, frame * CHAR_W, row * CHAR_H);
    }
  });

  charCache.set(id, cv);
  return cv;
}

export function facingRow(f: Facing): number {
  return FACINGS.indexOf(f);
}

/* -------------------------------------------------------------------------- */
/* Props                                                                       */
/* -------------------------------------------------------------------------- */

export const PROP_SIZE: Record<string, [number, number]> = {
  auto: [28, 22],
  cart: [24, 18],
};

const propCache = new Map<string, HTMLCanvasElement>();

function paintAuto(c: Ctx) {
  // The yellow-and-green three-wheeler, side on, facing left.
  px(c, 2, 19, 24, 2, "rgba(7,7,6,0.35)");
  // canopy
  px(c, 4, 2, 20, 7, P.accent);
  px(c, 4, 2, 20, 1, P.accentHot);
  // cabin
  px(c, 3, 9, 22, 8, P.green2);
  px(c, 3, 9, 22, 1, P.green3);
  // windscreen and side opening
  px(c, 5, 4, 7, 5, P.night);
  px(c, 14, 4, 8, 5, P.slate);
  // front cowl
  px(c, 1, 11, 3, 5, P.accent);
  px(c, 0, 13, 2, 2, P.cream);
  // wheels
  px(c, 4, 16, 5, 5, P.ink);
  px(c, 5, 17, 3, 3, P.slateLit);
  px(c, 19, 16, 5, 5, P.ink);
  px(c, 20, 17, 3, 3, P.slateLit);
  // meter box
  px(c, 12, 10, 2, 3, P.ink2);
}

function paintCart(c: Ctx) {
  px(c, 1, 15, 22, 2, "rgba(7,7,6,0.35)");
  px(c, 2, 4, 20, 8, P.brown2);
  px(c, 2, 4, 20, 1, P.tan);
  // produce
  px(c, 4, 1, 4, 4, P.green3);
  px(c, 9, 2, 4, 3, P.rust);
  px(c, 14, 1, 5, 4, P.accent);
  px(c, 3, 12, 4, 4, P.ink);
  px(c, 17, 12, 4, 4, P.ink);
}

export function buildProp(kind: string): HTMLCanvasElement {
  const hit = propCache.get(kind);
  if (hit) return hit;
  const [w, h] = PROP_SIZE[kind] ?? [16, 16];
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const c = cv.getContext("2d")!;
  c.imageSmoothingEnabled = false;
  if (kind === "auto") paintAuto(c);
  else if (kind === "cart") paintCart(c);
  propCache.set(kind, cv);
  return cv;
}
