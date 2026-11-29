/**
 * What a run is expected to cost the machine Kaigara's load generator runs on — the Run screen's
 * hover help on its **Run** button (`POST /api/runs/estimate`).
 *
 * "Workers" are the load generator's concurrent request slots (k6 VUs). The backend sizes them
 * so that a worker is free for every scheduled request even when the server answers only at the
 * request timeout — so a dropped request can only mean the server was slower than the timeout —
 * unless this machine cannot hold that many, in which case `workers.limitedBy` says why.
 */

/** The machine the orchestrator (and so the load generator) runs on, read when asked. */
export interface MachineProfile {
  platform: string;
  cpuModel: string;
  logicalCores: number;
  totalMemoryBytes: number;
  freeMemoryBytes: number;
  /** One-minute load average, as the OS reports it (`0` where it does not). */
  loadAverage1m: number;
  /** Cores other work is actually using, sampled from CPU times when the estimate was made. Absent
   *  where it was not sampled; the load average stands in then. */
  busyCores?: number;
  /** Size of the OS's ephemeral port range: the ceiling on concurrent connections to one target. */
  ephemeralPorts: number;
  /** The most workers this machine is allowed to hold at once (ports and memory budget). */
  workerBudget: number;
  workerBudgetLimitedBy: "ports" | "memory";
}

export type ResourceVerdict = "ok" | "tight" | "overloaded";

export interface RunResourceEstimate {
  machine: MachineProfile;
  /** The request timeout the workers were sized against. */
  timeoutSeconds: number;
  /** Highest total scheduled request rate across all loads, and when (seconds into the run). */
  peakRequestsPerSecond: number;
  peakAtSeconds: number;
  workers: {
    /** Workers needed at the busiest moment for a drop-free run at full timeout latency. */
    needed: number;
    /** Workers actually planned at that moment (≤ `machine.workerBudget`). */
    planned: number;
    /** Set when `planned < needed`: what capped it. */
    limitedBy: "ports" | "memory" | null;
    /** The server latency up to which the planned pool still cannot run dry at the peak rate —
     *  `planned / peak rate`. Equals the timeout when nothing was capped. */
    dropFreeUpToLatencySeconds: number;
  };
  cpu: {
    /** Cores the load generator (k6 plus Kaigara's result parsing) is expected to use at the peak. */
    cores: number;
    percentOfMachine: number;
    /** Cores not already busy with other work right now (`logicalCores − busyCores`). */
    freeCores: number;
  };
  memory: { bytes: number; percentOfMachine: number };
  /** k6's per-request result stream plus the captured exchanges, written to the run's folder. */
  disk: { bytesPerSecondAtPeak: number; totalBytes: number };
  /** Time to start every worker before the first request — outside the measured window. */
  startupSeconds: number;
  verdict: ResourceVerdict;
  /** Plain-language caveats, most important first. */
  notes: string[];
  /** Where the per-request and per-worker costs come from. */
  calibration: string;
}
