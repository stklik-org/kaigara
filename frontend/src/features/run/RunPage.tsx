import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { ConcretePlan, RunAnalysis, RunArchiveEntry, RunRequestLog, RunView } from "@kaigara/shared-types";
import { parseLoadTimeline } from "@kaigara/shared-types";
import { HeaderActionsSlot, HeaderScenarioSlot } from "@/app/HeaderSlots";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/Panel";
import { StageLayout } from "@/components/ui/StageLayout";
import { NoticeList, type Notice } from "@/components/ui/NoticeList";
import { Sparkline } from "@/components/charts/Sparkline";
import { useApi } from "@/lib/api/ApiContext";
import { RunRequestError } from "@/lib/api/runsClient";
import { TargetConnectionSelect } from "@/features/connect/TargetConnectionSelect";
import { useActiveConnection } from "@/features/connect/useActiveConnection";
import { useScenarioStore } from "../compose/store/scenarioStore";
import { findLoad } from "../compose/timeline/findLoad";
import { ReadOnlyTimeline } from "../compose/timeline/ReadOnlyTimeline";
import { formatMMSS } from "../compose/timeline/formatTime";
import { useActiveRunStore } from "./activeRunStore";
import { ConcretePlanView } from "./ConcretePlanView";
import { RequestResponseView } from "./RequestResponseView";
import { RunEstimateHover } from "./RunEstimateHover";
import { runViewFromArchive, withRunAnalysis } from "./runArchiveView";
import { LoadInspector } from "./LoadInspector";
import { runNotices } from "./runNotices";
import { trackProgressLabel } from "./trackProgress";
import { useArchivePicker } from "./useArchivePicker";

const STATUS_TONE: Record<RunView["status"], BadgeTone> = {
  compiled: "neutral",
  starting: "neutral",
  running: "pass",
  completed: "pass",
  failed: "fail",
  stopped: "warn",
};

const LIVE_STATUSES: RunView["status"][] = ["running", "starting"];

/** The live req/s chart is a rolling window of this many seconds — the same length the backend
 *  sends (`LIVE_SERIES_SECONDS` in `runService.ts`). A finished run's chart shows the whole run. */
const LIVE_WINDOW_SECONDS = 300;

/** How many of a finished run's most recent requests the log shows before a Load is selected —
 *  enough to browse, small enough that reopening a run with hundreds of thousands of requests does
 *  not transfer them all. Selecting a Load still fetches that Load's complete log. */
const UNSELECTED_LOG_TAIL = 2000;

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: "fail" }) {
  return (
    <div className="text-center">
      <div className={`text-lg font-semibold ${tone === "fail" ? "text-status-fail" : "text-ink"}`}>{value}</div>
      <div className="text-[12px] text-ink-muted">{label}</div>
    </div>
  );
}

/** The Run screen's top-right pane, beside the Load inspector (where Compose has its catalogue):
 *  the live (or, once finished, whole-run) numbers — headline
 *  stats, the req/s trend and the error log. Before a run starts it says so instead of showing
 *  zeros that would read as measurements. */
