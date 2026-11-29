import { describe, expect, it } from "vitest";
import type { ValidationIssue } from "@kaigara/shared-types";
import { ApiRequestError, readJsonOrThrow, requestFailure } from "./httpError";

class TestError extends ApiRequestError {}
const create = (message: string, status: number, issues: ValidationIssue[]) => new TestError(message, status, issues);

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, ...init });
}

describe("requestFailure", () => {
  it("uses the body's error text and carries the validator's issues", async () => {
    const issues = [{ path: "tracks/0", message: "bad", severity: "error" }];
    const error = await requestFailure(json({ error: "Invalid timeline", issues }, { status: 422 }), create);

    expect(error).toBeInstanceOf(TestError);
    expect(error.message).toBe("Invalid timeline");
    expect(error.status).toBe(422);
    expect(error.issues).toEqual(issues);
    expect(error.name).toBe("TestError");
  });

  it("prefers `message` over the generic `error` phrase Fastify's own guards send", async () => {
    const error = await requestFailure(json({ error: "Bad Request", message: "params too long" }, { status: 414 }), create);
    expect(error.message).toBe("params too long");
  });

  it("falls back to the status line for a non-JSON body", async () => {
    const error = await requestFailure(new Response("<html>", { status: 502, statusText: "Bad Gateway" }), create);
    expect(error.message).toBe("502 Bad Gateway");
    expect(error.issues).toEqual([]);
  });

  it("ignores an `issues` value that is not an array", async () => {
    const error = await requestFailure(json({ error: "x", issues: "nope" }, { status: 400 }), create);
    expect(error.issues).toEqual([]);
  });
});

describe("readJsonOrThrow", () => {
  it("returns the parsed body for an OK response", async () => {
    await expect(readJsonOrThrow<{ a: number }, TestError>(json({ a: 1 }), create)).resolves.toEqual({ a: 1 });
  });

  it("throws the failure for a non-OK response", async () => {
    await expect(readJsonOrThrow(json({ error: "nope" }, { status: 404 }), create)).rejects.toMatchObject({
      message: "nope",
      status: 404,
    });
  });
});
