/**
 * The city engine.
 *
 * A small fixed-timestep top-down renderer on a 320x180 backing store that
 * the page scales up with image-rendering: pixelated. Everything is drawn
 * at integer pixel positions - the single rule that keeps 8-bit art from
 * looking like 8-bit art that someone blurred.
 *
 * What it owns: the loop, the camera, movement and collision, depth
 * sorting, and deciding who the player is standing in front of. What it
 * does not own: dialogue, chapters, scores. It raises `onPrompt` and
 * `onInteract` and lets React handle the rest, so the 217 authored beats
 * stay exactly where they are.
 */

import { buildCharSheet, buildProp, CHAR_H, CHAR_W, facingRow, PROP_SIZE, type Facing } from "./sprites";
import { boxHitsSolid, type LoadedMap } from "./map";
import { drawTile, TILE, TILES } from "./tiles";
import { Input } from "./input";
import { P } from "./palette";
import type { MapEntity } from "./types";

/** Internal resolution. 16:9, twenty tiles across. */
export const VIEW_W = 320;
export const VIEW_H = 180;

/** Walk speed in pixels per second. */
const SPEED = 58;
/** Walk cycle frames per second. */
const ANIM_FPS = 8;
/**
 * How close someone has to be to talk to, measured from the player.
 *
 * This used to be a single probe point 13px in front of the player, and
 * an NPC had to land within 12px of that point: a circle roughly one
 * tile across, floating a tile ahead. Standing beside someone and
 * facing them was routinely not enough, because the sprites sit on a
 * 16px grid and half a tile of vertical offset put them outside it.
 * Walking up to a person and being told nothing is the worst failure
 * this street can have, since finding a person is the entire objective.
 *
 * Measure from the player instead, over a forward-facing half-disc, so
 * being next to someone is sufficient and being pressed against them
 * certainly is.
 */
const TALK_RADIUS = 22;
/** How far behind the player someone may be and still count. */
const BEHIND_SLACK = 2;

const FOOT_X = 3;
const FOOT_Y = 9;
const FOOT_W = 10;
const FOOT_H = 6;
/** Sprites are 24 tall but stand in a 16 tall tile. */
const HEAD_ROOM = CHAR_H - TILE;

const ANIM_ORDER = [0, 1, 0, 2];

const TINTS: Record<string, { color: string; alpha: number }> = {
  day: { color: "#ffe9c0", alpha: 0.0 },
  dusk: { color: "#2a1c33", alpha: 0.28 },
  night: { color: "#0b1024", alpha: 0.46 },
};

export interface Prompt {
  entityId: string;
  label: string;
  /** True when talking will open a chapter rather than an idle line. */
  isChapter: boolean;
}

export interface GameCallbacks {
  onPrompt: (p: Prompt | null) => void;
  onInteract: (entity: MapEntity) => void;
}

interface Actor {
  entity: MapEntity;
  /** World pixels: top-left of the 16x16 footprint. */
  x: number;
  y: number;
  facing: Facing;
}

export class CityGame {
  private ctx: CanvasRenderingContext2D;
  private input = new Input();
  private raf = 0;
  private last = 0;
  private running = false;
  private paused = false;

  private px = 0;
  private py = 0;
  private facing: Facing = "down";
  private animClock = 0;
  private moving = false;

  private camX = 0;
  private camY = 0;

  /**
   * Camera viewport in world pixels. A 16:9 letterbox rendered 359x202
   * on a 375x812 phone held upright: a quarter of the screen was the
   * game and the rest was black above and buttons below. The caller
   * hands us a taller window in portrait instead, so these are no
   * longer the module constants.
   */
  private vw = VIEW_W;
  private vh = VIEW_H;

