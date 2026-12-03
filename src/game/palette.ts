/**
 * The phodi 8-bit palette.
 *
 * Twenty-four colours, derived from the existing brand wash (ink #0a0908,
 * accent #e8b86d, cream #f2f0e6) so the pixel city reads as the same
 * product as the landing page, not a different app wearing a costume.
 *
 * Every tile and sprite in src/game draws from this table and nowhere
 * else. That constraint is what makes procedurally-painted art look
 * deliberate instead of arbitrary: a limited palette forgives a lot of
 * clumsy pixel placement.
 */
export const P = {
  /* neutrals / night */
  void: "#070706",
  ink: "#0a0908",
  ink2: "#15110d",
  ink3: "#221b14",

  /* earth, road, plaster */
  asphalt: "#2a2520",
  asphaltLit: "#363029",
  stone: "#4a4036",
  stoneLit: "#5d5144",
  sand: "#7a674c",
  sandLit: "#96805f",

  /* wood, brick, warm structure */
  brown: "#3d2e20",
  brown2: "#5a4430",
  tan: "#8c6f47",

  /* the accent family */
  amber: "#b8894a",
  accent: "#e8b86d",
  accentHot: "#f4d08c",

  /* light */
  cream: "#f2f0e6",
  creamDim: "#8a8678",

  /* vegetation */
  green: "#23341f",
  green2: "#3a5630",
  green3: "#567a3f",

  /* cool accents: metal, sky, water */
  slate: "#39434a",
  slateLit: "#4e5b64",
  night: "#141c28",

  /* hot accents: paint, cloth, signage */
  rust: "#8a3b24",
  red: "#b4502c",
} as const;

export type PaletteColor = (typeof P)[keyof typeof P];
