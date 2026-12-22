import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { generatePuzzle } from "../../core/generate";
import { COLOR_NAMES, type Piece, type Result } from "../../core/model";
import { api, type AttemptView, type Delta, type Replay, type Standing, type User } from "../api";
import { DeltaView, LANE_RGB, type Mode } from "../render";

const storeKey = (id: number) => `wickwater.pieces.${id}`;
const loadPieces = (id: number): Piece[] => {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(id)) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

export function PlayPage({ deltaId, user }: { deltaId: number; user: User }) {
  const [delta, setDelta] = useState<Delta | null>(null);
  const [board, setBoard] = useState<Standing[]>([]);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [mode, setMode] = useState<Mode>("plan");
  const [speed, setSpeed] = useState(2);
  const [forecast, setForecast] = useState(true);
  const [hud, setHud] = useState({ tick: 0, glow: 0, afloat: 0, home: 0, stranded: 0, waiting: 0 });
  const [outcome, setOutcome] = useState<{ result: Result; saved: AttemptView | null } | null>(null);
  const [watching, setWatching] = useState<Replay | null>(null);
  const [message, setMessage] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<DeltaView | null>(null);
  const watchingRef = useRef<Replay | null>(null);
  watchingRef.current = watching;

  const puzzle = useMemo(() => (delta ? generatePuzzle(delta.seed, delta.size) : null), [delta]);
  const loadBoard = useCallback(() => api<Standing[]>("GET", `/api/puzzles/${deltaId}/leaderboard`).then(setBoard), [deltaId]);

  useEffect(() => {
    api<Delta>("GET", `/api/puzzles/${deltaId}`).then(setDelta, (e) => setMessage(e.message));
    loadBoard().catch(() => {});
  }, [deltaId, loadBoard]);

  useEffect(() => {
    if (!puzzle || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const view = new DeltaView(canvas, puzzle);
    viewRef.current = view;
    const saved = loadPieces(deltaId);
    if (saved.length && view.setPieces(saved) === null) setPieces(saved);

    view.onDone = async (result) => {
      setMode("done");
      if (watchingRef.current) {
        setOutcome({ result, saved: null });
        return;
      }
      setOutcome({ result, saved: null });
      try {
        const saved = await api<AttemptView>("POST", `/api/puzzles/${deltaId}/attempts`, { pieces: view.pieces, digest: result.digest });
        setOutcome({ result: saved.result, saved });
        await loadBoard();
      } catch (e) {
        setMessage((e as Error).message);
      }
    };

    let last = performance.now();
    let frames = 0;
    let raf = requestAnimationFrame(function loop(now) {
      canvas.dataset.cell = String(view.resize());
      view.frame((now - last) / 1000);
      last = now;
      if (++frames % 6 === 0) setHud(view.counts());
      raf = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(raf);
  }, [puzzle, deltaId, loadBoard]);

  useEffect(() => {
    if (viewRef.current) viewRef.current.speed = speed;
  }, [speed, puzzle]);
  useEffect(() => {
    if (viewRef.current) viewRef.current.showForecast = forecast;
  }, [forecast, puzzle]);

  if (!delta || !puzzle) return <div className="loading">{message || "Loading…"}</div>;

  const stonesLeft = puzzle.stones - pieces.filter((p) => p.kind === "stone").length;
  const dredgesLeft = puzzle.dredges - pieces.filter((p) => p.kind === "dredge").length;

  const place = (next: Piece[]) => {
    const view = viewRef.current!;
    const broken = view.setPieces(next);
    if (broken) {
      setMessage(broken);
      return;
    }
    setMessage("");
    setPieces(next);
    setOutcome(null);
    setMode("plan");
    localStorage.setItem(storeKey(deltaId), JSON.stringify(next));
  };

  const cellAt = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.floor(((e.clientX - box.left) / box.width) * puzzle.w);
    const y = Math.floor(((e.clientY - box.top) / box.height) * puzzle.h);
    return x >= 0 && y >= 0 && x < puzzle.w && y < puzzle.h ? { x, y } : null;
  };

  const click = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const at = cellAt(e);
    if (!at || mode !== "plan" || watching) return;
    if (pieces.some((p) => p.x === at.x && p.y === at.y)) return place(pieces.filter((p) => p.x !== at.x || p.y !== at.y));
    const kind = puzzle.water[at.y * puzzle.w + at.x] ? "stone" : "dredge";
    place([...pieces, { kind, ...at }]);
  };

  const release = () => {
    setOutcome(null);
    setMessage("");
    viewRef.current!.release();
    setMode("run");
  };
  const plan = () => {
    const view = viewRef.current!;
    if (watching) {
      setWatching(null);
      view.setPieces(pieces);
    } else {
      view.backToPlan();
    }
    setOutcome(null);
    setMode("plan");
  };
  const watch = async (row: Standing) => {
    try {
      const replay = await api<Replay>("GET", `/api/puzzles/${deltaId}/attempts/${row.attemptId}`);
      const view = viewRef.current!;
      view.setPieces(replay.pieces);
      setWatching(replay);
      setOutcome(null);
      setMessage("");
      view.release();
      setMode("run");
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  const shown = outcome?.result;
  const glow = shown ? shown.glow : hud.glow;
  return (
    <main className="play">
      <section className="stage">
        <div className="stage-head">
          <a href="#/" className="link">← Atlas</a>
          <h1>{delta.title}</h1>
          <span className="muted">{delta.size} · seed {delta.seed}</span>
        </div>
        <div className="frame">
          <canvas
            ref={canvasRef}
            data-testid="delta"
            data-mode={mode}
            style={{ aspectRatio: `${puzzle.w} / ${puzzle.h}`, cursor: mode === "plan" && !watching ? "pointer" : "default" }}
            onClick={click}
            onMouseMove={(e) => { if (viewRef.current) viewRef.current.hover = cellAt(e); }}
            onMouseLeave={() => { if (viewRef.current) viewRef.current.hover = null; }}
          />
          {watching && <div className="banner">Watching {watching.userId === user.id ? "your" : `${watching.name}'s`} run</div>}
        </div>
        <div className="legend">
          {COLOR_NAMES.map((n, c) => (
            <span key={n}><i style={{ background: `rgb(${LANE_RGB[c].join(",")})` }} />{n} lanterns light {n} shrines</span>
          ))}
        </div>
      </section>

      <aside className="side">
        <div className="panel">
          <div className="glow" data-testid="glow"><b>{glow}</b><span>/ {puzzle.totalGlow} glow</span></div>
          <div className="meter"><div style={{ width: `${(100 * glow) / puzzle.totalGlow}%` }} /></div>
          <div className="counts">
            <span>afloat <b>{hud.afloat}</b></span>
            <span>home <b>{shown ? shown.home : hud.home}</b></span>
            <span>stranded <b>{shown ? shown.stranded : hud.stranded}</b></span>
          </div>
        </div>

        <div className="panel">
          <div className="budget">
            <span data-testid="stones-left"><i className="rock" />{stonesLeft} {stonesLeft === 1 ? "stone" : "stones"} left</span>
            <span data-testid="dredges-left"><i className="cut" />{dredgesLeft} {dredgesLeft === 1 ? "cut" : "cuts"} left</span>
          </div>
          <p className="muted small">Click water to drop a stone. Click land to cut a channel. Click a piece to take it back. The current reroutes at once.</p>
          {mode === "plan" && !watching ? (
            <button className="primary big" onClick={release}>Release the lanterns</button>
          ) : (
            <button className="big" onClick={plan}>{watching ? "Back to my board" : "Back to planning"}</button>
          )}
          <div className="row">
            <label className="check"><input type="checkbox" checked={forecast} onChange={(e) => setForecast(e.target.checked)} />Show forecast</label>
            <span className="spacer" />
            {[1, 2, 4].map((s) => <button key={s} className={speed === s ? "chip on" : "chip"} onClick={() => setSpeed(s)}>{s}×</button>)}
          </div>
          {pieces.length > 0 && mode === "plan" && !watching && <button className="link" onClick={() => place([])}>Clear all pieces</button>}
          {message && <div className="error" role="alert">{message}</div>}
        </div>

        {shown && mode === "done" && (
          <div className="panel result" data-testid="result">
            <h3>{shown.glow === shown.totalGlow ? "Every shrine is lit" : shown.glow === 0 ? "The shrines stayed dark" : "The river has spoken"}</h3>
            <p>{shown.glow} of {shown.totalGlow} glow with {shown.used} {shown.used === 1 ? "piece" : "pieces"}; {shown.home} lanterns reached the sea.</p>
            {outcome?.saved && (
              <p className="muted small">
                {outcome.saved.best ? "Your best so far." : "Not better than your best."} Rank {outcome.saved.rank} of {outcome.saved.players}.
                {outcome.saved.clientAgreed === false && " The server's replay differed from this browser's."}
              </p>
            )}
          </div>
        )}

        <div className="panel">
          <h3>Standings</h3>
          {board.length === 0 && <p className="muted small">Nobody has released lanterns here yet.</p>}
          <ol className="board">
            {board.map((row) => (
              <li key={row.userId} className={row.userId === user.id ? "me" : ""}>
                <span className="rank">{row.rank}</span>
                <span className="name">{row.name}</span>
                <span className="score">{row.glow}/{puzzle.totalGlow}<small> · {row.used}p</small></span>
                <button className="chip" onClick={() => watch(row)}>Watch</button>
              </li>
            ))}
          </ol>
        </div>
      </aside>
    </main>
  );
}
