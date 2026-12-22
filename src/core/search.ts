// A deliberately simple baseline: random placements, keep the best. It gives
// the benchmark and the demo data something to compare against; it is not a
// solver and makes no claim about how close it gets to the best score.
import { PieceError } from "./flow.js";
import type { Piece, Puzzle, Result } from "./model.js";
import { rng } from "./rng.js";
import { play } from "./sim.js";

export interface SearchResult {
  pieces: Piece[];
  result: Result;
  tried: number;
}

export function randomPieces(p: Puzzle, r: () => number): Piece[] {
  const pieces: Piece[] = [];
  const taken = new Set<number>();
  const stones = Math.floor(r() * (p.stones + 1));
  const dredges = Math.floor(r() * (p.dredges + 1));
  for (let n = 0, guard = 0; n < stones + dredges && guard < 500; guard++) {
    const kind = n < stones ? "stone" : "dredge";
    const x = 2 + Math.floor(r() * (p.w - 4));
    const y = 1 + Math.floor(r() * (p.h - 2));
    const i = y * p.w + x;
    if (taken.has(i)) continue;
    if (kind === "stone" ? !p.water[i] : p.water[i] === 1) continue;
    if (kind === "dredge") {
      const nearWater = p.water[i - 1] || p.water[i + 1] || p.water[i - p.w] || p.water[i + p.w];
      if (!nearWater || p.shrines.some((s) => s.x === x && s.y === y)) continue;
    }
    taken.add(i);
    pieces.push({ kind, x, y });
    n++;
  }
  return pieces;
}

export function randomSearch(p: Puzzle, tries: number, seed = 1): SearchResult {
  const r = rng(seed);
  let best: SearchResult = { pieces: [], result: play(p, []), tried: 1 };
  for (let t = 0; t < tries; t++) {
    const pieces = randomPieces(p, r);
    try {
      const result = play(p, pieces);
      if (result.score > best.result.score) best = { pieces, result, tried: 0 };
    } catch (e) {
      if (!(e instanceof PieceError)) throw e;
    }
  }
  best.tried = tries + 1;
  return best;
}
