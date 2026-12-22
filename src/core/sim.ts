// Lantern drift. A fixed-step simulation that uses only + - * / and sqrt, so
// the browser and the server get bit-identical runs from the same pieces.
import { type Field, sample, solveFlow } from "./flow.js";
import { COLORS, type Piece, type Puzzle, type Result, scoreOf } from "./model.js";

export const WAITING = 0;
export const AFLOAT = 1;
export const HOME = 2;
export const STRANDED = 3;

/** A lantern lights a matching shrine when it passes within this many cells of it. */
export const LIGHT_RADIUS = 2.1;
const STALL_WINDOW = 160;
const STALL_DISTANCE = 0.6;
const MIN_DRIFT = 0.02;

export interface Lantern {
  x: number;
  y: number;
  color: number;
  state: number;
  releaseTick: number;
  /** Bit per shrine already counted for this lantern. */
  lit: number;
  markX: number;
  markY: number;
  markTick: number;
}

export interface Sim {
  puzzle: Puzzle;
  field: Field;
  tick: number;
  lanterns: Lantern[];
  shrineGlow: number[];
  done: boolean;
}

export function createSim(puzzle: Puzzle, field: Field): Sim {
  const lanterns: Lantern[] = [];
  for (let i = 0; i < puzzle.lanterns; i++) {
    const color = i % COLORS;
    const round = Math.floor(i / COLORS);
    // Spread launches across the lane with the golden ratio so no two repeat.
    const g = (round + 1) * 0.6180339887;
    const frac = g - Math.floor(g);
    const y = puzzle.inletTop + color * puzzle.laneRows + 0.08 + frac * (puzzle.laneRows - 0.16);
    lanterns.push({ x: 0.5, y, color, state: WAITING, releaseTick: i * puzzle.releaseEvery, lit: 0, markX: 0.5, markY: y, markTick: 0 });
  }
  return { puzzle, field, tick: 0, lanterns, shrineGlow: puzzle.shrines.map(() => 0), done: false };
}

const v: [number, number] = [0, 0];

export function stepSim(sim: Sim): void {
  if (sim.done) return;
  const { puzzle, field } = sim;
  const { w } = puzzle;
  let active = 0;
  for (const l of sim.lanterns) {
    if (l.state === WAITING) {
      if (sim.tick < l.releaseTick) {
        active++;
        continue;
      }
      l.state = AFLOAT;
      l.markTick = sim.tick;
    }
    if (l.state !== AFLOAT) continue;
    active++;

    sample(field, l.x, l.y, v);
    let dx = v[0];
    let dy = v[1];
    const sp = Math.sqrt(dx * dx + dy * dy);
    if (sp > 1e-9 && sp < MIN_DRIFT) {
      dx *= MIN_DRIFT / sp;
      dy *= MIN_DRIFT / sp;
    }
    const nx = l.x + dx;
    const ny = l.y + dy;
    if (nx >= w - 0.5) {
      l.x = w - 0.5;
      l.y = ny;
      l.state = HOME;
      continue;
    }
    // Slide along banks: try the full move, then each axis on its own.
    if (wet(field, nx, ny)) {
      l.x = nx;
      l.y = ny;
    } else if (wet(field, nx, l.y)) {
      l.x = nx;
    } else if (wet(field, l.x, ny)) {
      l.y = ny;
    }

    for (const s of puzzle.shrines) {
      if (s.color !== l.color || l.lit & (1 << s.id)) continue;
      const ex = s.x + 0.5 - l.x;
      const ey = s.y + 0.5 - l.y;
      if (ex * ex + ey * ey <= LIGHT_RADIUS * LIGHT_RADIUS) {
        l.lit |= 1 << s.id;
        if (sim.shrineGlow[s.id] < s.need) sim.shrineGlow[s.id]++;
      }
    }

    if (sim.tick - l.markTick >= STALL_WINDOW) {
      const mx = l.x - l.markX;
      const my = l.y - l.markY;
      if (mx * mx + my * my < STALL_DISTANCE * STALL_DISTANCE) l.state = STRANDED;
      l.markX = l.x;
      l.markY = l.y;
      l.markTick = sim.tick;
    }
  }
  sim.tick++;
  if (active === 0 || sim.tick >= puzzle.maxTicks) {
    for (const l of sim.lanterns) if (l.state === AFLOAT || l.state === WAITING) l.state = STRANDED;
    sim.done = true;
  }
}

function wet(f: Field, x: number, y: number): boolean {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  return cx >= 0 && cy >= 0 && cx < f.w && cy < f.h && f.water[cy * f.w + cx] === 1;
}

export function resultOf(sim: Sim, used: number): Result {
  const p = sim.puzzle;
  const glow = sim.shrineGlow.reduce((a, b) => a + b, 0);
  const home = sim.lanterns.filter((l) => l.state === HOME).length;
  const stranded = sim.lanterns.filter((l) => l.state === STRANDED).length;
  // FNV-1a over the final lantern positions in 1/1024 cell units.
  let hash = 0x811c9dc5;
  const mix = (n: number) => {
    for (let k = 0; k < 4; k++) {
      hash ^= (n >>> (k * 8)) & 0xff;
      hash = Math.imul(hash, 0x01000193);
    }
  };
  mix(sim.tick);
  for (const l of sim.lanterns) {
    mix(Math.floor(l.x * 1024));
    mix(Math.floor(l.y * 1024));
    mix(l.state);
    mix(l.lit);
  }
  return {
    glow,
    totalGlow: p.totalGlow,
    home,
    stranded,
    ticks: sim.tick,
    shrineGlow: sim.shrineGlow.slice(),
    used,
    score: scoreOf(glow, p.stones + p.dredges - used, home),
    digest: (hash >>> 0).toString(16).padStart(8, "0"),
  };
}

/** Solve the current and let every lantern drift to the end. Throws PieceError on an illegal placement. */
export function play(puzzle: Puzzle, pieces: readonly Piece[]): Result {
  const sim = createSim(puzzle, solveFlow(puzzle, pieces));
  while (!sim.done) stepSim(sim);
  return resultOf(sim, pieces.length);
}
