/**
 * Run orchestration: validate a timeline, compile it for an engine, execute it, and project the
 * result into the `RunState` the frontend already knows how to render.
 *
 * This module hands an adapter the **authored timeline**, not a pre-built plan
 * (docs/architecture.md, "Engine adapter seam"). `compile()` on the adapter does the whole
 * translation itself and hands
 * back a `CompiledRunSummary` thin enough to project a `RunView` from, nothing more; what happens
 * between "timeline" and "summary" is entirely the adapter's business. The two inspection-only
 * endpoints below (`compileOnly`, `concretePlan`) are the deliberate exception: they import k6's
 * own `compileTimeline`/`planTimeline`/`buildConcretePlan` directly, because there is no adapter
 * method for "compile and show me" and inventing one for two debug-only callers would be
 * speculative engine-adapter surface.
 *
 * Runs live in memory only. Persistent (e.g. SQLite-backed) run history is the natural next
 * step — but persistence is orthogonal to executing a timeline, and
 * inventing a schema before there is real result data to shape it would be premature. The seam is
 * `RunStore`: swapping the Map for a database is a change here and nowhere else.
 */

import { mkdir, readFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  TimelineValidationError,
  type ConcretePlan,
  type RunResourceEstimate,
  type EngineId,
  type ErrorLogEntry,
  type LoadTimelineData,
  type PhaseExecution,
  type PhaseName,
  type RunAnalysis,
  type RunLifecycleStatus,
  type RunPlanSummary,
  type RunState,
  type RunView,
  type StartRunRequest,
  type ValidationIssue,
} from "@kaigara/shared-types";

import { withResolvedAuth } from "../connections/oauth2.ts";
import { buildConcretePlan } from "../engines/k6/concretePlan.ts";
import { estimateResources, machineProfile, sampleBusyCores } from "../engines/k6/resourceModel.ts";
import { compileTimeline, planTimeline, type GeneratedFile } from "../engines/k6/compileTimeline.ts";
import { redactPlan, type K6Plan } from "../engines/k6/k6Plan.ts";
import type {
  CompiledArtifact,
  CompiledRunSummary,
  EngineExit,
  EngineRegistry,
  EngineRunHandle,
  DroppedRequests,
  EngineSummary,
  RequestSample,
  ResolvedTarget,
} from "../engines/adapter.ts";
import { MetricsAggregator, type MetricsSnapshot } from "./metricsAggregator.ts";
import { selectRequestLog } from "./requestLog.ts";
import { analyzeRun, errorSignature } from "./runAnalysis.ts";

const DEFAULT_TIMEOUT_SECONDS = 30;
/** Seconds of req/s history handed to the live view. The Run screen's sparkline shows a window,
 *  not the whole run; the full series stays server-side. */
const LIVE_SERIES_SECONDS = 300;
const MAX_ERROR_ENTRIES = 12;
const MAX_ENGINE_LOG_LINES = 200;

// The request/response shapes are the shared wire contract (`runExecution.ts`) so the frontend and
// this module cannot drift; they are re-exported under the names the routes already use.
export type RunStatus = RunLifecycleStatus;
export type CreateRunRequest = StartRunRequest;
export type PlanSummary = RunPlanSummary;
export type { RunView };

interface RunRecord {
  id: string;
  status: RunStatus;
  scenarioName: string;
  connectionId: string;
  engineId: EngineId;
  target: ResolvedTarget;
  summary: CompiledRunSummary;
  /** The authored document, kept so the analysis can name each Load's shape and track colour. */
  timeline: LoadTimelineData;
  workDir: string;
  createdAtMs: number;
  startedAtMs?: number;
  endedAtMs?: number;
  aggregator: MetricsAggregator;
  warnings: ValidationIssue[];
  artifacts: CompiledArtifact[];
  handle?: EngineRunHandle;
  engineSummary?: EngineSummary;
  /** Dropped requests as the adapter attributed them — one entry per script-second, so even a
   *  heavily saturated run stays small. */
  drops: DroppedRequests[];
  engineLog: string[];
  /** Distinct failure signatures with counts, so a run that fails 40 000 times does not produce
   *  40 000 log lines. */
  errorCounts: Map<string, { count: number; firstOffsetMs: number }>;
  error?: string;
  ticker?: ReturnType<typeof setInterval>;
  subscribers: Set<(view: RunView) => void>;
}

