import { describe, expect, it, vi } from "vitest";
import { Route, Routes, useLocation } from "react-router-dom";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunArchiveDetail, RunArchiveEntry, ScenarioLibraryView } from "@kaigara/shared-types";
import { useScenarioStore } from "@/features/compose/store/scenarioStore";
import { ApiRequestError } from "@/lib/api/httpError";
import { createMockApiClient } from "@/lib/api/mockClient";
import { makeClient, renderWithApi } from "@/test/renderWithApi";
import { makeScenario, makeTimeline } from "@/test/fixtures";
import { LoadPage } from "./LoadPage";

const library: ScenarioLibraryView = {
  directory: "/srv/scenarios",
  entries: [
    { id: "good", name: "Good scenario", description: "Opens fine.", file: "good.json" },
    {
      id: "bad",
      name: "Broken scenario",
      description: "Does not parse.",
      file: "bad.json",
      issues: [{ path: "tracks/0", message: "expected an object", severity: "error" }],
    },
  ],
};

function Compose() {
  return <div>Compose screen at {useLocation().pathname}</div>;
}

function renderLoad(scenarios: Partial<ReturnType<typeof makeClient>["scenarios"]> = {}) {
  const client = makeClient({
    scenarios: {
      library: async () => library,
      instantiate: async () => makeScenario("From library"),
      ...scenarios,
    },
  });
  return renderWithApi(
    <Routes>
      <Route path="/" element={<LoadPage />} />
      <Route path="/compose" element={<Compose />} />
    </Routes>,
    client,
  );
}

function fileOf(content: string, name = "scenario.json") {
  return new File([content], name, { type: "application/json" });
}

function fileInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("no file input");
  return input;
}

describe("LoadPage — scenario library", () => {
  it("lists library entries and disables the unreadable one, naming the reason", async () => {
    renderLoad();

    expect(await screen.findByText("Good scenario")).toBeInTheDocument();
    expect(screen.getByText("/srv/scenarios")).toBeInTheDocument();
    expect(screen.getByText("Unreadable")).toBeInTheDocument();
    expect(screen.getByText(/expected an object/)).toBeInTheDocument();

    const [openGood, openBad] = screen.getAllByRole("button", { name: "Open" });
    expect(openGood).toBeEnabled();
    expect(openBad).toBeDisabled();
  });

  it("opens a library scenario into the store and jumps to Compose", async () => {
    const instantiate = vi.fn(async () => makeScenario("From library"));
    renderLoad({ instantiate });

    await userEvent.click((await screen.findAllByRole("button", { name: "Open" }))[0]);

    expect(await screen.findByText("Compose screen at /compose")).toBeInTheDocument();
    expect(instantiate).toHaveBeenCalledWith("good");
    expect(useScenarioStore.getState().scenarioName).toBe("From library");
  });

  it("shows why a scenario could not be opened, with the validator's issues", async () => {
    renderLoad({
      instantiate: async () => {
        throw new ApiRequestError("422 Unprocessable", 422, [
          { path: "tracks/2/loads/0/durationSeconds", message: "must be >= 0", severity: "error" },
        ]);
      },
    });

    await userEvent.click((await screen.findAllByRole("button", { name: "Open" }))[0]);

    expect(await screen.findByRole("alert")).toHaveTextContent('Could not open "good"');
    expect(screen.getByText(/durationSeconds/)).toBeInTheDocument();
  });

  it("says so when the library cannot be reached", async () => {
    renderLoad({
      library: async () => {
        throw new Error("The scenario library requires the Kaigara backend");
      },
    });

    expect(await screen.findByText("The scenario library is unavailable")).toBeInTheDocument();
    expect(screen.getByText(/requires the Kaigara backend/)).toBeInTheDocument();
  });

  it("says so when the library is empty", async () => {
    renderLoad({ library: async () => ({ directory: "/x", entries: [] }) });

    expect(await screen.findByText(/No scenario files in the library folder/)).toBeInTheDocument();
  });
});

