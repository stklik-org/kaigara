import assert from "node:assert/strict";
import test from "node:test";

import type { LoadTimelineData, RunPlanSummary } from "@kaigara/shared-types";

import type { DroppedRequests, RequestSample } from "../src/engines/adapter.ts";
import { selectRequestLog } from "../src/runs/requestLog.ts";
import { analyzeRun, errorLogEntries, errorSignature, MAX_POINTS } from "../src/runs/runAnalysis.ts";

/** Two Loads; `load-a` compiled into two scripts (two loadKeys, one per request type), `load-b` into one. */
const PLAN: RunPlanSummary = {
  totalDurationSeconds: 20,
  loadCount: 3,
  expectedRequests: 0,
  loads: [
    { key: "a_read", loadId: "load-a", trackId: "t1", label: "Reads · Constant 10 req/s", startSeconds: 0, requestCount: 2 },
    { key: "a_create", loadId: "load-a", trackId: "t1", label: "Reads · Constant 10 req/s", startSeconds: 0, requestCount: 2 },
    { key: "b_spike", loadId: "load-b", trackId: "t2", label: "Burst · Spike", startSeconds: 10, requestCount: 1 },
  ],
};

const TIMELINE = {
  totalDurationSeconds: 20,
  tracks: [
    { id: "t1", label: "Reads", color: "#2563eb", loads: [{ id: "load-a", startSeconds: 0, durationSeconds: 10, shape: { kind: "constant", ratePerSec: 10 }, requests: {} }] },
    { id: "t2", label: "Burst", loads: [{ id: "load-b", startSeconds: 10, durationSeconds: 0, shape: { kind: "spike", peakRatePerSec: 50 }, requests: {} }] },
  ],
} as unknown as LoadTimelineData;

const META = {
  runId: "run-1",
  scenarioName: "demo",
  targetBaseUrl: "http://localhost:8081/api/v3",
  engineId: "k6" as const,
  status: "completed",
  createdAt: "2026-11-05T10:00:00.000Z",
  live: false,
  truncated: false,
};

function sample(offsetMs: number, loadKey: string, durationMs: number, status = 200): RequestSample {
  return { offsetMs, loadKey, operation: loadKey.endsWith("create") ? "create" : "read", target: "submodel", durationMs, status, failed: status >= 400 || status === 0 };
}

/** load-a: 10 requests over 0..~9 s, 10 ms each. load-b: 5 requests within 10.0–10.4 s, one 404. */
const SAMPLES: RequestSample[] = [
  ...Array.from({ length: 10 }, (_, i) => sample(i * 1000 + 10, i % 2 === 0 ? "a_read" : "a_create", 10)),
  ...Array.from({ length: 5 }, (_, i) => sample(10_100 + i * 100, "b_spike", 100, i === 4 ? 404 : 200)),
];

test("whole-run totals: req/s is requests over the active window, not the planned duration", () => {
  const analysis = analyzeRun({ meta: META, samples: SAMPLES, drops: [], plan: PLAN, timeline: TIMELINE });

  assert.equal(analysis.filter, null);
  // The authored document rides along, so the Analyze screen can draw its filter canvas.
  assert.equal(analysis.timeline, TIMELINE);
  assert.equal(analysis.totals.requests, 15);
  assert.equal(analysis.totals.failed, 1);
  // First sent at 10 - 10 = 0 ms, last received at 10 500 ms.
  assert.equal(analysis.totals.activeSeconds, 10.5);
  assert.equal(analysis.totals.requestsPerSecond, Math.round((15 / 10.5) * 100) / 100);
  // Second 10 holds all five spike requests.
  assert.equal(analysis.peakRequestsPerSecond, 5);
  assert.deepEqual(analysis.byStatus, { "200": 14, "404": 1 });
});

test("one entry per authored Load, enriched from the timeline", () => {
  const { loads } = analyzeRun({ meta: META, samples: SAMPLES, drops: [], plan: PLAN, timeline: TIMELINE });

  assert.deepEqual(
    loads.map((load) => [load.loadId, load.trackLabel, load.shapeKind, load.trackColor]),
    [
      ["load-a", "Reads", "constant", "#2563eb"],
      ["load-b", "Burst", "spike", undefined],
    ],
  );
});

