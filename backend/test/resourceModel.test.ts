import test from "node:test";
import assert from "node:assert/strict";

import { ConstantShape, Load, LoadTimeline, RampShape, RandomizedGenerator, RequestComposition, RequestSpec, Track, type MachineProfile } from "@kaigara/shared-types";

import { planTimeline } from "../src/engines/k6/compileTimeline.ts";
import { estimateResources, machineProfile, sampleBusyCores } from "../src/engines/k6/resourceModel.ts";

/** The machine the cost model was calibrated on, idle. */
const M1_PRO: MachineProfile = {
  platform: "darwin",
  cpuModel: "Apple M1 Pro",
  logicalCores: 8,
  totalMemoryBytes: 32 * 2 ** 30,
  freeMemoryBytes: 16 * 2 ** 30,
  loadAverage1m: 0,
  ephemeralPorts: 16_384,
  workerBudget: 13_926,
  workerBudgetLimitedBy: "ports",
};

function constant(ratePerSec: number, durationSeconds = 60, startSeconds = 0, id = "l1"): Load {
  return new Load({
    id,
    startSeconds,
    durationSeconds,
    shape: new ConstantShape({ ratePerSec }),
    requests: new RequestComposition([new RequestSpec({ id: "r", operation: "create", target: "shell", weight: 1, generator: new RandomizedGenerator({ sizeBytes: 64 }) })]),
  });
}

function estimate(loads: Load[], timeoutSeconds: number, machine = M1_PRO, baseUrl = "https://aas.example.org/api/v3") {
  const timeline = new LoadTimeline({ totalDurationSeconds: 600, tracks: loads.map((load, i) => new Track({ id: `t${i}`, label: `t${i}`, loads: [load] })) });
  const { plan } = planTimeline(timeline, { target: { baseUrl, timeoutSeconds, headers: {} }, machine });
  return estimateResources(plan, machine);
}

test("reproduces the measured 1k req/s at 1 s timeout: ~0.6 cores, ~0.5 GB, nothing capped", () => {
  const result = estimate([constant(1000)], 1);
  assert.equal(result.peakRequestsPerSecond, 1000);
  assert.deepEqual(result.workers, { needed: 1100, planned: 1100, limitedBy: null, dropFreeUpToLatencySeconds: 1 });
  assert.ok(result.cpu.cores > 0.5 && result.cpu.cores < 0.7, `cpu ${result.cpu.cores}`);
  assert.ok(result.memory.bytes > 0.4 * 2 ** 30 && result.memory.bytes < 0.6 * 2 ** 30, `memory ${result.memory.bytes}`);
  assert.equal(result.verdict, "ok");
});

test("10k req/s at 1 s overloads the calibration machine", () => {
  const result = estimate([constant(10_000)], 1);
  assert.ok(result.cpu.cores > 8, `cpu ${result.cpu.cores}`);
  assert.equal(result.verdict, "overloaded");
  assert.match(result.notes[0], /not the server/);
});

test("a pool beyond the port budget is reported as capped, with the latency it still covers", () => {
  const result = estimate([constant(5000)], 5);
  assert.equal(result.workers.needed, 27_500);
  assert.equal(result.workers.planned, 13_926);
  assert.equal(result.workers.limitedBy, "ports");
  assert.ok(Math.abs(result.workers.dropFreeUpToLatencySeconds - 13_926 / 5000) < 0.001);
  assert.ok(result.notes.some((note) => /capped at 13,926/.test(note)));
});

test("the peak is the busiest moment across overlapping loads, not the sum of every load", () => {
  const ramp = new Load({
    id: "ramp",
    startSeconds: 30,
    durationSeconds: 30,
    shape: new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 300 }),
    requests: constant(1).requests,
  });
  const result = estimate([constant(200, 60, 0, "a"), ramp, constant(500, 10, 100, "b")], 1);
  // 200 + the ramp's top 300 just before both end at 60 s; the later 500 runs alone.
  assert.equal(result.peakRequestsPerSecond, 500);
  assert.ok(result.peakAtSeconds === 60 || result.peakAtSeconds === 100, `peak at ${result.peakAtSeconds}`);
});

test("other work on the machine and a local target are taken into account", () => {
  const busy = { ...M1_PRO, loadAverage1m: 6 };
  const result = estimate([constant(3000)], 1, busy, "http://localhost:8081/api/v3");
  assert.equal(result.cpu.freeCores, 2);
  assert.notEqual(result.verdict, "ok");
  assert.ok(result.notes.some((note) => /target runs on this machine/.test(note)));
});

test("machineProfile reads a sane budget from this machine", () => {
  const machine = machineProfile();
  assert.ok(machine.logicalCores >= 1);
  assert.ok(machine.ephemeralPorts > 1000);
  assert.ok(machine.workerBudget >= 1 && machine.workerBudget <= machine.ephemeralPorts);
});

test("sampled busy cores win over an inflated load average", () => {
  const result = estimate([constant(1000)], 1, { ...M1_PRO, loadAverage1m: 13.5, busyCores: 2 });
  assert.equal(result.cpu.freeCores, 6);
  assert.equal(result.verdict, "ok");
});

test("sampleBusyCores stays within the machine", async () => {
  const busy = await sampleBusyCores(50);
  assert.ok(busy >= 0 && busy <= machineProfile().logicalCores, `busy ${busy}`);
});
