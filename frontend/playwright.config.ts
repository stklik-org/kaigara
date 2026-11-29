import { defineConfig, devices } from "@playwright/test";

// What the browser needs, started on ports of its own so a developer's running stack cannot
// change what is being tested: the Vite dev server (which mounts the real connection probe and
// scenario library in-process) and the stub AAS server as the target to probe.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "npm run dev",
      url: "http://localhost:5173",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "npm run stub-aas -w backend",
      cwd: "..",
      env: { PORT: "18081" },
      url: "http://127.0.0.1:18081/api/v3/description",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
