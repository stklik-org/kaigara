import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HeaderSlotsProvider } from "@/app/HeaderSlots";
import { useScenarioStore } from "@/features/compose/store/scenarioStore";
import { makeScenario } from "@/test/fixtures";
import { makeClient, renderWithApi } from "@/test/renderWithApi";
import { RunPage } from "./RunPage";

/** RunPage portals its header into AppShell's; give it two plain elements to portal into. */
function renderRunPage(client = makeClient()) {
  const scenario = document.body.appendChild(document.createElement("div"));
  const actions = document.body.appendChild(document.createElement("div"));
  return renderWithApi(
    <HeaderSlotsProvider value={{ scenario, actions }}>
      <RunPage />
    </HeaderSlotsProvider>,
    client,
    "/run",
  );
}

beforeEach(() => {
  document.body.innerHTML = "";
  useScenarioStore.getState().loadScenario(makeScenario());
});

describe("RunPage — target server", () => {
  it("switches the active connection from the header, like Compose", async () => {
    const user = userEvent.setup();
    const client = makeClient();
    const activate = vi.spyOn(client.connections, "activate");
    const connections = await client.connections.list();
    const active = connections.find((connection) => connection.active)!;
    const other = connections.find((connection) => !connection.active)!;
    renderRunPage(client);

    const select = await screen.findByRole("combobox", { name: "Target connection" });
    await waitFor(() => expect(select).toHaveValue(active.id));

    await user.selectOptions(select, other.id);

    expect(activate).toHaveBeenCalledWith(other.id);
    await waitFor(() => expect(select).toHaveValue(other.id));
  });
});
