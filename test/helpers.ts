import { inject } from "vitest";
import { randomBytes } from "node:crypto";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/server/app.js";
import { createPool, migrate, type Db } from "../src/server/db.js";

/** A fresh, migrated database and an app instance on it. */
export async function freshApp(): Promise<{ app: FastifyInstance; db: Db; close: () => Promise<void> }> {
  const adminUrl = inject("adminUrl");
  const name = `t_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const db = createPool(url.toString());
  await migrate(db);
  const app = await buildApp({ db });
  return {
    app,
    db,
    close: async () => {
      await app.close();
      await db.end();
    },
  };
}

export interface TestUser {
  id: number;
  cookie: string;
}

export async function signup(app: FastifyInstance, email: string, name = email.split("@")[0]): Promise<TestUser> {
  const res = await app.inject({ method: "POST", url: "/api/auth/signup", payload: { email, name, password: "correct horse battery" } });
  if (res.statusCode !== 201) throw new Error(`signup failed: ${res.body}`);
  const cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  return { id: res.json().id, cookie };
}

/** Small authenticated request helper: call(user, "GET", url, body?) -> { status, body } */
export function client(app: FastifyInstance) {
  return async (user: TestUser | null, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => {
    const res = await app.inject({
      method,
      url,
      payload: payload as object | undefined,
      headers: user ? { cookie: user.cookie } : {},
    });
    return { status: res.statusCode, body: res.body ? res.json() : undefined };
  };
}
