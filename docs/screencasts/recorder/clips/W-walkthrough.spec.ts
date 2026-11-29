import { test, expect, begin, load, cleanupLifecycle } from "../lib";

test.beforeEach(async () => {
  await cleanupLifecycle();
});
test.afterEach(async () => {
  await cleanupLifecycle();
});

test("W · Kaigara in two minutes", async ({ page, d }) => {
  test.setTimeout(10 * 60_000);
  await begin(d, "/connect");
  await d.card("Kaigara", "Benchmarking AAS servers", "A full AAS lifecycle under load — create, read, update, delete", 2600);

  // ── Connect ────────────────────────────────────────────────────────────────────────────────────
  const env = page.locator("div", { hasText: "BaSyx AAS environment" }).filter({ has: page.getByRole("button", { name: "Test" }) }).last();
  await d.caption("Point Kaigara at your AAS server and check it speaks the standard.");
  await d.click(env.getByRole("button", { name: "Test" }), { after: 300 });
  await expect(env.getByText("Reachable").first()).toBeVisible({ timeout: 15_000 });
  await d.hover(env.getByText(/SSP-00/).first(), 3800);

  // ── Load ───────────────────────────────────────────────────────────────────────────────────────
  await d.caption("Start from a scenario in the library…");
  await d.click(d.nav("Load"), { after: 600 });
  const card = page.locator("div", { hasText: "lifecycle-showcase.json" }).filter({ has: page.getByRole("button", { name: "Open" }) }).last();
  await card.scrollIntoViewIfNeeded();
  await d.hover(card, 3000);
  await d.click(card.getByRole("button", { name: "Open" }), { after: 300 });
  await page.waitForURL(/compose/);

  // ── Compose ────────────────────────────────────────────────────────────────────────────────────
  await d.caption("Four tracks: create shells and submodels, read them, update them, delete them.");
  await d.pause(4200);
  await d.click(load(page, "Sine"), { after: 300 });
  await d.caption("The Update wave: PUT Replace Submodel and Replace AAS, weighted 3 : 1.");
  await d.pause(4200);
  await d.caption("…then shape it by hand: drag, stretch, retune.");
  await d.drag(load(page, "Sine"), { dx: 65, dy: 0 }, { steps: 30 });
  const steady = load(page, "Constant");
  const sb = (await steady.boundingBox())!;
  await d.drag({ x: sb.x + sb.width - 3, y: sb.y + sb.height / 2 }, { dx: 87, dy: 0 }, { steps: 30 });
  await d.click(load(page, "Constant"), { after: 400 });
  const rate = page.getByText("Rate/sec", { exact: true }).first().locator("xpath=following::input[1]");
  await d.type(rate, "60", { delay: 140 });
  await page.keyboard.press("Tab");
  const save = page.getByRole("button", { name: "Save", exact: true });
  if (await save.isVisible().catch(() => false)) await d.click(save, { after: 400 });
  await d.caption("The expected-requests curve follows every edit.");
  await d.moveTo({ x: 1100, y: page.viewportSize()!.height - 150 });
  await d.pause(3200);
  await d.caption("One JSON document, two views.");
  await d.click(page.getByRole("button", { name: "Code", exact: true }), { after: 300 });
  await expect(page.locator(".monaco-editor .view-lines")).toBeVisible({ timeout: 15_000 });
  await d.pause(3000);
  await d.click(page.getByRole("button", { name: "Visual", exact: true }), { after: 600 });

  // ── Run ────────────────────────────────────────────────────────────────────────────────────────
  await d.caption("Before running: will this machine keep up as the load generator?");
  await d.click(page.getByRole("button", { name: "Run", exact: true }), { after: 600 });
  await page.waitForURL(/\/run$/);
  const run = page.getByRole("button", { name: /^Run$/ }).last();
  await d.hover(run, 4500);
  await d.caption("Compiled to k6 and streamed back live.");
  await d.click(run, { after: 300 });
  await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled({ timeout: 20_000 });
  await d.pause(16000);
  await d.jumpCut("three and a half minutes later", async () => {
    await expect(page.getByRole("button", { name: "Run again" })).toBeVisible({ timeout: 7 * 60_000 });
  });
  await d.caption("Every request is on record — here, one literal PUT and its response.");
  await d.click(load(page, "Sine"), { after: 1200 });
  await d.click(page.getByRole("table").getByRole("row").nth(1), { after: 4000 });
  await d.click(page.getByRole("dialog", { name: "Request and response" }).getByRole("button", { name: "Close" }), { after: 400 });

  // ── Analyze ────────────────────────────────────────────────────────────────────────────────────
  await d.caption("Analyze: totals, throughput, and latency as a box plot per load.");
  await d.click(d.nav("Analyze"), { after: 4500 });
  await d.caption("Narrow the report to any load — here, the PUT updates alone.");
  await d.click(load(page, "Sine"), { after: 3000 });
  await d.click(load(page, "Burst"), { after: 4500 });
  await d.click(page.getByRole("button", { name: /Clear selection/ }), { after: 600 });
  await d.caption("And compare operations side by side.");
  const H = page.viewportSize()!.height;
  await d.moveTo({ x: 1100, y: H - 160 });
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 450);
    await d.pause(200);
  }
  await page.getByText("By operation", { exact: true }).first().scrollIntoViewIfNeeded();
  await d.pause(4500);
  await d.caption(null);
  await d.card("Kaigara", "docker run ghcr.io/stklik-org/kaigara", "Connect · Load · Compose · Run · Analyze", 2500, true);
});
