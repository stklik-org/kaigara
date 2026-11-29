import type { ErrorLogEntry, RunAnalysis, RunArchiveDetail, RunLifecycleStatus, RunView } from "@kaigara/shared-types";

/**
 * Projects an archived run (`GET /api/runs/archive/:id`) onto the same `RunView` shape a live run
 * uses, so "open previous execution" can reuse every Run screen component as-is — the header
 * badge, `RunLoadShapePanel`/`RunCompositionPanel` (via the restored `scenarioStore` timeline),
 * `RequestResponseView`, the bottom stats grid — rather than a second, parallel rendering path.
 *
 * Derived rather than copied where the archive does not carry a field outright: percentiles and
 * `byStatus` come from re-deriving them over `requestLog.samples`, the same way
 * `MetricsAggregator.snapshot()` derives them from the samples it has seen — this is the *complete*
 * log, not a bounded tail, so the numbers are exact, not an approximation of the live view's.
 */
export function runViewFromArchive(detail: RunArchiveDetail): RunView {
  const { manifest, plan, requestLog } = detail;
  const status: RunLifecycleStatus = (manifest.status as RunLifecycleStatus | undefined) ?? "compiled";
  const totalSeconds = plan?.totalDurationSeconds ?? 0;
  const elapsedSeconds =
    manifest.endedAt != null
      ? Math.max(0, Math.round((Date.parse(manifest.endedAt) - Date.parse(manifest.calledAt)) / 1000))
      : totalSeconds;

  const samples = requestLog?.samples ?? [];
  const durations = samples.map((sample) => sample.durationMs).sort((a, b) => a - b);
  const percentileAt = (q: number): number => {
    if (durations.length === 0) return 0;
    const index = Math.min(durations.length - 1, Math.max(0, Math.ceil(q * durations.length) - 1));
    return Math.round(durations[index] * 100) / 100;
  };
  const byStatus: Record<string, number> = {};
  for (const sample of samples) byStatus[String(sample.status)] = (byStatus[String(sample.status)] ?? 0) + 1;

  return {
    id: manifest.runId,
    status,
    scenarioName: manifest.scenarioName,
    // Not recorded in the archive today (see RunArchiveManifest) — nothing in the Run screen reads
    // this for an archived view except the target-label fallback, which `RunPage` special-cases
    // for a non-live run so an empty connectionId here never resolves to the wrong connection.
    connectionId: "",
    engineId: manifest.engineId,
    targetBaseUrl: manifest.targetBaseUrl,
    createdAt: manifest.calledAt,
    endedAt: manifest.endedAt,
    state: {
      id: manifest.runId,
      scenarioId: "",
      connectionId: "",
      engineId: manifest.engineId,
      elapsedSeconds,
      totalSeconds,
      phases: {
        preparation: { status: "skipped" },
        preconditions: { status: "skipped" },
        method: { status: status === "failed" ? "failed" : "done" },
        postconditions: { status: "skipped" },
        cleanup: { status: "skipped" },
      },
      activeLoadIds: [],
      requestsPerSecondSeries: [],
      errorLog: [],
    },
    plan: plan ?? { totalDurationSeconds: 0, loadCount: 0, expectedRequests: 0, loads: [] },
    metrics: {
      requests: manifest.requests ?? samples.length,
      failed: manifest.failed ?? samples.filter((sample) => sample.failed).length,
      meanDurationMs:
        durations.length === 0 ? 0 : Math.round((durations.reduce((sum, value) => sum + value, 0) / durations.length) * 100) / 100,
      percentiles: {
        p50: percentileAt(0.5),
        p95: percentileAt(0.95),
        p99: percentileAt(0.99),
        max: durations.length === 0 ? 0 : durations[durations.length - 1],
      },
      byLoad: {},
      byOperation: {},
      byStatus,
      activeLoadKeys: [],
      // Not the live tail's usual meaning (this run is not live) — RunPage feeds the same complete
      // samples through the `fullLog` prop `RequestResponseView` already prefers when present, so
      // this is only ever a fallback for a caller that reads `metrics.recentSamples` directly.
      recentSamples: samples.slice(-300),
    },
    warnings: [],
    artifacts: [],
    engineLog: [],
  };
}

/** "mm:ss", the error log's own timestamp format (the backend's `formatOffset`). */
function formatErrorOffset(offsetMs: number): string {
  const total = Math.max(0, Math.floor(offsetMs / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** As many error signatures as the live error log shows (`MAX_ERROR_ENTRIES` in `runService.ts`). */
const ERROR_LOG_ENTRIES = 12;

/**
 * Overlays a finished run's analysis (`GET /api/runs/:id/analysis`, unfiltered) onto its view, so
 * the Run screen's bottom row describes the **whole** run rather than what happened to be live:
 *
 *  - `requestsPerSecondSeries` becomes the whole run's series. A live run's is a 5-minute (300 s) window,
 *    and a reopened archived run had none at all.
 *  - `errorLog` is rebuilt from every failure signature when the view has none. A live run's own log
 *    is kept, because it also carries the engine's exit error, which no request sample records.
 *  - Totals, percentiles, `byStatus` and `byOperation` become exact over the complete log. The live
 *    view's percentiles come from a 5 000-sample reservoir.
 *
 * `byLoad` (keyed by compiled `loadKey`, which the analysis does not break down by) and everything
 * else is left as it was.
 */
export function withRunAnalysis(view: RunView, analysis: RunAnalysis): RunView {
  const { totals } = analysis;
  const errorLog: ErrorLogEntry[] =
    view.state.errorLog.length > 0
      ? view.state.errorLog
      : analysis.errors.slice(0, ERROR_LOG_ENTRIES).map((entry) => ({
          timestamp: formatErrorOffset(entry.firstOffsetMs),
          message: entry.count > 1 ? `${entry.message} ×${entry.count}` : entry.message,
        }));

  return {
    ...view,
    state: {
      ...view.state,
      requestsPerSecondSeries: analysis.series.map((point) => point.requestsPerSecond),
      requestsPerSecondSeriesStartSeconds: analysis.series[0]?.t ?? 0,
      requestsPerSecondSeriesStepSeconds: analysis.bucketSeconds,
      errorLog,
    },
    metrics: {
      ...view.metrics,
      requests: totals.requests,
      failed: totals.failed,
      meanDurationMs: totals.latency.mean,
      percentiles: { p50: totals.latency.p50, p95: totals.latency.p95, p99: totals.latency.p99, max: totals.latency.max },
      byStatus: analysis.byStatus,
      byOperation: Object.fromEntries(
        analysis.byOperation.map((row) => [
          row.key,
          { requests: row.requests, failed: row.failed, durationMsSum: Math.round(row.latency.mean * row.requests * 100) / 100 },
        ]),
      ),
    },
  };
}
