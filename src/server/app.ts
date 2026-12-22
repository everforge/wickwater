import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { z } from "zod";
import { SIZES } from "../core/model.js";
import type { Db } from "./db.js";
import { HttpError, badRequest } from "./errors.js";
import * as auth from "./auth.js";
import * as puzzles from "./puzzles.js";

const id = z.coerce.number().int().positive();
const SESSION_COOKIE = "ww_session";

const schemas = {
  signup: z.object({ email: z.string().trim().email(), name: z.string().trim().min(1).max(100), password: z.string().min(8).max(200) }),
  login: z.object({ email: z.string().trim(), password: z.string() }),
  puzzle: z.object({
    title: z.string().trim().min(1).max(80),
    seed: z.number().int().min(0).max(999_999_999),
    size: z.enum(SIZES),
  }),
  attempt: z.object({
    pieces: z.array(z.object({ kind: z.enum(["stone", "dredge"]), x: z.number().int().min(0).max(255), y: z.number().int().min(0).max(255) })).max(64),
    digest: z.string().regex(/^[0-9a-f]{8}$/).optional(),
  }),
};

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw badRequest(`${issue.path.join(".") || "body"}: ${issue.message}`, r.error.issues);
  }
  return r.data;
}

declare module "fastify" {
  interface FastifyRequest {
    user: auth.SessionUser | null;
  }
}

export interface AppOptions {
  db: Db;
  webDir?: string; // built SPA to serve at /
  logger?: boolean;
  secureCookies?: boolean;
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const { db } = opts;
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 256 * 1024 });
  await app.register(cookie);
  app.decorateRequest("user", null);

  app.addHook("preHandler", async (req) => {
    req.user = await auth.userForSession(db, req.cookies[SESSION_COOKIE]);
  });

  app.setErrorHandler((error, _req, reply) => {
    const err = error as Error & { code?: string; statusCode?: number };
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, details: err.details });
    const pgCode = err.code;
    if (pgCode === "23514" || pgCode === "23503" || pgCode === "22P02") return reply.status(400).send({ error: err.message });
    if (pgCode === "55000" || pgCode === "40001") return reply.status(409).send({ error: err.message });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
    app.log.error(err);
    return reply.status(500).send({ error: "internal error" });
  });

  const user = (req: FastifyRequest) => {
    if (!req.user) throw new HttpError(401, "sign in first");
    return req.user;
  };
  const param = (req: FastifyRequest, name: string) => parse(id, (req.params as Record<string, string>)[name]);
  const setSession = (reply: import("fastify").FastifyReply, token: string) =>
    reply.setCookie(SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: opts.secureCookies ?? false,
      maxAge: auth.SESSION_DAYS * 86400,
    });

  // ------------------------------------------------------------ auth
  app.get("/api/health", async () => {
    await db.query("SELECT 1");
    return { ok: true };
  });

  app.post("/api/auth/signup", async (req, reply) => {
    const body = parse(schemas.signup, req.body);
    let userId: number;
    try {
      userId = (
        await db.query<{ id: number }>("INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id", [
          body.email,
          body.name,
          await auth.hashPassword(body.password),
        ])
      ).rows[0].id;
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw badRequest("an account with this email already exists");
      throw e;
    }
    setSession(reply, await auth.createSession(db, userId));
    return reply.status(201).send({ id: userId, email: body.email, name: body.name });
  });

  app.post("/api/auth/login", async (req, reply) => {
    const body = parse(schemas.login, req.body);
    const row = (
      await db.query<{ id: number; email: string; name: string; password_hash: string }>(
        "SELECT id, email, name, password_hash FROM users WHERE lower(email) = lower($1)",
        [body.email],
      )
    ).rows[0];
    if (!row || !(await auth.verifyPassword(body.password, row.password_hash))) {
      throw new HttpError(401, "wrong email or password");
    }
    setSession(reply, await auth.createSession(db, row.id));
    return { id: row.id, email: row.email, name: row.name };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await auth.deleteSession(db, token);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/me", async (req) => user(req));

  // ------------------------------------------------------------ deltas
  app.get("/api/puzzles", async (req) => {
    const u = user(req);
    await puzzles.dailyPuzzle(db);
    return puzzles.listPuzzles(db, u.id);
  });
  app.get("/api/puzzles/daily", async (req) => {
    user(req);
    return puzzles.dailyPuzzle(db);
  });
  app.post("/api/puzzles", async (req, reply) => {
    const u = user(req);
    const body = parse(schemas.puzzle, req.body);
    return reply.status(201).send(await puzzles.createPuzzle(db, { ...body, kind: "custom", createdBy: u.id }));
  });
  app.get("/api/puzzles/:puzzleId", async (req) => {
    user(req);
    return puzzles.getPuzzle(db, param(req, "puzzleId"));
  });

  // ------------------------------------------------------------ attempts
  app.post("/api/puzzles/:puzzleId/attempts", async (req, reply) => {
    const u = user(req);
    const body = parse(schemas.attempt, req.body);
    return reply.status(201).send(await puzzles.submitAttempt(db, param(req, "puzzleId"), u.id, body.pieces, body.digest));
  });
  app.get("/api/puzzles/:puzzleId/attempts", async (req) => puzzles.myAttempts(db, param(req, "puzzleId"), user(req).id));
  app.get("/api/puzzles/:puzzleId/attempts/:attemptId", async (req) => {
    const u = user(req);
    return puzzles.getReplay(db, param(req, "puzzleId"), param(req, "attemptId"), u.id);
  });
  app.get("/api/puzzles/:puzzleId/leaderboard", async (req) => {
    user(req);
    return puzzles.leaderboard(db, param(req, "puzzleId"));
  });

  app.all("/api/*", async (_req, reply) => reply.status(404).send({ error: "no such endpoint" }));

  // ------------------------------------------------------------ web app
  if (opts.webDir && existsSync(opts.webDir)) {
    await app.register(fastifyStatic, { root: opts.webDir });
    app.setNotFoundHandler((_req, reply) => reply.sendFile("index.html"));
  }
  return app;
}
