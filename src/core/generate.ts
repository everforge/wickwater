// Seeded delta generator: one trunk enters on the left and fans out into
// channels that wander, cross and reach the sea on the right. Shrines sit on
// the banks. The same seed and size always give the same puzzle.
import { COLORS, idx, type Puzzle, type Shrine, type Size } from "./model.js";
import { randInt, rng } from "./rng.js";

interface Shape {
  w: number;
  h: number;
  channels: number;
  laneRows: number;
  shrines: number;
  stones: number;
  dredges: number;
  perColor: number;
}

export const SHAPES: Record<Size, Shape> = {
  small: { w: 36, h: 22, channels: 2, laneRows: 2, shrines: 5, stones: 4, dredges: 2, perColor: 10 },
  medium: { w: 48, h: 30, channels: 3, laneRows: 2, shrines: 7, stones: 6, dredges: 3, perColor: 12 },
  large: { w: 64, h: 40, channels: 4, laneRows: 3, shrines: 10, stones: 8, dredges: 4, perColor: 15 },
};

export function generatePuzzle(seed: number, size: Size): Puzzle {
  const s = SHAPES[size];
  const { w, h } = s;
  const r = rng((seed ^ (size.length * 0x9e3779b1)) >>> 0);
  const water = new Uint8Array(w * h);
  const set = (x: number, y: number) => {
    if (x >= 0 && x < w && y >= 1 && y < h - 1) water[y * w + x] = 1;
  };
  const disc = (cx: number, cy: number, rad: number) => {
    const k = Math.ceil(rad);
    for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) if (dx * dx + dy * dy <= rad * rad + 0.3) set(cx + dx, cy + dy);
  };

  // Trunk: a straight reach as wide as the three lanes.
  const inletRows = s.laneRows * COLORS;
  const inletTop = Math.floor((h - inletRows) / 2);
  const trunk = Math.max(5, Math.floor(w * 0.16));
  for (let x = 0; x < trunk; x++) for (let y = inletTop; y < inletTop + inletRows; y++) set(x, y);

  // Channels: piecewise-linear courses through random waypoints, with jitter.
  const mid = inletTop + inletRows / 2;
  const margin = 3;
  for (let c = 0; c < s.channels; c++) {
    const band = (h - 2 * margin) / s.channels;
    const endY = margin + band * (c + 0.5) + (r() - 0.5) * band * 0.5;
    const knots = 3;
    const pts: Array<[number, number]> = [[trunk - 1, mid + (c - (s.channels - 1) / 2) * 1.2]];
    for (let k = 1; k <= knots; k++) {
      const px = trunk + ((w - 1 - trunk) * k) / (knots + 1);
      const py = margin + r() * (h - 2 * margin);
      pts.push([px, py * 0.6 + endY * 0.4]);
    }
    pts.push([w - 1, endY]);
    let rad = 0.8 + r() * 0.4;
    let prevY = Math.round(pts[0][1]);
    let wobble = 0;
    for (let x = trunk - 1; x < w; x++) {
      let seg = 0;
      while (seg < pts.length - 2 && x > pts[seg + 1][0]) seg++;
      const [x0, y0] = pts[seg];
      const [x1, y1] = pts[seg + 1];
      const t = x1 === x0 ? 0 : (x - x0) / (x1 - x0);
      const smooth = t * t * (3 - 2 * t);
      wobble = wobble * 0.7 + (r() - 0.5) * 1.2;
      const settle = x > w - 4 ? 0 : wobble;
      const y = Math.max(margin, Math.min(h - 1 - margin, Math.round(y0 + (y1 - y0) * smooth + settle)));
      rad = Math.max(0.7, Math.min(1.5, rad + (r() - 0.5) * 0.3));
      const step = y > prevY ? 1 : -1;
      for (let yy = prevY; yy !== y; yy += step) disc(x, yy, rad);
      disc(x, y, rad);
      prevY = y;
    }
  }

  // Shrines: bank cells spread out by farthest-point sampling over random candidates.
  const bank: Array<[number, number]> = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = trunk + 1; x < w - 2; x++) {
      if (water[y * w + x]) continue;
      if (water[y * w + x - 1] || water[y * w + x + 1] || water[(y - 1) * w + x] || water[(y + 1) * w + x]) bank.push([x, y]);
    }
  }
  const shrines: Shrine[] = [];
  // Fisher-Yates, not sort() with a random comparator: engines call the
  // comparator a different number of times, which would desync the seed.
  const colorOrder = [0, 1, 2];
  for (let i = colorOrder.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [colorOrder[i], colorOrder[j]] = [colorOrder[j], colorOrder[i]];
  }
  while (shrines.length < s.shrines && bank.length > 0) {
    let best = -1;
    let bestD = -1;
    for (let k = 0; k < 14; k++) {
      const i = Math.floor(r() * bank.length);
      let d = 1e9;
      for (const q of shrines) d = Math.min(d, (q.x - bank[i][0]) ** 2 + (q.y - bank[i][1]) ** 2);
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    const [x, y] = bank[best];
    bank.splice(best, 1);
    if (shrines.length > 0 && bestD < 16) continue;
    shrines.push({ id: shrines.length, x, y, color: colorOrder[shrines.length % COLORS], need: randInt(r, 2, 4) });
  }

  const puzzle: Puzzle = {
    seed,
    size,
    w,
    h,
    water,
    inletTop,
    laneRows: s.laneRows,
    shrines,
    stones: s.stones,
    dredges: s.dredges,
    lanterns: s.perColor * COLORS,
    releaseEvery: 5,
    maxTicks: 40 * w,
    totalGlow: shrines.reduce((a, q) => a + q.need, 0),
  };
  return puzzle;
}

/** True when the cell is water in the untouched puzzle. */
export const isWater = (p: Puzzle, x: number, y: number) => x >= 0 && y >= 0 && x < p.w && y < p.h && p.water[idx(p, x, y)] === 1;
