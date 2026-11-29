import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RandomizedGenerator, RequestComposition, RequestSpec } from "@kaigara/shared-types";
import { makeScenario } from "@/test/fixtures";
import { requestTemplate } from "../catalog/catalog";
import { initBindings } from "../catalog/resolve";
import { toRequestSpec } from "../catalog/toRequestSpec";
import { useScenarioStore } from "../store/scenarioStore";
import { CompositionPanel } from "./CompositionPanel";

const store = () => useScenarioStore.getState();

beforeEach(() => {
  useScenarioStore.setState({ pendingLoad: null, selectedLoadId: null });
  store().loadScenario(makeScenario());
  store().selectLoad("load-1");
  // One catalogue pick (editable) and one plain request with no card behind it.
  const createAas = requestTemplate("create-aas")!;
  const picked = toRequestSpec(createAas, initBindings(createAas), 2, "picked");
  const plain = new RequestSpec({ id: "plain", operation: "read", target: "shell", weight: 1, generator: new RandomizedGenerator({ sizeBytes: 0 }) });
  store().updateLoad(store().timeline.tracks[0].id, "load-1", { requests: new RequestComposition([picked, plain]) });
});

describe("CompositionPanel — double-click to edit", () => {
  it("opens the editor for a request when its row is double-clicked, exactly like its ✎ button", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<CompositionPanel onEdit={onEdit} />);

    await user.dblClick(within(screen.getByTestId("composition-row-picked")).getByText("Create AAS"));
    expect(onEdit).toHaveBeenCalledTimes(1);
    const viaRow = onEdit.mock.calls[0][0];
    expect(viaRow).toMatchObject({ templateId: "create-aas", weight: 2, editingRequestId: "picked" });

    await user.click(within(screen.getByTestId("composition-row-picked")).getByRole("button", { name: "Edit parameters" }));
    expect(onEdit.mock.calls[1][0]).toEqual(viaRow);
  });

  it("leaves the row's own controls alone: the weight field and the Duplicate/Remove buttons", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<CompositionPanel onEdit={onEdit} />);
    const row = screen.getByTestId("composition-row-picked");

    await user.dblClick(within(row).getByRole("spinbutton", { name: /Weight of Create AAS/ }));
    await user.dblClick(within(row).getByRole("button", { name: "Duplicate" }));
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("does nothing for a request with no catalogue card, which has no editor", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<CompositionPanel onEdit={onEdit} />);
    const row = screen.getByTestId("composition-row-plain");

    await user.dblClick(within(row).getByText("read shell"));
    expect(onEdit).not.toHaveBeenCalled();
    expect(row).not.toHaveAttribute("title");
  });
});

describe("CompositionPanel — weights", () => {
  it("keeps a catalogue request editable after its weight is changed", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<CompositionPanel onEdit={onEdit} />);
    const row = () => screen.getByTestId("composition-row-picked");

    const weight = within(row()).getByRole("spinbutton", { name: /Weight of Create AAS/ });
    await user.clear(weight);
    await user.type(weight, "7");

    const spec = store().timeline.tracks[0].loads[0].requests.requests.find((r) => r.id === "picked")!;
    expect(spec.weight).toBe(7);
    expect(spec.templateId).toBe("create-aas");
    expect(spec.bindings).toBeDefined();

    await user.click(within(row()).getByRole("button", { name: "Edit parameters" }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ templateId: "create-aas", weight: 7 }));
  });
});
