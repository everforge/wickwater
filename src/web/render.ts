// Canvas renderer for a delta: night water, the current as drifting motes,
// lanterns with light trails and shrines that brighten as they are lit.
// Drawing never feeds back into the simulation; it only reads its state.
import { type Field, PieceError, sample, solveFlow } from "../core/flow";
import type { Piece, Puzzle, Result } from "../core/model";
import { rng } from "../core/rng";
import { AFLOAT, createSim, HOME, LIGHT_RADIUS, resultOf, type Sim, STRANDED, stepSim, WAITING } from "../core/sim";

export const LANE_RGB: Array<[number, number, number]> = [
  [255, 184, 77],
  [255, 110, 150],
  [84, 226, 204],
];
const rgba = (c: number, a: number) => `rgba(${LANE_RGB[c][0]},${LANE_RGB[c][1]},${LANE_RGB[c][2]},${a})`;
export const TICKS_PER_SECOND = 30;

/** Paint the still parts of a delta: land, water, depth, dredged cells and stones. */
export function paintDelta(p: Puzzle, water: Uint8Array, pieces: readonly Piece[], cell: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = p.w * cell;
  c.height = p.h * cell;
  const g = c.getContext("2d")!;
  const { w, h } = p;

  const land = g.createLinearGradient(0, 0, 0, c.height);
  land.addColorStop(0, "#0c1424");
  land.addColorStop(1, "#0a101c");
  g.fillStyle = land;
  g.fillRect(0, 0, c.width, c.height);
  const r = rng(p.seed + 7);
  for (let n = 0; n < w * h * 0.9; n++) {
    const x = r() * w;
    const y = r() * h;
    const tone = r();
    g.fillStyle = tone > 0.5 ? `rgba(120,170,150,${0.04 + r() * 0.08})` : `rgba(90,110,160,${0.04 + r() * 0.07})`;
    g.beginPath();
    g.arc(x * cell, y * cell, cell * (0.05 + r() * 0.13), 0, Math.PI * 2);
    g.fill();
  }

  // Rounded water shape: a square and a slightly larger disc per cell.
  const shape = new Path2D();
  const deep = new Path2D();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!water[i]) continue;
      shape.rect(x * cell, y * cell, cell, cell);
      shape.moveTo((x + 0.5) * cell + cell * 0.7, (y + 0.5) * cell);
      shape.arc((x + 0.5) * cell, (y + 0.5) * cell, cell * 0.7, 0, Math.PI * 2);
      const inner = x > 0 && x < w - 1 && water[i - 1] && water[i + 1] && water[i - w] && water[i + w];
      if (inner || x === 0 || x === w - 1) {
        deep.moveTo((x + 0.5) * cell + cell * 0.6, (y + 0.5) * cell);
        deep.arc((x + 0.5) * cell, (y + 0.5) * cell, cell * 0.6, 0, Math.PI * 2);
      }
    }
  }
  g.filter = `blur(${Math.max(1, cell * 0.45)}px)`;
  g.fillStyle = "rgba(86,170,190,0.5)";
  g.fill(shape);
  g.filter = "none";
  const body = g.createLinearGradient(0, 0, c.width, 0);
  body.addColorStop(0, "#14506b");
  body.addColorStop(1, "#103a5c");
  g.fillStyle = body;
  g.fill(shape);
  g.save();
  g.clip(shape);
  g.filter = `blur(${Math.max(1, cell * 0.5)}px)`;
  g.fillStyle = "rgba(5,18,40,0.72)";
  g.fill(deep);
  g.filter = "none";
  g.restore();

  for (const piece of pieces) {
    const cx = (piece.x + 0.5) * cell;
    const cy = (piece.y + 0.5) * cell;
    if (piece.kind === "dredge") {
      g.strokeStyle = "rgba(170,230,240,0.55)";
      g.lineWidth = Math.max(1, cell * 0.07);
      g.setLineDash([cell * 0.18, cell * 0.14]);
      g.beginPath();
      g.arc(cx, cy, cell * 0.4, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    } else {
      g.fillStyle = "rgba(0,0,0,0.35)";
      g.beginPath();
      g.ellipse(cx + cell * 0.06, cy + cell * 0.1, cell * 0.5, cell * 0.44, 0, 0, Math.PI * 2);
      g.fill();
      const rock = g.createRadialGradient(cx - cell * 0.15, cy - cell * 0.18, cell * 0.05, cx, cy, cell * 0.55);
      rock.addColorStop(0, "#a9b3c4");
      rock.addColorStop(0.6, "#5d6677");
      rock.addColorStop(1, "#343b49");
      g.fillStyle = rock;
      g.beginPath();
      g.ellipse(cx, cy, cell * 0.48, cell * 0.42, -0.3, 0, Math.PI * 2);
      g.fill();
    }
  }
  return c;
}

