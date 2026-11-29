/**
 * The Analyze screen's wire contract: `GET /api/runs/:id/analysis[?loadId=…]`.
 *
 * Everything here is **derived from a run's complete per-request record**, never from the bounded
 * live tail, and computed server-side (`backend/src/runs/runAnalysis.ts`): a finished run can hold
 * hundreds of thousands of samples, and the browser only ever needs their aggregates. The same
 * shape serves a run still in `RunService`'s memory and one reopened from the engine's on-disk
 * archive, and it is engine-neutral — nothing here mentions k6.
 *
 * **Filtering** is by Load: pass any number of `loadId`s and every number below — totals,
 * time series, histogram, per-operation and per-status breakdowns, errors — is recomputed over just
 * those Loads' requests. Selecting a whole Track is resolved to its `loadId`s on the client, from
 * `loads`/`timeline`, which always describe the *whole* run so the filter can be built before
 * anything is narrowed.
 */

import type { EngineId } from "./engine.ts";
import type { LoadTimelineData } from "./loadTimeline.ts";

/** Nearest-rank latency percentiles over a set of requests, in milliseconds. `pN` is the latency
 *  that N % of the requests were at least as fast as. `p25`/`p75` (the quartiles) are what the
 *  Analyze screen draws as a box plot's box. */
export interface LatencyStats {
  min: number;
  mean: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
}

/** Request counts plus latency for one slice of a run (the whole filtered run, one Load, one
 *  operation). `requestsPerSecond` is `requests` over that slice's own **active window** — from
 *  the first request sent to the last response received — so a Load that ran for 30 s of a 10-minute
 *  run reports its own rate, not one diluted by the 9½ minutes it was idle. */
export interface AnalysisTotals {
  /** Requests that completed (with any status). Dropped requests are not among them. */
  requests: number;
  failed: number;
  /** Requests this slice was scheduled to send but the load generator never sent, because it had
   *  no free worker at that moment — see `AnalysisDropEntry`. Not part of `requests`, so not part
   *  of any rate or percentile either. */
  dropped: number;
  /** `failed / requests`, 0..1; 0 for an empty slice. */
  errorRate: number;
  /** Seconds between the first request sent and the last response received in this slice. */
  activeSeconds: number;
  requestsPerSecond: number;
  latency: LatencyStats;
}

/** One Load of the run, as the filter bar and per-load table need it. Built from the authored
 *  timeline when the run still has it (shape kind, colour, schedule), falling back to the compiled
 *  plan's labels otherwise. */
export interface AnalysisLoadRef {
  loadId: string;
  trackId: string;
  trackLabel: string;
  /** Track colour from the document (`trackPalette.ts`), when the timeline is available. */
  trackColor?: string;
  /** e.g. "Base load · Constant 100 req/s" — the same label the Run screen shows. */
  label: string;
  /** The Load's `LoadShape.kind`, or `"unknown"` when the archived run has no timeline. */
  shapeKind: string;
  startSeconds: number;
  durationSeconds: number;
}

export interface AnalysisLoadBreakdown extends AnalysisTotals {
  loadId: string;
}

export interface AnalysisOperationBreakdown extends AnalysisTotals {
  /** "operation:target", e.g. "create:submodel" — matches `RunMetrics.byOperation`'s keys. */
  key: string;
  operation: string;
  target: string;
}

/**
 * One bucket of the run's time series. Buckets are `bucketSeconds` wide (1 s for runs up to
 * `MAX_POINTS` seconds, wider beyond that so the series stays a fixed size); rates are per second
 * regardless of bucket width. Requests are bucketed by when their response arrived, the same
 * convention the live Run screen's sparkline uses.
 */
export interface AnalysisTimePoint {
  /** Bucket start, seconds since the run started. */
  t: number;
  requestsPerSecond: number;
  failedPerSecond: number;
  /** Requests that were due in this bucket but never sent, per second. */
  droppedPerSecond: number;
  /** Latency over the requests completing in this bucket; all 0 for an empty bucket. */
  p50: number;
  p95: number;
  p99: number;
}

/** One latency-histogram bin, `[lowerMs, upperMs)`; `upperMs` is `null` for the open-ended last. */
export interface AnalysisHistogramBin {
  lowerMs: number;
  upperMs: number | null;
  count: number;
}

/** One distinct failure signature, e.g. "read submodel → HTTP 404", with how often and when. */
export interface AnalysisErrorEntry {
  message: string;
  count: number;
  firstOffsetMs: number;
  lastOffsetMs: number;
}

/**
 * Where and when the load generator dropped requests: one entry per Load and request type, with
 * the window the drops fell in. Reported as observed, without a verdict — whether a burst of drops
 * in a ramp's first second matters is for the engineer reading it to decide.
 */
export interface AnalysisDropEntry {
  loadId: string;
  operation: string;
  target: string;
  count: number;
  /** Start of the first and of the last second with a drop, ms since the run started. */
  firstOffsetMs: number;
  lastOffsetMs: number;
  /** How many distinct seconds had at least one drop — tells a short burst from a sustained one. */
  seconds: number;
}

export interface RunAnalysis {
  runId: string;
  scenarioName: string;
  targetBaseUrl: string;
  engineId: EngineId;
  /** A `RunLifecycleStatus` — `"running"` means this is a snapshot of the run so far. */
  status: string;
  /** ISO-8601, when the run was created. */
  createdAt: string;
  endedAt?: string;
  /** The authored timeline's length, seconds. */
  plannedSeconds: number;
  /** True while the run has not reached a terminal status: numbers are "so far". */
  live: boolean;
  /** True if the run's log hit the engine's safety cap and its oldest requests were dropped. */
  truncated: boolean;

  /** The authored timeline the run was compiled from — what the Analyze screen draws its filter
   *  canvas from (the same read-only canvas the Run screen shows). `null` for an archived run from
   *  before timelines were archived; the screen falls back to a plain list of `loads` then. Parse
   *  it with `parseLoadTimeline`, like any document that crossed the wire. */
  timeline: LoadTimelineData | null;
  /** Every Load of the run, unfiltered — what the filter offers. */
  loads: AnalysisLoadRef[];
  /** The `loadId`s this analysis was narrowed to, or `null` for the whole run. */
  filter: string[] | null;

  /** Everything below is over the filtered requests only. */
  totals: AnalysisTotals;
  /** Highest per-second throughput observed in any single 1-second bucket. */
  peakRequestsPerSecond: number;
  bucketSeconds: number;
  series: AnalysisTimePoint[];
  histogram: AnalysisHistogramBin[];
  byLoad: AnalysisLoadBreakdown[];
  byOperation: AnalysisOperationBreakdown[];
  /** HTTP status → count; `"0"` is "no response" (timeout, connection refused). */
  byStatus: Record<string, number>;
  /** Most frequent first, capped server-side. */
  errors: AnalysisErrorEntry[];
  /** Dropped requests per Load and request type, in order of first occurrence. Empty when nothing
   *  was dropped. `totals.dropped` is their sum. */
  drops: AnalysisDropEntry[];
}
