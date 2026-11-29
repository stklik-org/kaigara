/**
 * What k6 costs the machine it runs on, and how many workers (VUs) that machine can hold.
 *
 * Two jobs:
 *  - `machineProfile()` — the worker budget `compileTimeline.ts` caps its pools at. Pools are
 *    sized for a drop-free run at full timeout latency (`rate × timeout`), which at high rates or
 *    long timeouts asks for more concurrent connections than one machine has ephemeral ports, or
 *    more memory than it should hand one process.
 *  - `estimateResources()` — the Run screen's hover estimate: peak rate, workers, CPU, memory,
 *    disk and start-up time for a compiled plan on this machine.
 *
 * The cost constants were measured on an Apple M1 Pro (8 cores, 32 GB, k6 v2.1.0) on 2026-11-29,
 * running Kaigara-generated create-shell scripts (64-byte bodies) with the adapter's own `k6 run`
 * flags against a local stub answering at 90 % of the timeout — every worker busy, the worst case
 * for the generator. Larger payloads cost more per request; a slower CPU more per request too.
 */

import { availableParallelism, cpus, freemem, loadavg, platform, totalmem } from "node:os";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { MachineProfile, ResourceVerdict, RunResourceEstimate } from "@kaigara/shared-types";
import { k6DurationToSeconds, timeUnitSeconds, type K6Plan, type PlannedExecutor } from "./k6Plan.ts";

// --- Calibration -------------------------------------------------------------------------------

/** k6 CPU per request: a base cost plus a per-worker overhead (scheduling and GC grow with the
 *  pool) — 0.52 ms/request at 1.1 k workers, ~0.9 ms at 11 k. */
const CPU_MS_PER_REQUEST_BASE = 0.5;
const CPU_MS_PER_REQUEST_PER_1K_WORKERS = 0.035;
/** Kaigara's own parsing of k6's result stream (`K6OutputParser`), per request. */
const ORCHESTRATOR_CPU_MS_PER_REQUEST = 0.025;
/** k6 resident memory: a fixed base plus one JS runtime per worker. */
const K6_BASE_MEMORY_BYTES = 60 * 2 ** 20;
const MEMORY_BYTES_PER_WORKER = 0.4 * 2 ** 20;
/** `--out json` metric points (~4.5 KB) plus a captured exchange line (~1 KB), per request. */
const DISK_BYTES_PER_REQUEST = 5.5 * 1024;
/** Initialising one preallocated worker before t=0. */
const STARTUP_SECONDS_PER_WORKER = 0.00015;

export const CALIBRATION =
  "Measured on an Apple M1 Pro (8 cores, 32 GB, k6 v2.1.0) with small create-shell requests and every worker busy; larger payloads or a slower CPU cost more.";

// --- Budget ------------------------------------------------------------------------------------

/** Share of the ephemeral port range a run may hold open at once. The rest covers sockets still in
 *  TIME_WAIT from a previous run (~30 s on macOS) and whatever else the machine is connected to —
 *  a back-to-back run that hits the full range fails with "can't assign requested address". */
const PORT_SHARE = 0.85;
/** Share of physical memory the k6 process may grow to. */
const MEMORY_SHARE = 0.5;
/** Pool size is `rate × timeout × this` — headroom over the strict Little's-law bound for k6's own
 *  scheduling jitter. */
export const WORKER_HEADROOM = 1.1;
/** macOS's default range (49152–65535); used when the OS cannot be asked. */
const FALLBACK_EPHEMERAL_PORTS = 16_384;

let cachedPorts: number | undefined;

/** Size of the OS's ephemeral port range — read once, it does not change while we run. */
function ephemeralPorts(): number {
  if (cachedPorts !== undefined) return cachedPorts;
  let ports = FALLBACK_EPHEMERAL_PORTS;
  try {
    if (platform() === "darwin") {
      const read = (name: string) => Number(execFileSync("sysctl", ["-n", name], { encoding: "utf8", timeout: 2000 }).trim());
      const first = read("net.inet.ip.portrange.first");
      const last = read("net.inet.ip.portrange.last");
      if (Number.isFinite(first) && Number.isFinite(last) && last > first) ports = last - first + 1;
    } else if (platform() === "linux") {
      const [first, last] = readFileSync("/proc/sys/net/ipv4/ip_local_port_range", "utf8").trim().split(/\s+/).map(Number);
      if (Number.isFinite(first) && Number.isFinite(last) && last > first) ports = last - first + 1;
    }
  } catch {
    // Keep the fallback: an estimate with a conservative port range beats no estimate.
  }
  cachedPorts = ports;
  return ports;
}

