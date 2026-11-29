import { join } from "node:path";
import { test, expect, begin, openFromLibrary, load, FIXTURES, TMP, LLM_KEY, LLM_SEED } from "../lib";
import type { Page } from "@playwright/test";

const LIFECYCLE = openFromLibrary("lifecycle-showcase.json");
const shapeSelect = (page: Page) => page.locator("select", { has: page.locator('option[value="sine"]') });
const fieldAfter = (page: Page, label: string) =>
  page.getByText(label, { exact: true }).first().locator("xpath=following::input[1]");

/** Panel rectangles, derived from the resize separators so they follow any viewport. */
async function panels(page: Page) {
  const W = page.viewportSize()!.width;
  const box = async (name: string) => (await page.getByRole("separator", { name }).boundingBox())!;
  const comp = await box("Resize the request composition panel");
  const cat = await box("Resize the request catalogue panel");
  const tl = await box("Resize timeline panel");
  const ov = await box("Resize expected requests overlay").catch(() => null);
  const H = page.viewportSize()!.height;
  const top = 68;
  return {
    shape: { x: 0, y: top, width: comp.x, height: tl.y - top },
    composition: { x: comp.x + comp.width, y: top, width: cat.x - comp.x - comp.width, height: tl.y - top },
    catalogue: { x: cat.x + cat.width, y: top, width: W - cat.x - cat.width, height: tl.y - top },
    timeline: { x: 0, y: tl.y + 50, width: W, height: (ov?.y ?? H - 260) - tl.y - 50 },
    overlay: { x: 0, y: (ov?.y ?? H - 260) + 4, width: W, height: H - (ov?.y ?? H - 260) - 4 },
  };
}

test("C1 · Tour of the Compose screen", async ({ page, d }) => {
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Compose", "A tour of the Compose screen");
  await d.click(load(page, "Sine"), { after: 500 });
  const p = await panels(page);
  await d.caption("Compose: a scenario is a set of tracks, each holding a sequence of loads.");
  await d.spotlight(p.timeline, 0);
  await d.pause(2400);
  await d.caption("Load shape: the selected load's timing and rate.");
  await d.spotlight(p.shape, 0);
  await d.pause(2200);
  await d.caption("Request composition: what the load sends — a weighted mix of request patterns.");
  await d.spotlight(p.composition, 0);
  await d.pause(2400);
  await d.caption("Request catalogue: IDTA-01002 request patterns to pick from.");
  await d.spotlight(p.catalogue, 0);
  await d.pause(2400);
  await d.caption("Expected requests: the request-rate curve, previewed before anything runs.");
  await d.spotlight(p.overlay, 0);
  await d.pause(2400);
  await d.spotlight(null);
  await d.caption("Zoom the canvas…");
  await d.click(page.getByRole("button", { name: "Zoom out" }), { after: 500 });
  await d.click(page.getByRole("button", { name: "Zoom out" }), { after: 700 });
  await d.click(page.getByRole("button", { name: "Zoom in" }), { after: 500 });
  await d.click(page.getByRole("button", { name: "Zoom in" }), { after: 700 });
  await d.caption("…and lengthen the scenario. Loads placed past the end grow it automatically.");
  await d.type(page.getByRole("textbox", { name: "Total scenario length" }), "4:30", { delay: 90 });
  await page.keyboard.press("Enter");
  await d.pause(1600);
  await d.caption(null);
});

