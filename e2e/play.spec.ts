import { expect, test } from "@playwright/test";
import { generatePuzzle } from "../src/core/generate.js";
import { play } from "../src/core/sim.js";

// Full flow on a fresh account: sign up, chart a delta, place a stone and a cut,
// release the lanterns, and find the server-scored run on the standings.
test("plan, release and reach the standings", async ({ page }) => {
  const seed = 100000 + (Date.now() % 800000);
  const map = generatePuzzle(seed, "small");
  const email = `e2e-${Date.now()}@example.com`;

  await page.goto("/");
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Name").fill("River Tester");
  await page.getByLabel("Password").fill("lantern-test-1");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByText("Tonight's delta", { exact: true })).toBeVisible();
  await page.getByLabel("Name").fill("E2E Reach");
  await page.getByLabel("Seed").fill(String(seed));
  await page.getByLabel("Size").selectOption("small");
  await page.getByRole("button", { name: "Chart it" }).click();

  const canvas = page.getByTestId("delta");
  await expect(canvas).toHaveAttribute("data-cell", /\d/);
  await expect(page.getByTestId("stones-left")).toHaveText(`${map.stones} stones left`);

  // Click the middle of a cell, using the same generated map the page draws.
  const clickCell = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    await canvas.click({ position: { x: ((x + 0.5) * box.width) / map.w, y: ((y + 0.5) * box.height) / map.h } });
  };
  const x = 12;
  let wy = 0;
  while (!map.water[wy * map.w + x]) wy++;
  const stone = { kind: "stone" as const, x, y: wy };
  const cut = { kind: "dredge" as const, x, y: wy - 1 };
  await clickCell(stone.x, stone.y);
  await expect(page.getByTestId("stones-left")).toHaveText(`${map.stones - 1} stones left`);
  await clickCell(cut.x, cut.y);
  await expect(page.getByTestId("dredges-left")).toHaveText(`${map.dredges - 1} ${map.dredges - 1 === 1 ? "cut" : "cuts"} left`);

  // Pieces survive a reload.
  await page.reload();
  await expect(page.getByTestId("stones-left")).toHaveText(`${map.stones - 1} stones left`);

  await page.getByRole("button", { name: "4×" }).click();
  await page.getByRole("button", { name: "Release the lanterns" }).click();
  const expected = play(map, [stone, cut]);
  const result = page.getByTestId("result");
  await expect(result).toBeVisible({ timeout: 45_000 });
  await expect(result).toContainText(`${expected.glow} of ${expected.totalGlow} glow with 2 pieces; ${expected.home} lanterns reached the sea.`);
  await expect(result).toContainText("Rank 1 of 1");
  await expect(result).not.toContainText("differed");
  await expect(page.locator(".board li")).toContainText(["River Tester"]);
  await expect(page.locator(".board li")).toContainText([`${expected.glow}/${expected.totalGlow}`]);

  // Watching the run back replays the same pieces.
  await page.getByRole("button", { name: "Watch" }).click();
  await expect(page.getByText("Watching your run")).toBeVisible();
  await expect(result).toBeVisible({ timeout: 45_000 });
  await expect(result).toContainText(`${expected.glow} of ${expected.totalGlow} glow`);
});
