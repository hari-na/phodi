"use client";

import { useEffect, useRef } from "react";
import { buildCharSheet, CHAR_H, CHAR_W, facingRow, type Facing } from "@/game/sprites";

interface Props {
  speakerId: string;
  facing?: Facing;
  /** Integer upscale factor. Non-integer scaling would break the pixel grid. */
  scale?: number;
  className?: string;
}

/**
 * One character's sprite, lifted out of the game sheet and drawn in the
 * DOM at an integer scale.
 *
 * The in-world dialogue box needs a face beside the name, and the sprite
 * the player just walked up to is a better answer than a second set of
 * portrait art: it is the same character they can see standing in the
 * street behind the box.
 */
export function PixelPortrait({
  speakerId,
  facing = "down",
  scale = 3,
  className,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(
      buildCharSheet(speakerId),
      0,
      facingRow(facing) * CHAR_H,
      CHAR_W,
      CHAR_H,
      0,
      0,
      CHAR_W,
      CHAR_H
    );
  }, [speakerId, facing]);

  return (
    <canvas
      ref={ref}
      width={CHAR_W}
      height={CHAR_H}
      aria-hidden
      className={className}
      style={{
        width: CHAR_W * scale,
        height: CHAR_H * scale,
        imageRendering: "pixelated",
      }}
    />
  );
}
