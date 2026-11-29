import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BellShape, ConstantShape, LoadTimeline, RampShape, SineShape } from "@kaigara/shared-types";
import { makeScenario } from "@/test/fixtures";
import { useScenarioStore } from "../store/scenarioStore";
import { SHAPE_KIND_DESCRIPTIONS } from "../timeline/shapeDescriptions";
import { LoadShapePanel } from "./LoadShapePanel";

const store = () => useScenarioStore.getState();
const selectedLoad = () => store().timeline.tracks[0].loads[0];

/** The shape-specific labels each kind must show — a new kind that forgets its panel fields fails here. */
const FIELDS_BY_KIND = {
  ramp: ["Direction", "From rate/sec", "To rate/sec"],
  constant: ["Rate/sec"],
  spike: ["Magnitude rate/sec"],
  sine: ["Direction", "Base rate/sec", "Amplitude rate/sec"],
  bell: ["Peak rate/sec"],
  individual: ["Request count"],
} as const;

beforeEach(() => {
  useScenarioStore.setState({ pendingLoad: null, selectedLoadId: null });
  store().loadScenario(makeScenario());
  store().selectLoad("load-1");
});

describe("LoadShapePanel", () => {
  it("asks for a selection when no load is selected", () => {
    store().selectLoad(null);
    render(<LoadShapePanel />);
    expect(screen.getByText(/select a load/i)).toBeInTheDocument();
  });

  it.each(Object.entries(FIELDS_BY_KIND))("switching to %s rebuilds the shape and shows its fields", async (kind, labels) => {
    const user = userEvent.setup();
    render(<LoadShapePanel />);

    await user.selectOptions(screen.getAllByRole("combobox")[0], kind);

    expect(selectedLoad().shape.kind).toBe(kind);
    for (const label of labels) expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("pins the duration to 0 for an instantaneous kind and locks the field", async () => {
    const user = userEvent.setup();
    render(<LoadShapePanel />);

    await user.selectOptions(screen.getAllByRole("combobox")[0], "spike");

    expect(selectedLoad().durationSeconds).toBe(0);
    expect(selectedLoad().shape.instantaneous).toBe(true);
  });

  it.each(["spike", "individual"])("shows the fixed 6-second slot for %s instead of a 0 duration", async (kind) => {
    const user = userEvent.setup();
    render(<LoadShapePanel />);

    await user.selectOptions(screen.getAllByRole("combobox")[0], kind);

    expect(screen.getByText("Duration (fixed)")).toBeInTheDocument();
    expect(screen.getByDisplayValue("0:06")).toBeDisabled();
  });

  it.each(Object.keys(FIELDS_BY_KIND))("explains what %s is for under the dropdown", async (kind) => {
    const user = userEvent.setup();
    render(<LoadShapePanel />);

    await user.selectOptions(screen.getAllByRole("combobox")[0], kind);

    expect(screen.getByTestId("shape-description")).toHaveTextContent(SHAPE_KIND_DESCRIPTIONS[kind as keyof typeof SHAPE_KIND_DESCRIPTIONS]);
  });

  it("labels the spike kind Burst", () => {
    render(<LoadShapePanel />);
    expect(screen.getByRole("option", { name: "Burst" })).toHaveValue("spike");
  });

  it("keeps the duration when switching between sustained kinds", async () => {
    const user = userEvent.setup();
    render(<LoadShapePanel />);

    await user.selectOptions(screen.getAllByRole("combobox")[0], "bell");

    expect(selectedLoad().shape).toBeInstanceOf(BellShape);
    expect(selectedLoad().durationSeconds).toBe(10);
  });

  it("editing a field patches the shape in place and keeps it a real class instance", async () => {
    const user = userEvent.setup();
    render(<LoadShapePanel />);
    expect(selectedLoad().shape).toBeInstanceOf(ConstantShape);

    const input = screen.getByRole("spinbutton");
    await user.clear(input);
    await user.type(input, "42");

    const shape = selectedLoad().shape as ConstantShape;
    expect(shape).toBeInstanceOf(ConstantShape);
    expect(shape.ratePerSec).toBe(42);
    expect(shape.rateAt()).toBe(42);
  });

  it("a ramp keeps its direction when a rate is edited", async () => {
    const user = userEvent.setup();
    render(<LoadShapePanel />);
    await user.selectOptions(screen.getAllByRole("combobox")[0], "ramp");

    const [from] = screen.getAllByRole("spinbutton");
    await user.clear(from);
    await user.type(from, "5");

    const shape = selectedLoad().shape as RampShape;
    expect(shape).toBeInstanceOf(RampShape);
    expect(shape.fromRatePerSec).toBe(5);
    expect(shape.direction).toBe("up");
  });

  it("a sine's direction can be flipped without losing its rates", async () => {
    const user = userEvent.setup();
    render(<LoadShapePanel />);
    await user.selectOptions(screen.getAllByRole("combobox")[0], "sine");
    const before = selectedLoad().shape as SineShape;

    await user.selectOptions(screen.getAllByRole("combobox")[1], "fall");

    const after = selectedLoad().shape as SineShape;
    expect(after.direction).toBe("fall");
    expect(after.baseRatePerSec).toBe(before.baseRatePerSec);
    expect(after.amplitudeRatePerSec).toBe(before.amplitudeRatePerSec);
  });

  it("deletes the load", async () => {
    const user = userEvent.setup();
    render(<LoadShapePanel />);

    await user.click(screen.getByRole("button", { name: /delete load/i }));

    expect(store().timeline.tracks[0].loads).toHaveLength(0);
    expect(store().timeline).toBeInstanceOf(LoadTimeline);
  });
});
