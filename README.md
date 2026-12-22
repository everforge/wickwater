# Wickwater

A puzzle game about a night river. Lanterns in three colours are set adrift at
the head of a delta and ride the current to the sea. On the banks stand shrines,
each waiting for a few lanterns of its own colour to pass close by. You cannot
touch the lanterns. You can only change the river: drop a few stones into the
water, cut a few channels through the land, and the current reroutes itself.
Then you release the lanterns and watch where the water takes them.

> Built with AI assistance (Claude) and reviewed by the maintainer.

## What works today

- **Generated deltas.** A delta is fully described by a seed and a size (small,
  medium, large). The generator (`src/core/generate.ts`) carves a trunk that fans
  into wandering, crossing channels and places shrines on the banks. The map is
  never stored; the server and the browser both rebuild it from the seed.
- **A simulated current** (`src/core/flow.ts`). The water is solved as a
  potential flow on the grid: potential 1 at the inlet, 0 at the sea, no flow
  through banks, relaxed with a fixed number of over-relaxation sweeps. Stones
  and cuts change the water mask, so every placement changes the whole current,
  not just the cell it sits on.
- **Lantern drift** (`src/core/sim.ts`). A fixed-step simulation: lanterns are
  carried by the interpolated current, slide along banks, light a matching
  shrine when they pass within reach, reach the sea or get stranded in still
  water. It uses only `+ - * /` and `sqrt`, so the same pieces give the same run
  in the browser and on the server, down to a digest of the final state.
- **Piece rules.** A budget of stones and cuts per size; the inlet and the shore
  stay clear; shrines cannot be dredged; the river must still reach the sea.
- **Scoring.** Glow first (matching lanterns counted per shrine, capped at what
  the shrine needs), then unused pieces, then lanterns that reached the sea.
- **Server-scored attempts.** The browser sends only the pieces. The server
  replays them with its own copy of the engine, stores what it computed and
  reports whether the browser's digest agreed. Client-claimed scores are ignored.
- **Standings and replays.** One standing per player and delta (their best
  attempt; the earlier one wins a tie), kept by a database trigger. You can watch
  anyone's run, but only after you have released lanterns on that delta yourself.
- **A daily delta**, the same for everyone, created on first request each UTC
  day, plus an atlas of seeded deltas and "chart a new delta" from any seed.
- **The board** (`src/web/render.ts`). A canvas renderer: night water with depth,
  the current drawn as drifting motes, a forecast of where each colour would go
  that updates as you place pieces, lanterns with light trails, and shrines that
  brighten as they are lit. Your pieces on each delta are kept in the browser.
- **Database rules.** PostgreSQL itself refuses an attempt whose glow, piece
  count, lantern count or score does not fit its delta, and any edit to a stored
  attempt.
- **Accounts.** Email/password sign-up (scrypt) and cookie sessions.

Not built yet: a solver or any known best score per delta (the only baseline is
a random search), a guarantee that a generated delta can be fully lit, a
difficulty rating, an accuracy bound on the current (the sweep count is fixed
and not checked against a tolerance), incremental re-solving, moving parts such
as timed gates, lanterns that interact with each other, shared boards for
several players at once, ghosts of other runs, a level editor, sound, touch
input, and re-checking of stored attempts when the engine changes.

## Stack

TypeScript everywhere. Node 22, Fastify 5, `pg`, Zod on the server; React 19,
Vite and the Canvas 2D API on the client; PostgreSQL 14+ (tested on 16). The
engine in `src/core` is plain TypeScript with no dependencies and runs on both
sides. Vitest for unit/API tests, Playwright for the browser test. No Docker.

## Getting started

```bash
npm install
npm run db          # terminal 1: local PostgreSQL in ./.pgdata on port 5433
npm run seed        # demo players, an atlas of nine deltas, a few rival runs
npm run build && npm start      # http://127.0.0.1:3000
```

Log in as `demo@example.com` / `demo-password-1`, open a delta, click water to
drop a stone or land to cut a channel, and press **Release the lanterns**. All
names and data are made up.

`npm run db` uses the PostgreSQL binaries on your machine (`PG_BIN`, `PATH`, or
`/usr/lib/postgresql/*/bin`). On a machine without PostgreSQL, run
`npm install --no-save embedded-postgres` and it is used instead (force it with
`PG_EMBEDDED=1`). To use another server, set `DATABASE_URL` (see
`.env.example`). Migrations run when the server starts, or with
`npm run migrate`.

**Offline package mirrors.** `package-lock.json` pins current releases. If a
mirror is missing one of them, delete the lockfile and run `npm install`: the
ranges in `package.json` reach back to late-2025 releases.

For development with hot reload, run `npm run dev:server` and `npm run dev:web`
and open http://127.0.0.1:5173.

## Tests and benchmark

```bash
npm test            # engine and API tests; starts its own throwaway PostgreSQL
npm run typecheck   # server and web
npm run e2e         # browser test; needs `npm run db` running
npm run bench       # glow on a fixed suite: empty board vs. random search
```

`npm test` runs PostgreSQL as the current user, which PostgreSQL refuses for
root; as root, point `TEST_DATABASE_URL` at an existing server instead. The e2e
test uses Playwright's Chromium; set `CHROME_PATH` to use an installed Chrome.

`npm run bench` prints, per delta, the glow with no pieces, the best glow a
random search finds (`--tries N`) and the time one full play takes, so engine
and search changes can be compared on the same inputs.

## Layout

```
src/core/      model, generator, current, lantern drift, random search (shared)
src/server/    Fastify API: auth, deltas, attempts, standings
src/web/       React app and the canvas renderer
migrations/    SQL schema and triggers
scripts/       local PostgreSQL, seed, benchmark
test/, e2e/    Vitest and Playwright tests
```

## License

MIT
