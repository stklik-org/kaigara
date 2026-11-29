/**
 * Runs a timeline through the real pipeline — `RunService` → `K6Adapter` → a k6 subprocess — against
 * a fresh `RecordingAasServer`, and hands back what the server saw on a clock that starts at the
 * timeline's own t = 0.
 *
 * **The clock sentinel.** k6's start-up time varies, and the adapter's own "started at" is taken at
 * spawn, so it cannot anchor a ±0.5 s timing check. Instead the harness appends a reserved track
 * with one individual request — `GET /submodels` at start 0 — and takes *its* arrival at the server as
 * t = 0. It is scheduled by the same `main.js` as everything else, so "t = 0" means exactly what it
 * means to the timeline. Consequently **measured timelines must not query submodels**; the harness
 * refuses them.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IndividualShape, type LoadTimeline, type RunView } from "@kaigara/shared-types";

import { EngineRegistry } from "../../src/engines/adapter.ts";
import { K6Adapter } from "../../src/engines/k6/k6Adapter.ts";
import { RunService } from "../../src/runs/runService.ts";
import { load, spec, track } from "./builders.ts";
import { RecordingAasServer, type RecordedRequest, type RecordingServerOptions } from "./recordingAasServer.ts";

/** Requests scheduled for t = 0 race the sentinel by a few milliseconds, so those just before it still
 *  count — except queries, which is what the compile-time identifier harvest sends before k6 starts. */
const PRE_START_GRACE_MS = 250;
const CLOCK_TRACK_ID = "__clock__";

export interface ObservedRequest extends RecordedRequest {
  /** Seconds since the timeline's t = 0. */
  t: number;
}

export interface EngineRun {
  view: RunView;
  server: RecordingAasServer;
  /** Epoch ms of the clock sentinel's arrival. */
  t0Ms: number;
  /** Measured traffic only: no sentinel, nothing that arrived before t = 0 (compile-time harvest). */
  requests: ObservedRequest[];
  /** Everything the server logged, sentinel included — for cross-checking k6's own counters. */
  all: RecordedRequest[];
}

export interface RunOptions {
  server?: RecordingServerOptions;
  /** Headers handed to the run as `target.headers`. */
  headers?: Record<string, string>;
  /** Called once the run has started and the clock is established; return to let the run continue. */
  during?: (ctx: { runs: RunService; view: RunView; server: RecordingAasServer; t0Ms: number }) => Promise<void>;
  /** Seconds to wait for a terminal status beyond the timeline's own length. */
  graceSeconds?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const TERMINAL = new Set(["completed", "failed", "stopped"]);

export async function runOnEngine(timeline: LoadTimeline, options: RunOptions = {}): Promise<EngineRun> {
  const data = timeline.toJSON();
  for (const t of data.tracks) {
    for (const l of t.loads) {
      for (const r of l.requests.requests) {
        if (r.operation === "query" && r.target === "submodel") {
          throw new Error("Measured timelines must not 'query' submodels — that request is the harness's clock sentinel.");
        }
      }
    }
  }

  const clock = track(
    CLOCK_TRACK_ID,
    load("clock", 0, 0, new IndividualShape({ requestCount: 1 }), spec("clock", "query", "submodel")),
  );
  const withClock = timeline.with({ tracks: [...timeline.tracks, clock] });

  const server = await new RecordingAasServer(options.server).start();
  const logDir = await mkdtemp(join(tmpdir(), "kaigara-engine-logs-"));
  const workRoot = await mkdtemp(join(tmpdir(), "kaigara-engine-runs-"));
  try {
    const engines = new EngineRegistry();
    engines.register(new K6Adapter({ logDir }));
    const runs = new RunService(engines, workRoot);

    let view = await runs.create({
      timeline: withClock.toJSON(),
      target: { baseUrl: server.baseUrl, headers: options.headers ?? {} },
      scenarioName: "engine-suite",
    });

    const deadline = Date.now() + (timeline.totalDurationSeconds + (options.graceSeconds ?? 60)) * 1000;
    let t0Ms: number | undefined;
    let duringDone: Promise<void> | undefined;
    while (!TERMINAL.has(view.status)) {
      if (Date.now() > deadline) {
        await runs.stop(view.id);
        throw new Error(`Run ${view.id} did not finish within its deadline (status ${view.status}).`);
      }
      await sleep(100);
      view = runs.get(view.id);
      t0Ms ??= server.requests.find((r) => r.operation === "query" && r.collection === "submodels")?.atMs;
      if (t0Ms !== undefined && options.during && !duringDone) {
        duringDone = options.during({ runs, view, server, t0Ms });
      }
    }
    await duringDone;
    view = runs.get(view.id);

    const sentinel = server.requests.find((r) => r.operation === "query" && r.collection === "submodels");
    if (!sentinel) throw new Error(`The clock sentinel never arrived (status ${view.status}: ${view.error ?? view.engineLog.slice(-3).join(" | ")})`);
    t0Ms = sentinel.atMs;

    const all = [...server.requests];
    const requests = all
      .filter((r) => r !== sentinel && (r.atMs >= t0Ms! || (r.operation !== "query" && r.atMs >= t0Ms! - PRE_START_GRACE_MS)))
      .map((r) => ({ ...r, t: (r.atMs - t0Ms!) / 1000 }));
    return { view, server, t0Ms, requests, all };
  } finally {
    await server.close();
    await rm(logDir, { recursive: true, force: true });
    await rm(workRoot, { recursive: true, force: true });
  }
}

/** Arrival times, in seconds, of the requests matching `predicate`. */
export function timesOf(run: EngineRun, predicate: (r: ObservedRequest) => boolean = () => true): number[] {
  return run.requests.filter(predicate).map((r) => r.t);
}