interface Mote {
  x: number;
  y: number;
  age: number;
  life: number;
}

export type Mode = "plan" | "run" | "done";

export class DeltaView {
  pieces: Piece[] = [];
  field: Field;
  sim: Sim | null = null;
  mode: Mode = "plan";
  speed = 1;
  hover: { x: number; y: number } | null = null;
  /** Called once when a release has finished. */
  onDone: ((r: Result) => void) | null = null;
  /** Loop forever with nothing to click: used on the home page. */
  attract = false;
  showForecast = true;

  private g: CanvasRenderingContext2D;
  private cell = 8;
  private still: HTMLCanvasElement | null = null;
  private motes: Mote[] = [];
  private forecast: Array<{ color: number; pts: number[] }> = [];
  private trails: number[][] = [];
  private prev: number[] = [];
  private fade: number[] = [];
  private acc = 0;
  private time = 0;
  private waterCells: number[] = [];
  private v: [number, number] = [0, 0];

  constructor(private canvas: HTMLCanvasElement, public puzzle: Puzzle) {
    this.g = canvas.getContext("2d")!;
    this.field = solveFlow(puzzle, []);
    this.resize();
    this.rebuild();
  }

  /** Match the backing store to the element's size. Returns CSS pixels per cell. */
  resize(): number {
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = this.canvas.clientWidth || this.puzzle.w * 16;
    const cell = Math.max(3, Math.floor((cssWidth * dpr) / this.puzzle.w));
    if (cell !== this.cell || this.canvas.width !== cell * this.puzzle.w) {
      this.cell = cell;
      this.canvas.width = cell * this.puzzle.w;
      this.canvas.height = cell * this.puzzle.h;
      this.still = null;
    }
    return cssWidth / this.puzzle.w;
  }

  /** Place pieces and reroute the current. Returns the rule that was broken, or null. */
  setPieces(pieces: Piece[]): string | null {
    try {
      this.field = solveFlow(this.puzzle, pieces);
    } catch (e) {
      if (e instanceof PieceError) return e.message;
      throw e;
    }
    this.pieces = pieces;
    this.sim = null;
    this.mode = "plan";
    this.rebuild();
    return null;
  }

  release(): void {
    this.sim = createSim(this.puzzle, this.field);
    this.trails = this.sim.lanterns.map(() => []);
    this.prev = this.sim.lanterns.flatMap((l) => [l.x, l.y]);
    this.fade = this.sim.lanterns.map(() => 1);
    this.acc = 0;
    this.mode = "run";
  }

  backToPlan(): void {
    this.sim = null;
    this.mode = "plan";
  }

  private rebuild(): void {
    this.still = null;
    const { w, h } = this.puzzle;
    this.waterCells = [];
    for (let i = 0; i < w * h; i++) if (this.field.water[i]) this.waterCells.push(i);
    const count = Math.floor(this.waterCells.length * 0.55);
    this.motes = Array.from({ length: count }, () => this.spawn(true));

    // Forecast: where a few lanterns of each colour would drift with the pieces as placed.
    const sim = createSim(this.puzzle, this.field);
    const stride = Math.max(1, Math.floor(this.puzzle.lanterns / 3 / 4));
    const tracked = sim.lanterns.map((l, i) => (Math.floor(i / 3) % stride === 0 ? { color: l.color, pts: [] as number[] } : null));
    while (!sim.done) {
      stepSim(sim);
      if (sim.tick % 3 !== 0) continue;
      sim.lanterns.forEach((l, i) => {
        const t = tracked[i];
        if (t && l.state !== WAITING && t.pts.length < 4000) t.pts.push(l.x, l.y);
      });
    }
    this.forecast = tracked.filter((t): t is { color: number; pts: number[] } => t !== null && t.pts.length > 4);
  }

  private spawn(anyAge = false): Mote {
    const i = this.waterCells[Math.floor(Math.random() * this.waterCells.length)] ?? 0;
    const life = 1.2 + Math.random() * 2.4;
    return { x: (i % this.puzzle.w) + Math.random(), y: Math.floor(i / this.puzzle.w) + Math.random(), age: anyAge ? Math.random() * life : 0, life };
  }

