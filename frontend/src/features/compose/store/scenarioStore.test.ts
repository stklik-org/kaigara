import { beforeEach, describe, expect, it } from "vitest";
import { Load, LoadTimeline, Track } from "@kaigara/shared-types";
import { DEFAULT_SCENARIO_NAME, useScenarioStore } from "./scenarioStore";
import { makeLoad, makeScenario } from "@/test/fixtures";

const store = () => useScenarioStore.getState();

beforeEach(() => {
  useScenarioStore.setState({
    scenarioName: "",
    timeline: LoadTimeline.empty(),
    selectedLoadId: null,
    pendingLoad: null,
    clipboard: null,
    viewMode: "visual",
  });
});

describe("scenarioStore", () => {
  it("opens a loaded scenario and clears any selection", () => {
    store().selectLoad("stale");
    store().loadScenario(makeScenario("Opened"));

    expect(store().scenarioName).toBe("Opened");
    expect(store().timeline.tracks).toHaveLength(1);
    expect(store().selectedLoadId).toBeNull();
  });

  it("starts a from-scratch scenario with one coloured empty track", () => {
    store().initializeTimeline();

    expect(store().scenarioName).toBe(DEFAULT_SCENARIO_NAME);
    expect(store().timeline.tracks).toHaveLength(1);
    expect(store().timeline.tracks[0].color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("ignores a blank rename and trims a real one", () => {
    store().setScenarioName("  Named  ");
    store().setScenarioName("   ");

    expect(store().scenarioName).toBe("Named");
  });

  it("keeps metamodel instances intact through every mutation (no object spreading)", () => {
    store().loadScenario(makeScenario());
    store().updateLoad("track-a", "load-1", { durationSeconds: 20 });
    store().renameTrack("track-a", "Renamed");
    store().recolorTrack("track-a", "#112233");
    store().setTotalDuration(120.4);

    const { timeline } = store();
    expect(timeline).toBeInstanceOf(LoadTimeline);
    expect(timeline.tracks[0]).toBeInstanceOf(Track);
    expect(timeline.tracks[0].loads[0]).toBeInstanceOf(Load);
    expect(timeline.tracks[0].label).toBe("Renamed");
    expect(timeline.tracks[0].color).toBe("#112233");
    expect(timeline.tracks[0].loads[0].durationSeconds).toBe(20);
    expect(timeline.totalDurationSeconds).toBe(120);
    expect(() => JSON.stringify(timeline)).not.toThrow();
  });

  it("clamps the total duration at zero", () => {
    store().setTotalDuration(-5);
    expect(store().timeline.totalDurationSeconds).toBe(0);
  });

  it("adds and removes loads, dropping the selection that pointed at a removed load", () => {
    store().loadScenario(makeScenario());
    store().addLoad("track-a", makeLoad("load-2", { startSeconds: 10 }));
    store().selectLoad("load-2");
    expect(store().timeline.tracks[0].loads.map((l) => l.id)).toEqual(["load-1", "load-2"]);

    store().removeLoad("track-a", "load-2");

    expect(store().timeline.tracks[0].loads.map((l) => l.id)).toEqual(["load-1"]);
    expect(store().selectedLoadId).toBeNull();
  });

  it("keeps a staged load out of the document until it is saved", () => {
    store().loadScenario(makeScenario());
    store().stageLoad("track-a", makeLoad("draft", { startSeconds: 20 }));

    store().updateLoad("track-a", "draft", { durationSeconds: 15 });
    expect(store().timeline.tracks[0].loads).toHaveLength(1);
    expect(store().pendingLoad?.load.durationSeconds).toBe(15);

    store().savePendingLoad();
    expect(store().pendingLoad).toBeNull();
    expect(store().timeline.tracks[0].loads.map((l) => l.id)).toContain("draft");
  });

  it("discards a staged load without touching the document", () => {
    store().loadScenario(makeScenario());
    store().stageLoad("track-a", makeLoad("draft"));
    store().discardPendingLoad();

    expect(store().pendingLoad).toBeNull();
    expect(store().selectedLoadId).toBeNull();
    expect(store().timeline.tracks[0].loads).toHaveLength(1);
  });

  it("discards an unsaved staged load once something else is selected", () => {
    store().loadScenario(makeScenario());
    store().stageLoad("track-a", makeLoad("draft"));
    store().selectLoad("draft");
    expect(store().pendingLoad?.load.id).toBe("draft");

    store().selectLoad("load-1");
    expect(store().pendingLoad).toBeNull();
    expect(store().selectedLoadId).toBe("load-1");

    store().stageLoad("track-a", makeLoad("draft-2"));
    store().selectLoad(null);
    expect(store().pendingLoad).toBeNull();
    expect(store().timeline.tracks[0].loads.map((l) => l.id)).toEqual(["load-1"]);
  });

  it("keeps a saved load in the document when the selection moves away", () => {
    store().loadScenario(makeScenario());
    store().stageLoad("track-a", makeLoad("draft", { startSeconds: 20 }));
    store().savePendingLoad();
    store().selectLoad(null);

    expect(store().timeline.tracks[0].loads.map((l) => l.id)).toEqual(["load-1", "draft"]);
  });

  it("removes the selected load, saved or staged", () => {
    store().loadScenario(makeScenario());
    store().selectLoad("load-1");
    store().removeSelectedLoad();
    expect(store().timeline.tracks[0].loads).toHaveLength(0);
    expect(store().selectedLoadId).toBeNull();

    store().stageLoad("track-a", makeLoad("draft"));
    store().removeSelectedLoad();
    expect(store().pendingLoad).toBeNull();
    expect(store().selectedLoadId).toBeNull();

    const before = store().timeline;
    store().removeSelectedLoad();
    expect(store().timeline).toBe(before);
  });

  it("copies and pastes a load after the selected one, as a fresh independent copy", () => {
    store().loadScenario(makeScenario());
    store().selectLoad("load-1");
    store().copySelectedLoad();

    store().pasteLoad();
    const [original, copy] = store().timeline.tracks[0].loads;
    expect(copy.id).not.toBe(original.id);
    expect(copy.startSeconds).toBe(original.startSeconds + original.durationSeconds);
    expect(copy.durationSeconds).toBe(original.durationSeconds);
    expect(copy.shape).not.toBe(original.shape);
    expect(store().selectedLoadId).toBe(copy.id);

    // The paste is selected, so the next one lines up after it.
    store().pasteLoad();
    const third = store().timeline.tracks[0].loads[2];
    expect(third.startSeconds).toBe(copy.startSeconds + copy.durationSeconds);
  });

  it("pastes onto the selected load's track", () => {
    store().loadScenario(makeScenario());
    store().addTrack(new Track({ id: "track-b", label: "B", loads: [makeLoad("b-1", { startSeconds: 100 })] }));
    store().selectLoad("load-1");
    store().copySelectedLoad();
    store().selectLoad("b-1");

    store().pasteLoad();

    expect(store().timeline.tracks[1].loads).toHaveLength(2);
    expect(store().timeline.tracks[1].loads[1].startSeconds).toBeGreaterThan(100);
  });

  it("does nothing on paste with an empty clipboard", () => {
    store().loadScenario(makeScenario());
    const before = store().timeline;
    store().pasteLoad();
    expect(store().timeline).toBe(before);
  });

  it("duplicates the selected load right after itself without touching the clipboard", () => {
    store().loadScenario(makeScenario());
    store().selectLoad("load-1");
    store().duplicateSelectedLoad();

    const [original, copy] = store().timeline.tracks[0].loads;
    expect(copy.startSeconds).toBe(original.startSeconds + original.durationSeconds);
    expect(store().selectedLoadId).toBe(copy.id);
    expect(store().clipboard).toBeNull();
  });

  it("saves an unsaved draft before copying or duplicating it", () => {
    store().loadScenario(makeScenario());
    store().stageLoad("track-a", makeLoad("draft", { startSeconds: 200 }));
    store().copySelectedLoad();

    expect(store().pendingLoad).toBeNull();
    expect(store().timeline.tracks[0].loads.map((l) => l.id)).toEqual(["load-1", "draft"]);
    expect(store().clipboard?.load.id).toBe("draft");

    store().stageLoad("track-a", makeLoad("draft-2", { startSeconds: 400 }));
    store().duplicateSelectedLoad();
    expect(store().timeline.tracks[0].loads.map((l) => l.id).slice(0, 3)).toEqual(["load-1", "draft", "draft-2"]);
    expect(store().timeline.tracks[0].loads).toHaveLength(4);
  });

  it("nudges the selected load one grid step, snapping an off-grid start and stopping at 0", () => {
    store().loadScenario(makeScenario());
    store().addLoad("track-a", makeLoad("off-grid", { startSeconds: 12 }));
    store().selectLoad("off-grid");
    const start = () => store().timeline.tracks[0].loads[1].startSeconds;

    store().nudgeSelectedLoad(1, 5);
    expect(start()).toBe(15);
    store().nudgeSelectedLoad(1, 5);
    expect(start()).toBe(20);
    store().nudgeSelectedLoad(-1, 60);
    expect(start()).toBe(0);
    store().nudgeSelectedLoad(-1, 5);
    expect(start()).toBe(0);
  });

  it("nudges an unsaved draft without saving it", () => {
    store().loadScenario(makeScenario());
    store().stageLoad("track-a", makeLoad("draft", { startSeconds: 20 }));

    store().nudgeSelectedLoad(-1, 5);

    expect(store().pendingLoad?.load.startSeconds).toBe(15);
    expect(store().timeline.tracks[0].loads).toHaveLength(1);
  });

  it("moves a load to another track, keeping its timing and the selection", () => {
    store().loadScenario(makeScenario());
    store().addTrack(new Track({ id: "track-b", label: "B", loads: [] }));
    store().selectLoad("load-1");
    const before = store().timeline.tracks[0].loads[0];

    store().moveLoadToTrack("load-1", "track-b");

    expect(store().timeline.tracks[0].loads).toHaveLength(0);
    expect(store().timeline.tracks[1].loads).toEqual([before]);
    expect(store().selectedLoadId).toBe("load-1");

    const unchanged = store().timeline;
    store().moveLoadToTrack("load-1", "missing-track");
    store().moveLoadToTrack("load-1", "track-b");
    expect(store().timeline).toBe(unchanged);
  });

  it("clears the selection when the track holding it is removed", () => {
    store().loadScenario(makeScenario());
    store().selectLoad("load-1");
    store().removeTrack("track-a");

    expect(store().timeline.tracks).toHaveLength(0);
    expect(store().selectedLoadId).toBeNull();
  });

  it("reorders tracks and ignores out-of-range moves", () => {
    store().loadScenario(makeScenario());
    store().addTrack(new Track({ id: "track-b", label: "B", loads: [] }));

    store().reorderTracks(0, 1);
    expect(store().timeline.tracks.map((t) => t.id)).toEqual(["track-b", "track-a"]);

    const before = store().timeline;
    store().reorderTracks(0, 5);
    expect(store().timeline).toBe(before);
  });

  it("gives an added track a palette colour no sibling uses", () => {
    store().loadScenario(makeScenario());
    store().addTrack(new Track({ id: "track-b", label: "B", loads: [] }));

    const [a, b] = store().timeline.tracks;
    expect(b.color).toBeTruthy();
    expect(b.color).not.toBe(a.color);
  });
});