function LiveExecutionPanel({
  run,
  isRunning,
  reqPerSec,
  wholeRun,
  notices,
}: {
  run: RunView | null;
  isRunning: boolean;
  reqPerSec: number;
  wholeRun: boolean;
  notices: Notice[];
}) {
  if (!run) {
    return (
      <div className="p-3">
        <SectionLabel>Live execution</SectionLabel>
        <p className="mt-2 text-[12px] text-ink-muted">Not started — press Run to stream live request rate, latency and errors here.</p>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto p-2">
      <SectionLabel>{wholeRun ? "Execution — whole run" : "Live execution"}</SectionLabel>
      <NoticeList notices={notices} />
      <div className="flex flex-none items-center justify-around">
        <Stat label={wholeRun ? "MEAN REQ/S" : "REQ/S"} value={reqPerSec} />
        <Stat label="TOTAL" value={run.metrics.requests} />
        <Stat label="FAILED" value={run.metrics.failed} tone="fail" />
        <Stat label="P95 MS" value={run.metrics.percentiles.p95} />
      </div>
      <div className="flex-none">
        <SectionLabel>{wholeRun ? "Req/sec — whole run" : "Req/sec — last 5 minutes"}</SectionLabel>
        <Sparkline
          values={run.state.requestsPerSecondSeries}
          time={
            run.state.requestsPerSecondSeriesStartSeconds !== undefined
              ? {
                  startSeconds: run.state.requestsPerSecondSeriesStartSeconds,
                  stepSeconds: run.state.requestsPerSecondSeriesStepSeconds ?? 1,
                  ...(wholeRun ? {} : { windowSeconds: LIVE_WINDOW_SECONDS }),
                }
              : undefined
          }
          className="mt-1 h-20 w-full"
        />
      </div>
      <div className="flex min-h-16 flex-1 flex-col">
        <SectionLabel>Error log</SectionLabel>
        <div className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto font-mono text-[12px] text-status-fail">
          {run.state.errorLog.length === 0 ? (
            <div className="text-ink-muted">{isRunning ? "No errors yet." : "No errors."}</div>
          ) : (
            run.state.errorLog.map((entry, i) => (
              <div key={`${entry.timestamp}-${i}`}>
                {entry.timestamp} {entry.message}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function CenteredNotice({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-lg p-10 text-center">{children}</div>;
}

/**
 * The Run screen. Its own title bar is gone — the scenario/target/status/clock and the
 * Run/Stop/Concrete-plan controls portal into AppShell's header (see HeaderSlots.tsx), so there is
 * one bar, not two.
 *
 * Compose's Run button does not launch anything; it just brings you here. This screen decides
 * *when* to start: the header carries a **Run** button next to **Stop**, and pressing it posts the
 * timeline (read from `scenarioStore`) against the active connection. Arriving with `?runId=` — a
 * deep link, or a reload — follows that run instead.
 *
 * The **Concrete plan** toggle swaps the live track canvas for `ConcretePlanView`: the compiled
 * timeline expanded into "at time T, these requests" — computed by the backend, running nothing.
 */
export function RunPage() {
  const api = useApi();
  const [searchParams, setSearchParams] = useSearchParams();
  const scenarioName = useScenarioStore((s) => s.scenarioName);
  const timeline = useScenarioStore((s) => s.timeline);
  const setTimeline = useScenarioStore((s) => s.setTimeline);
  const setScenarioName = useScenarioStore((s) => s.setScenarioName);

  const [activeRunId, setActiveRunId] = useState<string | null>(() => searchParams.get("runId"));
  const [run, setRun] = useState<RunView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);

  // "Open previous execution": `archiveId` names a run from GET /api/runs/archive rather than the
  // in-memory RunService state `activeRunId` follows — set, the two other effects below step
  // aside so a reopened run's synthetic RunView (see `runArchiveView.ts`) is not immediately
  // clobbered by a 404 from asking the live backend about a run it never executed.
  const [archiveId, setArchiveId] = useState<string | null>(() => searchParams.get("archiveId"));
  const [archiveOpenError, setArchiveOpenError] = useState<string | null>(null);
  const { openPicker: openArchivePicker, pickerDialog: archivePickerDialog } = useArchivePicker(selectArchiveEntry);

  // The unfiltered analysis of a *finished* run (live or archived), fetched once it reaches a
  // terminal status — `withRunAnalysis` overlays it so the bottom row's req/s series, error log and
  // stats describe the whole run, not the last live window (and so a reopened archived run, which
  // carries none of those, shows them at all).
  const [runAnalysis, setRunAnalysis] = useState<RunAnalysis | null>(null);

  const [showPlan, setShowPlan] = useState(false);
  const [plan, setPlan] = useState<ConcretePlan | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  // The complete per-request log, fetched once — never on the live-tick cadence `run` updates on
  // — after the run reaches a terminal status. Until then (and if the fetch fails) the request log
  // panel falls back to `run.metrics.recentSamples`, the bounded live tail.
  const [fullLog, setFullLog] = useState<RunRequestLog | null>(null);
  // True only while the fetch below is in flight — distinguishes "still loading" from "loaded and
  // genuinely empty" in `RequestResponseView`, which otherwise cannot tell the two apart just from
  // `fullLog` being `null` in both cases.
  const [fullLogLoading, setFullLogLoading] = useState(false);

  // Which Load a click on the timeline opened details for — local to this screen, not
  // scenarioStore's own `selectedLoadId`: that one drives Compose's editable panels, and this
  // selection is read-only browsing, not "now editing this Load" (see RunLoadShapePanel's and
  // RunCompositionPanel's own doc comments for why the two must not share state). Unlike Compose's
  // own selection (a plain "last clicked wins" setter — see scenarioStore's `selectLoad`), clicking
  // the already-selected Load here toggles it back to `null` (the `ReadOnlyTimeline` onSelectLoad
  // below) — with nothing else on this screen to click to clear a selection (no empty-canvas click
  // handler, since nothing here is authored), that is the only way back to the general summary.
  const [selectedLoadId, setSelectedLoadId] = useState<string | null>(null);
  const selectedLoad = findLoad(timeline, selectedLoadId);
  const selectedLoadIds = useMemo(() => new Set(selectedLoadId ? [selectedLoadId] : []), [selectedLoadId]);

  // The target a new run goes against — switchable from this screen's header, like Compose's.
  const { connections, activeConnection, switching: switchingConnection, activate } = useActiveConnection();

  const hasTimeline = timeline.tracks.length > 0;

  // Follow the active run: one fetch for immediate content, then the live stream while it runs.
  // Steps aside entirely while viewing an archived run — see `archiveId`'s own doc comment.
  useEffect(() => {
    if (archiveId) return;
    if (!activeRunId) {
      setRun(null);
      return;
    }
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    setLoadError(null);

    api.runs.detail(activeRunId).then(
      (view) => {
        if (cancelled) return;
        setRun(view);
        if (!LIVE_STATUSES.includes(view.status)) return;
        unsubscribe = api.runs.subscribeDetail(activeRunId, (next) => {
          if (!cancelled) setRun(next);
        });
      },
      (cause: unknown) => {
        if (!cancelled) setLoadError((cause as Error).message);
      },
    );

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [api, activeRunId, archiveId]);

  // A timeline edit in Compose — or switching the target here, since the plan resolves its request
  // URLs against that server — invalidates a plan already fetched.
  const activeConnectionId = activeConnection?.id;
  useEffect(() => {
    setPlan(null);
  }, [timeline, activeConnectionId]);

  // The Run button's resource estimate goes stale exactly like the plan does — a timeline edit or
  // another target — and also when the target's timeout changes, since that sizes the worker pools.
  const activeTimeoutSeconds = activeConnection?.defaultTimeoutSeconds;
  const estimateKey = useMemo(
    () => ({ timeline, connectionId: activeConnectionId, timeoutSeconds: activeTimeoutSeconds }),
    [timeline, activeConnectionId, activeTimeoutSeconds],
  );

  // A different run, or a different Load selection, invalidates whatever full log was fetched for
  // the previous one — `GET /api/runs/:id/requests` is scoped to one `loadId` (the
  // Run screen only ever renders one Load's log at a time, and a finished run's complete log can be
  // hundreds of thousands of samples), so there is no single "the" full log to keep around.
  useEffect(() => {
    setFullLog(null);
    setFullLogLoading(false);
  }, [activeRunId, archiveId, selectedLoadId]);

  // Fetches the request log — the *selected* Load's complete one, or the whole run's most recent
  // `UNSELECTED_LOG_TAIL` requests with nothing selected — once the run (live or archived) reaches a
  // terminal status — not on the live-tick cadence `run` otherwise updates on, per `RunRequestLog`'s
  // own doc comment. Works the same for a live run (`activeRunId`) and an archived one
  // (`archivedRunId`, its bare runId — the same endpoint serves both, see `runArchive.ts`).
  // `run`/`archivedRunId` are excluded from the dependency list on purpose beyond `run?.status`:
  // every live tick creates a new `run` object, and re-running this on each one would re-fetch
  // nothing useful before `fullLog` is set anyway.
  const archivedRunId = archiveId ? run?.id : undefined;
  const runId = activeRunId ?? archivedRunId;
  useEffect(() => {
    if (!runId || !run || LIVE_STATUSES.includes(run.status) || fullLog) return;
    let cancelled = false;
    setFullLogLoading(true);
    // No Load selected: the run's most recent requests across every Load, so a finished or
    // reopened run's log is populated straight away rather than only once a Load is clicked.
    const request = selectedLoadId
      ? api.runs.requestLog(runId, selectedLoadId)
      : api.runs.requestLog(runId, undefined, { tail: UNSELECTED_LOG_TAIL });
    request.then(
      (log) => {
        if (cancelled) return;
        setFullLog(log);
        setFullLogLoading(false);
      },
      () => {
        // Best-effort: the request-response panel still works off the live tail if this fails.
        if (!cancelled) setFullLogLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- see comment above
  }, [runId, selectedLoadId, run?.status, fullLog, api]);

  const runStatus = run?.status;
  const runIdForAnalysis = run?.id;
  useEffect(() => {
    setRunAnalysis(null);
    if (!runIdForAnalysis || !runStatus || LIVE_STATUSES.includes(runStatus) || runStatus === "compiled") return;
    let cancelled = false;
    api.analysis.get(runIdForAnalysis).then(
      (analysis) => {
        if (!cancelled) setRunAnalysis(analysis);
      },
      () => {
        // Best-effort: without it the bottom row shows what the run view itself carries.
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, runIdForAnalysis, runStatus]);

  // Remembered for the Analyze screen, which opens on the run last looked at here.
  useEffect(() => {
    if (runIdForAnalysis) useActiveRunStore.getState().setLastRunId(runIdForAnalysis);
  }, [runIdForAnalysis]);

  // "Open previous execution": reopens an archived run — restores the *authored* timeline it was
  // compiled from into scenarioStore (so Compose and this screen's own shape/composition panels
  // work exactly as they would for a live run) and projects the rest onto a synthetic `RunView`
  // (`runArchiveView.ts`) so every other Run screen component needs no archived-vs-live branch of
  // its own at all.
  useEffect(() => {
    if (!archiveId) return;
    let cancelled = false;
    setArchiveOpenError(null);
    api.runs.archiveDetail(archiveId).then(
      (detail) => {
        if (cancelled) return;
        if (detail.timeline) {
          try {
            setTimeline(parseLoadTimeline(detail.timeline));
            setScenarioName(detail.manifest.scenarioName);
          } catch (cause) {
            setArchiveOpenError(`This run's archived timeline no longer validates: ${(cause as Error).message}`);
          }
        }
        // An archived run's request log is not part of `detail` — it is fetched lazily, the
        // same as a finished live run's, by the request-log effect above (`api.runs.requestLog`),
        // and its req/s series, error log and exact stats by the analysis effect.
        setRun(runViewFromArchive(detail));
      },
      (cause: unknown) => {
        if (!cancelled) setArchiveOpenError((cause as Error).message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, archiveId, setTimeline, setScenarioName]);

  // Mirrors live status out to `activeRunStore`, which AppShell's stage nav reads to refuse
  // navigating away from a run in progress — see that store's own doc comment for why. The
  // unmount cleanup is a safety net, not the normal path: leaving this screen while genuinely
  // running should already be blocked by the nav itself.
  useEffect(() => {
    useActiveRunStore.getState().setIsRunning(run ? LIVE_STATUSES.includes(run.status) : false);
  }, [run]);
  useEffect(() => () => useActiveRunStore.getState().setIsRunning(false), []);

  // Compile the concrete plan the first time it is shown (and after it was invalidated).
  useEffect(() => {
    if (!showPlan || plan || planLoading || !hasTimeline) return;
    if (!activeConnection) {
      setPlanError("Activate a target on the Connect screen — the plan resolves request URLs against it.");
      return;
    }
    setPlanLoading(true);
    setPlanError(null);
    api.runs
      .concretePlan({ timeline, connection: activeConnection, scenarioName: scenarioName || undefined })
      .then(
        (result) => setPlan(result),
        (cause: unknown) => setPlanError((cause as Error).message),
      )
      .finally(() => setPlanLoading(false));
  }, [showPlan, plan, planLoading, hasTimeline, activeConnection, api, timeline, scenarioName]);

  async function handleRun() {
    if (!activeConnection || !hasTimeline || starting) return;
    setStarting(true);
    setActionError(null);
    try {
      const view = await api.runs.start({
        timeline,
        connection: activeConnection,
        scenarioName: scenarioName || undefined,
      });
      setArchiveId(null);
      setRun(view);
      setActiveRunId(view.id);
      setSearchParams({ runId: view.id }, { replace: true });
    } catch (cause) {
      const issues = cause instanceof RunRequestError ? cause.issues.filter((issue) => issue.severity === "error") : [];
      setActionError(
        issues.length > 0 ? `${issues[0].path || "timeline"}: ${issues[0].message}` : (cause as Error).message,
      );
    } finally {
      setStarting(false);
    }
  }

  async function handleStop() {
    if (!activeRunId) return;
    setStopping(true);
    try {
      setRun(await api.runs.stop(activeRunId));
    } catch (cause) {
      setActionError((cause as Error).message);
    } finally {
      setStopping(false);
    }
  }

  function selectArchiveEntry(entry: RunArchiveEntry) {
    setActiveRunId(null);
    setRun(null);
    setSelectedLoadId(null);
    setArchiveId(entry.id);
    setSearchParams({ archiveId: entry.id }, { replace: true });
  }

  // Nothing composed and nothing to follow — there is genuinely nothing to show.
  if (!activeRunId && !archiveId && !hasTimeline) {
    return (
      <CenteredNotice>
        <div className="text-sm font-medium text-ink">Nothing to run</div>
        <p className="mt-2 text-sm text-ink-muted">
          Compose a scenario first, then come back here to compile it, inspect the concrete plan, and start the run.
        </p>
        <Link to="/compose" className="mt-4 inline-block text-sm font-medium text-accent hover:underline">
          Go to Compose →
        </Link>
      </CenteredNotice>
    );
  }

  if ((loadError || archiveOpenError) && !run) {
    return (
      <CenteredNotice>
        <div className="text-sm font-medium text-status-fail">{archiveOpenError ? "Could not reopen this run" : "Could not load run"}</div>
        <p className="mt-2 font-mono text-xs text-ink-muted">{archiveOpenError || loadError}</p>
        {!archiveOpenError && (
          <p className="mt-3 text-xs text-ink-muted">
            Runs are held in the orchestrator's memory, so they do not survive a backend restart. Start the backend with{" "}
            <span className="font-mono">npm run dev -w backend</span>.
          </p>
        )}
      </CenteredNotice>
    );
  }

  const isRunning = run ? LIVE_STATUSES.includes(run.status) : false;
  const statusLabel = run ? (isRunning ? "● RUNNING" : run.status.toUpperCase()) : "READY";
  const statusTone: BadgeTone = run ? STATUS_TONE[run.status] : "neutral";
  const elapsed = run?.state.elapsedSeconds ?? 0;
  const total = run?.state.totalSeconds ?? Math.round(timeline.totalDurationSeconds);
  // The header's Server picker always shows what the *next* run would target (the active
  // connection) — except while a run is in progress, when it shows, locked, what that run is
  // actually hitting. A loaded run that went somewhere else (a reopened archived run, or one started
  // before switching) says so beside it: falling back to the active connection alone would be
  // misleading about where those results came from.
  const runConnection = run ? connections?.find((connection) => connection.id === run.connectionId) : undefined;
  const runTargetLabel = runConnection?.name ?? run?.targetBaseUrl;
  const runTargetTitle = runConnection ? `${runConnection.name} — ${runConnection.baseUrl}` : run?.targetBaseUrl;
  const ranElsewhere = Boolean(run) && !isRunning && run?.connectionId !== activeConnection?.id;
  const canRun = hasTimeline && Boolean(activeConnection) && !starting && !isRunning;

  // The engine's end-of-run summary on a live run; a reopened archived run has none, so its
  // analysis (fetched once it is finished) supplies the same count.
  const dropped = run?.engineSummary?.droppedRequests ?? runAnalysis?.totals.dropped ?? 0;
  const shownRun = run && runAnalysis && runAnalysis.runId === run.id ? withRunAnalysis(run, runAnalysis) : run;
  // Live: the most recent second. Finished: the mean across the run's active window, the same
  // number the Analyze screen leads with.
  const reqPerSec = isRunning || !runAnalysis ? (run?.state.requestsPerSecondSeries.at(-1) ?? 0) : runAnalysis.totals.requestsPerSecond;

  return (
    <div className="flex h-full flex-col">
      <HeaderScenarioSlot>
        <span className="max-w-[13rem] truncate text-sm font-medium text-ink">
          {scenarioName || run?.scenarioName || "Untitled"}
        </span>
        <TargetConnectionSelect
          connections={connections ?? []}
          value={isRunning ? (run?.connectionId ?? null) : (activeConnection?.id ?? null)}
          fallbackLabel={isRunning ? runTargetLabel : undefined}
          disabled={isRunning || switchingConnection}
          onActivate={(id) => void activate(id)}
          title={
            isRunning
              ? `This run targets ${runTargetTitle ?? "an unknown server"}; the target can be switched once it has finished`
              : "Which server connection the next run targets"
          }
        />
        {ranElsewhere && runTargetLabel && (
          <span className="max-w-[11rem] truncate text-[11px] text-ink-muted" title={`This run targeted ${runTargetTitle}`}>
            ran against {runTargetLabel}
          </span>
        )}
        <Badge tone={statusTone}>{statusLabel}</Badge>
      </HeaderScenarioSlot>
      <HeaderActionsSlot>
        {actionError && (
          <span className="max-w-xs truncate text-xs text-status-fail" title={actionError}>
            {actionError}
          </span>
        )}
        <Button onClick={openArchivePicker} title="Reopen a run from the k6 adapter's own archive, including from before the last backend restart">
          Open previous execution
        </Button>
        <Button
          variant={showPlan ? "primary" : "secondary"}
          aria-pressed={showPlan}
          onClick={() => setShowPlan((value) => !value)}
          title="Show the compiled request schedule without running anything"
        >
          Concrete plan
        </Button>
        <span className="flex-none font-mono text-xs tabular-nums text-ink-muted">
          {formatMMSS(elapsed)} / {formatMMSS(total)}
        </span>
        {/* Hover help instead of a `title`: what this run will cost this machine (workers, CPU,
            memory), so a run that would be limited by the generator is visible before it starts. */}
        <RunEstimateHover
          cacheKey={estimateKey}
          load={
            hasTimeline && activeConnection
              ? () => api.runs.estimate({ timeline, connection: activeConnection, scenarioName: scenarioName || undefined })
              : null
          }
        >
          <Button
            variant="primary"
            disabled={!canRun}
            onClick={handleRun}
          >
            {starting ? "Starting…" : run && !isRunning ? "Run again" : "Run"}
          </Button>
        </RunEstimateHover>
        <Button variant="danger" disabled={!isRunning || stopping} onClick={handleStop}>
          {stopping ? "Stopping…" : "Stop"}
        </Button>
      </HeaderActionsSlot>

      <StageLayout
        top={
          <LoadInspector
            load={selectedLoad?.load}
            asideLabel="Resize the live execution panel"
            aside={
              <LiveExecutionPanel
                run={shownRun}
                isRunning={isRunning}
                reqPerSec={reqPerSec}
                wholeRun={!isRunning && runAnalysis != null}
                notices={runNotices(run, dropped, archiveOpenError)}
              />
            }
          />
        }
        middle={() =>
          showPlan ? (
            <ConcretePlanView plan={plan} loading={planLoading} error={planError} />
          ) : (
            <ReadOnlyTimeline
              tracks={timeline.tracks}
              totalDurationSeconds={total}
              elapsedSeconds={elapsed}
              selectedLoadIds={selectedLoadIds}
              onSelectLoad={(loadId) => setSelectedLoadId((current) => (current === loadId ? null : loadId))}
              trackDetail={(track) => trackProgressLabel(track, elapsed)}
              live={!run || isRunning}
              toolbar={<span className="truncate text-[12px] text-ink-muted">Click a load to inspect its shape and requests</span>}
            />
          )
        }
        bottomLabel="Resize the request/response log panel"
        bottom={() => (
          <RequestResponseView run={shownRun} fullLog={fullLog} fullLogLoading={fullLogLoading} selectedLoadId={selectedLoadId} />
        )}
      />

      {archivePickerDialog}
    </div>
  );
}
