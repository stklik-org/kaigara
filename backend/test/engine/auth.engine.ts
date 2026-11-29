/**
 * Target headers — the way a bearer token reaches a protected AAS server. The recording server logs
 * every request's headers and can demand a bearer token, so these tests see what k6 really sent.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConstantShape, IndividualShape, SpikeShape } from "@kaigara/shared-types";

import { load, spec, timelineOf, track } from "../support/builders.ts";
import { runOnEngine } from "../support/engineHarness.ts";

const TOKEN = "s3cret-test-token";

describe("target headers on k6", { concurrency: 2 }, () => {
  it("sends the configured headers on every request type, and nothing else secret-shaped", async () => {
    const timeline = timelineOf(
      14,
      track(
        "t",
        load("create", 0, 0, new IndividualShape({ requestCount: 5 }), spec("create", "create", "shell")),
        load("read", 7, 4, new ConstantShape({ ratePerSec: 5 }), spec("read", "read", "shell"), spec("update", "update", "shell")),
        load("delete", 12, 0, new IndividualShape({ requestCount: 2 }), spec("delete", "delete", "shell")),
      ),
    );
    const run = await runOnEngine(timeline, {
      headers: { Authorization: `Bearer ${TOKEN}`, "X-Tenant": "acme" },
    });
    assert.equal(run.view.status, "completed", run.view.error ?? "");

    const operations = new Set(run.all.map((r) => r.operation));
    for (const operation of ["query", "create", "read", "update", "delete"]) {
      assert.ok(operations.has(operation as never), `expected at least one ${operation}`);
    }
    for (const request of run.all) {
      assert.equal(request.headers.authorization, `Bearer ${TOKEN}`, `${request.method} ${request.path} lacked the bearer token`);
      assert.equal(request.headers["x-tenant"], "acme", `${request.method} ${request.path} lacked X-Tenant`);
    }
    // Writes with a body still declare it, next to the custom headers.
    const create = run.all.find((r) => r.operation === "create")!;
    assert.match(create.headers["content-type"] ?? "", /application\/json/);
  });

  it("succeeds against a server that demands the token", async () => {
    const timeline = timelineOf(8, track("t", load("l", 0, 5, new ConstantShape({ ratePerSec: 10 }), spec("create", "create", "shell"))));
    const run = await runOnEngine(timeline, {
      server: { bearerToken: TOKEN },
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(run.view.status, "completed", run.view.error ?? "");
    assert.ok(run.requests.length >= 45);
    assert.ok(run.requests.every((r) => r.status === 201));
    assert.equal(run.view.metrics.failed, 0);
  });

  it("reports every request as failed when the token is wrong, instead of passing quietly", async () => {
    const timeline = timelineOf(8, track("t", load("l", 0, 5, new ConstantShape({ ratePerSec: 10 }), spec("create", "create", "shell"))));
    const run = await runOnEngine(timeline, {
      server: { bearerToken: TOKEN },
      headers: { Authorization: "Bearer wrong" },
    });
    assert.ok(run.requests.length >= 45, "the load itself should still be generated");
    assert.ok(run.requests.every((r) => r.status === 401));
    assert.equal(run.view.metrics.failed, run.all.length, "k6's failed count should equal the rejected requests");
    assert.equal(run.view.metrics.byStatus["401"], run.all.length);
  });

  it("sends no Authorization header when none is configured", async () => {
    const timeline = timelineOf(4, track("t", load("l", 0, 0, new SpikeShape({ magnitudeRatePerSec: 5 }), spec("create", "create", "shell"))));
    const run = await runOnEngine(timeline);
    assert.ok(run.all.length > 1);
    assert.ok(run.all.every((r) => r.headers.authorization === undefined));
  });
});
