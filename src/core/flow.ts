// The current. Water is treated as a potential flow: the potential is 1 along
// the inlet, 0 along the sea, and satisfies Laplace's equation on water cells
// with no flow through banks. Velocity is the downhill gradient. Stones and
// dredged cells change the water mask, so every placement reroutes the river.
import { idx, type Piece, type Puzzle } from "./model.js";

export class PieceError extends Error {}

export interface Field {
  w: number;
  h: number;
  /** Water mask after pieces. */
  water: Uint8Array;
  /** Cell-centre velocity in cells per tick. */
  vx: Float64Array;
  vy: Float64Array;
}

const SWEEPS = 700;
const OMEGA = 1.86;
/** Speed in the trunk, and the cap everywhere, in cells per tick. */
export const TRUNK_SPEED = 0.2;
export const MAX_SPEED = 0.45;

/** Check a placement against the rules and return the resulting water mask. */
export function applyPieces(p: Puzzle, pieces: readonly Piece[]): Uint8Array {
  const water = p.water.slice();
  const seen = new Set<number>();
  let stones = 0;
  let dredges = 0;
  for (const piece of pieces) {
    const { x, y } = piece;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= p.w || y >= p.h) throw new PieceError("piece is off the map");
    const i = idx(p, x, y);
    if (seen.has(i)) throw new PieceError("two pieces on the same cell");
    seen.add(i);
    if (x < 2 || x > p.w - 3) throw new PieceError("the inlet and the shore must stay clear");
    if (piece.kind === "stone") {
      if (!p.water[i]) throw new PieceError("stones go on water");
      if (++stones > p.stones) throw new PieceError(`at most ${p.stones} stones`);
      water[i] = 0;
    } else if (piece.kind === "dredge") {
      if (p.water[i]) throw new PieceError("only land can be dredged");
      if (y < 1 || y > p.h - 2) throw new PieceError("the map edge cannot be dredged");
      if (p.shrines.some((s) => s.x === x && s.y === y)) throw new PieceError("a shrine stands there");
      if (++dredges > p.dredges) throw new PieceError(`at most ${p.dredges} dredged cells`);
      water[i] = 1;
    } else {
      throw new PieceError("unknown piece");
    }
  }
  if (!reachesSea(p, water)) throw new PieceError("the river must still reach the sea");
  return water;
}

function reachesSea(p: Puzzle, water: Uint8Array): boolean {
  const { w, h } = p;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let y = 0; y < h; y++) if (water[y * w]) stack.push(y * w), (seen[y * w] = 1);
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    if (x === w - 1) return true;
    for (const j of [i - 1, i + 1, i - w, i + w]) {
      if (j < 0 || j >= w * h || seen[j] || !water[j]) continue;
      if ((j === i - 1 && x === 0) || (j === i + 1 && x === w - 1)) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  return false;
}

/** Solve the current for a puzzle with pieces placed. Throws PieceError on an illegal placement. */
export function solveFlow(p: Puzzle, pieces: readonly Piece[]): Field {
  const water = applyPieces(p, pieces);
  const { w, h } = p;
  const phi = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) phi[y * w + x] = 1 - x / (w - 1);

  // Symmetric successive over-relaxation with a fixed sweep count, so the
  // result is the same on every machine.
  const relax = (i: number) => {
    let sum = 0;
    let n = 0;
    if (water[i - 1]) (sum += phi[i - 1]), n++;
    if (water[i + 1]) (sum += phi[i + 1]), n++;
    if (water[i - w]) (sum += phi[i - w]), n++;
    if (water[i + w]) (sum += phi[i + w]), n++;
    if (n > 0) phi[i] += OMEGA * (sum / n - phi[i]);
  };
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    if (sweep % 2 === 0) {
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (water[y * w + x]) relax(y * w + x);
    } else {
      for (let y = h - 2; y >= 1; y--) for (let x = w - 2; x >= 1; x--) if (water[y * w + x]) relax(y * w + x);
    }
  }

  const vx = new Float64Array(w * h);
  const vy = new Float64Array(w * h);
  const drop = (a: number, b: number) => (water[a] && water[b] ? phi[a] - phi[b] : 0);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!water[i]) continue;
      if (x === 0) vx[i] = drop(i, i + 1);
      else if (x === w - 1) vx[i] = drop(i - 1, i);
      else vx[i] = 0.5 * (drop(i - 1, i) + drop(i, i + 1));
      vy[i] = 0.5 * (drop(i - w, i) + drop(i, i + w));
    }
  }

  // Scale so the trunk runs at TRUNK_SPEED, then cap.
  let inlet = 0;
  let n = 0;
  for (let y = 0; y < h; y++) if (water[y * w]) (inlet += vx[y * w]), n++;
  const scale = inlet > 1e-12 ? (TRUNK_SPEED * n) / inlet : 0;
  for (let i = 0; i < w * h; i++) {
    let ax = vx[i] * scale;
    let ay = vy[i] * scale;
    const sp = Math.sqrt(ax * ax + ay * ay);
    if (sp > MAX_SPEED) {
      ax *= MAX_SPEED / sp;
      ay *= MAX_SPEED / sp;
    }
    vx[i] = ax;
    vy[i] = ay;
  }
  return { w, h, water, vx, vy };
}

/** Bilinear sample of the velocity at a point (cell centres are at +0.5). Land counts as still. */
export function sample(f: Field, x: number, y: number, out: [number, number]): void {
  const gx = x - 0.5;
  const gy = y - 0.5;
  let x0 = Math.floor(gx);
  let y0 = Math.floor(gy);
  const tx = gx - x0;
  const ty = gy - y0;
  if (x0 < 0) x0 = 0;
  if (y0 < 0) y0 = 0;
  const x1 = x0 + 1 < f.w ? x0 + 1 : f.w - 1;
  const y1 = y0 + 1 < f.h ? y0 + 1 : f.h - 1;
  if (x0 >= f.w) x0 = f.w - 1;
  if (y0 >= f.h) y0 = f.h - 1;
  const a = y0 * f.w + x0;
  const b = y0 * f.w + x1;
  const c = y1 * f.w + x0;
  const d = y1 * f.w + x1;
  const wa = (1 - tx) * (1 - ty);
  const wb = tx * (1 - ty);
  const wc = (1 - tx) * ty;
  const wd = tx * ty;
  // Weight only by water cells so lanterns do not stall along a bank.
  const wsum = wa * f.water[a] + wb * f.water[b] + wc * f.water[c] + wd * f.water[d];
  if (wsum <= 0) {
    out[0] = 0;
    out[1] = 0;
    return;
  }
  out[0] = (wa * f.vx[a] + wb * f.vx[b] + wc * f.vx[c] + wd * f.vx[d]) / wsum;
  out[1] = (wa * f.vy[a] + wb * f.vy[b] + wc * f.vy[c] + wd * f.vy[d]) / wsum;
}
