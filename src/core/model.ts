// Shared game model. Everything in src/core is plain TypeScript with no
// dependencies and runs unchanged on the server and in the browser.

/** Bumped whenever generation, flow or drift rules change, so old attempts stay explainable. */
export const ENGINE_VERSION = 1;

export const SIZES = ["small", "medium", "large"] as const;
export type Size = (typeof SIZES)[number];

/** Lantern and shrine colours: 0 amber, 1 rose, 2 teal. */
export const COLORS = 3;
export const COLOR_NAMES = ["amber", "rose", "teal"] as const;

export interface Shrine {
  id: number;
  /** A land cell on the bank. */
  x: number;
  y: number;
  color: number;
  /** Matching lanterns that must drift past to light it fully. */
  need: number;
}

export interface Puzzle {
  seed: number;
  size: Size;
  w: number;
  h: number;
  /** Row-major, 1 = water, 0 = land. The river enters at x = 0 and leaves at x = w - 1. */
  water: Uint8Array;
  /** First inlet row and rows per colour lane; lane c covers rows inletTop + c*laneRows .. +laneRows-1. */
  inletTop: number;
  laneRows: number;
  shrines: Shrine[];
  /** Budgets for the two pieces a player can place. */
  stones: number;
  dredges: number;
  lanterns: number;
  releaseEvery: number;
  maxTicks: number;
  /** Sum of every shrine's need: the best possible glow. */
  totalGlow: number;
}

export type PieceKind = "stone" | "dredge";
/** A stone turns a water cell into rock; a dredge turns a land cell into water. */
export interface Piece {
  kind: PieceKind;
  x: number;
  y: number;
}

export interface Result {
  glow: number;
  totalGlow: number;
  /** Lanterns that reached the sea. */
  home: number;
  stranded: number;
  ticks: number;
  /** Matching lanterns counted per shrine, capped at its need. */
  shrineGlow: number[];
  used: number;
  score: number;
  /** Hash of the final state, to compare two runs of the engine. */
  digest: string;
}

export const idx = (p: { w: number }, x: number, y: number) => y * p.w + x;

/** Glow first, then unused pieces, then lanterns that reached the sea. */
export function scoreOf(glow: number, unused: number, home: number): number {
  return glow * 10000 + unused * 100 + home;
}
