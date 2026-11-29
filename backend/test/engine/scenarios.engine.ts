/**
 * Tier 3 — whole scenarios: several tracks, several phases, run end to end, and the run's own
 * control surface (stop, metrics, expectations from the plan).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BellShape, ConstantShape, IndividualShape, RampShape, SineShape, SpikeShape } from "@kaigara/shared-types";

import { load, spec, timelineOf, track } from "../support/builders.ts";
import { runOnEngine, timesOf } from "../support/engineHarness.ts";
import { assertMatchesLoads, expectedTotal, TOLERANCE, type ExpectedLoad } from "../support/expectations.ts";

describe("scenarios on k6", { concurrency: 2 }, () => {
  it("a multi-track 'daily pattern' produces the sum of its authored shapes, per target", async () => {
    const baseline = new ConstantShape({ ratePerSec: 8 });
    const wave = new SineShape({ baseRatePerSec: 15, amplitudeRatePerSec: 10, direction: "rise" });
    const peak = new BellShape({ peakRatePerSec: 30 });
    const burst = new SpikeShape({ magnitudeRatePerSec: 25 });
    const warmup = new IndividualShape({ requestCount: 8 });

    const shellLoads: ExpectedLoad[] = [
      { shape: baseline, startSeconds: 0, durationSeconds: 24 },
      { shape: peak, startSeconds: 6, durationSeconds: 12 },
      { shape: warmup, startSeconds: 2, durationSeconds: 0 },
    ];
    const submodelLoads: ExpectedLoad[] = [
      { shape: wave, startSeconds: 4, durationSeconds: 14 },
      { shape: burst, startSeconds: 14, durationSeconds: 0 },
    ];

    const timeline = timelineOf(
      28,
      track(
        "shells",
        load("baseline", 0, 24, baseline, spec("c1", "create", "shell")),
        load("peak", 6, 12, peak, spec("c2", "create", "shell")),
        load("warmup", 2, 0, warmup, spec("c3", "create", "shell")),
      ),
      track(
        "submodels",
        load("wave", 4, 14, wave, spec("c4", "create", "submodel")),
        load("burst", 14, 0, burst, spec("c5", "create", "submodel")),
      ),
    );
    const run = await runOnEngine(timeline);
    assert.equal(run.view.status, "completed", run.view.error ?? "");

    assertMatchesLoads("shells", timesOf(run, (r) => r.collection === "shells"), shellLoads);
    assertMatchesLoads("submodels", timesOf(run, (r) => r.collection === "submodels"), submodelLoads);
    assertMatchesLoads("aggregate", timesOf(run), [...shellLoads, ...submodelLoads]);

    const observed = run.requests.length;
    const planned = run.view.plan.expectedRequests;
    assert.ok(Math.abs(observed - planned) <= TOLERANCE.count * planned + TOLERANCE.slackRequests, `the plan promised ${planned} requests, the server saw ${observed}`);
    assert.equal(run.view.metrics.requests, run.all.length, "k6's request count disagrees with the server's log");
    assert.equal(run.view.metrics.failed, 0);
  });

  it("a create → read → update → delete lifecycle runs its phases in order, each against the previous phase's entities", async () => {
    const phase = (id: string, start: number, count: number, operation: "create" | "read" | "update" | "delete") =>
      load(id, start, 0, new IndividualShape({ requestCount: count }), spec(id, operation, "shell"));
    const timeline = timelineOf(
      34,
      track(
        "lifecycle",
        phase("create", 0, 12, "create"),
        phase("read", 8, 12, "read"),
        phase("update", 16, 12, "update"),
        phase("delete", 24, 12, "delete"),
      ),
    );
    const run = await runOnEngine(timeline);
    assert.equal(run.view.status, "completed", run.view.error ?? "");

    const byOperation = (operation: string) => run.requests.filter((r) => r.operation === operation);
    const created = new Set(byOperation("create").map((r) => r.entityId));
    assert.equal(created.size, 12);
    for (const [operation, start] of [["read", 8], ["update", 16], ["delete", 24]] as const) {
      const requests = byOperation(operation);
      assert.equal(requests.length, 12, `${operation} count`);
      assert.ok(requests.every((r) => r.t >= start - TOLERANCE.seconds && r.t <= start + 6 + TOLERANCE.seconds), `${operation} outside its phase`);
      assert.ok(requests.every((r) => created.has(r.entityId)), `${operation} addressed an unknown entity`);
      assert.ok(requests.every((r) => r.status < 400), `${operation} failed against an entity that should exist`);
    }
    assert.equal(run.view.metrics.failed, 0);
  });

  it("a stop request ends the traffic promptly and marks the run stopped", async () => {
    const timeline = timelineOf(
      40,
      track("t", load("long", 0, 40, new ConstantShape({ ratePerSec: 20 }), spec("create", "create", "shell"))),
    );
    let stoppedAt = 0;
    const run = await runOnEngine(timeline, {
      during: async ({ runs, view, t0Ms }) => {
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, t0Ms + 5000 - Date.now())));
        stoppedAt = (Date.now() - t0Ms) / 1000;
        await runs.stop(view.id);
      },
    });

    assert.equal(run.view.status, "stopped");
    assert.ok(run.requests.length > 0, "traffic should have flowed before the stop");
    const last = Math.max(...timesOf(run));
    assert.ok(last <= stoppedAt + 1, `requests continued until ${last.toFixed(1)}s, stop was issued at ${stoppedAt.toFixed(1)}s`);
    assert.ok(run.requests.length < expectedTotal([{ shape: new ConstantShape({ ratePerSec: 20 }), startSeconds: 0, durationSeconds: 40 }]) / 2);
  });

  it("reports the plan's expectation for the whole timeline within tolerance of what arrives", async () => {
    const ramp = new RampShape({ direction: "up", fromRatePerSec: 5, toRatePerSec: 45 });
    const timeline = timelineOf(16, track("t", load("ramp", 0, 12, ramp, spec("create", "create", "shell"))));
    const run = await runOnEngine(timeline);
    assert.equal(run.view.status, "completed", run.view.error ?? "");
    const expected = expectedTotal([{ shape: ramp, startSeconds: 0, durationSeconds: 12 }]);
    const planned = run.view.plan.expectedRequests;
    assert.ok(Math.abs(planned - expected) <= TOLERANCE.count * expected, `plan promises ${planned}, the metamodel integrates to ${expected.toFixed(0)}`);
  });
});
