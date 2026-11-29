import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RequestComposition, RequestSpec, ShellGenerator } from "@kaigara/shared-types";
import { makeLoad } from "@/test/fixtures";
import { requestTemplate } from "../compose/catalog/catalog";
import { initBindings } from "../compose/catalog/resolve";
import { toRequestSpec } from "../compose/catalog/toRequestSpec";
import { useScenarioStore } from "../compose/store/scenarioStore";
import { RunCompositionPanel } from "./RunCompositionPanel";

/** A load as a run would hold it: one catalogue pick (Create AAS, Standard shell with derivedFrom
 *  ticked) and one plain request with no card behind it. */
function runLoad() {
  const createAas = requestTemplate("create-aas")!;
  const bindings = initBindings(createAas);
  bindings.payload = { strategy: "standard", config: { ...bindings.payload.config, derivedFrom: true, derivedFromSource: "non-existing" } };
  const picked = toRequestSpec(createAas, bindings, 3, "create-req");
  const plain = new RequestSpec({ id: "plain-req", operation: "update", target: "shell", weight: 1, generator: new ShellGenerator() });
  return makeLoad("load-1").with({ requests: new RequestComposition([picked, plain]) });
}

describe("RunCompositionPanel — the read-only configuration of what ran", () => {
  it("opens a request's configuration on click, with every control disabled, and closes again", async () => {
    const user = userEvent.setup();
    const timelineBefore = useScenarioStore.getState().timeline;
    render(<RunCompositionPanel load={runLoad()} />);

    await user.click(screen.getByRole("button", { name: /Show the configuration of Create AAS/ }));
    const dialog = screen.getByRole("dialog", { name: "Create AAS (read-only)" });
    expect(within(dialog).getByText(/read-only · as configured for this run/)).toBeInTheDocument();

    // The choice that was made is visible, among the options there were — and none can be changed.
    const standard = within(dialog).getByRole("button", { name: "Standard" });
    expect(standard).toHaveAttribute("aria-pressed", "true");
    expect(standard).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Empty" })).toBeDisabled();
    const derivedFrom = within(dialog).getByRole("checkbox", { name: /derivedFrom/ });
    expect(derivedFrom).toBeChecked();
    expect(derivedFrom).toBeDisabled();
    for (const control of within(dialog).queryAllByRole("combobox")) expect(control).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Empty" }));
    expect(standard).toHaveAttribute("aria-pressed", "true");

    // No commit path: only Close, plus the weight/share and the spec exactly as it executed.
    expect(within(dialog).queryByRole("button", { name: /Save changes|Add to composition/ })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Weight 3 · 75% of this load's requests/)).toBeInTheDocument();
    const executed = within(dialog).getByLabelText("Request spec as executed");
    expect(JSON.parse(executed.textContent ?? "")).toMatchObject({ id: "create-req", generator: { kind: "shell", derivedFrom: { source: "non-existing" } } });

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // Viewing a run never touches the document being edited on Compose.
    expect(useScenarioStore.getState().timeline).toBe(timelineBefore);
  });

  it("shows a request with no catalogue card as its spec, and closes on Escape", async () => {
    const user = userEvent.setup();
    render(<RunCompositionPanel load={runLoad()} />);

    await user.click(screen.getByRole("button", { name: /Show the configuration of update shell/ }));
    const dialog = screen.getByRole("dialog", { name: "update shell (read-only)" });
    expect(JSON.parse(within(dialog).getByLabelText("Request spec as executed").textContent ?? "")).toEqual({
      id: "plain-req",
      operation: "update",
      target: "shell",
      weight: 1,
      generator: { kind: "shell" },
    });
    expect(within(dialog).getByText(/Weight 1 · 25% of this load's requests/)).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
