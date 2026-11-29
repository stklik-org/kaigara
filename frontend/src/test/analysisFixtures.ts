import { LoadTimeline, Track, type AnalysisTotals, type RunAnalysis } from "@kaigara/shared-types";
import { makeLoad } from "./fixtures";

export function totals(overrides: Partial<AnalysisTotals> = {}): AnalysisTotals {
  return {
    requests: 1200,
    failed: 12,
    dropped: 0,
    errorRate: 0.01,
    activeSeconds: 60,
    requestsPerSecond: 20,
    latency: { min: 1, mean: 12, p25: 6, p50: 10, p75: 18, p90: 30, p95: 42, p99: 80, max: 150 },
    ...overrides,
  };
}

/** The authored document behind `makeAnalysis()`: the same two Tracks and Loads its `loads` name. */
export function makeAnalysisTimeline(): LoadTimeline {
  return new LoadTimeline({
    totalDurationSeconds: 60,
    tracks: [
      new Track({ id: "t-reads", label: "Reads", color: "#2563eb", loads: [makeLoad("load-a", { durationSeconds: 60 })] }),
      new Track({ id: "t-burst", label: "Burst", color: "#db2777", loads: [makeLoad("load-b", { startSeconds: 30, durationSeconds: 5 })] }),
    ],
  });
}

/** A two-Track, two-Load run analysis, shaped like the backend's `analyzeRun()` output. */
export function makeAnalysis(overrides: Partial<RunAnalysis> = {}): RunAnalysis {
  return {
    runId: "run-1",
    scenarioName: "Demo scenario",
    targetBaseUrl: "http://aas.test/api/v3",
    engineId: "k6",
    status: "completed",
    createdAt: "2026-11-05T10:00:00.000Z",
    endedAt: "2026-11-05T10:01:00.000Z",
    plannedSeconds: 60,
    timeline: makeAnalysisTimeline().toJSON(),
    live: false,
    truncated: false,
    loads: [
      { loadId: "load-a", trackId: "t-reads", trackLabel: "Reads", trackColor: "#2563eb", label: "Reads · Constant 10 req/s", shapeKind: "constant", startSeconds: 0, durationSeconds: 60 },
      { loadId: "load-b", trackId: "t-burst", trackLabel: "Burst", trackColor: "#db2777", label: "Burst · Spike", shapeKind: "spike", startSeconds: 30, durationSeconds: 0 },
    ],
    filter: null,
    totals: totals(),
    peakRequestsPerSecond: 55,
    bucketSeconds: 1,
    series: [
      { t: 0, requestsPerSecond: 20, failedPerSecond: 0, droppedPerSecond: 0, p50: 10, p95: 40, p99: 70 },
      { t: 1, requestsPerSecond: 22, failedPerSecond: 1, droppedPerSecond: 0, p50: 11, p95: 44, p99: 90 },
    ],
    histogram: [{ lowerMs: 10, upperMs: 20, count: 1200 }],
    byLoad: [
      { loadId: "load-a", ...totals({ requests: 1000, requestsPerSecond: 16.7 }) },
      { loadId: "load-b", ...totals({ requests: 200, requestsPerSecond: 50 }) },
    ],
    byOperation: [{ key: "read:submodel", operation: "read", target: "submodel", ...totals() }],
    byStatus: { "200": 1188, "500": 12 },
    errors: [{ message: "read submodel → HTTP 500", count: 12, firstOffsetMs: 31_000, lastOffsetMs: 40_000 }],
    drops: [],
    ...overrides,
  };
}
