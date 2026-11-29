/**
 * Parses k6's newline-delimited JSON output into engine-neutral `RequestSample`s.
 *
 * k6 emits one JSON object per line, of two kinds: `Metric` (a declaration, once per metric) and
 * `Point` (an observation). Only points matter here, and only three metrics of them:
 *
 *  - `http_req_duration` — one point per completed request, carrying the tags the generated scripts
 *    attach (`load`, `track`, `op`, `target`, `script`) plus k6's own `status` and `expected_response`.
 *    This single metric yields both the request count and the latency, so parsing it alone avoids
 *    walking the output twice.
 *  - `dropped_iterations` — requests k6 was scheduled to send but could not, because no worker (VU)
 *    was free at that moment. Every generated iteration issues at most one request, so a dropped
 *    iteration is a dropped request. k6 tags each point with only its `scenario` — scenario-level
 *    `tags` do not reach it — and the scenario key is the script key, so `ScriptAttribution` maps
 *    it back to the same load/operation/target a completed request of that script carries.
 *  - `kaigara_skipped_no_id` — the generated scripts' own counter for iterations that had no
 *    identifier left to address.
 *
 * The volume is substantial (one line per request per metric), which is exactly why Kaigara
 * aggregates server-side rather than forwarding raw events to the
 * browser: this parser is the first stage of that, and `metricsAggregator.ts` is the second.
 */

import type { DroppedRequests, RequestSample } from "../adapter.ts";
import { ATTACHMENT_SETUP_TAG } from "./scriptTemplates.ts";

/** What a k6 scenario key (= `PlannedScript.key`) stands for, as a `RequestSample` would name it. */
export interface ScriptAttribution {
  loadKey: string;
  operation: string;
  target: string;
}

export interface ParsedBatch {
  samples: RequestSample[];
  /** Requests k6 could not send because no VU was free — total, attributed or not. */
  droppedRequests: number;
  /** The same drops, rolled up per script and per second. A drop whose scenario is not in the
   *  parser's attribution map (an archive without `plan.json`) keeps the scenario key as its
   *  `loadKey` and `"unknown"` operation/target, so it still counts towards the run. */
  drops: DroppedRequests[];
  /** Requests the script skipped because no identifier was available. */
  skippedNoId: number;
}

interface K6Line {
  type?: string;
  metric?: string;
  data?: {
    time?: string;
    value?: number;
    tags?: Record<string, string>;
    /** Per-sample data that is not a tag — k6 keeps no time series for it (scriptTemplates.ts
     *  puts each request's iteration number here). */
    metadata?: Record<string, string>;
  };
}

/**
 * Incremental, chunk-safe parser. k6 writes continuously and a read can land mid-line, so the
 * trailing partial line is held back until the rest of it arrives.
 */
export class K6OutputParser {
  private remainder = "";
  // Written as an explicit field rather than a constructor parameter property: Node runs this
  // source by stripping types, which cannot erase a parameter property (it emits an assignment),
  // so `erasableSyntaxOnly` rejects them.
  private readonly startEpochMs: number;
  private readonly scripts: ReadonlyMap<string, ScriptAttribution>;

  constructor(startEpochMs: number, scripts: ReadonlyMap<string, ScriptAttribution> = new Map()) {
    this.startEpochMs = startEpochMs;
    this.scripts = scripts;
  }

  private emptyBatch(): ParsedBatch {
    return { samples: [], droppedRequests: 0, drops: [], skippedNoId: 0 };
  }

  private offsetOf(time: string | undefined): number {
    const timestamp = time ? Date.parse(time) : Number.NaN;
    return Number.isFinite(timestamp) ? Math.max(0, timestamp - this.startEpochMs) : 0;
  }

  /** Adds one `dropped_iterations` point to the batch's per-script-second roll-up. */
  private addDrop(batch: ParsedBatch, index: Map<string, DroppedRequests>, line: K6Line): void {
    const value = line.data?.value ?? 0;
    if (value <= 0) return;
    batch.droppedRequests += value;
    const scenario = line.data?.tags?.scenario ?? "unknown";
    const second = Math.floor(this.offsetOf(line.data?.time) / 1000);
    const key = `${scenario}\n${second}`;
    const existing = index.get(key);
    if (existing) {
      existing.count += value;
      return;
    }
    const script = this.scripts.get(scenario);
    const drop: DroppedRequests = {
      offsetMs: second * 1000,
      loadKey: script?.loadKey ?? scenario,
      operation: script?.operation ?? "unknown",
      target: script?.target ?? "unknown",
      count: value,
    };
    index.set(key, drop);
    batch.drops.push(drop);
  }

  /** Feeds a chunk of raw output; returns whatever complete lines it contained. */
  push(chunk: string): ParsedBatch {
    const batch = this.emptyBatch();
    const dropIndex = new Map<string, DroppedRequests>();

    const text = this.remainder + chunk;
    const lines = text.split("\n");
    // The final element is either "" (chunk ended on a newline) or a partial line to carry over.
    this.remainder = lines.pop() ?? "";

    for (const line of lines) {
      if (line === "") continue;
      this.consume(line, batch, dropIndex);
    }
    return batch;
  }

