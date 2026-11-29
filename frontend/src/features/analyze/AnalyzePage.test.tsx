import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeClient, renderWithApi } from "@/test/renderWithApi";
import { makeAnalysis, totals } from "@/test/analysisFixtures";
import { useActiveRunStore } from "../run/activeRunStore";
import { AnalyzePage } from "./AnalyzePage";

function renderAnalyze(get = vi.fn(async (_runId: string, _loadIds?: string[]) => makeAnalysis()), route = "/?runId=run-1") {
  const client = makeClient({ analysis: { get } });
  renderWithApi(<AnalyzePage />, client, route);
  return { get };
}

// `ResizableRows` mounts its panes only once it has measured a real height — jsdom lays nothing
// out, so give every element a box (and an observer to report it) the way a browser would.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    { x: 0, y: 0, top: 0, left: 0, right: 1200, bottom: 800, width: 1200, height: 800, toJSON: () => ({}) } as DOMRect,
  );
  if (typeof ResizeObserver === "undefined") {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  }
  return () => vi.restoreAllMocks();
});

const trackHead = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

describe("AnalyzePage", () => {
  it("leads with throughput computed across the run, not resource usage", async () => {
    renderAnalyze();

    const heading = await screen.findByText("Totals");
    const panel = heading.closest("div.overflow-y-auto") as HTMLElement;
    expect(within(panel).getByText("20 req/s")).toBeInTheDocument();
    expect(within(panel).getByText("over 1:00 active")).toBeInTheDocument();
    expect(within(panel).getByText("55 req/s")).toBeInTheDocument();
    expect(screen.queryByText(/cpu/i)).not.toBeInTheDocument();
  });

  it("draws the run's own timeline, and a track-head click narrows to that Track's Loads", async () => {
    const { get } = renderAnalyze();
    await screen.findByText("Totals");
    expect(get).toHaveBeenLastCalledWith("run-1", undefined);
    expect(screen.getByText("Whole run — all 2 loads")).toBeInTheDocument();

    await userEvent.click(trackHead("Burst"));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith("run-1", ["load-b"]));
    expect(trackHead("Burst")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 of 2 loads selected")).toBeInTheDocument();

    // Clicking the head again deselects the Track — back to the whole run.
    await userEvent.click(trackHead("Burst"));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith("run-1", undefined));
  });

  it("computes the totals panel over the selection, like the panels below it", async () => {
    const get = vi.fn(async (_runId: string, loadIds?: string[]) =>
      makeAnalysis(loadIds ? { totals: totals({ requests: 200, requestsPerSecond: 7 }), filter: loadIds } : {}),
    );
    renderAnalyze(get);
    await screen.findByText("Totals");
    expect(screen.getByText("Whole run · all 2 loads")).toBeInTheDocument();
    expect(screen.getByText(/^Whole run — select loads/)).toBeInTheDocument();

    await userEvent.click(trackHead("Burst"));
    await screen.findByText(/^Selected loads only — 200 sent requests/);
    expect(screen.getByText("1 of 2 loads selected", { selector: "header span" })).toBeInTheDocument();
    expect(screen.getByText("7 req/s")).toBeInTheDocument();
    // No separate whole-run fetch: one request per selection.
    expect(get.mock.calls).toEqual([
      ["run-1", undefined],
      ["run-1", ["load-b"]],
    ]);
  });

  it("accounts for every scheduled request: sent (succeeded + failed) plus dropped", async () => {
    renderAnalyze(vi.fn(async () => makeAnalysis({ totals: totals({ requests: 1000, failed: 100, dropped: 3000 }) })));
    await screen.findByText("Totals");

    const cells = (term: string) => Array.from(screen.getByTestId(`count-${term}`).children).map((cell) => cell.textContent);
    expect(cells("scheduled")).toEqual(["Scheduled", "4,000", "100%"]);
    expect(cells("sent")).toEqual(["Sent", "1,000", "25% of scheduled"]);
    expect(cells("succeeded")).toEqual(["Succeeded", "900", "90% of sent"]);
    expect(cells("failed")).toEqual(["Failed", "100", "10% of sent"]);
    expect(cells("dropped")).toEqual(["Dropped", "3,000", "75% of scheduled"]);
  });

  it("explains p50, p95 and p99 on hover and draws latency as box plots, one per Load", async () => {
    renderAnalyze(
      vi.fn(async () =>
        makeAnalysis({
          byLoad: [
            { loadId: "load-a", ...totals({ requests: 1000 }) },
            { loadId: "load-b", ...totals({ requests: 200 }) },
          ],
        }),
      ),
    );
    await screen.findByText("Totals");

    expect(screen.getAllByRole("img", { name: /median/ })).toHaveLength(3);

    const p95 = screen.getAllByText("p95", { selector: "[aria-describedby]" })[0];
    const tip = document.getElementById(p95.getAttribute("aria-describedby")!)!;
    expect(tip).not.toBeVisible();
    await userEvent.hover(p95);
    expect(tip).toBeVisible();
    expect(tip).toHaveTextContent(/95 of every 100 requests/);
  });

  it("treats every Track selected the same as none: the whole run", async () => {
    const { get } = renderAnalyze();
    await screen.findByText("Totals");

    await userEvent.click(trackHead("Reads"));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith("run-1", ["load-a"]));
    await userEvent.click(trackHead("Burst"));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith("run-1", undefined));
    expect(screen.getByText("Whole run — all 2 loads")).toBeInTheDocument();
  });

  it("toggles a Load from its per-load table row, and clears the selection", async () => {
    const { get } = renderAnalyze();
    await screen.findByText("Totals");

    await userEvent.click(screen.getAllByTitle("Narrow the analysis to this Load")[0]);
    await waitFor(() => expect(get).toHaveBeenLastCalledWith("run-1", ["load-a"]));

    await userEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith("run-1", undefined));
  });

  it("falls back to a Load list when the run has no archived timeline", async () => {
    const { get } = renderAnalyze(vi.fn(async (_runId: string, _loadIds?: string[]) => makeAnalysis({ timeline: null })));
    expect(await screen.findByText(/no usable timeline/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Burst · Spike" }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith("run-1", ["load-b"]));
  });

  it("opens on the run the Run screen last showed when no runId is given", async () => {
    useActiveRunStore.getState().setLastRunId("run-from-run-screen");
    const { get } = renderAnalyze(undefined, "/");
    await screen.findByText("Totals");
    expect(get).toHaveBeenCalledWith("run-from-run-screen", undefined);
    useActiveRunStore.setState({ lastRunId: null });
  });

  it("falls back to the newest archived run that recorded requests", async () => {
    const get = vi.fn(async () => makeAnalysis({ runId: "archived-2" }));
    const client = makeClient({
      analysis: { get },
      runs: {
        ...makeClient().runs,
        archiveList: async () => [
          { id: "x", runId: "compiled-only", scenarioName: "A", targetBaseUrl: "", engineId: "k6", calledAt: "2026-11-05T12:00:00Z" },
          { id: "y", runId: "archived-2", scenarioName: "B", targetBaseUrl: "", engineId: "k6", calledAt: "2026-11-05T11:00:00Z", status: "completed", requests: 10 },
        ],
      },
    });
    renderWithApi(<AnalyzePage />, client, "/");
    await screen.findByText("Totals");
    expect(get).toHaveBeenCalledWith("archived-2", undefined);
  });

  it("reports an empty selection instead of charting zeros", async () => {
    renderAnalyze(vi.fn(async () => makeAnalysis({ totals: totals({ requests: 0, failed: 0 }) })));
    expect(await screen.findByText("No requests were recorded for this run.")).toBeInTheDocument();
  });

  it("reports dropped requests as a metric, per Load and over time, without a verdict", async () => {
    const analysis = makeAnalysis({
      totals: totals({ dropped: 21 }),
      series: [
        { t: 0, requestsPerSecond: 20, failedPerSecond: 0, droppedPerSecond: 21, p50: 10, p95: 40, p99: 70 },
        { t: 1, requestsPerSecond: 22, failedPerSecond: 1, droppedPerSecond: 0, p50: 11, p95: 44, p99: 90 },
      ],
      byLoad: [
        { loadId: "load-a", ...totals({ requests: 1000, requestsPerSecond: 16.7, dropped: 21 }) },
        { loadId: "load-b", ...totals({ requests: 200, requestsPerSecond: 50 }) },
      ],
      drops: [{ loadId: "load-a", operation: "read", target: "shell", count: 21, firstOffsetMs: 0, lastOffsetMs: 0, seconds: 1 }],
    });
    renderAnalyze(vi.fn(async () => analysis));

    await screen.findByText("Totals");
    // The tile comes first; the section further down carries the same title.
    const dropped = Array.from(screen.getByTestId("count-dropped").children).map((cell) => cell.textContent);
    expect(dropped.slice(-2)).toEqual(["21", "1.7% of scheduled"]);

    // Says what happened; draws no conclusion about the server's capacity.
    expect(screen.getByText(/21 requests were dropped: scheduled, but never sent/)).toBeInTheDocument();
    expect(screen.queryByText(/understate/)).not.toBeInTheDocument();
    expect(screen.queryByText(/iteration/i)).not.toBeInTheDocument();

    // The second with drops is shaded on both time charts.
    expect(screen.getAllByTestId("chart-band")).toHaveLength(2);

    const dropSection = screen.getByText("scheduled but never sent — per Load and operation, in order of first occurrence").closest("div")!.parentElement!;
    const row = within(dropSection).getByText("Reads · Constant 10 req/s").closest("tr")!;
    expect(within(row).getByText("read")).toBeInTheDocument();
    expect(within(row).getByText("21")).toBeInTheDocument();
  });

  it("shows no drop banner or band when nothing was dropped", async () => {
    renderAnalyze();
    await screen.findByText("Totals");
    expect(screen.queryByText(/dropped: scheduled/)).not.toBeInTheDocument();
    expect(screen.queryAllByTestId("chart-band")).toHaveLength(0);
    expect(screen.getByText("No requests were dropped.")).toBeInTheDocument();
  });

  it("shows the backend's error when the run cannot be analysed", async () => {
    renderAnalyze(vi.fn(async () => Promise.reject(new Error('No run with id "run-1".'))));
    expect(await screen.findByText("Could not analyse this run")).toBeInTheDocument();
    expect(screen.getByText('No run with id "run-1".')).toBeInTheDocument();
  });
});
