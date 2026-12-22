import { PieceError } from "../core/flow.js";
import { generatePuzzle, SHAPES } from "../core/generate.js";
import { ENGINE_VERSION, type Piece, type Puzzle, type Result, type Size } from "../core/model.js";
import { play } from "../core/sim.js";
import type { Db } from "./db.js";
import { badRequest, forbidden, notFound } from "./errors.js";

export interface PuzzleRow {
  id: number;
  title: string;
  seed: number;
  size: Size;
  kind: "daily" | "atlas" | "custom";
  dailyDate: string | null;
  totalGlow: number;
  maxPieces: number;
  lanterns: number;
}

export interface PuzzleSummary extends PuzzleRow {
  players: number;
  topScore: number | null;
  myScore: number | null;
  myAttempts: number;
}

const COLS = `p.id, p.title, p.seed, p.size, p.kind, p.daily_date AS "dailyDate", p.total_glow AS "totalGlow", p.max_pieces AS "maxPieces", p.lanterns`;

// Generated maps are pure functions of (seed, size); keep the recent ones.
const cache = new Map<string, Puzzle>();
export function mapFor(seed: number, size: Size): Puzzle {
  const key = `${seed}/${size}`;
  let p = cache.get(key);
  if (!p) {
    p = generatePuzzle(seed, size);
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    cache.set(key, p);
  }
  return p;
}

const DAILY_NAMES = ["Heron", "Ember", "Willow", "Moth", "Pearl", "Cedar", "Ash", "Lotus", "Rook", "Fennel", "Opal", "Sable"];
const DAILY_SIZES: Size[] = ["small", "medium", "medium", "large"];

/** Seed, size and title of the delta for a calendar day (UTC). The same for everyone. */
export function dailySpec(date: string): { seed: number; size: Size; title: string } {
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
  const seed = (Math.imul(day, 2654435761) >>> 0) % 1_000_000_000;
  return { seed, size: DAILY_SIZES[day % DAILY_SIZES.length], title: `${DAILY_NAMES[day % DAILY_NAMES.length]} Delta, ${date}` };
}

export async function createPuzzle(
  db: Db,
  spec: { title: string; seed: number; size: Size; kind: PuzzleRow["kind"]; dailyDate?: string; createdBy?: number },
): Promise<PuzzleRow> {
  const map = mapFor(spec.seed, spec.size);
  const shape = SHAPES[spec.size];
  // Two players may ask for the same delta at once: the unique keys decide, and both get the same row.
  const inserted = await db.query<PuzzleRow>(
    `INSERT INTO puzzles AS p (title, seed, size, kind, daily_date, total_glow, max_pieces, lanterns, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT DO NOTHING RETURNING ${COLS}`,
    [spec.title, spec.seed, spec.size, spec.kind, spec.dailyDate ?? null, map.totalGlow, shape.stones + shape.dredges, map.lanterns, spec.createdBy ?? null],
  );
  if (inserted.rows[0]) return inserted.rows[0];
  const existing = await db.query<PuzzleRow>(
    `SELECT ${COLS} FROM puzzles p WHERE (p.seed = $1 AND p.size = $2) OR (p.daily_date IS NOT NULL AND p.daily_date = $3) ORDER BY (p.daily_date = $3) DESC NULLS LAST LIMIT 1`,
    [spec.seed, spec.size, spec.dailyDate ?? null],
  );
  return existing.rows[0];
}

export const today = () => new Date().toISOString().slice(0, 10);

export async function dailyPuzzle(db: Db, date = today()): Promise<PuzzleRow> {
  const found = await db.query<PuzzleRow>(`SELECT ${COLS} FROM puzzles p WHERE p.daily_date = $1`, [date]);
  if (found.rows[0]) return found.rows[0];
  return createPuzzle(db, { ...dailySpec(date), kind: "daily", dailyDate: date });
}

export async function listPuzzles(db: Db, userId: number): Promise<PuzzleSummary[]> {
  const r = await db.query<PuzzleSummary>(
    `SELECT ${COLS},
            (SELECT count(*) FROM standings s WHERE s.puzzle_id = p.id) AS players,
            (SELECT max(s.score) FROM standings s WHERE s.puzzle_id = p.id) AS "topScore",
            mine.score AS "myScore", coalesce(mine.attempts, 0) AS "myAttempts"
     FROM puzzles p LEFT JOIN standings mine ON mine.puzzle_id = p.id AND mine.user_id = $1
     ORDER BY p.daily_date DESC NULLS LAST, p.kind, p.id`,
    [userId],
  );
  return r.rows;
}

