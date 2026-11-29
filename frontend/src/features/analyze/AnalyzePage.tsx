import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { LoadTimeline, RunAnalysis, RunArchiveEntry, Track } from "@kaigara/shared-types";
import { parseLoadTimeline } from "@kaigara/shared-types";
import { HeaderActionsSlot, HeaderScenarioSlot } from "@/app/HeaderSlots";
import { ColumnChart, type ColumnTone } from "@/components/charts/ColumnChart";
import { TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel, SectionLabel } from "@/components/ui/Panel";
import { StageLayout } from "@/components/ui/StageLayout";
import { useApi } from "@/lib/api/ApiContext";
import { findLoad } from "../compose/timeline/findLoad";
import { ReadOnlyTimeline } from "../compose/timeline/ReadOnlyTimeline";
import { LoadInspector } from "../run/LoadInspector";
import { useActiveRunStore } from "../run/activeRunStore";
import { useArchivePicker } from "../run/useArchivePicker";
import { RunTotals } from "./RunTotals";
import { resolveLoadIds, toggled, toggledTrack, trackSelectionOf } from "./analysisFilter";
import { binLabel, formatCount, formatMs, formatPercent, formatRate } from "./analysisFormat";
import { DropTable, ErrorTable, LoadBreakdownTable, OperationBreakdownTable } from "./AnalysisTables";

const STATUS_TONE: Record<string, BadgeTone> = {
  completed: "pass",
  running: "pass",
  starting: "neutral",
  stopped: "warn",
  failed: "fail",
};


function statusCodeTone(code: number): ColumnTone {
  if (code >= 200 && code < 300) return "pass";
  if (code >= 400 || code === 0) return "fail";
  return "neutral";
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <Panel className="p-4">
      <div className="flex items-baseline gap-2">
        <SectionLabel>{title}</SectionLabel>
        {subtitle && <span className="text-[11px] text-ink-muted">{subtitle}</span>}
      </div>
      <div className="mt-3">{children}</div>
    </Panel>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-border bg-surface px-3 py-2 text-[12px] text-ink-muted">{children}</div>;
}

/** Parses the analysis' archived timeline for the filter canvas. `null` when the run has none (an
 *  old archive) or it no longer validates — the page then falls back to a plain Load list rather
 *  than drawing a canvas from a document the metamodel rejects. */
function parseArchivedTimeline(analysis: RunAnalysis): LoadTimeline | null {
  if (!analysis.timeline) return null;
  try {
    return parseLoadTimeline(analysis.timeline);
  } catch {
    return null;
  }
}