/** The machine as it is right now — cores, memory, current load and the worker budget. */
export function machineProfile(): MachineProfile {
  const total = totalmem();
  const ports = ephemeralPorts();
  const byPorts = Math.floor(ports * PORT_SHARE);
  const byMemory = Math.floor((total * MEMORY_SHARE - K6_BASE_MEMORY_BYTES) / MEMORY_BYTES_PER_WORKER);
  return {
    platform: platform(),
    cpuModel: cpus()[0]?.model?.trim() || "unknown CPU",
    logicalCores: availableParallelism(),
    totalMemoryBytes: total,
    freeMemoryBytes: freemem(),
    loadAverage1m: loadavg()[0] ?? 0,
    ephemeralPorts: ports,
    workerBudget: Math.max(1, Math.min(byPorts, byMemory)),
    workerBudgetLimitedBy: byPorts <= byMemory ? "ports" : "memory",
  };
}

/**
 * Cores actually busy right now, sampled from the kernel's per-core CPU times over `ms`. The load
 * average is a poor stand-in on macOS: it counts threads waiting to run, so a burst of short jobs
 * reads as "13 of 8 cores busy" while half the machine sits idle.
 */
export async function sampleBusyCores(ms = 250): Promise<number> {
  const totals = () =>
    cpus().reduce(
      (sum, cpu) => {
        const { user, nice, sys, irq, idle } = cpu.times;
        return { busy: sum.busy + user + nice + sys + irq, all: sum.all + user + nice + sys + irq + idle };
      },
      { busy: 0, all: 0 },
    );
  const before = totals();
  await new Promise((resolve) => setTimeout(resolve, ms));
  const after = totals();
  const share = (after.busy - before.busy) / Math.max(1, after.all - before.all);
  return Math.max(0, Math.min(1, share)) * availableParallelism();
}

/** Workers for a drop-free run: enough that a worker is free for every scheduled request even
 *  when each one takes the full timeout. */
export function workersForDropFreeRun(peakRatePerSec: number, timeoutSeconds: number): number {
  // The epsilon keeps float noise (120 × 30 × 1.1 = 3960.0000000000005) from adding a worker.
  return Math.max(1, Math.ceil(Math.max(0, peakRatePerSec) * Math.max(0, timeoutSeconds) * WORKER_HEADROOM - 1e-6));
}

// --- Plan arithmetic ---------------------------------------------------------------------------

/** One executor's scheduled rate (req/s) at `t` seconds after its own start. */
function rateAt(executor: PlannedExecutor, t: number): number {
  if (t < 0) return 0;
  switch (executor.executor) {
    case "shared-iterations":
      return 0;
    case "constant-arrival-rate":
      return t < k6DurationToSeconds(executor.duration) ? executor.rate / timeUnitSeconds(executor.timeUnit) : 0;
    case "ramping-arrival-rate": {
      const unit = timeUnitSeconds(executor.timeUnit);
      let from = executor.startRate;
      let elapsed = 0;
      for (const stage of executor.stages) {
        const seconds = k6DurationToSeconds(stage.duration);
        if (t < elapsed + seconds) return (from + ((stage.target - from) * (t - elapsed)) / Math.max(seconds, 1e-9)) / unit;
        elapsed += seconds;
        from = stage.target;
      }
      return 0;
    }
  }
}

/** Seconds (relative to the executor's start) where its rate can change slope or jump. */
function breakpoints(executor: PlannedExecutor): number[] {
  switch (executor.executor) {
    case "shared-iterations":
      return [0];
    case "constant-arrival-rate":
      return [0, k6DurationToSeconds(executor.duration)];
    case "ramping-arrival-rate": {
      const points = [0];
      for (const stage of executor.stages) points.push(points[points.length - 1] + k6DurationToSeconds(stage.duration));
      return points;
    }
  }
}

function workersOf(executor: PlannedExecutor): number {
  return executor.executor === "shared-iterations" ? executor.vus : executor.maxVUs;
}

interface ScheduledExecutor {
  startSeconds: number;
  /** When its workers are released: the end of its window plus the timeout an in-flight request
   *  may still take (k6 keeps them through the graceful stop). */
  releaseSeconds: number;
  executor: PlannedExecutor;
}

/** Highest summed request rate, and when. The sum of piecewise-linear rates is piecewise linear,
 *  so its maximum sits on a breakpoint — checked from both sides, since constant loads jump. */
export function peakRate(scheduled: ScheduledExecutor[]): { ratePerSec: number; atSeconds: number } {
  const times = new Set<number>();
  for (const s of scheduled) for (const point of breakpoints(s.executor)) times.add(s.startSeconds + point);
  let best = { ratePerSec: 0, atSeconds: 0 };
  for (const time of times) {
    for (const t of [time - 1e-6, time + 1e-6]) {
      const total = scheduled.reduce((sum, s) => sum + rateAt(s.executor, t - s.startSeconds), 0);
      if (total > best.ratePerSec + 1e-9) best = { ratePerSec: total, atSeconds: Math.max(0, time) };
    }
  }
  return best;
}

/** Most workers held at once — what k6 itself initialises, since it sizes the shared pool by the
 *  scenarios that overlap in time. Every change happens at some executor's start. */
