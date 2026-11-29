import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ConnectionTestResult } from "@kaigara/shared-types";
import { createConnectionsClient, type ConnectionProbe } from "@/lib/api/connectionsClient";
import { makeClient, renderWithApi } from "@/test/renderWithApi";
import { ConnectPage } from "./ConnectPage";

const SSP = "https://admin-shell.io/aas/API/3/0/AssetAdministrationShellRepositoryServiceSpecification/SSP-002";

function result(overrides: Partial<ConnectionTestResult> = {}): ConnectionTestResult {
  return {
    reachable: true,
    probedUrl: "http://127.0.0.1:8081/api/v3/description",
    probedEndpoint: "description",
    httpStatus: 200,
    latencyMs: 12,
    profiles: [SSP],
    detail: "The server answered.",
    checkedAt: new Date().toISOString(),
    ...overrides,
  };
}

function setup(probe: ConnectionProbe) {
  const connections = createConnectionsClient({ probe, persistLocally: false });
  renderWithApi(<ConnectPage />, makeClient({ connections }));
  return connections;
}

async function cardFor(name: string) {
  const title = await screen.findByText(name);
  let node: HTMLElement | null = title;
  while (node && !within(node).queryByRole("button", { name: "Test" })) node = node.parentElement;
  if (!node) throw new Error(`no card for ${name}`);
  return within(node);
}

describe("ConnectPage", () => {
  it("lists the connections, with the active one marked", async () => {
    setup(async () => result());

    expect(await screen.findByText("Remote AAS server")).toBeInTheDocument();
    expect(screen.getByText("Fake AAS (local)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Active" })).toBeDisabled();
  });

  it("shows the probe verdict, the request that produced it and the advertised profile", async () => {
    const probe = vi.fn<ConnectionProbe>(async () => result());
    setup(probe);

    const card = await cardFor("Fake AAS (local)");
    await userEvent.click(card.getByRole("button", { name: "Test" }));

    expect(await card.findByText("GET http://127.0.0.1:8081/api/v3/description")).toBeInTheDocument();
    expect(card.getAllByText("Reachable")).not.toHaveLength(0);
    expect(card.getByText("→ 200")).toBeInTheDocument();
    expect(card.getByText("AAS Repository SSP-002")).toBeInTheDocument();
    expect(probe).toHaveBeenCalledOnce();
    expect(probe.mock.calls[0][0].id).toBe("fake-aas-local");
  });

  it("reports an unreachable server as such, and a missing probe service as a failed probe", async () => {
    const probe: ConnectionProbe = async (connection) =>
      connection.id === "fake-aas-local"
        ? result({ reachable: false, profiles: undefined, httpStatus: undefined, detail: "Connection refused" })
        : result({
            reachable: false,
            profiles: undefined,
            detail: "probe service down",
            error: { kind: "probe-unavailable", message: "probe service down" },
          });
    setup(probe);

    const down = await cardFor("Fake AAS (local)");
    await userEvent.click(down.getByRole("button", { name: "Test" }));
    expect(await down.findByText("Connection refused")).toBeInTheDocument();
    expect(down.getAllByText("Unreachable")).not.toHaveLength(0);

    const noProbe = await cardFor("Eclipse BaSyx");
    await userEvent.click(noProbe.getByRole("button", { name: "Test" }));
    expect(await noProbe.findByText("Probe failed")).toBeInTheDocument();
    // Not being able to ask must not be reported as the server being down.
    expect(noProbe.queryByText("Unreachable")).not.toBeInTheDocument();
  });

  it("activates a connection, leaving exactly one active", async () => {
    setup(async () => result());

    const card = await cardFor("Eclipse BaSyx");
    await userEvent.click(card.getByRole("button", { name: "Activate" }));

    await waitFor(() => expect(card.getByRole("button", { name: "Active" })).toBeDisabled());
    expect(screen.getAllByRole("button", { name: "Active" })).toHaveLength(1);
  });

  it("removes a connection", async () => {
    setup(async () => result());

    const card = await cardFor("Eclipse BaSyx");
    await userEvent.click(card.getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(screen.queryByText("Eclipse BaSyx")).not.toBeInTheDocument());
  });

  it("adds a connection and probes it straight away", async () => {
    const probe = vi.fn<ConnectionProbe>(async () => result());
    setup(probe);

    await userEvent.click(await screen.findByRole("button", { name: "+ Add connection" }));
    await userEvent.type(screen.getByPlaceholderText("Eclipse BaSyx"), "My server");
    await userEvent.type(screen.getByPlaceholderText("http://localhost:8081/api/v3"), "http://my.server/api/v3");
    await userEvent.click(screen.getByRole("button", { name: "Add connection" }));

    expect(await screen.findByText("My server")).toBeInTheDocument();
    await waitFor(() => expect(probe).toHaveBeenCalledOnce());
    expect(probe.mock.calls[0][0].baseUrl).toBe("http://my.server/api/v3");
  });

  it("accepts a sub-second timeout", async () => {
    const probe = vi.fn<ConnectionProbe>(async () => result());
    setup(probe);

    await userEvent.click(await screen.findByRole("button", { name: "+ Add connection" }));
    await userEvent.type(screen.getByPlaceholderText("Eclipse BaSyx"), "Fast server");
    await userEvent.type(screen.getByPlaceholderText("http://localhost:8081/api/v3"), "http://fast.server");
    const timeout = screen.getByRole("spinbutton", { name: /Timeout/ });
    await userEvent.clear(timeout);
    await userEvent.type(timeout, "0.25");
    expect(timeout).toBeValid();
    await userEvent.click(screen.getByRole("button", { name: "Add connection" }));

    expect(await screen.findByText("Fast server")).toBeInTheDocument();
    await waitFor(() => expect(probe).toHaveBeenCalledOnce());
    expect(probe.mock.calls[0][0].defaultTimeoutSeconds).toBe(0.25);
  });
});
