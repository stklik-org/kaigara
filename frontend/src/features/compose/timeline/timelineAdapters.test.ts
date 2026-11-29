import { describe, expect, it } from "vitest";
import { ConstantShape, Load, LoadTimeline, RequestComposition, SpikeShape, Track, type LoadShape } from "@kaigara/shared-types";
import { makeLoad } from "@/test/fixtures";
import { INSTANTANEOUS_VISUAL_SECONDS } from "./shapeVisuals";
import { applyTimelineRows, coverLoads, toRunTimelineRows, toTimelineRows, type LoadAction } from "./timelineAdapters";

function load(id: string, start: number, duration: number, shape: LoadShape = new ConstantShape({ ratePerSec: 1 })): Load {
  return new Load({ id, startSeconds: start, durationSeconds: duration, shape, requests: RequestComposition.empty() });
}

function trackOf(...loads: Load[]): Track {
  return new Track({ id: "t", label: "T", color: "#2977d6", loads });
}

function timelineOf(total: number, ...loads: Load[]): LoadTimeline {
  return new LoadTimeline({ totalDurationSeconds: total, tracks: [trackOf(...loads)] });
}

describe("coverLoads", () => {
  it("leaves a timeline that already contains its loads untouched", () => {
    const timeline = timelineOf(60, load("a", 0, 60));
    expect(coverLoads(timeline)).toBe(timeline);
  });

  it("never shrinks the duration", () => {
    const timeline = timelineOf(300, load("a", 0, 10));
    expect(coverLoads(timeline).totalDurationSeconds).toBe(300);
  });

  it("grows to the next 30-second step past the furthest load", () => {
    expect(coverLoads(timelineOf(60, load("a", 50, 20))).totalDurationSeconds).toBe(90);
    expect(coverLoads(timelineOf(60, load("a", 50, 11))).totalDurationSeconds).toBe(90);
    expect(coverLoads(timelineOf(60, load("a", 50, 40))).totalDurationSeconds).toBe(90);
  });

  it("counts an instantaneous load as ending where it starts", () => {
    const timeline = timelineOf(60, load("spike", 60, 0, new SpikeShape({ magnitudeRatePerSec: 100 })));
    expect(coverLoads(timeline).totalDurationSeconds).toBe(60);
  });

  it("returns a real LoadTimeline when it grows", () => {
    const grown = coverLoads(timelineOf(30, load("a", 0, 100)));
    expect(grown).toBeInstanceOf(LoadTimeline);
    expect(grown.totalDurationSeconds).toBe(120);
  });
});

describe("toTimelineRows", () => {
  it("produces one row per track with one action per load, positioned by start and end", () => {
    const rows = toTimelineRows([trackOf(load("a", 5, 20), load("b", 40, 10))]);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("t");
    expect(rows[0].actions.map((a) => [a.id, a.start, a.end])).toEqual([
      ["a", 5, 25],
      ["b", 40, 50],
    ]);
  });

  it("gives an instantaneous load a visible width", () => {
    const [row] = toTimelineRows([trackOf(load("s", 10, 0, new SpikeShape({ magnitudeRatePerSec: 100 })))]);
    expect(row.actions[0].start).toBe(10);
    expect(row.actions[0].end).toBe(10 + INSTANTANEOUS_VISUAL_SECONDS);
  });

  it("marks only the selected load", () => {
    const [row] = toTimelineRows([trackOf(load("a", 0, 10), load("b", 20, 10))], "b");
    const selected = row.actions.map((a) => [a.id, (a as { data?: { selected?: boolean } }).data?.selected ?? (a as { selected?: boolean }).selected]);
    expect(selected).toEqual([
      ["a", false],
      ["b", true],
    ]);
  });

  it("adds the unsaved pending load to its own track, pinned in place", () => {
    const pending = { trackId: "t", load: load("pending", 30, 10) };
    const [row] = toTimelineRows([trackOf(load("a", 0, 10))], "pending", pending);
    const action = row.actions.find((a) => a.id === "pending");
    expect(action).toBeDefined();
    expect(action?.movable).toBe(false);
    expect(action?.flexible).toBe(false);
  });

  it("ignores a pending load aimed at another track", () => {
    const [row] = toTimelineRows([trackOf(load("a", 0, 10))], null, { trackId: "elsewhere", load: load("pending", 30, 10) });
    expect(row.actions.map((a) => a.id)).toEqual(["a"]);
  });
});

