/**
 * Post-run analysis: everything the Analyze screen shows, derived from a run's complete
 * per-request record (`GET /api/runs/:id/analysis`).
 *
 * Pure and engine-neutral on purpose — it takes `RequestSample`s (the shape every adapter already
 * produces, `engines/adapter.ts`), the compiled plan's load summary and, when available, the
 * authored timeline, and knows nothing about k6. The same function therefore serves a run still in
 * `RunService`'s memory and one re-parsed from the archive on disk, so the two can never disagree
 * about what "p95" or "req/s" means.
 *
 * It runs once per request, never on a live tick: the cost is one pass plus one sort per slice
 * over the samples, paid only when someone opens the Analyze screen or changes its filter — not
 * while the run is competing with the load it generates (the minimal-footprint principle).
 */

import type {
  AnalysisDropEntry,
  AnalysisErrorEntry,
  AnalysisHistogramBin,
  AnalysisLoadRef,
  AnalysisTimePoint,
  AnalysisTotals,
  EngineId,
  ErrorLogEntry,
  LatencyStats,
  LoadTimelineData,
  RunAnalysis,
  RunPlanSummary,
} from "@kaigara/shared-types";

import type { DroppedRequests, RequestSample } from "../engines/adapter.ts";

/** Upper bound on `series` length. Runs up to this many seconds get 1-second buckets; longer ones
 *  get wider buckets so the payload and the chart stay a fixed size however long the run was. */
export const MAX_POINTS = 600;
/** Distinct failure signatures reported; the long tail beyond this is summed into the counts but
 *  not listed. */
const MAX_ERRORS = 50;
/** Histogram bin edges, ms — roughly logarithmic (about five bins per decade), because latency
 *  spans orders of magnitude and a linear axis would put every fast request in the first bin, while
 *  a coarser 1-2-5 scale put a whole typical run into one 20–50 ms bar. Leading and trailing empty
 *  bins are trimmed, so a uniformly fast run does not show twenty empty bars. */
const HISTOGRAM_EDGES_MS = [
  0, 1, 1.5, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000, 30000,
];

/** The one wording of a failure, shared by the live error log (`RunService`) and this analysis, so
 *  the Run screen and the Analyze screen name the same failure the same way. */
export function errorSignature(sample: Pick<RequestSample, "operation" | "target" | "status">): string {
  return `${sample.operation} ${sample.target} → HTTP ${sample.status || "no response"}`;
}

