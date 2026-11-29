import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, begin, FIXTURES, ROOT, LLM_KEY, LLM_SEED } from "../lib";

const libCard = (page: import("@playwright/test").Page, file: string) =>
  page.locator("div", { hasText: file }).filter({ has: page.getByRole("button", { name: "Open" }) }).last();

test("B1 · Open a scenario from the library", async ({ page, d }) => {
  // A deliberately broken file, shown as an unopenable card — removed again afterwards.
  const broken = join(ROOT, "backend/scenarios/broken-example.json");
  writeFileSync(broken, '{ "id": "broken-example", "name": "Broken example", "phases": { "method": { "tracks": "oops" } } }\n');
  try {
    await begin(d, "/load");
    await d.card("Kaigara · Load", "Open a scenario from the library");
    await d.caption("The scenario library: a folder of JSON files the backend serves as cards.");
    const heading = page.getByText("Scenario library", { exact: true });
    await heading.scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 700);
    await d.pause(1500);
    const bad = page.locator("div", { hasText: "broken-example.json" }).last();
    await bad.scrollIntoViewIfNeeded();
    await d.caption("A file that fails to parse still shows up — saying exactly what's wrong with it.");
    await d.hover(bad, 2600);
    const card = libCard(page, "lifecycle-showcase.json");
    await card.scrollIntoViewIfNeeded();
    await d.caption("The Lifecycle showcase: create, read, update and delete, across five load shapes.");
    await d.hover(card, 1800);
    await d.click(card.getByRole("button", { name: "Open" }), { after: 400 });
    await page.waitForURL(/compose/);
    await d.caption("Opening any scenario lands you on Compose.", 2200);
    await d.caption(null);
  } finally {
    rmSync(broken, { force: true });
  }
});

test("B2 · Add an AI provider", async ({ page, d }) => {
  test.skip(!LLM_KEY, "set SC_LLM_KEY to record this clip");
  await begin(d, "/load");
  await d.card("Kaigara · Load", "Add an AI provider");
  await d.caption("Generating a scenario from plain language needs an AI provider — bring your own key.");
  await d.click(page.getByRole("button", { name: "AI provider settings" }), { after: 800 });
  const dialog = page.getByRole("dialog", { name: "AI provider settings" });
  await d.caption("Four providers. Each has its own key format, base URL and model hint.");
  for (const name of ["OpenAI", "Anthropic (Claude)", "Hugging Face", "Google Gemini"]) {
    await d.click(dialog.getByRole("button", { name, exact: true }), { after: 1000 });
  }
  const key = dialog.locator('input[type="password"]').first();
  await d.blur(key);
  await d.caption("The key stays in this browser and goes straight to the provider — never to the Kaigara backend.");
  await d.click(key, { after: 200 });
  await page.keyboard.insertText(LLM_KEY);
  await d.pause(1200);
  await d.caption("Check key: the provider lists the models this key may call, and a small one is picked.");
  await d.click(dialog.getByRole("button", { name: "Check key" }), { after: 300 });
  await expect(dialog.getByText(/Key valid/)).toBeVisible({ timeout: 20_000 });
  await d.pause(1200);
  await d.hover(dialog.locator("select").first(), 2200);
  await d.click(dialog.getByRole("button", { name: "Save" }), { after: 900 });
  await d.caption("Configured — the AI button now names the provider and model.");
  await d.hover(page.getByRole("button", { name: "AI provider settings" }), 2200);
  await d.caption(null);
});

test.describe("B3", () => {
  test.use({ clipSeed: { seed: LLM_SEED } });
  test("B3 · Generate a scenario from a description", async ({ page, d }) => {
    test.skip(!LLM_KEY, "set SC_LLM_KEY to record this clip");
    test.setTimeout(4 * 60_000);
    await begin(d, "/load");
    await d.card("Kaigara · Load", "Generate a scenario from a description");
    await d.caption("Describe the benchmark in plain language — or start from an example.");
    await d.click(page.getByRole("button", { name: "Minimal lifecycle", exact: true }), { after: 1200 });
    const box = page.getByRole("textbox", { name: /Description/ }).or(page.locator("textarea")).first();
    await d.caption("Make it your own: here, add an update step and a steady read load.");
    await d.type(
      box,
      "Create 20 AAS shells and 20 submodels at the start. Then read them at a steady 30 requests per second for two minutes, " +
        "while updating the submodels (PUT) at 5 requests per second for one minute in the middle. Finally delete everything that was created.",
      { delay: 12 },
    );
    await d.pause(800);
    await d.caption("Generate: the configured model (Gemini Flash here) writes the timeline.");
    await d.click(page.getByRole("button", { name: "Generate scenario" }), { after: 1500 });
    await d.jumpCut("while the model writes the scenario", async () => {
      await page.waitForURL(/compose/, { timeout: 3 * 60_000 });
      await page.waitForTimeout(1200);
    });
    await d.caption("Plain language in — a regular, editable scenario out.");
    await d.pause(2500);
    await d.click(page.locator(".timeline-editor-action").first(), { after: 2600 });
    await d.caption("Every request it chose is a real catalogue pick, ready to inspect or change.");
    await d.pause(2600);
    await d.caption(null);
  });
});

test("B4 · Drop a scenario file", async ({ page, d }) => {
  await begin(d, "/load");
  await d.card("Kaigara · Load", "Drop a scenario file");
  const zone = page.getByRole("button", { name: /^Drop a scenario file here/ });
  await zone.scrollIntoViewIfNeeded();
  await d.caption("Drop a scenario file — a full scenario, or just a bare load timeline.");
  await d.moveTo({ x: 1450, y: 820 });
  await d.pause(400);
  const text = readFileSync(join(FIXTURES, "my-benchmark.json"), "utf8");
  // Dispatch a real drag-enter / drop with the file, while the cursor travels onto the zone.
  const box = (await zone.boundingBox())!;
  await zone.evaluate((el, text) => {
    const dt = new DataTransfer();
    dt.items.add(new File([text], "my-benchmark.json", { type: "application/json" }));
    (window as unknown as { __scDT: DataTransfer }).__scDT = dt;
    el.dispatchEvent(new DragEvent("dragenter", { bubbles: true, dataTransfer: dt }));
    el.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, text);
  await d.moveTo({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await d.pause(900);
  await zone.evaluate((el) => {
    const dt = (window as unknown as { __scDT: DataTransfer }).__scDT;
    el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await page.waitForURL(/compose/, { timeout: 10_000 });
  await d.caption("It opens on Compose, ready to edit.", 2200);
  await d.caption(null);
});

test("B5 · Re-open what a previous run executed", async ({ page, d }) => {
  await begin(d, "/load");
  await d.card("Kaigara · Load", "Re-open what a previous run executed");
  const choose = page.getByRole("button", { name: "Choose run…" });
  await choose.scrollIntoViewIfNeeded();
  await d.caption("“Run that again, but with one change” starts from what actually ran.");
  await d.click(choose, { after: 900 });
  const dialog = page.getByRole("dialog", { name: "Open previous execution" });
  await d.caption("Every archived run — even from before the last backend restart.");
  const row = dialog.getByRole("button", { name: /^Lifecycle showcase/ }).filter({ hasText: "completed" }).first();
  await d.hover(row, 1600);
  await d.click(row, { after: 400 });
  await page.waitForURL(/compose/, { timeout: 10_000 });
  await expect(page.getByText("Sine").first()).toBeVisible();
  await d.caption("Exactly the timeline that run executed — as a new scenario.", 2400);
  await d.caption(null);
});
