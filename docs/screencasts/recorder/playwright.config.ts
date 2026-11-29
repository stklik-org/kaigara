import { defineConfig } from "@playwright/test";

/**
 * Screencast recorder — not a test suite. Each spec in `clips/` drives the running dev stack
 * (Vite on :5173, orchestrator on :5174, a real AAS server) and records itself through a CDP
 * screencast (see `lib.ts`), so nothing here starts or stops servers.
 *
 *   npx playwright test -c docs/screencasts/recorder            # every clip
 *   npx playwright test -c docs/screencasts/recorder -g C3      # one clip
 *   node docs/screencasts/recorder/encode.mjs                   # frames → MP4/GIF + clips.json
 */
export default defineConfig({
  testDir: "./clips",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 5 * 60_000,
  reporter: "list",
  outputDir: "../../../.screencast-tmp/test-results",
  use: {
    baseURL: process.env.KAIGARA_URL ?? "http://localhost:5173",
    viewport: { width: 2200, height: 1238 },
    deviceScaleFactor: 1,
    colorScheme: "light",
    actionTimeout: 15_000,
  },
});