function phase(status: PhaseExecution["status"], summary?: string): PhaseExecution {
  return summary === undefined ? { status } : { status, summary };
}

function formatOffset(offsetMs: number): string {
  const total = Math.max(0, Math.floor(offsetMs / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export class RunService {
  private readonly runs = new Map<string, RunRecord>();

  // Explicit fields rather than constructor parameter properties: Node executes this source by
  // stripping types, which cannot erase a parameter property, so `erasableSyntaxOnly` rejects one.
  private readonly engines: EngineRegistry;
  private readonly workRoot: string;

  constructor(engines: EngineRegistry, workRoot: string = join(tmpdir(), "kaigara-runs")) {
    this.engines = engines;
    this.workRoot = workRoot;
  }

  /**
   * Validates and compiles a timeline without executing it, returning the generated engine files.
   *
   * This exists so the translation from timeline to HTTP requests is inspectable rather than
   * implicit: the user can see exactly which IDTA-01002 calls their composition produces, and
   * against which identifiers, before pointing it at a server. It runs the *whole* compile a real
   * run does — including the identifier harvest — so the files handed back are byte for byte the
   * ones `POST /api/runs` would execute, not a preview that quietly differs. Inspection-only, so
   * it goes straight to k6's own compiler rather than through the `EngineAdapter` seam (module doc).
   */
  async compileOnly(request: CreateRunRequest): Promise<{ plan: K6Plan; files: GeneratedFile[]; warnings: ValidationIssue[] }> {
    const { plan, files, warnings } = await compileTimeline(request.timeline, {
      scenarioName: request.scenarioName,
      target: await this.resolveTarget(request.target),
    });
    // Header values never leave the process: they reach k6 through its environment, and this
    // response goes back over the wire.
    return { plan: redactPlan(plan), files, warnings };
  }

  /**
   * Expands a timeline into the time-ordered request schedule the Run screen's "Concrete plan"
   * debug view renders. Compiles but executes nothing — the same validation path as `compileOnly`.
   */
  async concretePlan(request: CreateRunRequest): Promise<ConcretePlan> {
    // The schedule itself never contacts the target, but resolving `oauth2` still needs the
    // exchange — cheap and cached, and it surfaces a bad secret here rather than only at "Run".
    const { plan, warnings } = planTimeline(request.timeline, {
      scenarioName: request.scenarioName,
      target: await this.resolveTarget(request.target),
    });
    return buildConcretePlan(plan, warnings);
  }

  /**
   * What running this timeline would cost the machine the load generator runs on — peak rate,
   * workers, CPU, memory, disk — for the Run screen's hover help on its Run button. Plans the
   * timeline exactly as a run would (same worker sizing and machine cap) and runs nothing.
   */
  async estimate(request: CreateRunRequest): Promise<RunResourceEstimate> {
    const { plan } = planTimeline(request.timeline, {
      scenarioName: request.scenarioName,
      target: await this.resolveTarget(request.target),
    });
    return estimateResources(plan, { ...machineProfile(), busyCores: Math.round((await sampleBusyCores()) * 10) / 10 });
  }

  async create(request: CreateRunRequest): Promise<RunView> {
    const engineId: EngineId = request.engineId ?? "k6";
    const adapter = this.engines.get(engineId);

    // Fail before creating a run rather than producing one that dies on start — "k6 is not
    // installed" is a setup problem, not a benchmark result.
    const availability = await adapter.probe();
    if (!availability.available) {
      throw new EngineUnavailableError(`Engine "${engineId}" is not available: ${availability.detail}`);
    }

    const target = await this.resolveTarget(request.target);
    const id = randomUUID();
    const workDir = join(this.workRoot, id);
    await mkdir(workDir, { recursive: true });

    let compiled;
    try {
      // The adapter validates and compiles the timeline itself — everything from
      // "shape → executor" to "which identifiers exist" is its business, not RunService's.
      compiled = await adapter.compile({ runId: id, timeline: request.timeline, target, scenarioName: request.scenarioName, workDir });
    } catch (error) {
      // Nothing has been recorded yet, so a failed compile must not leave a run behind to clean up
      // — only the work directory needs undoing.
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }

    const record: RunRecord = {
      id,
      status: "starting",
      scenarioName: compiled.summary.scenarioName,
      connectionId: request.connectionId ?? "",
      engineId,
      target,
      summary: compiled.summary,
      timeline: request.timeline,
      workDir,
      createdAtMs: Date.now(),
      aggregator: new MetricsAggregator(),
      warnings: compiled.warnings,
      artifacts: compiled.artifacts,
      drops: [],
      engineLog: [],
      errorCounts: new Map(),
      subscribers: new Set(),
    };
    this.runs.set(id, record);

    if (request.dryRun) {
      record.status = "compiled";
      return this.view(record);
    }

    record.startedAtMs = Date.now();
    record.status = "running";

    record.handle = await adapter.start(
      { runId: id, timeline: request.timeline, target, scenarioName: request.scenarioName, workDir },
      compiled,
      {
        onSamples: (samples) => {
          record.aggregator.add(samples);
          for (const sample of samples) {
            if (!sample.failed) continue;
            const key = errorSignature(sample);
            const existing = record.errorCounts.get(key);
            if (existing) existing.count += 1;
            else record.errorCounts.set(key, { count: 1, firstOffsetMs: sample.offsetMs });
          }
        },
        onDrops: (drops) => {
          for (const drop of drops) record.drops.push(drop);
        },
        onLog: (line) => {
          record.engineLog.push(line.message);
          if (record.engineLog.length > MAX_ENGINE_LOG_LINES) record.engineLog.shift();
        },
        onExit: (exit) => this.finish(record, exit),
      },
    );

    // Elapsed time has to advance even in a second where no request completed, so it is driven by
    // the clock rather than by sample arrival.
    record.ticker = setInterval(() => this.publish(record), 1000);

    return this.view(record);
  }

  private finish(record: RunRecord, exit: EngineExit): void {
    if (record.ticker) clearInterval(record.ticker);
    record.ticker = undefined;
    record.endedAtMs = Date.now();
    record.engineSummary = exit.summary;

    if (record.status === "stopped") {
      // A user-requested stop is not a failure; leave the status as set by stop().
    } else if (exit.completed) {
      record.status = "completed";
    } else {
      record.status = "failed";
      record.error =
        record.error ??
        `Engine exited with code ${exit.code ?? "null"}${exit.signal ? ` (signal ${exit.signal})` : ""}.` +
          (record.engineLog.length > 0 ? ` Last output: ${record.engineLog[record.engineLog.length - 1]}` : "");
    }

    this.publish(record);
    for (const subscriber of record.subscribers) record.subscribers.delete(subscriber);
  }

  async stop(id: string): Promise<RunView> {
    const record = this.require(id);
    if (record.status === "running") {
      record.status = "stopped";
      await record.handle?.stop();
    }
    return this.view(record);
  }

  get(id: string): RunView {
    return this.view(this.require(id));
  }

  list(): RunView[] {
    return [...this.runs.values()].sort((a, b) => b.createdAtMs - a.createdAtMs).map((record) => this.view(record));
  }

  /** Streams state to a subscriber until the run ends. Returns an unsubscribe function. */
  subscribe(id: string, onUpdate: (view: RunView) => void): () => void {
    const record = this.require(id);
    record.subscribers.add(onUpdate);
    onUpdate(this.view(record));
    return () => record.subscribers.delete(onUpdate);
  }

  async readArtifact(id: string, name: string): Promise<{ artifact: CompiledArtifact; content: string }> {
    const record = this.require(id);
    const artifact = record.artifacts.find((candidate) => candidate.name === name);
    if (!artifact) throw new RunNotFoundError(`Run ${id} has no artifact named "${name}".`);
    return { artifact, content: await readFile(artifact.absolutePath, "utf8") };
  }

  isRunning(id: string): boolean {
    const record = this.runs.get(id);
    return record?.status === "running";
  }

  /** Drops a run this process holds in memory — `DELETE /api/runs/archive/:id`'s counterpart to
   *  deleting the run's folder, so a deleted run does not linger in `GET /api/runs` or keep being
   *  served from memory. A no-op for an unknown id; refuses (returns `false`) a run that has not
   *  reached a terminal status yet. */
  forget(id: string): boolean {
    const record = this.runs.get(id);
    if (!record) return true;
    if (record.status === "starting" || record.status === "running") return false;
    this.runs.delete(id);
    return true;
  }

  /** Whether this id names a run this process still holds in memory — the route's guard for
   *  falling back to the on-disk archive (`K6RunArchive.requestLog`) for a run from an earlier
   *  backend process, the same in-memory-then-disk order `archive.exchange()` already follows. */
  has(id: string): boolean {
    return this.runs.has(id);
  }

  /** Every request the run has produced so far *for one Load*, not the live-tick `recentSamples`
   *  tail — see `MetricsAggregator`'s own doc comment for why the two are separate. Scoped to
   *  `loadId` (matching `RunPlanLoadSummary.loadId`, which one Load can spread across several
   *  compiled `loadKey`s — one script per request type) rather than the whole run: a
   *  finished run can carry hundreds of thousands of samples, and the Run screen only ever shows
   *  one Load's log at a time. Omitting `loadId` returns no samples unless `tail` asks for the run's
   *  most recent ones across every Load (`selectRequestLog`) — what the Run screen shows before a
   *  Load is selected.
   *  `live: true` says the run has not reached a terminal status yet, so this is a snapshot of "so
   *  far", not the complete run. */
  fullRequestLog(
    id: string,
    loadId?: string,
    tail?: number,
  ): { samples: RequestSample[]; truncated: boolean; live: boolean; total: number } {
    const record = this.require(id);
    const live = record.status === "starting" || record.status === "running";
    const { samples, truncated } = record.aggregator.fullLog();
    return { ...selectRequestLog(samples, record.summary.loads, loadId, tail), truncated, live };
  }

  /** The Analyze screen's numbers for this run, over its complete in-memory log — see
   *  `runAnalysis.ts`. Valid mid-run too (`live: true`), as a snapshot of the run so far. */
  analyze(id: string, loadIds?: string[]): RunAnalysis {
    const record = this.require(id);
    const { samples, truncated } = record.aggregator.fullLog();
    return analyzeRun({
      meta: {
        runId: record.id,
        scenarioName: record.scenarioName,
        targetBaseUrl: record.target.baseUrl,
        engineId: record.engineId,
        status: record.status,
        createdAt: new Date(record.createdAtMs).toISOString(),
        ...(record.endedAtMs ? { endedAt: new Date(record.endedAtMs).toISOString() } : {}),
        live: record.status === "starting" || record.status === "running",
        truncated,
      },
      samples,
      drops: record.drops,
      plan: {
        totalDurationSeconds: record.summary.totalDurationSeconds,
        loadCount: record.summary.loads.length,
        expectedRequests: record.summary.expectedRequests,
        loads: record.summary.loads,
      },
      timeline: record.timeline,
      loadIds,
    });
  }

  private require(id: string): RunRecord {
    const record = this.runs.get(id);
    if (!record) throw new RunNotFoundError(`No run with id "${id}".`);
    return record;
  }

  private publish(record: RunRecord): void {
    if (record.subscribers.size === 0) return;
    const view = this.view(record);
    for (const subscriber of record.subscribers) subscriber(view);
  }

  private async resolveTarget(target: CreateRunRequest["target"]): Promise<ResolvedTarget> {
    const baseUrl = (target?.baseUrl ?? "").trim().replace(/\/+$/, "");
    if (!baseUrl) throw new InvalidTargetError("A target baseUrl is required, e.g. http://localhost:8081/api/v3.");
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new InvalidTargetError(`"${baseUrl}" is not a valid absolute URL.`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new InvalidTargetError(`Unsupported protocol "${parsed.protocol}" — the AAS REST API is http(s) only.`);
    }
    let headers: Record<string, string>;
    try {
      headers = await withResolvedAuth(target.headers, target.oauth2);
    } catch (err) {
      throw new InvalidTargetError((err as Error).message);
    }
    return {
      baseUrl,
      timeoutSeconds: target.timeoutSeconds && target.timeoutSeconds > 0 ? target.timeoutSeconds : DEFAULT_TIMEOUT_SECONDS,
      headers,
    };
  }

  private elapsedSeconds(record: RunRecord): number {
    if (record.startedAtMs === undefined) return 0;
    const end = record.endedAtMs ?? Date.now();
    return Math.max(0, Math.round((end - record.startedAtMs) / 1000));
  }

  private errorLog(record: RunRecord): ErrorLogEntry[] {
    const entries: ErrorLogEntry[] = [...record.errorCounts.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, MAX_ERROR_ENTRIES)
      .map(([message, { count, firstOffsetMs }]) => ({
        timestamp: formatOffset(firstOffsetMs),
        message: count > 1 ? `${message} ×${count}` : message,
      }));

    if (record.error) entries.unshift({ timestamp: formatOffset(this.elapsedSeconds(record) * 1000), message: record.error });
    return entries;
  }

  /** Projects the internal record onto the `RunState` shape the Run screen already renders. */
  private runState(record: RunRecord, metrics: MetricsSnapshot): RunState {
    const methodStatus: PhaseExecution["status"] =
      record.status === "running" || record.status === "starting"
        ? "running"
        : record.status === "failed"
          ? "failed"
          : record.status === "compiled"
            ? "pending"
            : "done";

    // Only `method` is executed today. The other four phases are reported as skipped rather than
    // done so nobody reads a clean run as "preconditions passed" when no check ran.
    const notImplemented = "not implemented yet — see backend/README.md";
    const phases: Record<PhaseName, PhaseExecution> = {
      preparation: phase("skipped", notImplemented),
      preconditions: phase("skipped", notImplemented),
      method: phase(
        methodStatus,
        `${metrics.requests} request(s), ${metrics.failed} failed${
          record.engineSummary?.droppedRequests ? `, ${record.engineSummary.droppedRequests} dropped` : ""
        }`,
      ),
      postconditions: phase("skipped", notImplemented),
      cleanup: phase("skipped", notImplemented),
    };

    const keyToLoadId = new Map(record.summary.loads.map((load) => [load.key, load.loadId]));
    const series = record.aggregator.requestsPerSecondWindow(LIVE_SERIES_SECONDS);

    return {
      id: record.id,
      scenarioId: record.scenarioName,
      connectionId: record.connectionId,
      engineId: record.engineId,
      elapsedSeconds: this.elapsedSeconds(record),
      totalSeconds: Math.round(record.summary.totalDurationSeconds),
      phases,
      activeLoadIds: metrics.activeLoadKeys.map((key) => keyToLoadId.get(key) ?? key),
      requestsPerSecondSeries: series.values,
      requestsPerSecondSeriesStartSeconds: series.startSecond,
      requestsPerSecondSeriesStepSeconds: 1,
      errorLog: this.errorLog(record),
    };
  }

  private view(record: RunRecord): RunView {
    const metrics = record.aggregator.snapshot();
    return {
      id: record.id,
      status: record.status,
      scenarioName: record.scenarioName,
      connectionId: record.connectionId,
      engineId: record.engineId,
      targetBaseUrl: record.target.baseUrl,
      createdAt: new Date(record.createdAtMs).toISOString(),
      endedAt: record.endedAtMs ? new Date(record.endedAtMs).toISOString() : undefined,
      state: this.runState(record, metrics),
      plan: {
        totalDurationSeconds: record.summary.totalDurationSeconds,
        loadCount: record.summary.loads.length,
        expectedRequests: record.summary.expectedRequests,
        loads: record.summary.loads,
      },
      metrics,
      warnings: record.warnings,
      engineSummary: record.engineSummary,
      artifacts: record.artifacts.map(({ name, description, contentType }) => ({ name, description, contentType })),
      engineLog: record.engineLog.slice(-20),
      error: record.error,
    };
  }
}

export class RunNotFoundError extends Error {}
export class EngineUnavailableError extends Error {}
export class InvalidTargetError extends Error {}
export { TimelineValidationError };
export { EmptyPlanError } from "../engines/k6/k6Adapter.ts";
export { EmptyServerCorpusError } from "../engines/k6/harvestIdentifiers.ts";