test("without a timeline, Loads still come from the plan", () => {
  const { loads } = analyzeRun({ meta: META, samples: SAMPLES, drops: [], plan: PLAN, timeline: null });
  assert.deepEqual(
    loads.map((load) => [load.loadId, load.trackLabel, load.shapeKind]),
    [
      ["load-a", "Reads", "unknown"],
      ["load-b", "Burst", "unknown"],
    ],
  );
});

test("a loadId filter narrows every number but still lists every Load", () => {
  const analysis = analyzeRun({ meta: META, samples: SAMPLES, drops: [], plan: PLAN, timeline: TIMELINE, loadIds: ["load-b"] });

  assert.deepEqual(analysis.filter, ["load-b"]);
  assert.equal(analysis.loads.length, 2);
  assert.equal(analysis.totals.requests, 5);
  assert.equal(analysis.totals.failed, 1);
  assert.equal(analysis.totals.errorRate, 0.2);
  // 10 000 ms (first sent) .. 10 500 ms (last received).
  assert.equal(analysis.totals.activeSeconds, 0.5);
  assert.equal(analysis.totals.requestsPerSecond, 10);
  assert.equal(analysis.totals.latency.p50, 100);
  assert.deepEqual(analysis.byLoad.map((row) => row.loadId), ["load-b"]);
  assert.deepEqual(analysis.errors, [{ message: "read submodel → HTTP 404", count: 1, firstOffsetMs: 10_500, lastOffsetMs: 10_500 }]);
});

test("a Load's loadKeys are merged into one row; operations stay separate", () => {
  const analysis = analyzeRun({ meta: META, samples: SAMPLES, drops: [], plan: PLAN, timeline: TIMELINE, loadIds: ["load-a"] });

  assert.equal(analysis.byLoad.length, 1);
  assert.equal(analysis.byLoad[0].requests, 10);
  assert.deepEqual(
    analysis.byOperation.map((row) => [row.key, row.requests]),
    [
      ["read:submodel", 5],
      ["create:submodel", 5],
    ],
  );
});

test("percentiles are nearest-rank over every request", () => {
  const samples = Array.from({ length: 100 }, (_, i) => sample(i * 10 + i + 1, "a_read", i + 1));
  const { latency } = analyzeRun({ meta: META, samples, drops: [], plan: PLAN, timeline: TIMELINE }).totals;
  assert.deepEqual(latency, { min: 1, mean: 50.5, p25: 25, p50: 50, p75: 75, p90: 90, p95: 95, p99: 99, max: 100 });
});

test("the histogram drops empty leading and trailing bins", () => {
  const { histogram } = analyzeRun({ meta: META, samples: SAMPLES, drops: [], plan: PLAN, timeline: TIMELINE });
  assert.equal(histogram[0].lowerMs, 10);
  assert.equal(histogram[0].count, 10);
  assert.deepEqual(histogram.at(-1), { lowerMs: 100, upperMs: 150, count: 5 });
  assert.ok(histogram.slice(1, -1).every((bin) => bin.count === 0));
});

test("the time series is per second, and widens its buckets instead of growing past MAX_POINTS", () => {
  const short = analyzeRun({ meta: META, samples: SAMPLES, drops: [], plan: PLAN, timeline: TIMELINE });
  assert.equal(short.bucketSeconds, 1);
  assert.equal(short.series.length, 11);
  assert.equal(short.series[10].requestsPerSecond, 5);
  assert.equal(short.series[10].failedPerSecond, 1);

  const longRun = Array.from({ length: 2 * MAX_POINTS }, (_, second) => sample(second * 1000 + 500, "a_read", 5));
  const long = analyzeRun({ meta: META, samples: longRun, drops: [], plan: PLAN, timeline: TIMELINE });
  assert.equal(long.bucketSeconds, 2);
  assert.ok(long.series.length <= MAX_POINTS);
  // One request a second, still reported per second even though each bucket is 2 s wide.
  assert.equal(long.series[0].requestsPerSecond, 1);
  assert.equal(long.peakRequestsPerSecond, 1);
});

test("a filtered slice's series spans its own seconds, with run-relative times", () => {
  const { series } = analyzeRun({ meta: META, samples: SAMPLES, drops: [], plan: PLAN, timeline: TIMELINE, loadIds: ["load-b"] });
  assert.deepEqual(
    series.map((point) => [point.t, point.requestsPerSecond]),
    [[10, 5]],
  );
});

