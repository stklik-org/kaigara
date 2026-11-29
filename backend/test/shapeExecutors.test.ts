/**
 * The engine suite's oracle must itself be trustworthy: it has to accept traffic that matches the
 * authored shape and reject traffic that is late, early, too thin or too heavy. And, without
 * k6, the compiled plan of every shape case must promise what the metamodel integrates to.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConstantShape, IndividualShape } from "@kaigara/shared-types";

import { planTimeline } from "../src/engines/k6/compileTimeline.ts";
import { load, spec, timelineOf, track } from "./support/builders.ts";
import { assertMatchesLoads, effectiveDuration, expectedTotal, type ExpectedLoad } from "./support/expectations.ts";
import { expectedLoadOf, SHAPE_CASES } from "./support/shapeCases.ts";

const TARGET = { baseUrl: "http://127.0.0.1:1/api/v3", timeoutSeconds: 30, headers: {} };

/** Evenly spaced arrivals: `rate` per second from `start` for `duration` seconds. */
function evenly(rate: number, start: number, duration: number): number[] {
  return Array.from({ length: Math.round(rate * duration) }, (_, i) => start + (i + 0.5) / rate);
}

describe("engine oracle", () => {
  const constant: ExpectedLoad = { shape: new ConstantShape({ ratePerSec: 20 }), startSeconds: 2, durationSeconds: 10 };

  it("accepts traffic that matches the shape", () => {
    assertMatchesLoads("exact", evenly(20, 2, 10), [constant]);
  });

  it("accepts small jitter and a count within tolerance", () => {
    assertMatchesLoads("jitter", evenly(20, 2, 10).map((t) => t + 0.2), [constant]);
    assertMatchesLoads("5% light", evenly(19, 2, 10), [constant]);
  });

  it("rejects a load that starts late", () => {
    assert.throws(() => assertMatchesLoads("late", evenly(20, 3.5, 10), [constant]));
  });

  it("rejects a load that ends early", () => {
    assert.throws(() => assertMatchesLoads("early", evenly(20, 2, 7), [constant]));
  });

  it("rejects the wrong rate in either direction", () => {
    assert.throws(() => assertMatchesLoads("thin", evenly(15, 2, 10), [constant]));
    assert.throws(() => assertMatchesLoads("heavy", evenly(25, 2, 10), [constant]));
  });

  it("rejects a front-loaded delivery of the right total", () => {
    assert.throws(() => assertMatchesLoads("front-loaded", evenly(40, 2, 5), [constant]));
  });

  it("rejects a stall in a long run that the cumulative curve alone tolerates", () => {
    const long: ExpectedLoad = { shape: new ConstantShape({ ratePerSec: 20 }), startSeconds: 0, durationSeconds: 60 };
    // A 3s outage at 30s, 60 requests (5% of the total) made up in the following 3s.
    const stalled = [...evenly(20, 0, 30), ...evenly(40, 33, 3), ...evenly(20, 36, 24)];
    assert.throws(() => assertMatchesLoads("stalled", stalled, [long]), /window/);
    assertMatchesLoads("steady", evenly(20, 0, 60), [long]);
  });

  it("accepts the same load when delivered with the jitter of a real run", () => {
    const jittered = evenly(20, 2, 10).map((t, i) => t + ((i % 5) - 2) * 0.08);
    assertMatchesLoads("jittered", jittered, [constant]);
  });

  it("expects an individual load as a step of exactly its count", () => {
    const individual: ExpectedLoad = { shape: new IndividualShape({ requestCount: 5 }), startSeconds: 4, durationSeconds: 0 };
    assert.equal(expectedTotal([individual]), 5);
    assertMatchesLoads("five", [4, 4, 4.1, 4.1, 4.2], [individual]);
    assert.throws(() => assertMatchesLoads("none", [], [individual]));
  });
});

describe("shape cases, at plan level", () => {
  for (const shapeCase of SHAPE_CASES) {
    it(`${shapeCase.kind}: ${shapeCase.name} compiles to a plan that matches the metamodel`, () => {
      const timeline = timelineOf(
        shapeCase.startSeconds + effectiveDuration(expectedLoadOf(shapeCase)) + 2,
        track("t", load("l", shapeCase.startSeconds, shapeCase.durationSeconds, shapeCase.shape, spec("create", "create", "shell"))),
      );
      const { plan } = planTimeline(timeline, { target: TARGET });
      const expected = expectedTotal([expectedLoadOf(shapeCase)]);

      assert.ok(
        Math.abs(plan.expectedRequests - expected) <= 0.02 * expected + 1,
        `plan expects ${plan.expectedRequests} requests, the metamodel integrates to ${expected.toFixed(1)}`,
      );
      if (expected > 0) {
        assert.equal(plan.loads.length, 1);
        assert.equal(plan.loads[0].startSeconds, shapeCase.startSeconds);
      }
    });
  }

  it("a zero-rate load compiles to no scripts at all", () => {
    const timeline = timelineOf(6, track("t", load("l", 0, 5, new ConstantShape({ ratePerSec: 0 }), spec("create", "create", "shell"))));
    const { plan } = planTimeline(timeline, { target: TARGET });
    assert.equal(plan.expectedRequests, 0);
  });
});
