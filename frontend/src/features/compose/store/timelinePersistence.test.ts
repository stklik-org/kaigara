import { beforeEach, describe, expect, it } from "vitest";
import { LoadTimeline } from "@kaigara/shared-types";
import { makeTimeline } from "@/test/fixtures";
import { clearTimelineDraft, readTimelineDraft, writeTimelineDraft } from "./timelinePersistence";

const KEY = "kaigara.compose.timelineDraft.v1";

describe("timeline draft persistence", () => {
  beforeEach(() => localStorage.clear());

  it("returns null when nothing has been saved", () => {
    expect(readTimelineDraft()).toBeNull();
  });

  it("round-trips the name and a real LoadTimeline", () => {
    writeTimelineDraft("My draft", makeTimeline());
    const restored = readTimelineDraft();

    expect(restored?.name).toBe("My draft");
    expect(restored?.timeline).toBeInstanceOf(LoadTimeline);
    expect(JSON.stringify(restored?.timeline)).toBe(JSON.stringify(makeTimeline()));
  });

  it("stores the same bytes the Code view shows", () => {
    writeTimelineDraft("d", makeTimeline());
    expect(JSON.parse(localStorage.getItem(KEY)!).timeline).toEqual(JSON.parse(JSON.stringify(makeTimeline())));
  });

  it("drops a draft that no longer validates, so it cannot fail on every load", () => {
    localStorage.setItem(KEY, JSON.stringify({ name: "old", timeline: { tracks: "nonsense" } }));
    expect(readTimelineDraft()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("ignores entries that are not draft-shaped", () => {
    for (const value of ['"text"', "null", JSON.stringify({ name: "  ", timeline: {} }), JSON.stringify({ name: "x" }), "{not json"]) {
      localStorage.setItem(KEY, value);
      expect(readTimelineDraft()).toBeNull();
    }
  });

  it("forgets the draft on clear", () => {
    writeTimelineDraft("d", makeTimeline());
    clearTimelineDraft();
    expect(readTimelineDraft()).toBeNull();
  });
});
