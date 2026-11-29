import { describe, expect, it } from "vitest";
import { LoadTimeline } from "@kaigara/shared-types";
import { parseText, toText } from "./scenarioSerialization";
import { makeTimeline } from "@/test/fixtures";

describe("scenarioSerialization", () => {
  it("round-trips a timeline byte-identically through text", () => {
    const text = toText(makeTimeline());
    const result = parseText(text);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.timeline).toBeInstanceOf(LoadTimeline);
      expect(toText(result.timeline)).toBe(text);
    }
  });

  it("serializes with plain JSON.stringify semantics (no second export shape)", () => {
    const timeline = makeTimeline();
    expect(JSON.parse(toText(timeline))).toEqual(JSON.parse(JSON.stringify(timeline)));
  });

  it("reports half-typed text as a single blocking error", () => {
    const result = parseText('{ "totalDurationSeconds": ');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0].severity).toBe("error");
      expect(result.issues[0].path).toBe("");
    }
  });

  it("blocks valid JSON that is not a valid timeline, listing the issues", () => {
    const result = parseText(JSON.stringify({ totalDurationSeconds: -1, tracks: "nope" }));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.length).toBeGreaterThan(0);
  });

  it("does not block on warnings, such as a load running past the end of the timeline", () => {
    const data = JSON.parse(toText(makeTimeline()));
    data.totalDurationSeconds = 5;

    const result = parseText(JSON.stringify(data));

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.warnings.length).toBeGreaterThan(0);
  });
});