describe("LoadPage — scenario file drop zone", () => {
  it("opens a dropped full scenario document", async () => {
    renderLoad();
    const document = JSON.stringify(makeScenario("Dropped").toJSON());

    await userEvent.upload(fileInput(), fileOf(document));

    expect(await screen.findByText("Compose screen at /compose")).toBeInTheDocument();
    expect(useScenarioStore.getState().scenarioName).toBe("Dropped");
  });

  it("opens a bare method timeline, the shape the Code view shows", async () => {
    renderLoad();

    await userEvent.upload(fileInput(), fileOf(JSON.stringify(makeTimeline()), "timeline.json"));

    expect(await screen.findByText("Compose screen at /compose")).toBeInTheDocument();
    expect(useScenarioStore.getState().timeline.tracks).toHaveLength(1);
  });

  it("rejects text that is not JSON, naming the file", async () => {
    renderLoad();

    await userEvent.upload(fileInput(), fileOf("{nope", "broken.json"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("broken.json is not valid JSON");
    expect(screen.queryByText(/Compose screen/)).not.toBeInTheDocument();
  });

  it("lists the offending paths of an invalid timeline", async () => {
    renderLoad();
    const bad = { totalDurationSeconds: -1, tracks: [] };

    await userEvent.upload(fileInput(), fileOf(JSON.stringify(bad), "invalid.json"));

    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(alert).toHaveTextContent(/totalDurationSeconds/));
  });

  it("refuses an oversized file without reading it", async () => {
    renderLoad();
    const huge = fileOf("{}", "huge.json");
    Object.defineProperty(huge, "size", { value: 6 * 1024 * 1024 });

    await userEvent.upload(fileInput(), huge);

    expect(await screen.findByRole("alert")).toHaveTextContent(/larger than the 5\.0 MB limit/);
  });
});

describe("LoadPage — from a previous run", () => {
  const entry: RunArchiveEntry = {
    id: "archive-1",
    runId: "run-1",
    scenarioName: "Nightly soak",
    targetBaseUrl: "http://aas.example/api/v3",
    engineId: "k6",
    calledAt: "2026-11-01T10:00:00.000Z",
    status: "completed",
    requests: 1200,
  };

  function renderWithArchive(detail: (id: string) => Promise<RunArchiveDetail>) {
    const archiveDetail = vi.fn(detail);
    const client = makeClient({
      scenarios: { library: async () => library, instantiate: async () => makeScenario() },
      runs: { ...createMockApiClient().runs, archiveList: async () => [entry], archiveDetail },
    });
    renderWithApi(
      <Routes>
        <Route path="/" element={<LoadPage />} />
        <Route path="/compose" element={<Compose />} />
      </Routes>,
      client,
    );
    return archiveDetail;
  }

  async function pickRun() {
    await userEvent.click(screen.getByRole("button", { name: "Choose run…" }));
    await userEvent.click(await screen.findByText("Nightly soak"));
  }

  it("opens the archived run's authored timeline in Compose as a new scenario", async () => {
    const timeline = makeTimeline();
    const archiveDetail = renderWithArchive(async () => ({
      manifest: entry,
      timeline: timeline.toJSON(),
      plan: null,
      requestLog: null,
    }));

    await pickRun();

    expect(await screen.findByText("Compose screen at /compose")).toBeInTheDocument();
    expect(archiveDetail).toHaveBeenCalledWith("archive-1");
    const state = useScenarioStore.getState();
    expect(state.scenarioName).toBe("Nightly soak");
    expect(JSON.stringify(state.timeline)).toBe(JSON.stringify(timeline));
  });

  it("explains a run that has no archived timeline instead of opening an empty scenario", async () => {
    renderWithArchive(async () => ({ manifest: entry, timeline: null, plan: null, requestLog: null }));

    await pickRun();

    expect(await screen.findByRole("alert")).toHaveTextContent(/has no archived timeline/);
    expect(screen.queryByText(/Compose screen/)).not.toBeInTheDocument();
  });

  it("lists the issues of an archived timeline that no longer validates", async () => {
    renderWithArchive(async () => ({
      manifest: entry,
      timeline: { totalDurationSeconds: 60, tracks: [42] } as unknown as RunArchiveDetail["timeline"],
      plan: null,
      requestLog: null,
    }));

    await pickRun();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/is not a usable scenario/);
    expect(alert.querySelectorAll("li").length).toBeGreaterThan(0);
  });
});