  /** Advance animation by dt seconds and draw. */
  frame(dt: number): void {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const sim = this.sim;
    if (sim && this.mode === "run") {
      this.acc += dt * TICKS_PER_SECOND * this.speed;
      while (this.acc >= 1 && !sim.done) {
        this.acc -= 1;
        sim.lanterns.forEach((l, i) => {
          this.prev[i * 2] = l.x;
          this.prev[i * 2 + 1] = l.y;
        });
        stepSim(sim);
        sim.lanterns.forEach((l, i) => {
          if (l.state !== AFLOAT) return;
          const t = this.trails[i];
          t.push(l.x, l.y);
          if (t.length > 44) t.splice(0, 2);
        });
      }
      if (sim.done) {
        this.acc = 0;
        this.mode = "done";
        const result = resultOf(sim, this.pieces.length);
        if (this.attract) setTimeout(() => this.mode === "done" && this.release(), 2500);
        this.onDone?.(result);
      }
    }
    this.draw(dt);
  }

  private draw(dt: number): void {
    const { g, cell, puzzle: p, field } = this;
    if (!this.still) this.still = paintDelta(p, field.water, this.pieces, cell);
    g.globalCompositeOperation = "source-over";
    g.drawImage(this.still, 0, 0);

    // The current: short streaks that ride the flow.
    g.globalCompositeOperation = "lighter";
    g.lineCap = "round";
    g.lineWidth = Math.max(1, cell * 0.07);
    for (let m = 0; m < this.motes.length; m++) {
      const mote = this.motes[m];
      sample(field, mote.x, mote.y, this.v);
      const [vx, vy] = this.v;
      const sp = Math.sqrt(vx * vx + vy * vy);
      mote.age += dt;
      const nx = mote.x + vx * dt * TICKS_PER_SECOND;
      const ny = mote.y + vy * dt * TICKS_PER_SECOND;
      const inside = nx >= 0 && ny >= 0 && nx < p.w && ny < p.h && field.water[Math.floor(ny) * p.w + Math.floor(nx)] === 1;
      if (mote.age > mote.life || !inside || sp < 0.004) {
        this.motes[m] = this.spawn();
        continue;
      }
      const a = Math.sin((mote.age / mote.life) * Math.PI) * Math.min(0.5, 0.12 + sp * 1.6);
      g.strokeStyle = `rgba(150,215,240,${a})`;
      g.beginPath();
      g.moveTo((mote.x - vx * 3) * cell, (mote.y - vy * 3) * cell);
      g.lineTo(nx * cell, ny * cell);
      g.stroke();
      mote.x = nx;
      mote.y = ny;
    }

    // Lane markers at the inlet.
    for (let c = 0; c < 3; c++) {
      g.fillStyle = rgba(c, 0.55);
      g.fillRect(0, (p.inletTop + c * p.laneRows + 0.12) * cell, cell * 0.22, (p.laneRows - 0.24) * cell);
    }

    if (this.mode === "plan" && this.showForecast) {
      g.lineWidth = Math.max(1, cell * 0.1);
      g.setLineDash([cell * 0.45, cell * 0.55]);
      g.lineDashOffset = -this.time * cell * 2.2;
      for (const path of this.forecast) {
        g.strokeStyle = rgba(path.color, 0.3);
        g.beginPath();
        g.moveTo(path.pts[0] * cell, path.pts[1] * cell);
        for (let k = 2; k < path.pts.length; k += 2) g.lineTo(path.pts[k] * cell, path.pts[k + 1] * cell);
        g.stroke();
      }
      g.setLineDash([]);
    }

    const sim = this.sim;
    for (const s of p.shrines) {
      const cx = (s.x + 0.5) * cell;
      const cy = (s.y + 0.5) * cell;
      const got = sim ? sim.shrineGlow[s.id] : 0;
      const part = got / s.need;
      const pulse = part >= 1 ? 0.75 + 0.25 * Math.sin(this.time * 3 + s.id) : 1;
      g.globalCompositeOperation = "lighter";
      const rad = cell * (1.1 + 2.4 * part) * pulse;
      const halo = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
      halo.addColorStop(0, rgba(s.color, 0.22 + 0.6 * part));
      halo.addColorStop(1, rgba(s.color, 0));
      g.fillStyle = halo;
      g.beginPath();
      g.arc(cx, cy, rad, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = rgba(s.color, this.mode === "plan" ? 0.2 : 0.1);
      g.lineWidth = Math.max(1, cell * 0.05);
      g.beginPath();
      g.arc(cx, cy, LIGHT_RADIUS * cell, 0, Math.PI * 2);
      g.stroke();

      g.globalCompositeOperation = "source-over";
      const d = cell * 0.46;
      g.beginPath();
      g.moveTo(cx, cy - d);
      g.lineTo(cx + d, cy);
      g.lineTo(cx, cy + d);
      g.lineTo(cx - d, cy);
      g.closePath();
      g.fillStyle = "#0e1524";
      g.fill();
      g.fillStyle = rgba(s.color, 0.15 + 0.85 * part);
      g.fill();
      g.strokeStyle = rgba(s.color, 0.95);
      g.lineWidth = Math.max(1, cell * 0.09);
      g.stroke();
      // One pip per lantern still needed.
      for (let k = 0; k < s.need; k++) {
        const px = cx + (k - (s.need - 1) / 2) * cell * 0.36;
        const py = cy - cell * 0.82;
        g.beginPath();
        g.arc(px, py, cell * 0.12, 0, Math.PI * 2);
        g.fillStyle = k < got ? rgba(s.color, 1) : "rgba(10,16,28,0.9)";
        g.fill();
        g.strokeStyle = rgba(s.color, 0.9);
        g.lineWidth = Math.max(1, cell * 0.04);
        g.stroke();
      }
    }

    if (sim) {
      const mix = this.mode === "run" ? Math.min(1, this.acc) : 1;
      g.globalCompositeOperation = "lighter";
      g.lineCap = "round";
      sim.lanterns.forEach((l, i) => {
        if (l.state === WAITING) return;
        if (l.state === HOME) this.fade[i] = Math.max(0, this.fade[i] - dt * 2);
        if (l.state === STRANDED) this.fade[i] = Math.max(0.28, this.fade[i] - dt * 0.6);
        const f = this.fade[i];
        if (f <= 0) return;
        const x = (this.prev[i * 2] + (l.x - this.prev[i * 2]) * mix) * cell;
        const y = (this.prev[i * 2 + 1] + (l.y - this.prev[i * 2 + 1]) * mix) * cell;
        const t = this.trails[i];
        for (let k = 2; k < t.length; k += 2) {
          g.strokeStyle = rgba(l.color, (k / t.length) * 0.34 * f);
          g.lineWidth = cell * (0.08 + (k / t.length) * 0.2);
          g.beginPath();
          g.moveTo(t[k - 2] * cell, t[k - 1] * cell);
          g.lineTo(t[k] * cell, t[k + 1] * cell);
          g.stroke();
        }
        const flicker = 0.9 + 0.1 * Math.sin(this.time * 9 + i * 1.7);
        const rad = cell * 1.25 * flicker;
        const glow = g.createRadialGradient(x, y, 0, x, y, rad);
        glow.addColorStop(0, rgba(l.color, 0.75 * f));
        glow.addColorStop(0.35, rgba(l.color, 0.26 * f));
        glow.addColorStop(1, rgba(l.color, 0));
        g.fillStyle = glow;
        g.beginPath();
        g.arc(x, y, rad, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = `rgba(255,246,222,${0.95 * f})`;
        g.beginPath();
        g.arc(x, y, cell * 0.17, 0, Math.PI * 2);
        g.fill();
      });
    }

    g.globalCompositeOperation = "source-over";
    if (this.hover && this.mode === "plan" && !this.attract) {
      const { x, y } = this.hover;
      const i = y * p.w + x;
      const mine = this.pieces.some((q) => q.x === x && q.y === y);
      const wet = p.water[i] === 1;
      g.strokeStyle = mine ? "rgba(255,255,255,0.9)" : wet ? "rgba(200,210,225,0.8)" : "rgba(120,230,240,0.7)";
      g.lineWidth = Math.max(1, cell * 0.08);
      g.strokeRect(x * cell + 1, y * cell + 1, cell - 2, cell - 2);
    }
  }

  /** Counts for the heads-up display. */
  counts(): { tick: number; glow: number; afloat: number; home: number; stranded: number; waiting: number } {
    const out = { tick: this.sim?.tick ?? 0, glow: 0, afloat: 0, home: 0, stranded: 0, waiting: this.puzzle.lanterns };
    if (!this.sim) return out;
    out.waiting = 0;
    out.glow = this.sim.shrineGlow.reduce((a, b) => a + b, 0);
    for (const l of this.sim.lanterns) {
      if (l.state === AFLOAT) out.afloat++;
      else if (l.state === HOME) out.home++;
      else if (l.state === STRANDED) out.stranded++;
      else out.waiting++;
    }
    return out;
  }
}
