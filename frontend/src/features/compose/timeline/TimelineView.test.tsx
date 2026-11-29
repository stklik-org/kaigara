import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { useScenarioStore } from "../store/scenarioStore";
import { TimelineView } from "./TimelineView";
import { makeLoad, makeScenario } from "@/test/fixtures";

const store = () => useScenarioStore.getState();

beforeEach(() => {
  useScenarioStore.setState({ selectedLoadId: null, pendingLoad: null, clipboard: null });
  store().loadScenario(makeScenario());
});

const loadIds = () => store().timeline.tracks[0].loads.map((l) => l.id);

describe("TimelineView keyboard shortcuts", () => {
  it.each(["Backspace", "Delete"])("%s removes the selected load", (key) => {
    render(<TimelineView onScrollMetricsChange={() => {}} />);
    store().selectLoad("load-1");

    fireEvent.keyDown(window, { key });

    expect(loadIds()).toEqual([]);
    expect(store().selectedLoadId).toBeNull();
  });

  it("Escape deselects a saved load but keeps it", () => {
    render(<TimelineView onScrollMetricsChange={() => {}} />);
    store().selectLoad("load-1");

    fireEvent.keyDown(window, { key: "Escape" });

    expect(loadIds()).toEqual(["load-1"]);
    expect(store().selectedLoadId).toBeNull();
  });

  it("Escape throws away an unsaved staged load", () => {
    render(<TimelineView onScrollMetricsChange={() => {}} />);
    store().stageLoad("track-a", makeLoad("draft", { startSeconds: 20 }));

    fireEvent.keyDown(window, { key: "Escape" });

    expect(store().pendingLoad).toBeNull();
    expect(loadIds()).toEqual(["load-1"]);
  });

  it("C then P pastes a copy, D duplicates", () => {
    render(<TimelineView onScrollMetricsChange={() => {}} />);
    store().selectLoad("load-1");

    fireEvent.keyDown(window, { key: "c" });
    fireEvent.keyDown(window, { key: "p" });
    expect(loadIds()).toHaveLength(2);

    fireEvent.keyDown(window, { key: "d" });
    expect(loadIds()).toHaveLength(3);
    expect(store().selectedLoadId).toBe(loadIds()[2]);
  });

  it("arrow keys shift the selected load: 5s plain, 1s with Alt, 30s with Shift", () => {
    render(<TimelineView onScrollMetricsChange={() => {}} />);
    store().addLoad("track-a", makeLoad("later", { startSeconds: 60 }));
    store().selectLoad("later");
    const start = () => store().timeline.tracks[0].loads[1].startSeconds;

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(start()).toBe(65);
    fireEvent.keyDown(window, { key: "ArrowRight", altKey: true });
    expect(start()).toBe(66);
    // Off the 30s grid, so Shift+← first lands on the previous 30s line, then steps 30s.
    fireEvent.keyDown(window, { key: "ArrowLeft", shiftKey: true });
    expect(start()).toBe(60);
    fireEvent.keyDown(window, { key: "ArrowLeft", shiftKey: true });
    expect(start()).toBe(30);
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    expect(start()).toBe(29);
  });

  it("still ignores Alt on the letter shortcuts", () => {
    render(<TimelineView onScrollMetricsChange={() => {}} />);
    store().selectLoad("load-1");

    fireEvent.keyDown(window, { key: "d", altKey: true });

    expect(loadIds()).toHaveLength(1);
  });

  it("ignores the letter shortcuts with a modifier held, so Cmd+C still copies text", () => {
    render(<TimelineView onScrollMetricsChange={() => {}} />);
    store().selectLoad("load-1");

    fireEvent.keyDown(window, { key: "d", metaKey: true });
    fireEvent.keyDown(window, { key: "c", ctrlKey: true });

    expect(loadIds()).toHaveLength(1);
    expect(store().clipboard).toBeNull();
  });

  it("leaves Backspace alone while typing in a field", () => {
    const { container } = render(<TimelineView onScrollMetricsChange={() => {}} />);
    store().selectLoad("load-1");
    const input = container.querySelector("input")!;

    fireEvent.keyDown(input, { key: "Backspace" });

    expect(loadIds()).toEqual(["load-1"]);
    expect(store().selectedLoadId).toBe("load-1");
  });

  it("leaves Escape to an open dialog", () => {
    render(
      <>
        <TimelineView onScrollMetricsChange={() => {}} />
        <div role="dialog" />
      </>,
    );
    store().selectLoad("load-1");

    fireEvent.keyDown(window, { key: "Escape" });

    expect(store().selectedLoadId).toBe("load-1");
  });
});
