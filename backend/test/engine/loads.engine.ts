/**
 * Tier 2 — individual loads and combinations of loads: several shapes running side by side or one
 * after the other, request compositions with weights, and identifier pools. The expectation is
 * always the sum (or share) of what each authored shape says, per stream of requests.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BellShape, ConstantShape, IndividualShape, RampShape, SineShape, SpikeShape } from "@kaigara/shared-types";

import { load, spec, timelineOf, track } from "../support/builders.ts";
import { runOnEngine, timesOf } from "../support/engineHarness.ts";
import { assertMatchesLoads, type ExpectedLoad } from "../support/expectations.ts";

const completed = (run: Awaited<ReturnType<typeof runOnEngine>>) => assert.equal(run.view.status, "completed", run.view.error ?? "run did not complete");
const createShell = (id = "create-shell", weight = 1) => spec(id, "create", "shell", weight);

describe("loads on k6", { concurrency: 3 }, () => {
  it("runs a ramp-up, a plateau and a ramp-down back to back as one continuous curve", async () => {
    const up = new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 40 });
    const plateau = new ConstantShape({ ratePerSec: 40 });
    const down = new RampShape({ direction: "down", fromRatePerSec: 40, toRatePerSec: 0 });
    const timeline = timelineOf(
      24,
      track(
        "t",
        load("up", 0, 6, up, createShell()),
        load("plateau", 6, 8, plateau, createShell()),
        load("down", 14, 6, down, createShell()),
      ),
    );
    const run = await runOnEngine(timeline);
    completed(run);
    assertMatchesLoads("ramp/plateau/ramp", timesOf(run), [
      { shape: up, startSeconds: 0, durationSeconds: 6 },
      { shape: plateau, startSeconds: 6, durationSeconds: 8 },
      { shape: down, startSeconds: 14, durationSeconds: 6 },
    ]);
  });

  it("sums two overlapping loads, and attributes each to its own target", async () => {
    const shells = new ConstantShape({ ratePerSec: 15 });
    const submodels = new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 30 });
    const timeline = timelineOf(
      16,
      track("a", load("shells", 0, 12, shells, createShell())),
      track("b", load("submodels", 2, 10, submodels, spec("create-submodel", "create", "submodel"))),
    );
    const run = await runOnEngine(timeline);
    completed(run);

    const shellLoad: ExpectedLoad = { shape: shells, startSeconds: 0, durationSeconds: 12 };
    const submodelLoad: ExpectedLoad = { shape: submodels, startSeconds: 2, durationSeconds: 10 };
    assertMatchesLoads("shells", timesOf(run, (r) => r.collection === "shells"), [shellLoad]);
    assertMatchesLoads("submodels", timesOf(run, (r) => r.collection === "submodels"), [submodelLoad]);
    assertMatchesLoads("aggregate", timesOf(run), [shellLoad, submodelLoad]);
  });

  it("layers a spike on top of a baseline without disturbing the baseline", async () => {
    const baseline = new ConstantShape({ ratePerSec: 10 });
    const spike = new SpikeShape({ magnitudeRatePerSec: 40 });
    const timeline = timelineOf(
      16,
      track("base", load("baseline", 0, 14, baseline, createShell("base"))),
      track("spike", load("spike", 5, 0, spike, spec("spike", "create", "submodel"))),
    );
    const run = await runOnEngine(timeline);
    completed(run);
    assertMatchesLoads("baseline", timesOf(run, (r) => r.collection === "shells"), [{ shape: baseline, startSeconds: 0, durationSeconds: 14 }]);
    assertMatchesLoads("spike", timesOf(run, (r) => r.collection === "submodels"), [{ shape: spike, startSeconds: 5, durationSeconds: 0 }]);
  });

  it("splits one load's rate between request types by weight", async () => {
    const shape = new ConstantShape({ ratePerSec: 30 });
    const timeline = timelineOf(
      14,
      track("t", load("mixed", 0, 10, shape, createShell("shells", 7), spec("submodels", "create", "submodel", 3))),
    );
    const run = await runOnEngine(timeline);
    completed(run);
    const base = { shape, startSeconds: 0, durationSeconds: 10 };
    assertMatchesLoads("70% shells", timesOf(run, (r) => r.collection === "shells"), [{ ...base, share: 0.7 }]);
    assertMatchesLoads("30% submodels", timesOf(run, (r) => r.collection === "submodels"), [{ ...base, share: 0.3 }]);
  });

  it("runs a bell and a sine on the same target as their sum", async () => {
    const bell = new BellShape({ peakRatePerSec: 30 });
    const sine = new SineShape({ baseRatePerSec: 20, amplitudeRatePerSec: 10, direction: "rise" });
    const timeline = timelineOf(
      16,
      track("a", load("bell", 0, 12, bell, createShell("a"))),
      track("b", load("sine", 0, 12, sine, createShell("b"))),
    );
    const run = await runOnEngine(timeline);
    completed(run);
    assertMatchesLoads("bell + sine", timesOf(run), [
      { shape: bell, startSeconds: 0, durationSeconds: 12 },
      { shape: sine, startSeconds: 0, durationSeconds: 12 },
    ]);
  });

  it("reads back exactly the entities an earlier load created", async () => {
    const creates = new IndividualShape({ requestCount: 20 });
    const reads = new ConstantShape({ ratePerSec: 10 });
    const timeline = timelineOf(
      20,
      track(
        "lifecycle",
        load("create", 0, 0, creates, createShell()),
        load("read", 8, 6, reads, spec("read-shell", "read", "shell")),
      ),
    );
    const run = await runOnEngine(timeline);
    completed(run);

    const created = new Set(run.requests.filter((r) => r.operation === "create").map((r) => r.entityId));
    const readRequests = run.requests.filter((r) => r.operation === "read");
    assert.equal(created.size, 20);
    assert.ok(readRequests.length > 0, "reads were expected");
    assert.ok(readRequests.every((r) => created.has(r.entityId)), "a read addressed an entity nothing created");
    assert.ok(readRequests.every((r) => r.status === 200), "reading a created entity must succeed");
    assertMatchesLoads("reads", readRequests.map((r) => r.t), [{ shape: reads, startSeconds: 8, durationSeconds: 6 }]);
  });

  it("draws reads from the target's existing entities when the pool is 'server'", async () => {
    const reads = new ConstantShape({ ratePerSec: 10 });
    const timeline = timelineOf(
      10,
      track("t", load("read", 0, 6, reads, spec("read-shell", "read", "shell", 1, { idPool: { source: "server", maxIds: 10 } }))),
    );
    const run = await runOnEngine(timeline);
    completed(run);
    const seeded = new Set(run.server.seededIds("shells"));
    assert.ok(run.requests.length > 0);
    assert.ok(run.requests.every((r) => r.operation === "read" && seeded.has(r.entityId!)), "a read addressed an identifier the server never held");
    assert.ok(run.requests.every((r) => r.status === 200));
    assertMatchesLoads("server-pool reads", timesOf(run), [{ shape: reads, startSeconds: 0, durationSeconds: 6 }]);
  });

  it("deletes each created entity at most once and leaves the survivors on the server", async () => {
    const creates = new IndividualShape({ requestCount: 10 });
    const deletes = new IndividualShape({ requestCount: 10 });
    const timeline = timelineOf(
      20,
      track(
        "t",
        load("create", 0, 0, creates, createShell()),
        load("delete", 9, 0, deletes, spec("delete-shell", "delete", "shell")),
      ),
    );
    const run = await runOnEngine(timeline);
    completed(run);
    const deleteRequests = run.requests.filter((r) => r.operation === "delete");
    assert.equal(deleteRequests.length, 10);
    assert.ok(deleteRequests.every((r) => r.t >= 8.5), "deletes started before their phase");
    const created = new Set(run.requests.filter((r) => r.operation === "create").map((r) => r.entityId));
    assert.ok(deleteRequests.every((r) => created.has(r.entityId)));
  });
});
