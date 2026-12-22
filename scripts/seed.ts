// `npm run seed`: demo players, an atlas of nine deltas and a few attempts so
// the leaderboards are not empty. Everything is made up.
// Demo logins (local only):
//   demo@example.com / demo-password-1
//   mira@example.com / demo-password-2
import type { Size } from "../src/core/model.js";
import { randomSearch } from "../src/core/search.js";
import { hashPassword } from "../src/server/auth.js";
import { loadConfig } from "../src/server/config.js";
import { createPool, migrate } from "../src/server/db.js";
import * as puzzles from "../src/server/puzzles.js";

const db = createPool(loadConfig().databaseUrl);
await migrate(db);

async function user(email: string, name: string, password: string): Promise<number> {
  const existing = await db.query<{ id: number }>("SELECT id FROM users WHERE email = $1", [email]);
  if (existing.rows[0]) return existing.rows[0].id;
  return (
    await db.query<{ id: number }>("INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id", [email, name, await hashPassword(password)])
  ).rows[0].id;
}

await user("demo@example.com", "Demo Player", "demo-password-1");
const rivals = [await user("mira@example.com", "Mira Example", "demo-password-2"), await user("tobi@example.com", "Tobi Example", "demo-password-3")];

const ATLAS: Array<[string, number, Size]> = [
  ["First Light", 12, "small"],
  ["Two Sisters", 13, "small"],
  ["Reedmouth", 17, "small"],
  ["The Long Braid", 22, "medium"],
  ["Kettle Shoals", 23, "medium"],
  ["Saltmarsh Fan", 27, "medium"],
  ["Nine Lamps", 31, "large"],
  ["Old Weir", 32, "large"],
  ["Greywater", 36, "large"],
];

const already = await db.query("SELECT 1 FROM puzzles WHERE kind = 'atlas'");
if (already.rowCount) {
  console.log("Demo data already present.");
} else {
  for (const [title, seed, size] of ATLAS) {
    const row = await puzzles.createPuzzle(db, { title, seed, size, kind: "atlas" });
    const map = puzzles.mapFor(seed, size);
    // The rivals post what a short random search finds; a person should be able to beat them.
    for (const [k, userId] of rivals.entries()) {
      const found = randomSearch(map, 25 + 35 * k, seed + k);
      await puzzles.submitAttempt(db, row.id, userId, found.pieces);
    }
  }
  console.log(`Seeded ${ATLAS.length} atlas deltas with two rival players.`);
}
const daily = await puzzles.dailyPuzzle(db);
console.log(`Today's delta: ${daily.title}`);
console.log("Log in as demo@example.com / demo-password-1");
await db.end();