test("an empty run analyses to zeros rather than NaN", () => {
  const analysis = analyzeRun({ meta: META, samples: [], drops: [], plan: PLAN, timeline: TIMELINE });
  assert.equal(analysis.totals.requests, 0);
  assert.equal(analysis.totals.requestsPerSecond, 0);
  assert.equal(analysis.totals.errorRate, 0);
  assert.deepEqual(analysis.series, []);
  assert.deepEqual(analysis.histogram, []);
});

test("the error log wording matches the live Run screen's", () => {
  assert.equal(errorSignature({ operation: "read", target: "shell", status: 0 }), "read shell → HTTP no response");
  assert.deepEqual(errorLogEntries([{ message: "read shell → HTTP 500", count: 3, firstOffsetMs: 65_000, lastOffsetMs: 70_000 }], 12), [
    { timestamp: "01:05", message: "read shell → HTTP 500 ×3" },
  ]);
});

test("request log selection: a Load's every key, or the run's tail, or nothing", () => {
  assert.equal(selectRequestLog(SAMPLES, PLAN.loads, "load-a", undefined).samples.length, 10);
  assert.deepEqual(selectRequestLog(SAMPLES, PLAN.loads, undefined, undefined), { samples: [], total: 15 });
  const tail = selectRequestLog(SAMPLES, PLAN.loads, undefined, 3);
  assert.equal(tail.total, 15);
  assert.deepEqual(tail.samples, SAMPLES.slice(-3));
});

test("dropped requests are reported per Load, per operation, over time and as a window", () => {
  const drops: DroppedRequests[] = [
    { offsetMs: 0, loadKey: "a_read", operation: "read", target: "submodel", count: 6 },
    { offsetMs: 1_000, loadKey: "a_read", operation: "read", target: "submodel", count: 2 },
    // A second past the last completed response (10.5 s) still gets a bucket of its own.
    { offsetMs: 12_000, loadKey: "b_spike", operation: "read", target: "submodel", count: 3 },
  ];
  const analysis = analyzeRun({ meta: META, samples: SAMPLES, drops, plan: PLAN, timeline: TIMELINE });

  assert.equal(analysis.totals.dropped, 11);
  // Dropped requests never completed, so they are not requests and do not move any rate.
  assert.equal(analysis.totals.requests, 15);
  assert.deepEqual(
    analysis.byLoad.map((row) => [row.loadId, row.dropped]),
    [
      ["load-a", 8],
      ["load-b", 3],
    ],
  );
  assert.equal(analysis.byOperation.find((row) => row.key === "read:submodel")?.dropped, 11);
  assert.equal(analysis.byOperation.find((row) => row.key === "create:submodel")?.dropped, 0);

  const droppedAt = (t: number) => analysis.series.find((point) => point.t === t)?.droppedPerSecond;
  assert.equal(droppedAt(0), 6);
  assert.equal(droppedAt(1), 2);
  assert.equal(droppedAt(12), 3);
  assert.equal(droppedAt(5), 0);

  assert.deepEqual(analysis.drops, [
    { loadId: "load-a", operation: "read", target: "submodel", count: 8, firstOffsetMs: 0, lastOffsetMs: 1_000, seconds: 2 },
    { loadId: "load-b", operation: "read", target: "submodel", count: 3, firstOffsetMs: 12_000, lastOffsetMs: 12_000, seconds: 1 },
  ]);

  // The Load filter narrows drops exactly like requests.
  const onlyB = analyzeRun({ meta: META, samples: SAMPLES, drops, plan: PLAN, timeline: TIMELINE, loadIds: ["load-b"] });
  assert.equal(onlyB.totals.dropped, 3);
  assert.deepEqual(onlyB.drops.map((entry) => entry.loadId), ["load-b"]);
});

test("a Load that dropped every request it was due still gets its row", () => {
  const drops: DroppedRequests[] = [{ offsetMs: 3_000, loadKey: "b_spike", operation: "read", target: "submodel", count: 4 }];
  const analysis = analyzeRun({ meta: META, samples: [], drops, plan: PLAN, timeline: TIMELINE });

  assert.equal(analysis.totals.requests, 0);
  assert.equal(analysis.totals.dropped, 4);
  assert.deepEqual(analysis.byLoad.map((row) => [row.loadId, row.requests, row.dropped]), [["load-b", 0, 4]]);
  assert.deepEqual(analysis.series.map((point) => [point.t, point.droppedPerSecond]), [[3, 4]]);
});
