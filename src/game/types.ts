import type { Facing } from "./sprites";

/** An actor or object placed on a map. */
export interface MapEntity {
  /** Unique within the map. */
  id: string;
  kind: "npc" | "prop";
  /** Tile coordinates. Props may use fractional tiles. */
  x: number;
  y: number;
  /** For npc: the speakerId, which picks both the sprite and the voice. */
  speakerId?: string;
  /** For prop: which prop painter to use ("auto", "cart"). */
  prop?: string;
  facing?: Facing;
  /** Name shown on the interaction prompt. */
  label?: string;
  /**
   * The chapter this character opens, if the player has reached its day.
   * The city is the hub; chapters are still the content.
   */
  chapterId?: string;
  /** Narrative day the chapter belongs to, used to decide who is waiting. */
  day?: number;
  /** Lines said when there is no chapter to give. Picked at random. */
  idle?: IdleLine[];
  /** Entity does not block movement (a person standing in a doorway). */
  passable?: boolean;
}

export interface IdleLine {
  native?: string;
  translit?: string;
  en: string;
}

export interface MapDoc {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Single-character key to tile key, e.g. "." -> "asphalt". */
  legend: Record<string, string>;
  /** Ground layer: `height` strings of `width` characters. Drives collision. */
  ground: string[];
  /**
   * Overlay layer, same shape. Space means empty. Drawn after the player
   * so canopies and awnings pass in front of them.
   */
  overlay?: string[];
  spawn: { x: number; y: number; facing?: Facing };
  /** Time-of-day wash. Defaults to "dusk". */
  tint?: "day" | "dusk" | "night";
  entities: MapEntity[];
}

/** Time-of-day wash applied over the whole map. */
export type MapTint = "day" | "dusk" | "night";