export async function getPuzzle(db: Db, id: number): Promise<PuzzleRow> {
  const r = await db.query<PuzzleRow>(`SELECT ${COLS} FROM puzzles p WHERE p.id = $1`, [id]);
  if (!r.rows[0]) throw notFound("no such delta");
  return r.rows[0];
}

export interface AttemptView {
  id: number;
  result: Result;
  best: boolean;
  rank: number;
  players: number;
  clientAgreed: boolean | null;
}

/** Replay the pieces with the server's engine and record what it computed. The client's own numbers are never trusted. */
export async function submitAttempt(db: Db, puzzleId: number, userId: number, pieces: Piece[], clientDigest?: string): Promise<AttemptView> {
  const row = await getPuzzle(db, puzzleId);
  let result: Result;
  try {
    result = play(mapFor(row.seed, row.size), pieces);
  } catch (e) {
    if (e instanceof PieceError) throw badRequest(e.message);
    throw e;
  }
  const ins = await db.query<{ id: number }>(
    `INSERT INTO attempts (puzzle_id, user_id, pieces, glow, used, home, stranded, ticks, score, digest, client_digest, engine_version)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [puzzleId, userId, JSON.stringify(pieces), result.glow, result.used, result.home, result.stranded, result.ticks, result.score, result.digest, clientDigest ?? null, ENGINE_VERSION],
  );
  const id = ins.rows[0].id;
  const st = await db.query<{ attemptId: number; rank: number; players: number }>(
    `SELECT s.attempt_id AS "attemptId",
            (SELECT count(*) + 1 FROM standings o WHERE o.puzzle_id = s.puzzle_id AND (o.score > s.score OR (o.score = s.score AND o.reached_at < s.reached_at))) AS rank,
            (SELECT count(*) FROM standings o WHERE o.puzzle_id = s.puzzle_id) AS players
     FROM standings s WHERE s.puzzle_id = $1 AND s.user_id = $2`,
    [puzzleId, userId],
  );
  return {
    id,
    result,
    best: st.rows[0].attemptId === id,
    rank: st.rows[0].rank,
    players: st.rows[0].players,
    clientAgreed: clientDigest === undefined ? null : clientDigest === result.digest,
  };
}

export interface Standing {
  rank: number;
  userId: number;
  name: string;
  attemptId: number;
  score: number;
  glow: number;
  used: number;
  home: number;
  attempts: number;
  reachedAt: string;
}

export async function leaderboard(db: Db, puzzleId: number, limit = 50): Promise<Standing[]> {
  await getPuzzle(db, puzzleId);
  const r = await db.query<Standing>(
    `SELECT rank() OVER (ORDER BY s.score DESC, s.reached_at) AS rank, u.id AS "userId", u.name, s.attempt_id AS "attemptId",
            s.score, a.glow, a.used, a.home, s.attempts, s.reached_at AS "reachedAt"
     FROM standings s JOIN users u ON u.id = s.user_id JOIN attempts a ON a.id = s.attempt_id
     WHERE s.puzzle_id = $1 ORDER BY s.score DESC, s.reached_at LIMIT $2`,
    [puzzleId, limit],
  );
  return r.rows;
}

export interface Replay {
  id: number;
  userId: number;
  name: string;
  pieces: Piece[];
  glow: number;
  score: number;
  createdAt: string;
}

/** Someone's pieces. Your own are always visible; other players' only after you have released lanterns on that delta yourself. */
export async function getReplay(db: Db, puzzleId: number, attemptId: number, viewerId: number): Promise<Replay> {
  const r = await db.query<Replay>(
    `SELECT a.id, a.user_id AS "userId", u.name, a.pieces, a.glow, a.score, a.created_at AS "createdAt"
     FROM attempts a JOIN users u ON u.id = a.user_id WHERE a.id = $1 AND a.puzzle_id = $2`,
    [attemptId, puzzleId],
  );
  const row = r.rows[0];
  if (!row) throw notFound("no such attempt");
  if (row.userId !== viewerId) {
    const played = await db.query("SELECT 1 FROM standings WHERE puzzle_id = $1 AND user_id = $2", [puzzleId, viewerId]);
    if (played.rowCount === 0) throw forbidden("release your own lanterns on this delta first");
  }
  return row;
}

export async function myAttempts(db: Db, puzzleId: number, userId: number): Promise<Replay[]> {
  const r = await db.query<Replay>(
    `SELECT a.id, a.user_id AS "userId", u.name, a.pieces, a.glow, a.score, a.created_at AS "createdAt"
     FROM attempts a JOIN users u ON u.id = a.user_id WHERE a.puzzle_id = $1 AND a.user_id = $2 ORDER BY a.created_at DESC, a.id DESC LIMIT 20`,
    [puzzleId, userId],
  );
  return r.rows;
}
