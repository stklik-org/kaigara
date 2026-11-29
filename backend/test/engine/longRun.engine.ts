/**
 * Long-running executions: a minute of back-to-back shapes, and two minutes of parallel, overlapping
 * loads. `assertMatchesLoads` checks every 1 s, 2 s and 5 s window as well as the cumulative curve, so
 * a drift or a stall in the middle of a run cannot hide behind the right total at the end.
 *
 * Full variant only (about 3 minutes).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BellShape, ConstantShape, IndividualShape, RampShape, SineShape, SpikeShape } from "@kaigara/shared-types";

import { load, spec, timelineOf, track } from "../support/builders.ts";
import { runOnEngine, timesOf } from "../support/engineHarness.ts";
import { assertMatchesLoads, TOLERANCE, type ExpectedLoad } from "../support/expectations.ts";

const smoke = process.env.KAIGARA_ENGINE_SUITE === "smoke";

describe("long runs on k6", { concurrency: 2, skip: smoke && "full variant only" }, () => {
  it("one minute: ramp up, hold, sine, ramp down, back to back on one stream", async () => {
    const up = new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 40 });
    const hold = new ConstantShape({ ratePerSec: 40 });
    const wave = new SineShape({ baseRatePerSec: 30, amplitudeRatePerSec: 20, direction: "rise" });
    const down = new RampShape({ direction: "down", fromRatePerSec: 40, toRatePerSec: 0 });
    const loads: ExpectedLoad[] = [
      { shape: up, startSeconds: 0, durationSeconds: 15 },
      { shape: hold, startSeconds: 15, durationSeconds: 15 },
      { shape: wave, startSeconds: 30, durationSeconds: 15 },
      { shape: down, startSeconds: 45, durationSeconds: 15 },
    ];
    const timeline = timelineOf(
      64,
      track(
        "t",
        load("up", 0, 15, up, spec("c1", "create", "shell")),
        load("hold", 15, 15, hold, spec("c2", "create", "shell")),
        load("wave", 30, 15, wave, spec("c3", "create", "shell")),
        load("down", 45, 15, down, spec("c4", "create", "shell")),
      ),
    );
    const run = await runOnEngine(timeline);
    assert.equal(run.view.status, "completed", run.view.error ?? "");
    assertMatchesLoads("one minute", timesOf(run), loads);
    assert.equal(run.view.metrics.requests, run.all.length, "k6's request count disagrees with the server's log");
    assert.equal(run.view.metrics.failed, 0);
  });

  it("one minute: every shape kind, side by side on its own track", async () => {
    const bell = new BellShape({ peakRatePerSec: 40 });
    const wave = new SineShape({ baseRatePerSec: 20, amplitudeRatePerSec: 15, direction: "fall" });
    const slope = new RampShape({ direction: "up", fromRatePerSec: 5, toRatePerSec: 35 });
    const flat = new ConstantShape({ ratePerSec: 12 });
    const burst = new SpikeShape({ magnitudeRatePerSec: 30 });
    const batch = new IndividualShape({ requestCount: 25 });

    const streams: Record<string, ExpectedLoad[]> = {
      shells: [
        { shape: bell, startSeconds: 0, durationSeconds: 40 },
        { shape: flat, startSeconds: 10, durationSeconds: 50 },
      ],
      submodels: [
        { shape: wave, startSeconds: 5, durationSeconds: 40 },
        { shape: slope, startSeconds: 20, durationSeconds: 35 },
        { shape: burst, startSeconds: 30, durationSeconds: 0 },
        { shape: batch, startSeconds: 50, durationSeconds: 0 },
      ],
    };
    const timeline = timelineOf(
      64,
      track(
        "shells",
        load("bell", 0, 40, bell, spec("s1", "create", "shell")),
        load("flat", 10, 50, flat, spec("s2", "create", "shell")),
      ),
      track(
        "submodels",
        load("wave", 5, 40, wave, spec("m1", "create", "submodel")),
        load("slope", 20, 35, slope, spec("m2", "create", "submodel")),
        load("burst", 30, 0, burst, spec("m3", "create", "submodel")),
        load("batch", 50, 0, batch, spec("m4", "create", "submodel")),
      ),
    );
    const run = await runOnEngine(timeline);
    assert.equal(run.view.status, "completed", run.view.error ?? "");
    assertMatchesLoads("shells", timesOf(run, (r) => r.collection === "shells"), streams.shells);
    assertMatchesLoads("submodels", timesOf(run, (r) => r.collection === "submodels"), streams.submodels);
    assertMatchesLoads("aggregate", timesOf(run), [...streams.shells, ...streams.submodels]);
    assert.equal(run.view.metrics.failed, 0);
  });

  it("two minutes: parallel, overlapping loads with mixed request types, per target and in aggregate", async () => {
    const base = new ConstantShape({ ratePerSec: 15 });
    const swell = new BellShape({ peakRatePerSec: 45 });
    const tide = new SineShape({ baseRatePerSec: 25, amplitudeRatePerSec: 15, direction: "rise" });
    const climb = new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 30 });
    const fall = new RampShape({ direction: "down", fromRatePerSec: 30, toRatePerSec: 5 });
    const burstA = new SpikeShape({ magnitudeRatePerSec: 40 });
    const burstB = new SpikeShape({ magnitudeRatePerSec: 25 });
    const batch = new IndividualShape({ requestCount: 30 });

    const shells: ExpectedLoad[] = [
      { shape: base, startSeconds: 0, durationSeconds: 120 },
      { shape: swell, startSeconds: 20, durationSeconds: 50 },
      { shape: tide, startSeconds: 60, durationSeconds: 50 },
      { shape: burstA, startSeconds: 45, durationSeconds: 0 },
      { shape: batch, startSeconds: 100, durationSeconds: 0 },
    ];
    // The mixed load puts 2/3 of its rate on submodels, the rest on shells.
    const mixedStart = 10;
    const mixedDuration = 90;
    const mixedShells: ExpectedLoad = { shape: climb, startSeconds: mixedStart, durationSeconds: mixedDuration, share: 1 / 3 };
    const mixedSubmodels: ExpectedLoad = { shape: climb, startSeconds: mixedStart, durationSeconds: mixedDuration, share: 2 / 3 };
    const submodels: ExpectedLoad[] = [
      mixedSubmodels,
      { shape: fall, startSeconds: 70, durationSeconds: 45 },
      { shape: burstB, startSeconds: 80, durationSeconds: 0 },
    ];

    const timeline = timelineOf(
      124,
      track(
        "shells",
        load("base", 0, 120, base, spec("a1", "create", "shell")),
        load("swell", 20, 50, swell, spec("a2", "create", "shell")),
        load("tide", 60, 50, tide, spec("a3", "create", "shell")),
        load("burstA", 45, 0, burstA, spec("a4", "create", "shell")),
        load("batch", 100, 0, batch, spec("a5", "create", "shell")),
      ),
      track(
        "mixed",
        load("climb", mixedStart, mixedDuration, climb, spec("b1", "create", "shell", 1), spec("b2", "create", "submodel", 2)),
      ),
      track(
        "submodels",
        load("fall", 70, 45, fall, spec("c1", "create", "submodel")),
        load("burstB", 80, 0, burstB, spec("c2", "create", "submodel")),
      ),
    );
    const run = await runOnEngine(timeline, { graceSeconds: 90 });
    assert.equal(run.view.status, "completed", run.view.error ?? "");

    assertMatchesLoads("shells", timesOf(run, (r) => r.collection === "shells"), [...shells, mixedShells]);
    assertMatchesLoads("submodels", timesOf(run, (r) => r.collection === "submodels"), submodels);
    assertMatchesLoads("aggregate", timesOf(run), [...shells, mixedShells, ...submodels]);

    const planned = run.view.plan.expectedRequests;
    assert.ok(Math.abs(run.requests.length - planned) <= TOLERANCE.count * planned, `the plan promised ${planned}, the server saw ${run.requests.length}`);
    assert.equal(run.view.metrics.requests, run.all.length, "k6's request count disagrees with the server's log");
    assert.equal(run.view.metrics.failed, 0);
    const ids = run.requests.map((r) => r.entityId);
    assert.equal(new Set(ids).size, ids.length, "minted ids must stay unique across two minutes of overlapping loads");
  });

  it("two minutes: a create/read/delete workload ticking along under a steady background load", async () => {
    const background = new ConstantShape({ ratePerSec: 20 });
    const seed = new IndividualShape({ requestCount: 40 });
    const reads = new RampShape({ direction: "up", fromRatePerSec: 5, toRatePerSec: 30 });
    const readsLate = new ConstantShape({ ratePerSec: 30 });
    const cleanup = new IndividualShape({ requestCount: 40 });

    const timeline = timelineOf(
      124,
      track("background", load("background", 0, 120, background, spec("bg", "create", "submodel"))),
      track(
        "lifecycle",
        load("seed", 5, 0, seed, spec("create", "create", "shell")),
        load("reads", 15, 50, reads, spec("read", "read", "shell")),
        load("reads-late", 65, 40, readsLate, spec("read2", "read", "shell")),
        load("cleanup", 110, 0, cleanup, spec("delete", "delete", "shell")),
      ),
    );
    const run = await runOnEngine(timeline, { graceSeconds: 90 });
    assert.equal(run.view.status, "completed", run.view.error ?? "");

    const op = (name: string) => (r: { operation: string }) => r.operation === name;
    const readRequests = run.requests.filter(op("read"));
    assertMatchesLoads("background", timesOf(run, (r) => r.collection === "submodels"), [{ shape: background, startSeconds: 0, durationSeconds: 120 }]);
    assertMatchesLoads("creates", timesOf(run, op("create")), [
      { shape: background, startSeconds: 0, durationSeconds: 120 },
      { shape: seed, startSeconds: 5, durationSeconds: 0 },
    ]);
    assertMatchesLoads("reads", readRequests.map((r) => r.t), [
      { shape: reads, startSeconds: 15, durationSeconds: 50 },
      { shape: readsLate, startSeconds: 65, durationSeconds: 40 },
    ]);

    const created = new Set(run.requests.filter((r) => r.operation === "create" && r.collection === "shells").map((r) => r.entityId));
    assert.equal(created.size, 40);
    assert.ok(readRequests.every((r) => created.has(r.entityId) && r.status === 200), "a read missed the created corpus");
    assert.ok(run.requests.filter(op("delete")).every((r) => created.has(r.entityId)), "a delete addressed an unknown entity");
    assert.equal(run.view.metrics.failed, 0);
  });
});
