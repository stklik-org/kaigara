/**
 * Tier 1 — every load shape, in several configurations, executed by k6 against the recording
 * server and compared with what the authored shape says it should send.
 *
 * Run with `npm run test:engine -w backend` (all cases) or `npm run test:engine:smoke -w backend`
 * (one per shape). Needs k6 on PATH or KAIGARA_K6_BINARY.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IndividualShape } from "@kaigara/shared-types";

import { load, spec, timelineOf, track } from "../support/builders.ts";
import { runOnEngine, timesOf } from "../support/engineHarness.ts";
import { assertMatchesLoads, effectiveDuration } from "../support/expectations.ts";
import { expectedLoadOf, selectedCases } from "../support/shapeCases.ts";

describe("shape execution on k6", { concurrency: 3 }, () => {
  for (const shapeCase of selectedCases()) {
    it(`${shapeCase.kind}: ${shapeCase.name}`, async () => {
      const expected = expectedLoadOf(shapeCase);
      const timeline = timelineOf(
        shapeCase.startSeconds + effectiveDuration(expected) + 2,
        track("t", load("l", shapeCase.startSeconds, shapeCase.durationSeconds, shapeCase.shape, spec("create", "create", "shell"))),
      );

      const run = await runOnEngine(timeline);

      assert.equal(run.view.status, "completed", run.view.error ?? "run did not complete");
      assertMatchesLoads(shapeCase.name, timesOf(run), [expected]);

      assert.ok(run.requests.every((r) => r.operation === "create" && r.collection === "shells"), "only shell creates were authored");
      assert.ok(run.requests.every((r) => r.status === 201), "every create should succeed");
      const ids = run.requests.map((r) => r.entityId);
      assert.equal(new Set(ids).size, ids.length, "every create mints a unique identifier");

      if (shapeCase.shape instanceof IndividualShape) {
        assert.equal(run.requests.length, shapeCase.shape.requestCount, "an individual load sends exactly its count");
      }
      // k6's own counter, plus the harness's sentinel, must equal what the server actually received.
      assert.equal(run.view.metrics.requests, run.all.length, "k6's request count disagrees with the server's log");
    });
  }

  it("constant: a zero rate sends nothing", async () => {
    const { ConstantShape } = await import("@kaigara/shared-types");
    const timeline = timelineOf(
      6,
      track("t", load("l", 0, 5, new ConstantShape({ ratePerSec: 0 }), spec("create", "create", "shell"))),
    );
    const run = await runOnEngine(timeline);
    assert.equal(run.view.status, "completed", run.view.error ?? "");
    assert.equal(run.requests.length, 0);
  });
});
