import type { Piece, Result, Size } from "../core/model";

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText, data.details);
  return data as T;
}

export interface User { id: number; email: string; name: string }
export interface Delta {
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
export interface DeltaSummary extends Delta { players: number; topScore: number | null; myScore: number | null; myAttempts: number }
export interface AttemptView { id: number; result: Result; best: boolean; rank: number; players: number; clientAgreed: boolean | null }
export interface Standing { rank: number; userId: number; name: string; attemptId: number; score: number; glow: number; used: number; home: number; attempts: number; reachedAt: string }
export interface Replay { id: number; userId: number; name: string; pieces: Piece[]; glow: number; score: number; createdAt: string }

export const glowOf = (score: number | null) => (score === null ? null : Math.floor(score / 10000));
