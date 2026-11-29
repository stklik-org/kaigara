import { ScenarioFileError, scenarioFromParsed, type RunArchiveDetail, type Scenario } from "@kaigara/shared-types";

/**
 * "Create a scenario from a previous run": turns one archived run (`GET /api/runs/archive/:id`)
 * back into an editable Scenario — the *authored* timeline the run was compiled from, not a
 * reconstruction from its request log, so what reopens in Compose is exactly what was executed.
 *
 * The timeline goes through `scenarioFromParsed`, the same reader the drop zone and the scenario
 * library use: an archived document is untrusted data like any other (it may predate a metamodel
 * change), so a run whose timeline no longer validates fails here with the offending paths rather
 * than producing a half-built scenario.
 */
export function scenarioFromRun(detail: RunArchiveDetail): Scenario {
  const { manifest, timeline } = detail;
  const label = `the run of ${formatCalledAt(manifest.calledAt)}`;
  if (!timeline) {
    throw new ScenarioFileError(
      `${capitalise(label)} has no archived timeline — it predates timeline archiving, or never got past compiling.`,
    );
  }
  return scenarioFromParsed(
    {
      id: `${slug(manifest.scenarioName) || "scenario"}-from-run`,
      name: manifest.scenarioName,
      description: `Recreated from ${label} against ${manifest.targetBaseUrl} (run ${manifest.runId}).`,
      phases: { method: timeline },
    },
    label,
  );
}

function formatCalledAt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
