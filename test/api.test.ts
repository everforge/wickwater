import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatePuzzle } from "../src/core/generate.js";
import type { Piece } from "../src/core/model.js";
import { randomSearch } from "../src/core/search.js";
import { play } from "../src/core/sim.js";
import { dailySpec } from "../src/server/puzzles.js";
import { client, freshApp, signup, type TestUser } from "./helpers.js";

let ctx: Awaited<ReturnType<typeof freshApp>>;
let call: ReturnType<typeof client>;
let ada: TestUser;
let bram: TestUser;
let cleo: TestUser;

const SEED = 12;
const map = generatePuzzle(SEED, "small");
const better = randomSearch(map, 80, 3);

beforeAll(async () => {
  ctx = await freshApp();
  call = client(ctx.app);
  ada = await signup(ctx.app, "ada@example.com", "Ada");
  bram = await signup(ctx.app, "bram@example.com", "Bram");
  cleo = await signup(ctx.app, "cleo@example.com", "Cleo");
});
afterAll(() => ctx.close());

const newDelta = async (seed = SEED) => (await call(ada, "POST", "/api/puzzles", { title: `Test ${seed}`, seed, size: "small" })).body as { id: number };

describe("accounts", () => {
  it("rejects anonymous requests", async () => {
    for (const url of ["/api/puzzles", "/api/puzzles/daily", "/api/puzzles/1", "/api/puzzles/1/leaderboard", "/api/me"]) {
      expect((await call(null, "GET", url)).status).toBe(401);
    }
    expect((await call(null, "POST", "/api/puzzles/1/attempts", { pieces: [] })).status).toBe(401);
  });

  it("logs in with the right password only, ignoring email case", async () => {
    const ok = await ctx.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "ADA@example.com", password: "correct horse battery" } });
    expect(ok.statusCode).toBe(200);
    const bad = await ctx.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "ada@example.com", password: "wrong" } });
    expect(bad.statusCode).toBe(401);
    const dup = await ctx.app.inject({ method: "POST", url: "/api/auth/signup", payload: { email: "Ada@Example.com", name: "x", password: "correct horse battery" } });
    expect(dup.statusCode).toBe(400);
  });
});