export function peakWorkers(scheduled: ScheduledExecutor[], workers: (s: ScheduledExecutor) => number = (s) => workersOf(s.executor)): number {
  let peak = 0;
  for (const at of scheduled) {
    const held = scheduled
      .filter((s) => s.startSeconds <= at.startSeconds && at.startSeconds < s.releaseSeconds)
      .reduce((sum, s) => sum + workers(s), 0);
    peak = Math.max(peak, held);
  }
  return peak;
}

export function scheduledExecutors(plan: K6Plan): ScheduledExecutor[] {
  const timeout = plan.target.timeoutSeconds;
  return plan.loads.flatMap((load) =>
    load.scripts.map((script) => ({
      startSeconds: script.startSeconds,
      releaseSeconds: script.endSeconds + timeout,
      executor: script.executor,
    })),
  );
}

// --- Estimate ----------------------------------------------------------------------------------

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

function isLocal(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname;
    return host === "localhost" || host === "::1" || host === "[::1]" || host.startsWith("127.") || host === "0.0.0.0";
  } catch {
    return false;
  }
}

/** The Run screen's hover estimate for a compiled plan on this machine. */
export function estimateResources(plan: K6Plan, machine: MachineProfile = machineProfile()): RunResourceEstimate {
  const timeout = plan.target.timeoutSeconds;
  const scheduled = scheduledExecutors(plan);
  const peak = peakRate(scheduled);

  // "Needed": what each arrival-rate script would get with no machine budget at all.
  const needed = peakWorkers(scheduled, (s) =>
    s.executor.executor === "shared-iterations"
      ? s.executor.vus
      : workersForDropFreeRun(Math.max(...breakpoints(s.executor).map((p) => Math.max(rateAt(s.executor, p - 1e-6), rateAt(s.executor, p + 1e-6)))), timeout),
  );
  const planned = peakWorkers(scheduled);
  const capped = planned < needed;

  const msPerRequest = CPU_MS_PER_REQUEST_BASE + (CPU_MS_PER_REQUEST_PER_1K_WORKERS * planned) / 1000 + ORCHESTRATOR_CPU_MS_PER_REQUEST;
  const cpuCores = (peak.ratePerSec * msPerRequest) / 1000;
  const freeCores = Math.max(0, machine.logicalCores - (machine.busyCores ?? machine.loadAverage1m));
  const memoryBytes = planned > 0 ? K6_BASE_MEMORY_BYTES + planned * MEMORY_BYTES_PER_WORKER : 0;
  const dropFreeUpTo = peak.ratePerSec > 0 ? Math.min(timeout, planned / peak.ratePerSec) : timeout;
  const local = isLocal(plan.target.baseUrl);

  const verdict: ResourceVerdict =
    cpuCores > freeCores || memoryBytes > machine.freeMemoryBytes + 0.25 * machine.totalMemoryBytes
      ? "overloaded"
      : cpuCores > 0.7 * freeCores || capped
        ? "tight"
        : "ok";

  const notes: string[] = [];
  if (cpuCores > freeCores) {
    notes.push(
      `The generator needs ~${round(cpuCores, 1)} cores at the peak but only ~${round(freeCores, 1)} are free — expect dropped requests caused by this machine, not the server.`,
    );
  } else if (cpuCores > 0.7 * freeCores) {
    notes.push(`The generator uses most of the free CPU at the peak; other work on this machine can cause drops that are not the server's.`);
  }
  if (capped) {
    notes.push(
      `Workers are capped at ${planned.toLocaleString("en")} by this machine's ${machine.workerBudgetLimitedBy === "ports" ? "ephemeral ports" : "memory budget"} (${needed.toLocaleString("en")} needed). Drops at the peak only prove a server limit while it answers within ${round(dropFreeUpTo, 2)} s — or lower the connection timeout.`,
    );
  }
  if (local) notes.push("The target runs on this machine, so its own CPU use comes out of the same cores.");
  if (planned > 0.5 * machine.ephemeralPorts) {
    notes.push("Leave ~30 s between heavy runs: sockets from the previous run hold ports for that long.");
  }

  return {
    machine,
    timeoutSeconds: timeout,
    peakRequestsPerSecond: round(peak.ratePerSec, 1),
    peakAtSeconds: round(peak.atSeconds, 1),
    workers: { needed, planned, limitedBy: capped ? machine.workerBudgetLimitedBy : null, dropFreeUpToLatencySeconds: round(dropFreeUpTo, 3) },
    cpu: { cores: round(cpuCores), percentOfMachine: round((100 * cpuCores) / machine.logicalCores, 0), freeCores: round(freeCores, 1) },
    memory: { bytes: Math.round(memoryBytes), percentOfMachine: round((100 * memoryBytes) / machine.totalMemoryBytes, 0) },
    disk: { bytesPerSecondAtPeak: Math.round(peak.ratePerSec * DISK_BYTES_PER_REQUEST), totalBytes: Math.round(plan.expectedRequests * DISK_BYTES_PER_REQUEST) },
    startupSeconds: round(planned * STARTUP_SECONDS_PER_WORKER, 1),
    verdict,
    notes,
    calibration: CALIBRATION,
  };
}