  /** Flushes any trailing line held back by `push` — call once the stream has closed. */
  flush(): ParsedBatch {
    const batch = this.emptyBatch();
    if (this.remainder.trim() !== "") this.consume(this.remainder, batch, new Map());
    this.remainder = "";
    return batch;
  }

  private consume(line: string, batch: ParsedBatch, dropIndex: Map<string, DroppedRequests>): void {
    let parsed: K6Line;
    try {
      parsed = JSON.parse(line);
    } catch {
      // k6 can interleave a non-JSON banner line into the stream; skipping it is correct, and
      // failing the whole run over one unparseable line would not be.
      return;
    }

    if (parsed.type !== "Point" || !parsed.data) return;

    switch (parsed.metric) {
      case "http_req_duration": {
        const sample = this.toSample(parsed);
        if (sample) batch.samples.push(sample);
        return;
      }
      case "dropped_iterations":
        this.addDrop(batch, dropIndex, parsed);
        return;
      case "kaigara_skipped_no_id":
        batch.skippedNoId += parsed.data.value ?? 0;
        return;
      default:
        return;
    }
  }

  private toSample(line: K6Line): RequestSample | null {
    const data = line.data;
    if (!data) return null;

    const tags = data.tags ?? {};

    // Anything with no `load` tag belongs to no planned load — the generated scripts tag every
    // request they issue, and they issue nothing else (they discover no server state of their own).
    // Counting an untagged request would put the tool's own overhead into the numbers it reports.
    if (tags.load === undefined) return null;

    const offsetMs = this.offsetOf(data.time);

    return {
      offsetMs,
      loadKey: tags.load ?? "unknown",
      operation: tags.op ?? "unknown",
      target: tags.target ?? "unknown",
      durationMs: data.value ?? 0,
      // Transport failures carry status "0"; parseInt on a missing tag would give NaN, so default.
      status: Number.parseInt(tags.status ?? "0", 10) || 0,
      // `expected_response` is bound to each script's own EXPECTED_STATUS (scriptTemplates.ts),
      // so it is authoritative rather than k6's default 2xx/3xx notion.
      failed: tags.expected_response !== "true",
      // Matches the id a script's own EXCHANGE_LOG_PREFIX line carries for the same request
      // (scriptTemplates.ts's runBlock()) — how a Run screen row finds its captured request and
      // response. Omitted (not merely undefined) for output that has no iteration metadata.
      ...(tags.script && data.metadata?.i ? { exchangeId: `${tags.script}:${data.metadata.i}` } : {}),
    };
  }
}

/** Totals from k6's end-of-run summary, used to reconcile the streamed samples against the
 *  engine's own authoritative count. Shape follows k6's `handleSummary` data. */
export function readSummaryTotals(summary: unknown): {
  requests: number;
  failed: number;
  durationMs: { avg?: number; p95?: number; p99?: number; max?: number };
  droppedRequests?: number;
} | null {
  const metrics = (summary as { metrics?: Record<string, unknown> } | undefined)?.metrics;
  if (!metrics || typeof metrics !== "object") return null;

  const reqs = metrics.http_reqs as { values?: { count?: number } } | undefined;
  const failedRate = metrics.http_req_failed as { values?: { passes?: number; fails?: number } } | undefined;
  const duration = metrics.http_req_duration as
    | { values?: { avg?: number; "p(95)"?: number; "p(99)"?: number; max?: number } }
    | undefined;
  const dropped = metrics.dropped_iterations as { values?: { count?: number } } | undefined;

  // Attachment uploads' File-element setup requests are not measured requests (scriptTemplates.ts,
  // ATTACHMENT_SETUP_TAG); main.js declares them as submetrics so they can be taken back out here.
  // k6's latency percentiles cannot be un-mixed the same way — the streamed samples, which never
  // include setup requests, stay the source of the run's latency figures.
  const setupReqs = metrics[`http_reqs{kaigara_setup:${ATTACHMENT_SETUP_TAG}}`] as { values?: { count?: number } } | undefined;
  const setupFailed = metrics[`http_req_failed{kaigara_setup:${ATTACHMENT_SETUP_TAG}}`] as { values?: { passes?: number } } | undefined;

  const requests = Math.max(0, (reqs?.values?.count ?? 0) - (setupReqs?.values?.count ?? 0));
  // k6's http_req_failed is a Rate: `passes` counts the requests that *did* fail the expectation.
  const failed = Math.max(0, (failedRate?.values?.passes ?? 0) - (setupFailed?.values?.passes ?? 0));

  return {
    requests,
    failed,
    durationMs: {
      avg: duration?.values?.avg,
      p95: duration?.values?.["p(95)"],
      p99: duration?.values?.["p(99)"],
      max: duration?.values?.max,
    },
    droppedRequests: dropped?.values?.count,
  };
}
