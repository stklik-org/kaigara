import { test, expect, begin, openFromLibrary, load, cleanupLifecycle } from "../lib";
import type { Page } from "@playwright/test";

const LIFECYCLE = openFromLibrary("lifecycle-showcase.json");

/** Opens Analyze on the newest archived Lifecycle-showcase run, off camera. */
const analyzeLifecycle = async (page: Page) => {
  await page.goto("/analyze");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Open previous execution" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Lifecycle showcase/ }).filter({ hasText: "completed" }).first().click();
  await page.waitForTimeout(2000);
};

/** Scrolls the Analyze charts pane (it scrolls on its own, so the wheel must be over it). */
async function scrollCharts(page: Page, d: import("../lib").Director, dy: number, steps = 4) {
  const H = page.viewportSize()!.height;
  await d.moveTo({ x: 1100, y: H - 160 });
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, dy / steps);
    await d.pause(220);
  }
}

test("E1 · Reading a run report", async ({ page, d }) => {
  await begin(d, "/load", analyzeLifecycle);
  await d.card("Kaigara · Analyze", "Reading a run report");
  await d.caption("Analyze turns a run's complete request record into a report.");
  await d.pause(1500);
  await d.caption("Requests are an account: scheduled = sent + dropped; sent = succeeded + failed.");
  await d.hover(page.getByText("Scheduled", { exact: true }).first(), 1600);
  await d.caption("Every underlined term explains itself on hover.");
  await d.hover(page.getByText("Dropped", { exact: true }).first(), 2600);
  await d.caption("Latency per load: box p25–p75, median line, ticks at p95 and p99.");
  await d.hover(page.getByText(/^Update · Sine/).first(), 1200);
  await d.moveTo({ x: (page.viewportSize()!.width * 0.75), y: 360 });
  await d.pause(2400);
  await d.caption("Below: throughput and latency over time, distribution, status codes, and tables.");
  await scrollCharts(page, d, 700);
  const H = page.viewportSize()!.height;
  for (const x of [300, 700, 1100, 1500]) {
    await d.moveTo({ x, y: H - 300 });
    await d.pause(500);
  }
  await scrollCharts(page, d, 900);
  await d.pause(1500);
  await scrollCharts(page, d, 900);
  await d.pause(2000);
  await d.caption(null);
});

test("E2 · The timeline is the filter", async ({ page, d }) => {
  await begin(d, "/load", analyzeLifecycle);
  await d.card("Kaigara · Analyze", "The timeline is the filter");
  await d.caption("Click a load: every number on the page is recomputed for it alone.");
  await d.click(load(page, "Sine"), { after: 2200 });
  await d.caption("Add another — the latency box plot shows one row per load.");
  await d.click(load(page, "Constant"), { after: 2400 });
  await d.caption("Click a track head to toggle all of its loads.");
  await d.click(page.getByText("Read", { exact: true }).first(), { after: 2200 });
  await d.caption("Clear selection gets back to the whole run.");
  await d.click(page.getByRole("button", { name: /Clear selection/ }), { after: 1500 });
  await d.caption("Rows in the By-load table toggle loads too.");
  await scrollCharts(page, d, 2600, 6);
  const byLoad = page.getByText("By load", { exact: true }).first();
  await byLoad.scrollIntoViewIfNeeded();
  await d.pause(600);
  const row = page.getByRole("row", { name: /Burst/ }).first();
  await d.click(row, { after: 2000 });
  await d.click(row, { after: 1200 });
  await d.caption(null);
});

test("E3 · When the server saturates: errors and timeouts", async ({ page, d }) => {
  await begin(d, "/load", analyzeLifecycle);
  await d.card("Kaigara · Analyze", "When the server saturates");
  await d.caption("Open previous execution: a run that pushed a 2,000 req/s burst at the server.");
  await d.click(page.getByRole("button", { name: "Open previous execution" }), { after: 900 });
  await d.click(page.getByRole("dialog").getByRole("button", { name: /^Overload/ }).first(), { after: 2000 });
  await d.caption("A third of the requests failed — and latency hit the 30-second timeout.");
  await d.hover(page.getByText("Failed", { exact: true }).first(), 2600);
  await d.moveTo({ x: page.viewportSize()!.width * 0.75, y: 330 });
  await d.pause(2200);
  await d.caption("Throughput collapses after the burst — the server never recovers within the run.");
  await scrollCharts(page, d, 700);
  await d.pause(3000);
  await d.caption("The Errors table groups every failure signature, most frequent first.");
  await scrollCharts(page, d, 2600, 6);
  await page.getByText("Errors", { exact: true }).last().scrollIntoViewIfNeeded();
  await d.pause(3200);
  await d.caption(null);
});

test("E4 · Compare runs from the archive", async ({ page, d }) => {
  test.setTimeout(4 * 60_000);
  await cleanupLifecycle();
  try {
    await begin(d, "/load", async (p) => {
      await LIFECYCLE(p);
      await p.getByRole("link", { name: "Run", exact: true }).click();
      await p.getByRole("button", { name: /^Run$/ }).last().click();
      await expect(p.getByRole("button", { name: "Stop" })).toBeEnabled({ timeout: 20_000 });
      await p.waitForTimeout(25_000);
      await p.getByRole("button", { name: "Stop" }).click();
      await expect(p.getByRole("button", { name: "Run again" })).toBeVisible({ timeout: 30_000 });
    });
    const pick = async (status: "completed" | "stopped") => {
      await page.waitForLoadState("networkidle");
      const open = page.getByRole("button", { name: "Open previous execution" });
      await expect(open).toBeEnabled();
      await d.click(open, { after: 600 });
      const dialog = page.getByRole("dialog", { name: "Open previous execution" });
      await expect(dialog).toBeVisible();
      await d.click(dialog.getByRole("button", { name: /^Lifecycle showcase/ }).filter({ hasText: status }).first(), { after: 2600 });
      await expect(dialog).toBeHidden();
    };
    await d.card("Kaigara · Analyze", "Compare runs, any time");
    await d.caption("Analyze opens on the run you just made — here, one stopped after half a minute.");
    await d.click(d.nav("Analyze"), { after: 2400 });
    await d.caption("Switch to any other run from the archive…");
    await pick("completed");
    await d.caption("…and back again, to compare.");
    await pick("stopped");
    await d.caption(null);
  } finally {
    await cleanupLifecycle();
  }
});
