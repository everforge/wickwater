import { useEffect, useMemo, useRef, useState } from "react";
import { generatePuzzle } from "../../core/generate";
import { SIZES, type Size } from "../../core/model";
import { api, type Delta, type DeltaSummary, glowOf } from "../api";
import { DeltaView, LANE_RGB, paintDelta } from "../render";
import { go } from "../router";

/** A small still picture of a delta, drawn from its seed. */
function Thumb({ seed, size }: { seed: number; size: Size }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const p = generatePuzzle(seed, size);
    const cell = Math.round(360 / p.w);
    const still = paintDelta(p, p.water, [], cell);
    const canvas = ref.current!;
    canvas.width = still.width;
    canvas.height = still.height;
    const g = canvas.getContext("2d")!;
    g.drawImage(still, 0, 0);
    for (const s of p.shrines) {
      const [r, gr, b] = LANE_RGB[s.color];
      g.fillStyle = `rgb(${r},${gr},${b})`;
      g.shadowColor = g.fillStyle;
      g.shadowBlur = cell * 1.5;
      g.beginPath();
      g.arc((s.x + 0.5) * cell, (s.y + 0.5) * cell, cell * 0.5, 0, Math.PI * 2);
      g.fill();
    }
  }, [seed, size]);
  return <canvas ref={ref} className="thumb" />;
}

/** Today's delta with lanterns drifting through it, as a moving backdrop. */
function Hero({ delta }: { delta: DeltaSummary }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const view = new DeltaView(ref.current!, generatePuzzle(delta.seed, delta.size));
    view.attract = true;
    view.release();
    let last = performance.now();
    let raf = requestAnimationFrame(function loop(now) {
      view.resize();
      view.frame((now - last) / 1000);
      last = now;
      raf = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(raf);
  }, [delta.seed, delta.size]);
  const mine = glowOf(delta.myScore);
  return (
    <section className="hero">
      <canvas ref={ref} style={{ aspectRatio: `${generatePuzzle(delta.seed, delta.size).w} / ${generatePuzzle(delta.seed, delta.size).h}` }} />
      <div className="hero-text">
        <div className="eyebrow">Tonight's delta</div>
        <h1>{delta.title.split(",")[0]}</h1>
        <p>
          {delta.size} · {delta.totalGlow} glow to find · {delta.players} {delta.players === 1 ? "player" : "players"} so far
          {mine !== null && <> · your best {mine}</>}
        </p>
        <button className="primary big" onClick={() => go(`/deltas/${delta.id}`)}>{mine === null ? "Play tonight's delta" : "Play again"}</button>
      </div>
    </section>
  );
}

export function HomePage() {
  const [deltas, setDeltas] = useState<DeltaSummary[] | null>(null);
  const [title, setTitle] = useState("");
  const [seed, setSeed] = useState("");
  const [size, setSize] = useState<Size>("medium");
  const [error, setError] = useState("");

  useEffect(() => {
    api<DeltaSummary[]>("GET", "/api/puzzles").then(setDeltas, (e) => setError(e.message));
  }, []);

  const daily = useMemo(() => deltas?.find((d) => d.kind === "daily") ?? null, [deltas]);
  if (!deltas) return <div className="loading">{error || "Loading…"}</div>;

  const chart = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const made = await api<Delta>("POST", "/api/puzzles", { title, seed: Number(seed), size });
      go(`/deltas/${made.id}`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const rest = deltas.filter((d) => d !== daily);
  return (
    <main className="home">
      {daily && <Hero delta={daily} />}
      <h2>The atlas</h2>
      <div className="grid">
        {rest.map((d) => {
          const mine = glowOf(d.myScore);
          const top = glowOf(d.topScore);
          return (
            <a key={d.id} className="tile" href={`#/deltas/${d.id}`}>
              <Thumb seed={d.seed} size={d.size} />
              <div className="tile-body">
                <strong>{d.title}</strong>
                <span className="muted">{d.kind === "daily" ? "past daily" : d.size}</span>
                <div className="tile-stats">
                  <span className={mine !== null && mine === d.totalGlow ? "full" : ""}>{mine === null ? "not played" : `you ${mine}/${d.totalGlow}`}</span>
                  <span className="muted">{top === null ? "no runs yet" : `best ${top}/${d.totalGlow}`}</span>
                </div>
              </div>
            </a>
          );
        })}
      </div>
      <h2>Chart a new delta</h2>
      <form className="chart" onSubmit={chart}>
        <label>Name<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} placeholder="Blackthorn Reach" /></label>
        <label>Seed<input value={seed} onChange={(e) => setSeed(e.target.value.replace(/\D/g, "").slice(0, 9))} required inputMode="numeric" placeholder="any number" /></label>
        <label>Size
          <select value={size} onChange={(e) => setSize(e.target.value as Size)}>{SIZES.map((s) => <option key={s}>{s}</option>)}</select>
        </label>
        <button className="primary" type="submit">Chart it</button>
        {error && <div className="error" role="alert">{error}</div>}
      </form>
    </main>
  );
}