  private actors: Actor[] = [];
  private prompt: Prompt | null = null;
  /** Entity ids whose chapter is currently available. */
  private active = new Set<string>();
  private walked = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private map: LoadedMap,
    private cb: GameCallbacks,
    view: { w: number; h: number } = { w: VIEW_W, h: VIEW_H }
  ) {
    this.vw = Math.max(1, Math.round(view.w));
    this.vh = Math.max(1, Math.round(view.h));
    canvas.width = this.vw;
    canvas.height = this.vh;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    ctx.imageSmoothingEnabled = false;
    this.ctx = ctx;

    this.px = map.doc.spawn.x * TILE;
    this.py = map.doc.spawn.y * TILE;
    this.facing = map.doc.spawn.facing ?? "down";

    this.actors = map.doc.entities.map((e) => ({
      entity: e,
      x: e.x * TILE,
      y: e.y * TILE,
      facing: e.facing ?? "down",
    }));

    this.centreCamera();
  }

  /* ---------------------------------------------------------------- */
  /* lifecycle                                                         */
  /* ---------------------------------------------------------------- */

  start() {
    if (this.running) return;
    this.running = true;
    this.input.attach(window);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.input.detach(window);
  }

  setPaused(p: boolean) {
    this.paused = p;
    if (p) {
      this.input.clearHeld();
      this.moving = false;
    }
  }

  /** Which entities should show as having something for the player today. */
  setActive(ids: string[]) {
    this.active = new Set(ids);
  }

  getInput() {
    return this.input;
  }

  /** Where the player is, in tiles. The HUD compass reads this. */
  playerTile() {
    return { x: this.px / TILE, y: this.py / TILE };
  }

  /**
   * Has the player taken a single step yet?
   *
   * The "use the arrow keys" hint should disappear the moment it is no
   * longer news, and the only honest signal for that is a step taken.
   */
  hasWalked() {
    return this.walked;
  }

  /**
   * Development-only inspection hook.
   *
   * Driving the game through synthetic key events to check a trigger
   * five tiles away is slow and flaky. This exposes just enough to put
   * the player somewhere and read back where they ended up. CityCanvas
   * only attaches it when NODE_ENV is not production, so it is absent
   * from the deployed bundle.
   */
  debug() {
    return {
      position: () => ({ x: this.px / TILE, y: this.py / TILE }),
      facing: () => this.facing,
      prompt: () => this.prompt,
      warpTo: (tx: number, ty: number, facing?: Facing) => {
        this.px = tx * TILE;
        this.py = ty * TILE;
        if (facing) this.facing = facing;
        this.centreCamera();
        this.updatePrompt();
      },
    };
  }

  /* ---------------------------------------------------------------- */
  /* loop                                                              */
  /* ---------------------------------------------------------------- */

  private tick = (now: number) => {
    if (!this.running) return;
    // Clamp dt so a backgrounded tab does not teleport the player through
    // a wall when it comes back.
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.update(dt);
    this.render();
    this.raf = requestAnimationFrame(this.tick);
  };

  private update(dt: number) {
    const inp = this.input.read();

    if (this.paused) {
      this.moving = false;
      return;
    }

    let dx = inp.x;
    let dy = inp.y;
    if (dx !== 0 && dy !== 0) {
      // Normalize so diagonals are not faster than the cardinals.
      const inv = Math.SQRT1_2;
      dx *= inv;
      dy *= inv;
    }

    this.moving = dx !== 0 || dy !== 0;
    if (this.moving) {
      this.walked = true;
      // Facing follows the dominant axis, which keeps the sprite from
      // flickering between two facings on a diagonal.
      if (Math.abs(inp.x) > Math.abs(inp.y)) {
        this.facing = inp.x < 0 ? "left" : "right";
      } else if (inp.y !== 0) {
        this.facing = inp.y < 0 ? "up" : "down";
      }
      this.moveBy(dx * SPEED * dt, dy * SPEED * dt);
      this.animClock += dt;
    } else {
      this.animClock = 0;
    }

    this.updatePrompt();
    this.updateCamera(dt);

    if (inp.confirm && this.prompt) {
      const actor = this.actors.find((a) => a.entity.id === this.prompt!.entityId);
      if (actor) this.cb.onInteract(actor.entity);
    }
  }

  /* ---------------------------------------------------------------- */
  /* movement                                                          */
  /* ---------------------------------------------------------------- */

  private blocked(x: number, y: number): boolean {
    if (boxHitsSolid(this.map, x + FOOT_X, y + FOOT_Y, FOOT_W, FOOT_H)) return true;
    const ax = x + FOOT_X;
    const ay = y + FOOT_Y;
    for (const a of this.actors) {
      if (a.entity.passable) continue;
      const [bw, bh] =
        a.entity.kind === "prop"
          ? [PROP_SIZE[a.entity.prop ?? ""]?.[0] ?? TILE, 8]
          : [FOOT_W, FOOT_H];
      const bx = a.entity.kind === "prop" ? a.x : a.x + FOOT_X;
      const by = a.entity.kind === "prop" ? a.y + TILE - bh : a.y + FOOT_Y;
      if (ax < bx + bw && ax + FOOT_W > bx && ay < by + bh && ay + FOOT_H > by) {
        return true;
      }
    }
    return false;
  }

  /** Axis-separated so sliding along a wall feels right instead of sticking. */
  private moveBy(dx: number, dy: number) {
    if (dx !== 0 && !this.blocked(this.px + dx, this.py)) this.px += dx;
    if (dy !== 0 && !this.blocked(this.px, this.py + dy)) this.py += dy;
  }

  /* ---------------------------------------------------------------- */
  /* interaction                                                       */
  /* ---------------------------------------------------------------- */

  private updatePrompt() {
    const cx = this.px + TILE / 2;
    const cy = this.py + FOOT_Y + FOOT_H / 2;
    const dir =
      this.facing === "left"
        ? [-1, 0]
        : this.facing === "right"
        ? [1, 0]
        : this.facing === "up"
        ? [0, -1]
        : [0, 1];
    let found: Actor | null = null;
    let bestDist = Infinity;
    for (const a of this.actors) {
      if (a.entity.kind !== "npc") continue;
      const ex = a.x + TILE / 2;
      const ey = a.y + FOOT_Y + FOOT_H / 2;
      const dx = ex - cx;
      const dy = ey - cy;
      const d = Math.hypot(dx, dy);
      if (d > TALK_RADIUS) continue;
      // In front of you, give or take. NPCs are solid, so someone you
      // have walked into is right here and should be talkable.
      if (dx * dir[0] + dy * dir[1] < -BEHIND_SLACK) continue;
      if (d < bestDist) {
        bestDist = d;
        found = a;
      }
    }

    const next: Prompt | null = found
      ? {
          entityId: found.entity.id,
          label: found.entity.label ?? found.entity.speakerId ?? "Someone",
          isChapter: this.active.has(found.entity.id),
        }
      : null;

    const changed =
      (next?.entityId ?? null) !== (this.prompt?.entityId ?? null) ||
      (next?.isChapter ?? false) !== (this.prompt?.isChapter ?? false);
    this.prompt = next;
    if (changed) this.cb.onPrompt(next);
  }

  /* ---------------------------------------------------------------- */
  /* camera                                                            */
  /* ---------------------------------------------------------------- */

  private targetCamera(): [number, number] {
    const cx = this.px + TILE / 2 - this.vw / 2;
    const cy = this.py + TILE / 2 - this.vh / 2;
    const maxX = Math.max(0, this.map.pixelWidth - this.vw);
    const maxY = Math.max(0, this.map.pixelHeight - this.vh);
    return [
      this.map.pixelWidth <= this.vw ? (this.map.pixelWidth - this.vw) / 2 : Math.max(0, Math.min(maxX, cx)),
      this.map.pixelHeight <= this.vh ? (this.map.pixelHeight - this.vh) / 2 : Math.max(0, Math.min(maxY, cy)),
    ];
  }

  private centreCamera() {
    const [x, y] = this.targetCamera();
    this.camX = x;
    this.camY = y;
  }

  private updateCamera(dt: number) {
    const [tx, ty] = this.targetCamera();
    // Exponential ease, framerate independent. Enough lag to feel like a
    // camera, not enough to feel like the player is dragging it.
    const k = 1 - Math.exp(-12 * dt);
    this.camX += (tx - this.camX) * k;
    this.camY += (ty - this.camY) * k;
  }

  /* ---------------------------------------------------------------- */
  /* rendering                                                         */
  /* ---------------------------------------------------------------- */

  private render() {
    const c = this.ctx;
    // Snap the camera to whole pixels at draw time only. Keeping the
    // float internally means slow panning still accumulates correctly.
    const ox = Math.round(this.camX);
    const oy = Math.round(this.camY);

    c.fillStyle = P.void;
    c.fillRect(0, 0, this.vw, this.vh);

    const x0 = Math.max(0, Math.floor(ox / TILE));
    const y0 = Math.max(0, Math.floor(oy / TILE));
    const x1 = Math.min(this.map.width - 1, Math.floor((ox + this.vw) / TILE));
    const y1 = Math.min(this.map.height - 1, Math.floor((oy + this.vh) / TILE));

    /* ground ------------------------------------------------------- */
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const id = this.map.ground[ty * this.map.width + tx];
        drawTile(c, id, tx * TILE - ox, ty * TILE - oy, tx, ty);
      }
    }

    /* actors, depth sorted by their feet ---------------------------- */
    const drawables: { y: number; draw: () => void }[] = [];

    for (const a of this.actors) {
      if (a.entity.kind === "prop") {
        const kind = a.entity.prop ?? "auto";
        const [pw, ph] = PROP_SIZE[kind] ?? [TILE, TILE];
        const sprite = buildProp(kind);
        const dx = Math.round(a.x - ox);
        const dy = Math.round(a.y + TILE - ph - oy);
        drawables.push({
          y: a.y + TILE,
          draw: () => c.drawImage(sprite, dx, dy, pw, ph),
        });
      } else {
        const sheet = buildCharSheet(a.entity.speakerId ?? "player");
        const dx = Math.round(a.x - ox);
        const dy = Math.round(a.y - HEAD_ROOM - oy);
        const row = facingRow(a.facing);
        const isActive = this.active.has(a.entity.id);
        drawables.push({
          y: a.y + TILE,
          draw: () => {
            c.drawImage(sheet, 0, row * CHAR_H, CHAR_W, CHAR_H, dx, dy, CHAR_W, CHAR_H);
            if (isActive) this.drawWaitingMark(dx, dy);
          },
        });
      }
    }

    const frame = this.moving
      ? ANIM_ORDER[Math.floor(this.animClock * ANIM_FPS) % ANIM_ORDER.length]
      : 0;
    const playerSheet = buildCharSheet("player");
    const pdx = Math.round(this.px - ox);
    const pdy = Math.round(this.py - HEAD_ROOM - oy);
    const prow = facingRow(this.facing);
    drawables.push({
      y: this.py + TILE,
      draw: () =>
        c.drawImage(
          playerSheet,
          frame * CHAR_W,
          prow * CHAR_H,
          CHAR_W,
          CHAR_H,
          pdx,
          pdy,
          CHAR_W,
          CHAR_H
        ),
    });

    drawables.sort((a, b) => a.y - b.y);
    for (const d of drawables) d.draw();

    /* overlay (canopies, awnings) ----------------------------------- */
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const id = this.map.overlay[ty * this.map.width + tx];
        if (id < 0) continue;
        drawTile(c, id, tx * TILE - ox, ty * TILE - oy, tx, ty);
      }
    }

    /* time-of-day wash ---------------------------------------------- */
    const tint = TINTS[this.map.doc.tint ?? "dusk"];
    if (tint && tint.alpha > 0) {
      c.globalAlpha = tint.alpha;
      c.fillStyle = tint.color;
      c.fillRect(0, 0, this.vw, this.vh);
      c.globalAlpha = 1;
    }

    /* edge vignette, 8-bit style: hard dither rather than a gradient - */
    this.drawVignette();
  }

  /** Two-pixel checker bands at the screen edge. Cheap, and it reads as CRT. */
  private drawVignette() {
    const c = this.ctx;
    c.fillStyle = P.void;
    for (let band = 0; band < 3; band++) {
      c.globalAlpha = 0.22 - band * 0.06;
      const inset = band * 2;
      c.fillRect(0, inset, this.vw, 2);
      c.fillRect(0, this.vh - inset - 2, this.vw, 2);
      c.fillRect(inset, 0, 2, this.vh);
      c.fillRect(this.vw - inset - 2, 0, 2, this.vh);
    }
    c.globalAlpha = 1;
  }

  /** The bobbing marker over someone who has today's chapter for you. */
  private drawWaitingMark(dx: number, dy: number) {
    const c = this.ctx;
    const bob = Math.round(Math.sin(performance.now() / 260) * 1.5);
    const x = dx + 6;
    // The camera clamps to the map edge, so a giver standing near the top of
    // the view would have had their marker drawn above the backing store and
    // simply not appear - on the one screen whose instruction is "look for
    // the mark". Keep it inside the frame; the bob still reads.
    const y = Math.max(1, dy - 8 + bob);
    c.fillStyle = P.ink;
    c.fillRect(x - 1, y - 1, 6, 9);
    c.fillStyle = P.accent;
    c.fillRect(x + 1, y, 2, 4);
    c.fillRect(x + 1, y + 6, 2, 2);
  }
}

export { TILES };