/** The fallback filter for a run with no usable timeline: one toggle per Load. */
function LoadToggleList({
  analysis,
  selected,
  onToggle,
}: {
  analysis: RunAnalysis;
  selected: ReadonlySet<string>;
  onToggle: (loadId: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5 p-3">
      {analysis.loads.map((load) => (
        <button
          key={load.loadId}
          type="button"
          aria-pressed={selected.has(load.loadId)}
          onClick={() => onToggle(load.loadId)}
          className={`inline-flex max-w-[18rem] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] ${
            selected.has(load.loadId) ? "border-accent bg-accent-bg text-ink" : "border-border-strong text-ink-muted hover:text-ink"
          }`}
        >
          {load.trackColor && <span className="h-2 w-2 flex-none rounded-full" style={{ background: load.trackColor }} />}
          <span className="truncate">{load.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The Analyze screen: every number of one run — throughput across the run, latency percentiles and
 * distribution, per-Load / per-operation / per-status / per-error breakdowns — computed by the
 * backend from the run's complete request record (`GET /api/runs/:id/analysis`).
 *
 * Laid out like Compose and Run (`StageLayout`): the selected Load's shape and composition on top,
 * the run's own timeline in the middle — the same canvas the other stages show, here acting as the
 * filter: click a Load or a track head to toggle it (`analysisFilter.ts`) — and the analysis of
 * that selection at the bottom.
 *
 * Which run: `?runId=` (the Run screen's "Analyze" button sets it, as does "Open previous
 * execution" here); failing that the run the Run screen last showed; failing that the newest
 * archived run that recorded any requests — so reaching this screen from the stage nav lands on
 * "the last run" without a detour.
 */
export function AnalyzePage() {
  const api = useApi();
  const [searchParams, setSearchParams] = useSearchParams();
  const paramRunId = searchParams.get("runId");
  const lastRunId = useActiveRunStore((s) => s.lastRunId);

  // `undefined` while still looking, `null` once the archive had nothing to offer.
  const [newestArchived, setNewestArchived] = useState<string | null | undefined>(undefined);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const needsFallback = !paramRunId && !lastRunId;

  useEffect(() => {
    if (!needsFallback) return;
    let cancelled = false;
    api.runs.archiveList().then(
      (entries) => {
        if (cancelled) return;
        const newest = entries.find((entry) => entry.status !== undefined && (entry.requests ?? 0) > 0);
        setNewestArchived(newest?.runId ?? null);
      },
      (cause: unknown) => {
        if (cancelled) return;
        setArchiveError((cause as Error).message);
        setNewestArchived(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, needsFallback]);

  const { openPicker, pickerDialog } = useArchivePicker((entry: RunArchiveEntry) => setSearchParams({ runId: entry.runId }));
  const runId = paramRunId ?? lastRunId ?? newestArchived ?? null;

  const openPreviousButton = (
    <Button onClick={openPicker} title="Pick any archived run to analyse, including from before the last backend restart">
      Open previous execution
    </Button>
  );

  if (!runId) {
    return (
      <>
        <HeaderActionsSlot>{openPreviousButton}</HeaderActionsSlot>
        <div className="mx-auto max-w-lg p-10 text-center">
          {newestArchived === undefined && needsFallback ? (
            <div className="text-sm text-ink-muted">Looking for the last run…</div>
          ) : (
            <>
              <div className="text-sm font-medium text-ink">No run to analyse yet</div>
              <p className="mt-2 text-sm text-ink-muted">
                {archiveError
                  ? `The run archive could not be read: ${archiveError}`
                  : "Run a benchmark first, or open a previous execution from the archive."}
              </p>
              <Link to="/run" className="mt-4 inline-block text-sm font-medium text-accent hover:underline">
                Go to Run →
              </Link>
            </>
          )}
        </div>
        {pickerDialog}
      </>
    );
  }

  return (
    <>
      <RunAnalysisView key={runId} runId={runId} headerActions={openPreviousButton} />
      {pickerDialog}
    </>
  );
}

/** One run's analysis. Keyed by `runId` in its parent, so switching runs starts from an empty
 *  selection rather than carrying Load ids over that mean nothing in the other run. */
function RunAnalysisView({ runId, headerActions }: { runId: string; headerActions: ReactNode }) {
  const api = useApi();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [focusLoadId, setFocusLoadId] = useState<string | null>(null);
  // The latest successful response, kept on screen while a new selection loads so the page does
  // not blank out on every click.
  const [analysis, setAnalysis] = useState<RunAnalysis | null>(null);
  // Parsed once per run — the document is the same in every filtered response.
  const [document, setDocument] = useState<LoadTimeline | null | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshCount, setRefreshCount] = useState(0);

  const loads = useMemo(() => analysis?.loads ?? [], [analysis]);
  const loadIds = resolveLoadIds(loads, selected);
  // A string key, so the effect re-runs when the *resolved selection* changes, not on every new
  // Set — and selecting every Load (which resolves to the whole run) does not re-fetch it.
  const loadIdsKey = loadIds === null ? "" : loadIds.join("\n");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const ids = loadIdsKey === "" ? undefined : loadIdsKey.split("\n");
    api.analysis.get(runId, ids).then(
      (result) => {
        if (cancelled) return;
        setAnalysis(result);
        setDocument((current) => (current === undefined ? parseArchivedTimeline(result) : current));
        setLoading(false);
      },
      (cause: unknown) => {
        if (cancelled) return;
        setError((cause as Error).message);
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, runId, loadIdsKey, refreshCount]);

  if (!analysis) {
    return (
      <>
        <HeaderActionsSlot>{headerActions}</HeaderActionsSlot>
        <div className="mx-auto max-w-lg p-10 text-center">
          {error ? (
            <>
              <div className="text-sm font-medium text-status-fail">Could not analyse this run</div>
              <p className="mt-2 font-mono text-xs text-ink-muted">{error}</p>
            </>
          ) : (
            <div className="text-sm text-ink-muted">Analysing run…</div>
          )}
        </div>
      </>
    );
  }

  const tracks = document?.tracks ?? [];
  const loadIdsOf = (track: Track) => track.loads.map((load) => load.id);
  const toggleLoad = (loadId: string) => {
    const next = toggled(selected, loadId);
    if (next.has(loadId)) setFocusLoadId(loadId);
    setSelected(next);
  };
  // The top pane inspects one Load: the one last added to the selection while it stays selected,
  // else the selection's only Load. Nothing selected (the whole run) leaves it on its hint.
  const focusId = focusLoadId && selected.has(focusLoadId) ? focusLoadId : selected.size === 1 ? [...selected][0] : null;
  const focusedLoad = document ? findLoad(document, focusId)?.load : undefined;
  const toolbar = (
    <div className="flex items-center gap-3 text-[12px] text-ink-muted">
      <span className="flex-none text-ink">
        {loadIds === null ? `Whole run — all ${loads.length} load${loads.length === 1 ? "" : "s"}` : `${loadIds.length} of ${loads.length} loads selected`}
      </span>
      <span className="truncate">Click a load or a track head to narrow the analysis to it</span>
      {selected.size > 0 && (
        <button type="button" className="flex-none text-accent hover:underline" onClick={() => setSelected(new Set())}>
          Clear selection
        </button>
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      <HeaderScenarioSlot>
        <span className="max-w-[13rem] truncate text-sm font-medium text-ink">{analysis.scenarioName}</span>
        <span className="max-w-[11rem] truncate text-[11px] text-ink-muted" title={analysis.targetBaseUrl}>
          {analysis.targetBaseUrl}
        </span>
        <Badge tone={STATUS_TONE[analysis.status] ?? "neutral"}>{analysis.status.toUpperCase()}</Badge>
      </HeaderScenarioSlot>
      <HeaderActionsSlot>
        {loading && <span className="text-xs text-ink-muted">Updating…</span>}
        {analysis.live && (
          <Button onClick={() => setRefreshCount((count) => count + 1)} title="Re-read the run's requests so far">
            Refresh
          </Button>
        )}
        {headerActions}
      </HeaderActionsSlot>


      <StageLayout
        top={
          <LoadInspector
            load={focusedLoad}
            asideLabel="Resize the totals panel"
            aside={<RunTotals analysis={analysis} error={error} />}
          />
        }
        middle={() =>
          document ? (
            <ReadOnlyTimeline
              tracks={tracks}
              totalDurationSeconds={document.totalDurationSeconds}
              selectedLoadIds={selected}
              dimUnselected
              onSelectLoad={toggleLoad}
              onSelectTrack={(trackId) => {
                const track = tracks.find((candidate) => candidate.id === trackId);
                if (track) setSelected(toggledTrack(selected, loadIdsOf(track)));
              }}
              trackSelection={(track) => trackSelectionOf(selected, loadIdsOf(track))}
              toolbar={toolbar}
            />
          ) : (
            <div className="flex h-full flex-col">
              <div className="flex h-9 flex-none items-center px-2">{toolbar}</div>
              <p className="px-3 text-[11px] text-ink-muted">This run's archive has no usable timeline, so its Loads are listed instead.</p>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <LoadToggleList analysis={analysis} selected={selected} onToggle={toggleLoad} />
              </div>
            </div>
          )
        }
        bottomLabel="Resize analysis panel"
        bottom={() => (
          <div className="h-full overflow-y-auto">
            <AnalysisData analysis={analysis} selected={selected} onToggleLoad={toggleLoad} />
          </div>
        )}
      />
    </div>
  );
}

/** The data panel: tiles, charts and tables over whatever the selection resolved to. */
function AnalysisData({
  analysis,
  selected,
  onToggleLoad,
}: {
  analysis: RunAnalysis;
  selected: ReadonlySet<string>;
  onToggleLoad: (loadId: string) => void;
}) {
  const { totals } = analysis;
  const times = analysis.series.map((point) => point.t);
  const statusCodes = Object.entries(analysis.byStatus)
    .map(([code, count]) => ({ code: Number(code), count }))
    .sort((a, b) => a.code - b.code);
  const bucketNote = analysis.bucketSeconds === 1 ? "per second" : `averaged over ${analysis.bucketSeconds}-second buckets`;
  const latencyBucketNote = analysis.bucketSeconds === 1 ? "each second" : `each ${analysis.bucketSeconds}-second bucket`;
  const hasDrops = totals.dropped > 0;
  const dropBand = hasDrops
    ? {
        label: "Requests dropped",
        values: analysis.series.map((point) => point.droppedPerSecond),
        describe: (value: number) => `${formatRate(value)} dropped/s`,
      }
    : undefined;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="text-xs text-ink-muted">
        {analysis.filter
          ? `Selected loads only — ${formatCount(totals.requests)} sent requests. The totals above cover the same selection.`
          : "Whole run — select loads or track heads on the timeline to narrow these charts to them."}
      </div>

      {totals.requests === 0 ? (
        <Notice>
          No requests were recorded for {analysis.filter ? "the selected Loads" : "this run"}
          {hasDrops ? ` — ${formatCount(totals.dropped)} were dropped before being sent` : ""}.
        </Notice>
      ) : (
        <>
          <Section title="Throughput over time" subtitle={`completed requests, ${bucketNote}`}>
            <TimeSeriesChart
              times={times}
              unit="req/s"
              formatValue={formatRate}
              series={[
                { label: "Requests", values: analysis.series.map((point) => point.requestsPerSecond), color: "accent" },
                { label: "Failed", values: analysis.series.map((point) => point.failedPerSecond), color: "fail" },
                ...(hasDrops
                  ? [{ label: "Dropped", values: analysis.series.map((point) => point.droppedPerSecond), color: "warn" as const }]
                  : []),
              ]}
              band={dropBand}
            />
          </Section>

          <Section title="Latency over time" subtitle={`percentiles of the requests completing in ${latencyBucketNote}`}>
            <TimeSeriesChart
              times={times}
              unit="ms"
              formatValue={(value) => formatMs(value).replace(/ ms$/, "")}
              series={[
                { label: "p50", values: analysis.series.map((point) => point.p50), color: "p50" },
                { label: "p95", values: analysis.series.map((point) => point.p95), color: "p95" },
                { label: "p99", values: analysis.series.map((point) => point.p99), color: "p99" },
              ]}
              band={dropBand}
            />
          </Section>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Section title="Latency distribution" subtitle="requests per latency band, ms">
              <ColumnChart
                unit="requests"
                columns={analysis.histogram.map((bin) => ({
                  key: String(bin.lowerMs),
                  label: binLabel(bin),
                  value: bin.count,
                  tone: "accent",
                  detail: `${binLabel(bin)} ms: ${formatCount(bin.count)} requests (${formatPercent(bin.count / totals.requests)})`,
                }))}
              />
            </Section>
            <Section title="Status codes">
              <ColumnChart
                unit="requests"
                columns={statusCodes.map(({ code, count }) => ({
                  key: String(code),
                  label: code === 0 ? "no resp." : String(code),
                  value: count,
                  tone: statusCodeTone(code),
                  detail: `${code === 0 ? "No response" : `HTTP ${code}`}: ${formatCount(count)} (${formatPercent(count / totals.requests)})`,
                }))}
              />
            </Section>
          </div>

          <Section title="By load" subtitle="click a row, a load or a track head to narrow the page to it">
            <LoadBreakdownTable rows={analysis.byLoad} loads={analysis.loads} selectedLoadIds={selected} onToggleLoad={onToggleLoad} />
          </Section>

          <Section title="By operation">
            <OperationBreakdownTable rows={analysis.byOperation} />
          </Section>

          <Section title="Errors" subtitle={analysis.errors.length > 0 ? "most frequent first" : undefined}>
            {analysis.errors.length === 0 ? <div className="text-[12px] text-ink-muted">No failed requests.</div> : <ErrorTable errors={analysis.errors} />}
          </Section>

          <Section title="Dropped requests" subtitle={hasDrops ? "scheduled but never sent — per Load and operation, in order of first occurrence" : undefined}>
            {analysis.drops.length === 0 ? (
              <div className="text-[12px] text-ink-muted">No requests were dropped.</div>
            ) : (
              <DropTable drops={analysis.drops} loads={analysis.loads} />
            )}
          </Section>
        </>
      )}
    </div>
  );
}
