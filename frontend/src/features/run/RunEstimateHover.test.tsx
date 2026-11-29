import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunResourceEstimate } from "@kaigara/shared-types";
import { RunEstimateHover } from "./RunEstimateHover";

const ESTIMATE: RunResourceEstimate = {
  machine: {
    platform: "darwin",
    cpuModel: "Apple M1 Pro",
    logicalCores: 8,
    totalMemoryBytes: 32 * 2 ** 30,
    freeMemoryBytes: 12 * 2 ** 30,
    loadAverage1m: 2.5,
    ephemeralPorts: 16_384,
    workerBudget: 13_926,
    workerBudgetLimitedBy: "ports",
  },
  timeoutSeconds: 5,
  peakRequestsPerSecond: 5000,
  peakAtSeconds: 30,
  workers: { needed: 27_500, planned: 13_926, limitedBy: "ports", dropFreeUpToLatencySeconds: 2.785 },
  cpu: { cores: 5.1, percentOfMachine: 64, freeCores: 5.5 },
  memory: { bytes: 5.5 * 2 ** 30, percentOfMachine: 17 },
  disk: { bytesPerSecondAtPeak: 27.5 * 2 ** 20, totalBytes: 1.6 * 2 ** 30 },
  startupSeconds: 2.1,
  verdict: "tight",
  notes: ["Workers are capped at 13,926 by this machine's ephemeral ports (27,500 needed)."],
  calibration: "Measured on an Apple M1 Pro.",
};

describe("RunEstimateHover", () => {
  it("fetches the estimate on first hover and keeps it for the next one", async () => {
    const user = userEvent.setup();
    const load = vi.fn(() => Promise.resolve(ESTIMATE));
    render(
      <RunEstimateHover load={load} cacheKey="k">
        <button disabled>Run</button>
      </RunEstimateHover>,
    );

    // Hovering the wrapper works even though the button itself is disabled.
    await user.hover(screen.getByText("Run").parentElement!);
    const tooltip = await screen.findByRole("tooltip");
    await waitFor(() => expect(tooltip).toHaveTextContent("Estimated load on this machine"));
    expect(tooltip).toHaveTextContent("Apple M1 Pro · 8 cores · 32 GB RAM");
    expect(tooltip).toHaveTextContent("5,000 req/s at 0:30");
    expect(tooltip).toHaveTextContent("13,926 of 27,500 needed — capped by ephemeral ports");
    expect(tooltip).toHaveTextContent("~5.1 cores · 64%");
    expect(tooltip).toHaveTextContent("Tight");
    expect(tooltip).toHaveTextContent("(here only up to 2.785 s)");

    await user.unhover(screen.getByText("Run").parentElement!);
    await user.hover(screen.getByText("Run").parentElement!);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("explains what is missing when there is nothing to estimate", async () => {
    const user = userEvent.setup();
    render(
      <RunEstimateHover load={null} cacheKey="k">
        <button>Run</button>
      </RunEstimateHover>,
    );
    await user.hover(screen.getByText("Run").parentElement!);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("activate a target");
  });
});
