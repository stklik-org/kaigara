import { test, expect, begin, SEED_CONNECTIONS, BASYX_ENV } from "../lib";

const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("div", { hasText: name }).filter({ has: page.getByRole("button", { name: "Test" }) }).last();

test.describe("A1", () => {
  // Start without the BaSyx environment: the clip adds it.
  test.use({ clipSeed: { connections: SEED_CONNECTIONS.slice(1).map((c, i) => ({ ...c, active: i === 0 })) } });

  test("A1 · Add a server connection and test it", async ({ page, d }) => {
    await begin(d, "/connect");
    await d.card("Kaigara · Connect", "Add a server connection and test it");
    await d.caption("Connect: tell Kaigara which AAS servers you might benchmark.", 1800);

    await d.click(page.getByRole("button", { name: "+ Add connection" }), { after: 700 });
    await d.caption("A connection is a base URL plus whatever the server needs on every request.");
    await d.type(page.getByRole("textbox", { name: "Name", exact: true }), "BaSyx AAS environment");
    await d.type(page.getByRole("textbox", { name: "Environment" }), "local docker · BaSyx 2.0", { delay: 30 });
    await d.type(page.getByRole("textbox", { name: /^Base URL/ }), BASYX_ENV, { delay: 35 });
    await d.type(page.getByRole("spinbutton", { name: /^Timeout/ }), "10");
    await d.click(page.getByRole("button", { name: "Add connection" }), { after: 900 });

    const env = card(page, "BaSyx AAS environment");
    await d.caption("Test runs a standards-only probe: GET /description, falling back to /shells.");
    await d.click(env.getByRole("button", { name: "Test" }), { after: 400 });
    await expect(env.getByText("Reachable").first()).toBeVisible({ timeout: 15_000 });
    await d.pause(900);
    await d.caption("Latency, HTTP status, and the conformance profiles the server advertises.");
    await d.hover(env.getByText(/SSP-00/).first(), 2200);

    await d.caption("Exactly one connection is active — every later screen targets it.");
    await d.click(env.getByRole("button", { name: "Activate" }), { after: 1600 });
    await d.caption(null);
  });
});

test("A2 · Auth headers, OAuth2 and failure states", async ({ page, d }) => {
  await begin(d, "/connect");
  await d.card("Kaigara · Connect", "Auth headers, OAuth2 and failure states");

  const reg = card(page, "BaSyx AAS registry");
  await d.caption("Servers that need auth: headers, sent verbatim on every request.");
  await d.click(reg.getByRole("button", { name: "Edit" }), { after: 700 });
  await d.type(page.getByRole("textbox", { name: "Header name" }).first(), "Authorization");
  await d.type(page.getByRole("textbox", { name: "Value" }).first(), "Bearer eyJhbGciOiJSUzI1NiJ9.demo-token", { delay: 25 });
  await d.caption("Secret-looking values are masked — the eye reveals them.");
  const eye = page.getByTitle("Show value").first();
  await d.click(eye, { after: 1200 });
  await d.click(page.getByTitle("Hide value").first(), { after: 700 });

  await d.type(page.getByRole("textbox", { name: "Header name" }).nth(1), "X-Api-Key");
  await d.click(page.getByRole("button", { name: "Remove this header" }).nth(1), { after: 700 });

  await d.caption("Or OAuth2 client credentials: the backend fetches a token before every Test and Run.");
  const oauth = page.getByRole("checkbox", { name: /^OAuth2 client credentials/ });
  await d.click(oauth, { after: 600 });
  await d.type(page.getByRole("textbox", { name: "Token URL" }), "https://login.example.com/oauth2/token", { delay: 22 });
  await d.type(page.getByRole("textbox", { name: "Client ID" }), "kaigara-benchmark", { delay: 30 });
  await d.type(page.getByRole("textbox", { name: "Client secret" }), "s3cr3t-value", { delay: 30 });
  await d.type(page.getByRole("textbox", { name: "Scope" }), "api://aas/.default", { delay: 30 });
  await d.pause(800);
  await d.caption("This registry doesn't need any of it — so we back out.");
  await d.click(page.getByRole("button", { name: "Cancel" }), { after: 800 });

  await d.caption("Testing the registry: reachable, but it advertises registry profiles, not a repository.");
  await d.click(reg.getByRole("button", { name: "Test" }), { after: 400 });
  await expect(reg.getByText("Reachable").first()).toBeVisible({ timeout: 15_000 });
  await d.hover(reg.getByText(/SSP-00/).first(), 2400);

  const bad = card(page, "Unreachable demo");
  await d.caption("And a server that isn't there says so plainly.");
  await d.click(bad.getByRole("button", { name: "Test" }), { after: 400 });
  await expect(bad.getByText(/Unreachable|refused|failed/i).first()).toBeVisible({ timeout: 20_000 });
  await d.hover(bad.getByText(/Unreachable|refused|failed/i).first(), 2400);
  await d.caption(null);
});

test("A3 · Switch the active server from anywhere", async ({ page, d }) => {
  await begin(d, "/load");
  const libCard = page.locator("div", { hasText: "lifecycle-showcase.json" }).filter({ has: page.getByRole("button", { name: "Open" }) }).last();
  await libCard.getByRole("button", { name: "Open" }).click();
  await page.waitForURL(/compose/);
  await d.pause(600);
  await d.card("Kaigara · Connect", "Switch the active server from anywhere");
  await d.caption("The active server is always in the header — switch it without going back to Connect.");
  const select = page.getByRole("combobox", { name: "Target connection" });
  await d.hover(select, 900);
  await select.selectOption({ label: "BaSyx AAS registry" });
  await d.pause(1200);
  await select.selectOption({ label: "BaSyx AAS environment" });
  await d.pause(900);
  await d.caption("Run has the same switch…");
  await d.click(d.nav("Run"), { after: 900 });
  await d.hover(page.getByRole("combobox", { name: "Target connection" }), 1400);
  await d.caption("…and Connect shows which one is active.");
  await d.click(d.nav("Connect"), { after: 600 });
  await d.hover(page.getByText("Active", { exact: true }).first(), 1800);
  await d.caption(null);
});