describe("toRunTimelineRows", () => {
  const tracks = [trackOf(load("past", 0, 10), load("now", 10, 20), load("later", 40, 10))];
  const liveStateOf = (rows: ReturnType<typeof toRunTimelineRows>, id: string) =>
    (rows[0].actions.find((a) => a.id === id) as unknown as { liveState?: string }).liveState;

  it("classifies loads against the playhead while live", () => {
    const rows = toRunTimelineRows(tracks, 15, new Set(), true);
    expect(liveStateOf(rows, "past")).toBe("past");
    expect(liveStateOf(rows, "now")).toBe("active");
    expect(liveStateOf(rows, "later")).toBe("future");
  });

  it("treats a load that ends exactly at the playhead as past, and one that starts there as active", () => {
    const rows = toRunTimelineRows(tracks, 10, new Set(), true);
    expect(liveStateOf(rows, "past")).toBe("past");
    expect(liveStateOf(rows, "now")).toBe("active");
  });

  it("carries no live state once the run is no longer live", () => {
    const rows = toRunTimelineRows(tracks, 15, new Set(), false);
    for (const id of ["past", "now", "later"]) expect(liveStateOf(rows, id)).toBeUndefined();
  });

  it("is read-only: nothing can be dragged or resized", () => {
    for (const action of toRunTimelineRows(tracks, 0, new Set(), true)[0].actions) {
      expect(action.movable).toBe(false);
      expect(action.flexible).toBe(false);
    }
  });
});

describe("applyTimelineRows", () => {
  it("writes the dragged position back and nothing else", () => {
    const tracks = [trackOf(load("a", 0, 10), load("b", 20, 10))];
    const rows = toTimelineRows(tracks);
    rows[0].actions[0].start = 5;
    rows[0].actions[0].end = 30;

    const [next] = applyTimelineRows(tracks, rows);
    expect(next).toBeInstanceOf(Track);
    expect(next.loads[0]).toBeInstanceOf(Load);
    expect([next.loads[0].startSeconds, next.loads[0].durationSeconds]).toEqual([5, 25]);
    expect([next.loads[1].startSeconds, next.loads[1].durationSeconds]).toEqual([20, 10]);
    expect(next.loads[0].shape).toBe(tracks[0].loads[0].shape);
    expect(next.color).toBe("#2977d6");
  });

  it("keeps an instantaneous load at duration 0 however far its block was stretched", () => {
    const tracks = [trackOf(load("s", 10, 0, new SpikeShape({ magnitudeRatePerSec: 100 })))];
    const rows = toTimelineRows(tracks);
    rows[0].actions[0].end = 100;

    const [next] = applyTimelineRows(tracks, rows);
    expect(next.loads[0].durationSeconds).toBe(0);
  });

  it("leaves tracks and loads with no matching row exactly as they were", () => {
    const tracks = [trackOf(makeLoad("a"))];
    const [next] = applyTimelineRows(tracks, []);
    expect(next).toBe(tracks[0]);
  });

  it("drops a load that has no action in its row from the update without deleting it", () => {
    const tracks = [trackOf(load("a", 0, 10), load("b", 20, 10))];
    const rows = toTimelineRows(tracks);
    rows[0].actions = rows[0].actions.filter((a) => a.id === "a");
    const [next] = applyTimelineRows(tracks, rows);
    expect(next.loads.map((l) => l.id)).toEqual(["a", "b"]);
    expect(next.loads[1]).toBe(tracks[0].loads[1]);
  });
});

describe("toRunTimelineRows selection", () => {
  const tracks = [trackOf(load("a", 0, 10), load("b", 10, 20)), new Track({ id: "u", label: "U", color: "#db2777", loads: [load("c", 0, 5)] })];

  it("rings every selected Load and, when asked, fades the rest", () => {
    const rows = toRunTimelineRows(tracks, 0, new Set([tracks[0].loads[0].id]), false, { dimUnselected: true });
    const [first, ...rest] = rows.flatMap((row) => row.actions) as LoadAction[];
    expect(first).toMatchObject({ selected: true, dimmed: false });
    for (const action of rest) expect(action).toMatchObject({ selected: false, dimmed: true });
  });

  it("fades nothing while the selection is empty", () => {
    const actions = toRunTimelineRows(tracks, 0, new Set(), false, { dimUnselected: true }).flatMap((row) => row.actions) as LoadAction[];
    expect(actions.every((action) => !action.dimmed)).toBe(true);
  });
});
