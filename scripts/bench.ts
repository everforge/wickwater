// `npm run bench`: a fixed suite of generated deltas. For each one it prints the
// glow with no pieces placed, the best glow a random search finds, and the time
// one full play takes. A baseline to compare engine and search changes against.
// `npm run bench -- --tries 2000`
import { generatePuzzle } from "../src/core/generate.js";
import type { Size } from "../src/core/model.js";
import { randomSearch } from "../src/core/search.js";
import { play } from "../src/core/sim.js";

const arg = (name: string, dflt: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : dflt;
};
const tries = arg("tries", 400);

const SUITE: Array<[number, Size]> = [
  [11, "small"], [12, "small"], [13, "small"],
  [21, "medium"], [22, "medium"], [23, "medium"],
  [31, "large"], [32, "large"],
];

console.log(`random search: ${tries} tries per delta\n`);
console.log("seed  size    shrines  total  empty  best  pieces  stranded  ms/play");
for (const [seed, size] of SUITE) {
  const p = generatePuzzle(seed, size);
  const t0 = performance.now();
  const empty = play(p, []);
  const ms = performance.now() - t0;
  const best = randomSearch(p, tries, seed);
  console.log(
    `${String(seed).padEnd(5)} ${size.padEnd(7)} ${String(p.shrines.length).padStart(7)} ${String(p.totalGlow).padStart(6)} ${String(empty.glow).padStart(6)} ${String(best.result.glow).padStart(5)} ${String(best.pieces.length).padStart(7)} ${String(best.result.stranded).padStart(9)} ${ms.toFixed(1).padStart(8)}`,
  );
}