test("C2 · Tracks: add, rename, recolour, reorder, delete", async ({ page, d }) => {
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Compose", "Tracks: add, rename, recolour, reorder, delete");
  await d.caption("Add a track…");
  await d.click(page.getByRole("button", { name: "+ Add track" }), { after: 700 });
  await d.caption("…double-click to rename it…");
  const name = page.getByTitle("Drag to reorder").filter({ hasText: "New track" });
  await d.click(name, { dbl: true, after: 300 });
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Writers", { delay: 70 });
  await page.keyboard.press("Enter");
  await d.pause(700);
  await d.caption("…and give it a colour of its own.");
  const swatches = page.getByRole("button", { name: "Pick track color" });
  await d.click(swatches.nth(4), { after: 300 });
  await page.locator('input[type="color"]').nth(4).evaluate((el: HTMLInputElement) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(el, "#6c5dc6");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await d.pause(900);
  await d.caption("Drag a track head to reorder…");
  const head = page.getByTitle("Drag to reorder").filter({ hasText: "Writers" });
  const target = page.getByTitle("Drag to reorder").filter({ hasText: "Create" });
  const tb = (await target.boundingBox())!;
  await d.drag(head, { x: tb.x + 20, y: tb.y + 4 }, { steps: 45 });
  await d.pause(900);
  await d.caption("…or use the arrows.");
  const down = page.getByTitle("Move track down").first();
  await d.click(down, { after: 600 });
  await d.click(page.getByTitle("Move track down").nth(1), { after: 900 });
  await d.caption("Delete a track with its ×.");
  await d.click(page.getByRole("button", { name: "Delete track Writers" }), { after: 1400 });
  await d.caption(null);
});

test("C3 · Loads: add, drag, resize, reshape, remove", async ({ page, d }) => {
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Compose", "Loads: add, drag, resize, reshape, remove");
  await d.caption("Drag a load along its track — it snaps to a 5-second grid.");
  await d.drag(load(page, "Sine"), { dx: 125, dy: 0 }, { steps: 40 });
  await d.drag(load(page, "Sine"), { dx: -125, dy: 0 }, { steps: 35 });
  await d.caption("Stretch it by its edge — the expected-requests curve follows.");
  const sine = load(page, "Sine");
  const sb = (await sine.boundingBox())!;
  await d.drag({ x: sb.x + 3, y: sb.y + sb.height / 2 }, { dx: -62, dy: 0 }, { steps: 35 });
  await d.pause(800);
  await d.caption("Click an empty spot on a track to add a load there.");
  const rows = page.locator(".timeline-editor-edit-row");
  const r = (await rows.nth(3).boundingBox())!;
  await d.clickAt(r.x + 360, r.y + r.height / 2, 700);
  await d.caption("Every load has a shape. Burst and Individual occupy a fixed 6-second slot.");
  const sel = shapeSelect(page);
  for (const [value, ms] of [["ramp", 1300], ["sine", 1300], ["bell", 1300], ["spike", 1500], ["individual", 1500], ["constant", 1300]] as const) {
    await d.hover(sel, 250);
    await sel.selectOption(value);
    await d.pause(ms);
  }
  await d.caption("Tune its rate — the overlay updates immediately.");
  await d.type(fieldAfter(page, "Rate/sec"), "25", { delay: 120 });
  await page.keyboard.press("Tab");
  await d.pause(1000);
  await d.click(page.getByRole("button", { name: "Save", exact: true }), { after: 900 });
  await d.caption("Select a load and press Delete to remove it.");
  await d.click(load(page, "Constant", 1), { after: 500 });
  await page.keyboard.press("Delete");
  await d.pause(1500);
  await d.caption(null);
});

test("C4 · Request composition and the catalogue", async ({ page, d }) => {
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Compose", "Request composition and the catalogue");
  await d.click(load(page, "Sine"), { after: 600 });
  await d.caption("The Update load sends a weighted mix: 3 × Replace Submodel to 1 × Replace AAS.");
  await d.hover(page.getByTitle("Share of this load's requests"), 2000);
  await d.caption("The catalogue: search…");
  await d.type(page.getByRole("textbox", { name: "Search request patterns" }), "submodel", { delay: 80 });
  await d.pause(900);
  await d.caption("…or filter by operation and target.");
  await d.click(page.getByRole("group", { name: "Operation" }).getByRole("button", { name: "Read" }), { after: 900 });
  await d.type(page.getByRole("textbox", { name: "Search request patterns" }), "", { delay: 0 });
  await d.pause(700);
  await d.caption("Pick a pattern and fill in its parameters.");
  await d.click(page.getByTitle(/^Add Read Submodel\n/), { after: 900 });
  await d.pause(1400);
  await d.click(page.getByRole("button", { name: "Add to composition" }), { after: 900 });
  await d.caption("Weights are shares of the load's rate — the bar rebalances.");
  const w = page.getByRole("spinbutton", { name: /^Weight of Read Submodel/ }).or(page.getByRole("textbox", { name: /^Weight of Read Submodel/ }));
  await d.type(w.first(), "2", { delay: 120 });
  await page.keyboard.press("Tab");
  await d.pause(1300);
  await d.caption("Double-click a request to change its parameters.");
  await d.click(page.getByText(/^Replace Submodel$|^Repla/).first(), { dbl: true, after: 1200 });
  const dialog = page.getByRole("dialog");
  await d.click(dialog.getByRole("button", { name: "IDTA template" }), { after: 1600 });
  await d.click(dialog.getByRole("button", { name: "Size target" }), { after: 900 });
  await d.click(dialog.getByRole("button", { name: "Cancel" }), { after: 600 });
  await d.caption("Some patterns are authoring-only — they say why.");
  await d.click(page.getByRole("group", { name: "Operation" }).getByRole("button", { name: "Read" }), { after: 500 });
  await d.hover(page.getByText("authoring").first(), 2200);
  await d.caption("And a pattern can be removed again.");
  await d.click(page.getByRole("button", { name: /^Remove/ }).last(), { after: 1400 });
  await d.caption(null);
});

test("C5 · Visual and Code: one document, two views", async ({ page, d }) => {
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Compose", "Visual and Code: one document, two views");
  await d.caption("Visual and Code are two views of the same JSON document — the one that runs.");
  await d.click(page.getByRole("button", { name: "Code", exact: true }), { after: 1200 });
  const editor = page.locator(".monaco-editor").first();
  await d.click(editor, { after: 300 });
  await d.caption("Find the steady read load's rate…");
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type('"ratePerSec": 40', { delay: 60 });
  await page.keyboard.press("Enter");
  await d.pause(700);
  await page.keyboard.press("Escape");
  await d.pause(500);
  await d.caption("…and change it to 60. Edits sync to the timeline as you type.");
  await page.keyboard.type('"ratePerSec": 60', { delay: 80 });
  await d.pause(1200);
  await d.caption("A typo is flagged in place, and the timeline keeps its last valid state.");
  await page.keyboard.type(",,", { delay: 200 });
  await d.pause(2200);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await d.pause(800);
  await d.caption("Back in Visual, the steady read load now sits at 60 req/s.");
  await d.click(page.getByRole("button", { name: "Visual", exact: true }), { after: 900 });
  await d.hover(load(page, "Constant"), 2400);
  await d.caption(null);
});

test("C6 · Rename, download and upload", async ({ page, d }) => {
  // Headless Chrome cannot drive the native save dialog (showSaveFilePicker): take the plain
  // download path the app uses in browsers without it, and accept the replace confirmation.
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  page.on("dialog", (dialog) => void dialog.accept());
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Compose", "Rename, download and upload");
  await d.caption("Rename the scenario…");
  await d.type(page.getByRole("textbox", { name: "Scenario name" }), "Lifecycle v2", { delay: 70 });
  await page.keyboard.press("Enter");
  await d.pause(700);
  await d.caption("…download it as a plain JSON file…");
  const dl = page.waitForEvent("download");
  await d.click(page.getByRole("button", { name: "Download timeline as a JSON file" }), { after: 300 });
  const file = await dl;
  const saved = join(TMP, "downloads", file.suggestedFilename());
  await file.saveAs(saved);
  await d.caption(`Saved: ${file.suggestedFilename()}`, 1600);
  await d.caption("Change something — here, delete the Burst…");
  await d.click(load(page, "Burst"), { after: 400 });
  await page.keyboard.press("Delete");
  await d.pause(1000);
  await d.caption("…and upload the file again (after a confirmation): the Burst is back.");
  const chooser = page.waitForEvent("filechooser");
  await d.click(page.getByRole("button", { name: "Upload timeline from a JSON file" }), { after: 200 });
  await (await chooser).setFiles(saved);
  await expect(load(page, "Burst")).toBeVisible();
  await d.hover(load(page, "Burst"), 1600);
  await d.caption("A file that isn't a timeline is refused, with the reason.");
  const chooser2 = page.waitForEvent("filechooser");
  await d.click(page.getByRole("button", { name: "Upload timeline from a JSON file" }), { after: 200 });
  await (await chooser2).setFiles(join(FIXTURES, "not-a-timeline.json"));
  await d.pause(2600);
  await d.caption(null);
});

test("C7 · Exchange capture settings", async ({ page, d }) => {
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Compose", "Exchange capture settings");
  await d.caption("Decide up front how much of each request and response a run keeps.");
  const sel = page.getByRole("combobox", { name: "Exchange capture" });
  await d.hover(sel, 900);
  await sel.selectOption({ label: "64 KB cap + sampled complete" });
  await d.pause(1500);
  await sel.selectOption({ label: "All complete" });
  await d.pause(1300);
  await sel.selectOption({ label: "64 KB cap" });
  await d.pause(800);
  await d.caption("And keep every error complete, whatever the cap.");
  await d.click(page.getByRole("checkbox", { name: "Store all errors in full" }), { after: 1800 });
  await d.caption(null);
});

test.describe("C8", () => {
  test.use({ clipSeed: { seed: LLM_SEED } });
  test("C8 · Edit the timeline with AI", async ({ page, d }) => {
    test.skip(!LLM_KEY, "set SC_LLM_KEY to record this clip");
    test.setTimeout(4 * 60_000);
    await begin(d, "/load", LIFECYCLE);
    await d.card("Kaigara · Compose", "Edit the timeline with AI");
    await d.caption("Edit with AI: one instruction, applied to the whole timeline.");
    await d.click(page.getByRole("button", { name: "Edit timeline with AI" }), { after: 900 });
    const dialog = page.getByRole("dialog", { name: "Edit timeline with AI" });
    const box = dialog.locator("textarea").first();
    await d.type(box, "Add a second track that lists the shell collection at 20 req/s for the whole run.", { delay: 28 });
    await d.pause(900);
    await d.click(dialog.getByRole("button", { name: "Apply change" }), { after: 1200 });
    await d.jumpCut("while the model edits the timeline", async () => {
      await expect(dialog).toBeHidden({ timeout: 3 * 60_000 });
      await page.waitForTimeout(800);
    });
    await d.caption("The new track is a regular track — the overlay already includes it.");
    await d.pause(2800);
    const added = page.locator(".timeline-editor-action").last();
    await d.click(added, { after: 2600 });
    await d.caption("And in the JSON, it is just another track.");
    await d.click(page.getByRole("button", { name: "Code", exact: true }), { after: 300 });
    await expect(page.locator(".monaco-editor .view-lines")).toBeVisible({ timeout: 15_000 });
    await page.locator(".monaco-editor").first().click();
    await page.keyboard.press("ControlOrMeta+End");
    await d.pause(3000);
    await d.click(page.getByRole("button", { name: "Visual", exact: true }), { after: 1200 });
    await d.caption(null);
  });
});

test("C9 · Dark mode", async ({ page, d }) => {
  await begin(d, "/load", LIFECYCLE);
  await d.card("Kaigara · Compose", "Light and dark");
  await d.click(load(page, "Sine"), { after: 600 });
  await d.click(page.getByRole("button", { name: "Switch to dark mode" }), { after: 2600 });
  await d.click(page.getByRole("button", { name: "Switch to light mode" }), { after: 1200 });
});
