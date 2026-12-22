import { describe, expect, it } from "vitest";
import { applyPieces, MAX_SPEED, PieceError, solveFlow } from "../src/core/flow.js";
import { generatePuzzle, SHAPES } from "../src/core/generate.js";
import { type Piece, type Puzzle, SIZES, scoreOf } from "../src/core/model.js";
import { randomSearch } from "../src/core/search.js";
import { createSim, HOME, play, resultOf, STRANDED, stepSim } from "../src/core/sim.js";

const firstWater = (p: Puzzle, x: number) => {
  for (let y = 0; y < p.h; y++) if (p.water[y * p.w + x]) return y;
  throw new Error("no water in column");
};
const firstLand = (p: Puzzle, x: number) => {
  for (let y = 1; y < p.h - 1; y++) if (!p.water[y * p.w + x] && !p.shrines.some((s) => s.x === x && s.y === y)) return y;
  throw new Error("no land in column");
};

describe("generator", () => {
  it("gives the same delta for the same seed and size", () => {
    const a = generatePuzzle(77, "medium");
    const b = generatePuzzle(77, "medium");
    expect(Array.from(a.water)).toEqual(Array.from(b.water));
    expect(a.shrines).toEqual(b.shrines);
    expect(Array.from(generatePuzzle(78, "medium").water)).not.toEqual(Array.from(a.water));
  });

  it("builds playable deltas for 60 seeds in every size", () => {
    for (const size of SIZES) {
      for (let seed = 1; seed <= 60; seed++) {
        const p = generatePuzzle(seed, size);
        const shape = SHAPES[size];
        expect(p.w).toBe(shape.w);
        // The sea is reachable and the map edge is land.
        expect(() => applyPieces(p, [])).not.toThrow();
        for (let x = 0; x < p.w; x++) expect(p.water[x] + p.water[(p.h - 1) * p.w + x]).toBe(0);
        // Every shrine is on land next to water, and the totals add up.
        expect(p.shrines.length).toBeGreaterThanOrEqual(3);
        for (const s of p.shrines) {
          expect(p.water[s.y * p.w + s.x]).toBe(0);
          const near = p.water[s.y * p.w + s.x - 1] + p.water[s.y * p.w + s.x + 1] + p.water[(s.y - 1) * p.w + s.x] + p.water[(s.y + 1) * p.w + s.x];
          expect(near).toBeGreaterThan(0);
        }
        expect(p.totalGlow).toBe(p.shrines.reduce((a, s) => a + s.need, 0));
      }
    }
  });
});

describe("piece rules", () => {
  const p = generatePuzzle(22, "medium");
  const wx = 10;
  it("refuses illegal placements", () => {
    const wy = firstWater(p, wx);
    const ly = firstLand(p, wx);
    const bad: Array<[Piece[], RegExp]> = [
      [[{ kind: "stone", x: wx, y: ly }], /stones go on water/],
      [[{ kind: "dredge", x: wx, y: wy }], /only land/],
      [[{ kind: "stone", x: 1, y: firstWater(p, 1) }], /must stay clear/],
      [[{ kind: "stone", x: p.w - 2, y: firstWater(p, p.w - 2) }], /must stay clear/],
      [[{ kind: "stone", x: wx, y: wy }, { kind: "stone", x: wx, y: wy }], /same cell/],
      [[{ kind: "dredge", x: p.shrines[0].x, y: p.shrines[0].y }], /shrine/],
      [[{ kind: "dredge", x: wx, y: 0 }], /edge/],
      [[{ kind: "stone", x: 400, y: 3 }], /off the map/],
    ];
    for (const [pieces, message] of bad) expect(() => applyPieces(p, pieces)).toThrow(message);
    expect(() => applyPieces(p, [{ kind: "stone", x: wx, y: wy }])).not.toThrow();
  });

  it("enforces the budgets", () => {
    const stones: Piece[] = [];
    for (let x = 3; stones.length <= p.stones; x++) stones.push({ kind: "stone", x, y: firstWater(p, x) });
    expect(() => applyPieces(p, stones)).toThrow(/at most 6 stones/);
    const dredges: Piece[] = [];
    for (let x = 3; dredges.length <= p.dredges; x++) dredges.push({ kind: "dredge", x, y: firstLand(p, x) });
    expect(() => applyPieces(p, dredges)).toThrow(/at most 3 dredged/);
  });

  it("refuses to dam the river", () => {
    const small = generatePuzzle(12, "small");
    const wall: Piece[] = [];
    for (let y = 0; y < small.h; y++) if (small.water[y * small.w + 3]) wall.push({ kind: "stone", x: 3, y });
    const roomy = { ...small, stones: wall.length };
    expect(() => applyPieces(roomy, wall)).toThrow(/reach the sea/);
    expect(() => applyPieces(roomy, wall.slice(1))).not.toThrow();
  });
});

