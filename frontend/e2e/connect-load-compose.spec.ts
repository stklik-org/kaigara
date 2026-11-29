import { expect, test } from "@playwright/test";

const STUB_URL = "http://127.0.0.1:18081/api/v3";

test("Connect → Load → Compose against the stub AAS", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/connect$/);

  // Connect: add the stub as a target; adding probes it straight away, through the real probe.
  await page.getByRole("button", { name: "+ Add connection" }).click();
  await page.getByPlaceholder("Eclipse BaSyx").fill("E2E stub");
  await page.getByPlaceholder("http://localhost:8081/api/v3").fill(STUB_URL);
  await page.getByRole("button", { name: "Add connection" }).click();

  const stub = page.locator("div", { hasText: "E2E stub" }).filter({ has: page.getByRole("button", { name: "Test" }) }).last();
  await expect(stub.getByText(`GET ${STUB_URL}/description`)).toBeVisible();
  await expect(stub.getByText("Reachable").first()).toBeVisible();
  await stub.getByRole("button", { name: "Activate" }).click();
  await expect(stub.getByRole("button", { name: "Active" })).toBeDisabled();

  // Load: open a library scenario.
  await page.getByRole("link", { name: "Load" }).click();
  const card = page.locator("div", { hasText: "minimal-crud.json" }).filter({ has: page.getByRole("button", { name: "Open" }) }).last();
  await card.getByRole("button", { name: "Open" }).click();
  await expect(page).toHaveURL(/\/compose$/);

  // Compose: the Code view shows the same document the Visual view was built from.
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await expect(page.getByText("Edits sync to the timeline as you type.")).toBeVisible();
  await page.getByRole("button", { name: "Visual", exact: true }).click();
  await expect(page.getByText("AAS lifecycle").first()).toBeVisible();
});
