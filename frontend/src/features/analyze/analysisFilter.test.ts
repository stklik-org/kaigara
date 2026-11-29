import { describe, expect, it } from "vitest";
import type { AnalysisLoadRef } from "@kaigara/shared-types";
import { resolveLoadIds, toggled, toggledTrack, trackSelectionOf } from "./analysisFilter";

function load(loadId: string, trackId: string): AnalysisLoadRef {
  return { loadId, trackId, trackLabel: trackId, label: loadId, shapeKind: "constant", startSeconds: 0, durationSeconds: 10 };
}

const LOADS = [load("a1", "a"), load("a2", "a"), load("b1", "b")];

describe("resolveLoadIds", () => {
  it("is null — the whole run — with nothing selected", () => {
    expect(resolveLoadIds(LOADS, new Set())).toBeNull();
  });

  it("is null as well with every Load selected", () => {
    expect(resolveLoadIds(LOADS, new Set(["b1", "a1", "a2"]))).toBeNull();
  });

  it("lists a partial selection in run order, ignoring ids the run does not have", () => {
    expect(resolveLoadIds(LOADS, new Set(["b1", "gone", "a1"]))).toEqual(["a1", "b1"]);
  });
});

describe("track-head toggling", () => {
  it("selects a whole Track, then deselects it again", () => {
    const once = toggledTrack(new Set(["b1"]), ["a1", "a2"]);
    expect([...once].sort()).toEqual(["a1", "a2", "b1"]);
    expect([...toggledTrack(once, ["a1", "a2"])]).toEqual(["b1"]);
  });

  it("completes a partly selected Track rather than clearing it", () => {
    expect([...toggledTrack(new Set(["a1"]), ["a1", "a2"])].sort()).toEqual(["a1", "a2"]);
  });

  it("reports how much of a Track is selected", () => {
    expect(trackSelectionOf(new Set(), ["a1", "a2"])).toBe("none");
    expect(trackSelectionOf(new Set(["a1"]), ["a1", "a2"])).toBe("some");
    expect(trackSelectionOf(new Set(["a1", "a2"]), ["a1", "a2"])).toBe("all");
  });

  it("toggles a single Load without mutating the original set", () => {
    const original = new Set(["x"]);
    expect([...toggled(original, "y")]).toEqual(["x", "y"]);
    expect([...toggled(original, "x")]).toEqual([]);
    expect([...original]).toEqual(["x"]);
  });
});