function formatOffset(offsetMs: number): string {
  const total = Math.max(0, Math.floor(offsetMs / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** The Run screen's compact error log ("mm:ss  message ×count"), from analysis errors — how a
 *  reopened archived run gets the same error panel a live one builds up incrementally. */
export function errorLogEntries(errors: AnalysisErrorEntry[], limit: number): ErrorLogEntry[] {
  return errors.slice(0, limit).map((entry) => ({
    timestamp: formatOffset(entry.firstOffsetMs),
    message: entry.count > 1 ? `${entry.message} ×${entry.count}` : entry.message,
  }));
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Nearest-rank percentile over an ascending array — the same definition `MetricsAggregator` uses
 *  for the live view, so a finished run's live p95 and its analysed p95 agree. */
function percentile(sorted: ArrayLike<number>, q: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return round2(sorted[index]);
}

function latencyStats(durations: number[]): LatencyStats {
  if (durations.length === 0) return { min: 0, mean: 0, p25: 0, p50: 0, p75: 0, p90: 0, p95: 0, p99: 0, max: 0 };
  const sorted = Float64Array.from(durations).sort();
  let sum = 0;
  for (const value of sorted) sum += value;
  return {
    min: round2(sorted[0]),
    mean: round2(sum / sorted.length),
    p25: percentile(sorted, 0.25),
    p50: percentile(sorted, 0.5),
    p75: percentile(sorted, 0.75),
    p90: percentile(sorted, 0.9),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: round2(sorted[sorted.length - 1]),
  };
}

/** Totals over a slice. Its active window runs from the first request *sent* (`offsetMs` is when
 *  the response arrived, so the send time is `offsetMs - durationMs`) to the last response
 *  received. The window is floored at 1 ms so a single request does not divide by zero. */
function totalsOf(samples: RequestSample[], drops: DroppedRequests[] = []): AnalysisTotals {
  let dropped = 0;
  for (const drop of drops) dropped += drop.count;
  if (samples.length === 0) {
    return { requests: 0, failed: 0, dropped, errorRate: 0, activeSeconds: 0, requestsPerSecond: 0, latency: latencyStats([]) };
  }
  let failed = 0;
  let firstSent = Infinity;
  let lastReceived = -Infinity;
  const durations = new Array<number>(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    if (sample.failed) failed += 1;
    firstSent = Math.min(firstSent, sample.offsetMs - sample.durationMs);
    lastReceived = Math.max(lastReceived, sample.offsetMs);
    durations[i] = sample.durationMs;
  }
  const activeSeconds = Math.max(lastReceived - firstSent, 1) / 1000;
  return {
    requests: samples.length,
    failed,
    dropped,
    errorRate: failed / samples.length,
    activeSeconds: round2(activeSeconds),
    requestsPerSecond: round2(samples.length / activeSeconds),
    latency: latencyStats(durations),
  };
}

function groupBy<T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/** One `AnalysisTotals` per key, over the union of keys that completed a request or dropped one —
 *  a Load that dropped every request it was due to send still gets its row. */
function breakdown<K>(
  samples: RequestSample[],
  drops: DroppedRequests[],
  keyOfSample: (sample: RequestSample) => K,
  keyOfDrop: (drop: DroppedRequests) => K,
): Map<K, { samples: RequestSample[]; drops: DroppedRequests[] }> {
  const groups = new Map<K, { samples: RequestSample[]; drops: DroppedRequests[] }>();
  for (const [key, group] of groupBy(samples, keyOfSample)) groups.set(key, { samples: group, drops: [] });
  for (const [key, group] of groupBy(drops, keyOfDrop)) {
    const existing = groups.get(key);
    if (existing) existing.drops = group;
    else groups.set(key, { samples: [], drops: group });
  }
  return groups;
}

/** Per-second buckets by response time, widened to keep at most `MAX_POINTS`, plus the highest
 *  rate any single 1-second bucket reached (computed at 1 s even when the series is coarser, so
 *  widening the buckets never hides a burst). The series spans the slice's own seconds, from its
 *  first response to its last — a Load filtered on its own that runs at 5:00 fills the chart rather
 *  than sitting at the right edge of five empty minutes — while `t` stays run-relative. */
function timeSeries(
  samples: RequestSample[],
  drops: DroppedRequests[],
): { bucketSeconds: number; series: AnalysisTimePoint[]; peak: number } {
  if (samples.length === 0 && drops.length === 0) return { bucketSeconds: 1, series: [], peak: 0 };

  const secondOf = (sample: RequestSample): number => Math.max(0, Math.floor(sample.offsetMs / 1000));
  const perSecond = new Map<number, number>();
  let firstSecond = Infinity;
  let lastSecond = 0;
  for (const sample of samples) {
    const second = secondOf(sample);
    perSecond.set(second, (perSecond.get(second) ?? 0) + 1);
    firstSecond = Math.min(firstSecond, second);
    lastSecond = Math.max(lastSecond, second);
  }
  let peak = 0;
  for (const count of perSecond.values()) peak = Math.max(peak, count);
  // Drops widen the span too: a second in which every due request was dropped completed nothing,
  // and must still appear on the chart rather than fall off its edge.
  const dropSecondOf = (drop: DroppedRequests): number => Math.max(0, Math.floor(drop.offsetMs / 1000));
  for (const drop of drops) {
    firstSecond = Math.min(firstSecond, dropSecondOf(drop));
    lastSecond = Math.max(lastSecond, dropSecondOf(drop));
  }

  const spanSeconds = lastSecond - firstSecond + 1;
  const bucketSeconds = Math.max(1, Math.ceil(spanSeconds / MAX_POINTS));
  const bucketCount = Math.floor((lastSecond - firstSecond) / bucketSeconds) + 1;
  const durations: number[][] = Array.from({ length: bucketCount }, () => []);
  const failed = new Array<number>(bucketCount).fill(0);
  for (const sample of samples) {
    const index = Math.floor((secondOf(sample) - firstSecond) / bucketSeconds);
    durations[index].push(sample.durationMs);
    if (sample.failed) failed[index] += 1;
  }
  const dropped = new Array<number>(bucketCount).fill(0);
  for (const drop of drops) dropped[Math.floor((dropSecondOf(drop) - firstSecond) / bucketSeconds)] += drop.count;

  const series = durations.map((bucket, index): AnalysisTimePoint => {
    const sorted = bucket.sort((a, b) => a - b);
    return {
      t: firstSecond + index * bucketSeconds,
      requestsPerSecond: round2(bucket.length / bucketSeconds),
      failedPerSecond: round2(failed[index] / bucketSeconds),
      droppedPerSecond: round2(dropped[index] / bucketSeconds),
      p50: percentile(sorted, 0.5),
      p95: percentile(sorted, 0.95),
      p99: percentile(sorted, 0.99),
    };
  });
  return { bucketSeconds, series, peak };
}

function histogram(samples: RequestSample[]): AnalysisHistogramBin[] {
  const bins: AnalysisHistogramBin[] = HISTOGRAM_EDGES_MS.map((lowerMs, i) => ({
    lowerMs,
    upperMs: HISTOGRAM_EDGES_MS[i + 1] ?? null,
    count: 0,
  }));
  for (const sample of samples) {
    let index = bins.length - 1;
    for (let i = 1; i < HISTOGRAM_EDGES_MS.length; i++) {
      if (sample.durationMs < HISTOGRAM_EDGES_MS[i]) {
        index = i - 1;
        break;
      }
    }
    bins[index].count += 1;
  }
  const first = bins.findIndex((bin) => bin.count > 0);
  if (first === -1) return [];
  const last = bins.length - 1 - [...bins].reverse().findIndex((bin) => bin.count > 0);
  return bins.slice(first, last + 1);
}

function errorsOf(samples: RequestSample[]): AnalysisErrorEntry[] {
  const byMessage = new Map<string, AnalysisErrorEntry>();
  for (const sample of samples) {
    if (!sample.failed) continue;
    const message = errorSignature(sample);
    const entry = byMessage.get(message);
    if (entry) {
      entry.count += 1;
      entry.firstOffsetMs = Math.min(entry.firstOffsetMs, sample.offsetMs);
      entry.lastOffsetMs = Math.max(entry.lastOffsetMs, sample.offsetMs);
    } else {
      byMessage.set(message, { message, count: 1, firstOffsetMs: sample.offsetMs, lastOffsetMs: sample.offsetMs });
    }
  }
  return [...byMessage.values()].sort((a, b) => b.count - a.count || a.firstOffsetMs - b.firstOffsetMs).slice(0, MAX_ERRORS);
}

function dropsOf(drops: DroppedRequests[], loadIdOf: (drop: DroppedRequests) => string): AnalysisDropEntry[] {
  const byKey = new Map<string, AnalysisDropEntry & { secondSet: Set<number> }>();
  for (const drop of drops) {
    const loadId = loadIdOf(drop);
    const key = `${loadId}\n${drop.operation}\n${drop.target}`;
    const second = Math.floor(drop.offsetMs / 1000);
    const entry = byKey.get(key);
    if (entry) {
      entry.count += drop.count;
      entry.firstOffsetMs = Math.min(entry.firstOffsetMs, drop.offsetMs);
      entry.lastOffsetMs = Math.max(entry.lastOffsetMs, drop.offsetMs);
      entry.secondSet.add(second);
    } else {
      byKey.set(key, {
        loadId,
        operation: drop.operation,
        target: drop.target,
        count: drop.count,
        firstOffsetMs: drop.offsetMs,
        lastOffsetMs: drop.offsetMs,
        seconds: 0,
        secondSet: new Set([second]),
      });
    }
  }
  return [...byKey.values()]
    .map(({ secondSet, ...entry }) => ({ ...entry, seconds: secondSet.size }))
    .sort((a, b) => a.firstOffsetMs - b.firstOffsetMs || b.count - a.count);
}

/**
 * The run's Loads, one entry per authored `loadId` (a Load compiles into several plan entries,
 * one per request type, which all share its id and label). Enriched from the authored
 * timeline when there is one; an archived run without `timeline.json` still gets every Load from
 * its plan, with `shapeKind: "unknown"`.
 */
export function analysisLoads(plan: RunPlanSummary, timeline: LoadTimelineData | null): AnalysisLoadRef[] {
  const authored = new Map<string, { track: LoadTimelineData["tracks"][number]; load: LoadTimelineData["tracks"][number]["loads"][number] }>();
  for (const track of timeline?.tracks ?? []) {
    for (const load of track.loads) authored.set(load.id, { track, load });
  }

  const refs = new Map<string, AnalysisLoadRef>();
  for (const entry of plan.loads) {
    if (refs.has(entry.loadId)) continue;
    const source = authored.get(entry.loadId);
    refs.set(entry.loadId, {
      loadId: entry.loadId,
      trackId: entry.trackId,
      trackLabel: source?.track.label ?? entry.label.split(" · ")[0] ?? entry.trackId,
      ...(source?.track.color ? { trackColor: source.track.color } : {}),
      label: entry.label,
      shapeKind: source?.load.shape.kind ?? "unknown",
      startSeconds: source?.load.startSeconds ?? entry.startSeconds,
      durationSeconds: source?.load.durationSeconds ?? 0,
    });
  }
  return [...refs.values()].sort((a, b) => a.startSeconds - b.startSeconds || a.label.localeCompare(b.label));
}

export interface AnalyzeRunInput {
  meta: {
    runId: string;
    scenarioName: string;
    targetBaseUrl: string;
    engineId: EngineId;
    status: string;
    createdAt: string;
    endedAt?: string;
    live: boolean;
    truncated: boolean;
  };
  samples: RequestSample[];
  /** The run's dropped requests, as the adapter attributed them. Empty when none (or unknown). */
  drops: DroppedRequests[];
  plan: RunPlanSummary;
  timeline: LoadTimelineData | null;
  /** Narrow to these Loads; `undefined` or empty means the whole run. */
  loadIds?: string[];
}

export function analyzeRun({ meta, samples, drops, plan, timeline, loadIds }: AnalyzeRunInput): RunAnalysis {
  const loads = analysisLoads(plan, timeline);
  const filter = loadIds && loadIds.length > 0 ? [...new Set(loadIds)] : null;

  const keyToLoadId = new Map(plan.loads.map((entry) => [entry.key, entry.loadId]));
  const loadIdOf = (item: { loadKey: string }): string => keyToLoadId.get(item.loadKey) ?? item.loadKey;
  const wanted = filter ? new Set(filter) : null;
  const selected = wanted ? samples.filter((sample) => wanted.has(loadIdOf(sample))) : samples;
  const selectedDrops = wanted ? drops.filter((drop) => wanted.has(loadIdOf(drop))) : drops;

  const { bucketSeconds, series, peak } = timeSeries(selected, selectedDrops);

  const loadOrder = new Map(loads.map((load, index) => [load.loadId, index]));
  const byLoad = [...breakdown(selected, selectedDrops, loadIdOf, loadIdOf)]
    .map(([loadId, group]) => ({ loadId, ...totalsOf(group.samples, group.drops) }))
    .sort((a, b) => (loadOrder.get(a.loadId) ?? Infinity) - (loadOrder.get(b.loadId) ?? Infinity));

  const operationKey = (item: { operation: string; target: string }): string => `${item.operation}:${item.target}`;
  const byOperation = [...breakdown(selected, selectedDrops, operationKey, operationKey)]
    .map(([key, group]) => {
      const first = group.samples[0] ?? group.drops[0];
      return { key, operation: first.operation, target: first.target, ...totalsOf(group.samples, group.drops) };
    })
    .sort((a, b) => b.requests - a.requests || b.dropped - a.dropped);

  const byStatus: Record<string, number> = {};
  for (const sample of selected) byStatus[String(sample.status)] = (byStatus[String(sample.status)] ?? 0) + 1;

  return {
    ...meta,
    plannedSeconds: plan.totalDurationSeconds,
    timeline,
    loads,
    filter,
    totals: totalsOf(selected, selectedDrops),
    peakRequestsPerSecond: peak,
    bucketSeconds,
    series,
    histogram: histogram(selected),
    byLoad,
    byOperation,
    byStatus,
    errors: errorsOf(selected),
    drops: dropsOf(selectedDrops, loadIdOf),
  };
}
