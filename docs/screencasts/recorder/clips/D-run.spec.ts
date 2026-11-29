import { test, expect, begin, openFromLibrary, load, cleanupLifecycle } from "../lib";
import type { Page } from "@playwright/test";

const LIFECYCLE = openFromLibrary("lifecycle-showcase.json");
const runButton = (page: Page) => page.getByRole("button", { name: /^(Run|Run again)$/ }).last();

test.beforeEach(async () => {
  await cleanupLifecycle();
});
test.afterEach(async () => {
  await cleanupLifecycle();
});

async function toRun(page: Page, d: import("../lib").Director) {
  // The Compose header's Run only opens the Run screen.
  await d.click(page.getByRole("button", { name: "Run", exact: true }), { after: 900 });
  await page.waitForURL(/\/run$/);
}

test("D1 · Before you press Run: estimate and concrete plan", async ({ page, d }) => {
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Run", "Before you press Run: estimate and concrete plan");
  await d.caption("Run on Compose doesn't start anything — it opens the Run screen.");
  await toRun(page, d);
  await d.pause(800);
  await d.caption("Hover Run: will this machine keep up as the load generator?");
  await d.hover(runButton(page), 4200);
  await d.caption("Concrete plan: the compiled, time-ordered schedule — without sending a request.");
  await d.click(page.getByRole("button", { name: "Concrete plan" }), { after: 1500 });
  await page.mouse.move(1100, 700);
  await d.moveTo({ x: 1100, y: 700 });
  for (let i = 0; i < 5; i++) {
    await page.mouse.wheel(0, 260);
    await d.pause(450);
  }
  await d.pause(1200);
  await d.click(page.getByRole("button", { name: "Concrete plan" }), { after: 900 });
  await d.caption(null);
});

test("D2 · A live run", async ({ page, d }) => {
  test.setTimeout(9 * 60_000);
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Run", "A live run");
  await toRun(page, d);
  await d.caption("Run: compiled into k6 scripts and executed against the active server.");
  await d.click(runButton(page), { after: 300 });
  await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled({ timeout: 20_000 });
  await d.caption("Req/s, totals, failures and p95 stream in about once a second.");
  await d.pause(9000);
  await d.caption("The playhead shows how far the timeline has got.");
  await d.pause(5000);
  await d.caption("While a run is live, the target and the other screens are locked.");
  await d.hover(page.getByRole("combobox", { name: "Target connection" }), 1500);
  await d.hover(d.nav("Analyze"), 2200);
  await d.caption("The request / response log fills as responses arrive.");
  await d.moveTo({ x: 1100, y: 1100 });
  await d.pause(4000);
  await d.jumpCut("about three minutes later", async () => {
    await expect(page.getByRole("button", { name: "Run again" })).toBeVisible({ timeout: 6 * 60_000 });
  });
  await d.caption("Done: the numbers stay in place, now over the whole run.");
  await d.pause(3500);
  await d.caption(null);
});

test("D3 · Inspect requests and responses", async ({ page, d }) => {
  await begin(d, "/load", async (p) => {
    await LIFECYCLE(p);
    await p.getByRole("link", { name: "Run", exact: true }).click();
    await p.getByRole("button", { name: "Open previous execution" }).click();
    await p.getByRole("dialog").getByRole("button", { name: /^Lifecycle showcase/ }).filter({ hasText: "completed" }).first().click();
    await p.waitForTimeout(1500);
  });
  await d.card("Kaigara · Run", "Inspect requests and responses");
  await d.caption("The request / response log: every request's timing, load, status and duration.");
  await d.moveTo({ x: 1100, y: 1100 });
  await d.pause(1500);
  await d.caption("Every column sorts — here, the slowest first.");
  const duration = page.getByRole("button", { name: /^Duration/ });
  await d.click(duration, { after: 900 });
  await d.click(page.getByRole("button", { name: /^Duration/ }), { after: 1500 });
  await d.caption("Filter by status…");
  await d.click(page.getByRole("button", { name: /^201/ }), { after: 1400 });
  await d.click(page.getByRole("button", { name: /^All/ }), { after: 700 });
  await d.caption("…or click a load for its complete log.");
  await d.click(load(page, "Sine"), { after: 1800 });
  await d.caption("Click a row to see the literal request and response.");
  const row = page.getByRole("table").getByRole("row").nth(1);
  await d.click(row, { after: 2000 });
  const dialog = page.getByRole("dialog", { name: "Request and response" });
  await expect(dialog).toBeVisible();
  await d.moveTo({ x: 1100, y: 600 });
  await page.mouse.wheel(0, 300);
  await d.pause(2500);
  await d.click(dialog.getByRole("button", { name: "Close" }), { after: 800 });
  await d.caption("Panels resize to taste.");
  const sep = page.getByRole("separator", { name: "Resize the request/response log panel" });
  await d.drag(sep, { dx: 0, dy: -220 }, { steps: 30 });
  await d.pause(1400);
  await d.caption(null);
});

test("D4 · Stop, run again, reopen an archived run", async ({ page, d }) => {
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Run", "Stop, run again, reopen an archived run");
  await toRun(page, d);
  await d.caption("A run can be stopped at any time…");
  await d.click(runButton(page), { after: 300 });
  await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled({ timeout: 20_000 });
  await d.pause(8000);
  await d.click(page.getByRole("button", { name: "Stop" }), { after: 400 });
  await expect(runButton(page)).toHaveText("Run again", { timeout: 30_000 });
  await d.caption("…and keeps what it measured up to that point.");
  await d.pause(2500);
  await d.caption("Open previous execution: any archived run, even from before a backend restart.");
  await d.click(page.getByRole("button", { name: "Open previous execution" }), { after: 1000 });
  const dlg = page.getByRole("dialog", { name: "Open previous execution" });
  const row = dlg.getByRole("button", { name: /^Overload/ }).first();
  await d.hover(row, 1000);
  await d.click(row, { after: 1500 });
  await d.caption("This one pushed the server too hard: the error log groups every failure signature.");
  await d.moveTo({ x: 1700, y: 330 });
  await d.pause(3800);
  await d.caption(null);
});