describe("deltas", () => {
  it("creates one daily delta per day, the same for everyone", async () => {
    const [a, b, c] = await Promise.all([call(ada, "GET", "/api/puzzles/daily"), call(bram, "GET", "/api/puzzles/daily"), call(cleo, "GET", "/api/puzzles/daily")]);
    expect(a.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
    expect(c.body.id).toBe(a.body.id);
    const spec = dailySpec(a.body.dailyDate);
    expect(a.body.seed).toBe(spec.seed);
    expect(a.body.totalGlow).toBe(generatePuzzle(spec.seed, spec.size).totalGlow);
    expect((await ctx.db.query("SELECT count(*) AS n FROM puzzles WHERE kind = 'daily'")).rows[0].n).toBe(1);
    expect(dailySpec("2027-01-01").seed).not.toBe(dailySpec("2027-01-02").seed);
  });

  it("returns the existing delta when the same seed and size is charted twice", async () => {
    const first = await newDelta(501);
    const again = (await call(bram, "POST", "/api/puzzles", { title: "Another name", seed: 501, size: "small" })).body;
    expect(again.id).toBe(first.id);
    expect((await call(ada, "POST", "/api/puzzles", { title: "", seed: 1, size: "small" })).status).toBe(400);
    expect((await call(ada, "POST", "/api/puzzles", { title: "x", seed: 1, size: "huge" })).status).toBe(400);
    expect((await call(ada, "GET", "/api/puzzles/999999")).status).toBe(404);
  });
});

describe("attempts", () => {
  it("scores on the server and ignores what the client claims", async () => {
    const d = await newDelta();
    const expected = play(map, []);
    const res = await call(ada, "POST", `/api/puzzles/${d.id}/attempts`, { pieces: [], digest: "00000000", glow: 999, score: 99999999 });
    expect(res.status).toBe(201);
    expect(res.body.result).toEqual(expected);
    expect(res.body.clientAgreed).toBe(false);
    expect(res.body).toMatchObject({ best: true, rank: 1, players: 1 });
    const honest = await call(ada, "POST", `/api/puzzles/${d.id}/attempts`, { pieces: [], digest: expected.digest });
    expect(honest.body.clientAgreed).toBe(true);
    expect(honest.body.best).toBe(false);
  });

  it("refuses pieces that break the rules", async () => {
    const d = await newDelta();
    const land: Piece = { kind: "stone", x: 5, y: 0 };
    expect((await call(ada, "POST", `/api/puzzles/${d.id}/attempts`, { pieces: [land] })).status).toBe(400);
    expect((await call(ada, "POST", `/api/puzzles/${d.id}/attempts`, { pieces: [{ kind: "bridge", x: 5, y: 5 }] })).status).toBe(400);
    expect((await call(ada, "POST", `/api/puzzles/${d.id}/attempts`, { pieces: "none" })).status).toBe(400);
    expect((await call(ada, "POST", `/api/puzzles/999999/attempts`, { pieces: [] })).status).toBe(404);
  });

  it("ranks players by their best attempt, earlier first on a tie", async () => {
    const d = await newDelta(SEED);
    const base = `/api/puzzles/${d.id}`;
    await ctx.db.query("DELETE FROM standings WHERE puzzle_id = $1", [d.id]);
    await call(bram, "POST", `${base}/attempts`, { pieces: [] });
    await call(cleo, "POST", `${base}/attempts`, { pieces: [] });
    await call(ada, "POST", `${base}/attempts`, { pieces: better.pieces });
    // A worse attempt afterwards does not replace Ada's best.
    await call(ada, "POST", `${base}/attempts`, { pieces: [] });
    const board = (await call(bram, "GET", `${base}/leaderboard`)).body;
    expect(board.map((r: { name: string }) => r.name)).toEqual(["Ada", "Bram", "Cleo"]);
    expect(board[0]).toMatchObject({ rank: 1, score: better.result.score, glow: better.result.glow, used: better.pieces.length });
    expect(board[0].attempts).toBeGreaterThanOrEqual(2);
    expect(board[1].score).toBe(board[2].score);
    expect(better.result.score).toBeGreaterThan(board[1].score);

    const list = (await call(bram, "GET", "/api/puzzles")).body;
    const row = list.find((p: { id: number }) => p.id === d.id);
    expect(row).toMatchObject({ players: 3, topScore: better.result.score, myScore: board[1].score });
  });

  it("shows other players' pieces only after you have played the delta", async () => {
    const d = await newDelta(502);
    const base = `/api/puzzles/${d.id}`;
    const mine = (await call(ada, "POST", `${base}/attempts`, { pieces: [] })).body;
    expect((await call(ada, "GET", `${base}/attempts/${mine.id}`)).status).toBe(200);
    expect((await call(bram, "GET", `${base}/attempts/${mine.id}`)).status).toBe(403);
    await call(bram, "POST", `${base}/attempts`, { pieces: [] });
    const seen = await call(bram, "GET", `${base}/attempts/${mine.id}`);
    expect(seen.status).toBe(200);
    expect(seen.body).toMatchObject({ name: "Ada", pieces: [] });
    // An attempt id from another delta is not found here.
    const other = await newDelta(503);
    expect((await call(ada, "GET", `/api/puzzles/${other.id}/attempts/${mine.id}`)).status).toBe(404);
    expect((await call(ada, "GET", `${base}/attempts`)).body).toHaveLength(1);
  });

  it("keeps standings right under concurrent submissions", async () => {
    const d = await newDelta(504);
    const base = `/api/puzzles/${d.id}`;
    const m = generatePuzzle(504, "small");
    const good = randomSearch(m, 40, 9);
    const sends = Array.from({ length: 12 }, (_, i) => call(i % 2 ? ada : bram, "POST", `${base}/attempts`, { pieces: i === 5 || i === 8 ? good.pieces : [] }));
    for (const r of await Promise.all(sends)) expect(r.status).toBe(201);
    const rows = (await ctx.db.query("SELECT s.user_id, s.score, s.attempts, (SELECT max(score) FROM attempts a WHERE a.puzzle_id = s.puzzle_id AND a.user_id = s.user_id) AS best FROM standings s WHERE s.puzzle_id = $1", [d.id])).rows;
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.score).toBe(r.best);
      expect(r.attempts).toBe(6);
    }
  });
});

describe("database rules", () => {
  it("refuses attempts that do not fit the delta, and any edit to an attempt", async () => {
    const d = await newDelta(505);
    const p = (await ctx.db.query("SELECT total_glow, max_pieces, lanterns FROM puzzles WHERE id = $1", [d.id])).rows[0];
    const insert = (glow: number, used: number, home: number, score: number) =>
      ctx.db.query(
        `INSERT INTO attempts (puzzle_id, user_id, pieces, glow, used, home, stranded, ticks, score, digest, engine_version)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, 10, $8, 'x', 1)`,
        [d.id, ada.id, JSON.stringify(Array.from({ length: used }, () => ({}))), glow, used, home, p.lanterns - home, score],
      );
    const fair = (glow: number, used: number, home: number) => glow * 10000 + (p.max_pieces - used) * 100 + home;
    await expect(insert(p.total_glow + 1, 0, 3, fair(p.total_glow + 1, 0, 3))).rejects.toThrow(/above the delta/);
    await expect(insert(1, p.max_pieces + 1, 3, fair(1, p.max_pieces + 1, 3))).rejects.toThrow(/budget/);
    await expect(insert(1, 0, 3, 123)).rejects.toThrow(/score does not match/);
    await insert(1, 0, 3, fair(1, 0, 3));
    await expect(ctx.db.query("UPDATE attempts SET glow = glow + 1 WHERE puzzle_id = $1", [d.id])).rejects.toThrow(/cannot be changed/);
  });
});