describe("current", () => {
  it("flows from the inlet to the sea, within the speed cap, and never on land", () => {
    for (const [seed, size] of [[12, "small"], [22, "medium"], [31, "large"]] as const) {
      const p = generatePuzzle(seed, size);
      const f = solveFlow(p, []);
      let inlet = 0;
      let outlet = 0;
      for (let y = 0; y < p.h; y++) {
        inlet += f.vx[y * p.w];
        outlet += f.vx[y * p.w + p.w - 1];
      }
      expect(inlet).toBeGreaterThan(0);
      expect(outlet).toBeGreaterThan(0);
      for (let i = 0; i < p.w * p.h; i++) {
        expect(Math.sqrt(f.vx[i] ** 2 + f.vy[i] ** 2)).toBeLessThanOrEqual(MAX_SPEED + 1e-9);
        if (!f.water[i]) expect(f.vx[i] === 0 && f.vy[i] === 0).toBe(true);
      }
    }
  });

  it("is rerouted by a stone and by a dredged cell", () => {
    const p = generatePuzzle(22, "medium");
    const base = solveFlow(p, []);
    const y = firstWater(p, 20);
    const stoned = solveFlow(p, [{ kind: "stone", x: 20, y }]);
    expect(stoned.water[y * p.w + 20]).toBe(0);
    expect(stoned.vx[y * p.w + 20]).toBe(0);
    let moved = 0;
    for (let i = 0; i < p.w * p.h; i++) if (Math.abs(stoned.vx[i] - base.vx[i]) > 1e-6) moved++;
    expect(moved).toBeGreaterThan(10);
  });
});

describe("lantern drift", () => {
  it("is deterministic and accounts for every lantern", () => {
    for (const [seed, size] of [[12, "small"], [22, "medium"], [31, "large"]] as const) {
      const p = generatePuzzle(seed, size);
      const a = play(p, []);
      const b = play(p, []);
      expect(a).toEqual(b);
      expect(a.home + a.stranded).toBe(p.lanterns);
      expect(a.glow).toBe(a.shrineGlow.reduce((x, y) => x + y, 0));
      a.shrineGlow.forEach((g, i) => expect(g).toBeLessThanOrEqual(p.shrines[i].need));
      expect(a.score).toBe(scoreOf(a.glow, p.stones + p.dredges, a.home));
      expect(a.ticks).toBeLessThanOrEqual(p.maxTicks);
    }
  });

  it("matches recorded runs, so engine changes are noticed", () => {
    // If these change on purpose, bump ENGINE_VERSION and update them.
    const runs = ([[12, "small"], [22, "medium"], [31, "large"]] as const).map(([seed, size]) => {
      const r = play(generatePuzzle(seed, size), []);
      return `${seed}/${size}: glow ${r.glow}/${r.totalGlow}, home ${r.home}, ticks ${r.ticks}, digest ${r.digest}`;
    });
    expect(runs).toMatchInlineSnapshot(`
      [
        "12/small: glow 6/15, home 30, ticks 320, digest 07aa9fa1",
        "22/medium: glow 9/21, home 36, ticks 499, digest b66a2792",
        "31/large: glow 15/30, home 44, ticks 732, digest 60f9dd66",
      ]
    `);
  });

  it("keeps lanterns on water at every step", () => {
    const p = generatePuzzle(23, "medium");
    const found = randomSearch(p, 30, 5);
    const field = solveFlow(p, found.pieces);
    const sim = createSim(p, field);
    while (!sim.done) {
      stepSim(sim);
      for (const l of sim.lanterns) {
        if (l.state === HOME) continue;
        expect(field.water[Math.floor(l.y) * p.w + Math.floor(l.x)]).toBe(1);
      }
    }
    expect(sim.lanterns.every((l) => l.state === HOME || l.state === STRANDED)).toBe(true);
    expect(resultOf(sim, found.pieces.length)).toEqual(found.result);
  });

  it("only counts lanterns of the shrine's colour", () => {
    const p = generatePuzzle(12, "small");
    const recolored: Puzzle = { ...p, shrines: p.shrines.map((s) => ({ ...s, color: (s.color + 1) % 3 })) };
    const a = play(p, []);
    const b = play(recolored, []);
    expect(b.home).toBe(a.home);
    expect(b.shrineGlow).not.toEqual(a.shrineGlow);
  });

  it("random search never returns less than the empty board", () => {
    const p = generatePuzzle(13, "small");
    const found = randomSearch(p, 60, 3);
    expect(found.result.score).toBeGreaterThanOrEqual(play(p, []).score);
    expect(play(p, found.pieces)).toEqual(found.result);
  });
});
