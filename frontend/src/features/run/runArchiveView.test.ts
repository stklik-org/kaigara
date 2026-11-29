import { describe, expect, it } from "vitest";
import type { RunArchiveDetail, RunRequestSample } from "@kaigara/shared-types";
import { makeAnalysis } from "@/test/analysisFixtures";
import { runViewFromArchive, withRunAnalysis } from "./runArchiveView";

function sample(durationMs: number, status = 200, failed = false): RunRequestSample {
  return { offsetMs: 0, loadKey: "l", operation: "read", target: "shell", durationMs, status, failed };
}

function detail(overrides: Partial<RunArchiveDetail> = {}, manifest: Partial<RunArchiveDetail["manifest"]> = {}): RunArchiveDetail {
  return {
    manifest: {
      runId: "run-1",
      scenarioName: "Demo",
      targetBaseUrl: "http://aas.test",
      engineId: "k6",
      calledAt: "2026-01-01T00:00:00.000Z",
      ...manifest,
    },
    timeline: null,
    plan: { totalDurationSeconds: 60, loadCount: 1, expectedRequests: 10, loads: [] },
    requestLog: { samples: [], truncated: false },
    ...overrides,
  };
}

describe("runViewFromArchive", () => {
  it("projects the manifest onto the RunView header fields", () => {
    const view = runViewFromArchive(detail());
    expect(view).toMatchObject({
      id: "run-1",
      scenarioName: "Demo",
      targetBaseUrl: "http://aas.test",
      engineId: "k6",
      createdAt: "2026-01-01T00:00:00.000Z",
      connectionId: "",
    });
  });

  it("falls back to 'compiled' when the run never recorded a status", () => {
    expect(runViewFromArchive(detail()).status).toBe("compiled");
    expect(runViewFromArchive(detail({}, { status: "completed" })).status).toBe("completed");
  });

  it("measures elapsed time from call to end, or uses the planned total when it never ended", () => {
    const ended = runViewFromArchive(detail({}, { endedAt: "2026-01-01T00:00:42.400Z" }));
    expect(ended.state.elapsedSeconds).toBe(42);
    expect(ended.state.totalSeconds).toBe(60);
    expect(runViewFromArchive(detail()).state.elapsedSeconds).toBe(60);
  });

  it("never reports negative elapsed time for a clock-skewed archive", () => {
    expect(runViewFromArchive(detail({}, { endedAt: "2025-12-31T00:00:00.000Z" })).state.elapsedSeconds).toBe(0);
  });

  it("marks the method phase failed for a failed run and skips the phases that do not run", () => {
    const failed = runViewFromArchive(detail({}, { status: "failed" })).state.phases;
    expect(failed.method.status).toBe("failed");
    expect(failed.preparation.status).toBe("skipped");
    expect(failed.cleanup.status).toBe("skipped");
    expect(runViewFromArchive(detail({}, { status: "completed" })).state.phases.method.status).toBe("done");
  });

  it("derives percentiles, mean, max and the status histogram from the full sample log", () => {
    const samples = Array.from({ length: 100 }, (_, i) => sample(i + 1, i < 90 ? 200 : 500, i >= 90));
    const { metrics } = runViewFromArchive(detail({ requestLog: { samples, truncated: false } }));

    expect(metrics.requests).toBe(100);
    expect(metrics.failed).toBe(10);
    expect(metrics.percentiles).toEqual({ p50: 50, p95: 95, p99: 99, max: 100 });
    expect(metrics.meanDurationMs).toBe(50.5);
    expect(metrics.byStatus).toEqual({ "200": 90, "500": 10 });
  });

  it("prefers the manifest's own totals over re-counting samples", () => {
    const { metrics } = runViewFromArchive(
      detail({ requestLog: { samples: [sample(5)], truncated: true } }, { requests: 1000, failed: 3 }),
    );
    expect(metrics.requests).toBe(1000);
    expect(metrics.failed).toBe(3);
  });

  it("copes with a missing log, plan and manifest counts without NaN", () => {
    const view = runViewFromArchive(detail({ requestLog: null, plan: null }));
    expect(view.metrics).toMatchObject({
      requests: 0,
      failed: 0,
      meanDurationMs: 0,
      percentiles: { p50: 0, p95: 0, p99: 0, max: 0 },
      byStatus: {},
    });
    expect(view.plan.loads).toEqual([]);
    expect(view.state.totalSeconds).toBe(0);
  });

  it("keeps only the last 300 samples as the fallback tail", () => {
    const samples = Array.from({ length: 450 }, (_, i) => sample(i));
    const { metrics } = runViewFromArchive(detail({ requestLog: { samples, truncated: false } }));
    expect(metrics.recentSamples).toHaveLength(300);
    expect(metrics.recentSamples[0].durationMs).toBe(150);
  });

  it("does not mutate the archived samples when sorting for percentiles", () => {
    const samples = [sample(30), sample(10), sample(20)];
    runViewFromArchive(detail({ requestLog: { samples, truncated: false } }));
    expect(samples.map((s) => s.durationMs)).toEqual([30, 10, 20]);
  });
});

describe("withRunAnalysis", () => {
  it("fills a reopened run's req/s series, error log and exact stats from its analysis", () => {
    const view = withRunAnalysis(runViewFromArchive(detail({ requestLog: null }, { status: "completed" })), makeAnalysis());

    expect(view.state.requestsPerSecondSeries).toEqual([20, 22]);
    expect(view.state.errorLog).toEqual([{ timestamp: "00:31", message: "read submodel → HTTP 500 ×12" }]);
    expect(view.metrics).toMatchObject({
      requests: 1200,
      failed: 12,
      meanDurationMs: 12,
      percentiles: { p50: 10, p95: 42, p99: 80, max: 150 },
      byStatus: { "200": 1188, "500": 12 },
    });
    expect(view.metrics.byOperation["read:submodel"]).toEqual({ requests: 1200, failed: 12, durationMsSum: 14400 });
  });

  it("keeps a live run's own error log, which also carries the engine's exit error", () => {
    const base = runViewFromArchive(detail());
    const live = { ...base, state: { ...base.state, errorLog: [{ timestamp: "00:05", message: "Engine exited with code 1." }] } };
    expect(withRunAnalysis(live, makeAnalysis()).state.errorLog).toEqual(live.state.errorLog);
  });
});
