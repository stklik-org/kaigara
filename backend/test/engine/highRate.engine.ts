/**
 * High request rates: the worker-pool sizing in the compiler (`sizeWorkerPool`) is the part that
 * could silently drop requests once a rate is too large for the VUs it allocated. These cases run
 * the same shape-vs-server comparison as the shape suite, at rates where that starts to matter.
 *
 * Full variant only — they are the slowest and the most machine-dependent cases.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConstantShape, RampShape, SpikeShape } from "@kaigara/shared-types";

import { load, spec, timelineOf, track } from "../support/builders.ts";
import { runOnEngine, timesOf } from "../support/engineHarness.ts";
import { assertMatchesLoads, type ExpectedLoad } from "../support/expectations.ts";

const smoke = process.env.KAIGARA_ENGINE_SUITE === "smoke";

describe("high-rate runs on k6", { concurrency: 1, skip: smoke && "full variant only" }, () => {
  const cases: { name: string; expected: ExpectedLoad; shape: ConstantShape | RampShape | SpikeShape }[] = [
    { name: "constant 500/s", shape: new ConstantShape({ ratePerSec: 500 }), expected: { shape: new ConstantShape({ ratePerSec: 500 }), startSeconds: 0, durationSeconds: 8 } },
    { name: "constant 1000/s", shape: new ConstantShape({ ratePerSec: 1000 }), expected: { shape: new ConstantShape({ ratePerSec: 1000 }), startSeconds: 0, durationSeconds: 6 } },
    { name: "ramp 0→800/s", shape: new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 800 }), expected: { shape: new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 800 }), startSeconds: 0, durationSeconds: 10 } },
    { name: "spike 1500/s", shape: new SpikeShape({ magnitudeRatePerSec: 1500 }), expected: { shape: new SpikeShape({ magnitudeRatePerSec: 1500 }), startSeconds: 0, durationSeconds: 0 } },
  ];

  for (const { name, shape, expected } of cases) {
    it(name, async () => {
      const timeline = timelineOf(
        expected.durationSeconds + 8,
        track("t", load("l", 0, expected.durationSeconds, shape, spec("create", "create", "shell"))),
      );
      const run = await runOnEngine(timeline);
      assert.equal(run.view.status, "completed", run.view.error ?? "");

      assertMatchesLoads(name, timesOf(run), [expected]);
      assert.ok(run.requests.every((r) => r.status === 201));
      assert.equal(new Set(run.requests.map((r) => r.entityId)).size, run.requests.length, "minted ids must stay unique at speed");
      assert.equal(run.view.metrics.requests, run.all.length, "k6's request count disagrees with the server's log");
    });
  }

  it("splits 800/s across three request types by weight", async () => {
    const shape = new ConstantShape({ ratePerSec: 800 });
    const timeline = timelineOf(
      12,
      track("t", load("l", 0, 6, shape, spec("a", "create", "shell", 5), spec("b", "create", "submodel", 3))),
    );
    const run = await runOnEngine(timeline);
    assert.equal(run.view.status, "completed", run.view.error ?? "");
    const base = { shape, startSeconds: 0, durationSeconds: 6 };
    assertMatchesLoads("shells 5/8", timesOf(run, (r) => r.collection === "shells"), [{ ...base, share: 5 / 8 }]);
    assertMatchesLoads("submodels 3/8", timesOf(run, (r) => r.collection === "submodels"), [{ ...base, share: 3 / 8 }]);
  });
});
