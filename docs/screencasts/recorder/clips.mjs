// The clip manifest: id, file-name slug, section, title, description. Shared by encode.mjs (which
// names the media files) and build-page.mjs (which lists them), so the two cannot drift apart.
// Media files are named <ID>-<Section>-<Slug>, e.g. A1-Connect-AddAndTestConnection.mp4.
export const SECTIONS = [
  { id: "connect", title: "Connect", blurb: "Tell Kaigara which AAS servers you might benchmark, and check they speak the standard." },
  { id: "load", title: "Load", blurb: "Get a scenario onto the canvas: from the library, a file, a previous run — or a plain-language description." },
  { id: "compose", title: "Compose", blurb: "Shape the load: tracks, loads, shapes, request mixes — visually or as the JSON that runs." },
  { id: "run", title: "Run", blurb: "Compile to k6, execute against the active server, and watch the results stream in." },
  { id: "analyze", title: "Analyze", blurb: "Turn a run's complete request record into a report — and narrow it to any load." },
];

export const CLIPS_RAW = [
  ["A1", "AddAndTestConnection", "connect", "Add a server connection and test it", "Add a BaSyx AAS environment, run the standards-only probe (GET /description), see the advertised conformance profiles, and make it the active target."],
  ["A2", "AuthHeadersOAuthAndFailures", "connect", "Auth headers, OAuth2 and failure states", "Masked auth headers, OAuth2 client credentials, a registry that is reachable but advertises different profiles, and an unreachable server."],
  ["A3", "SwitchActiveServer", "connect", "Switch the active server from anywhere", "The header's Server switch on Compose and Run — no trip back to Connect."],
  ["B1", "OpenFromLibrary", "load", "Open a scenario from the library", "The scenario library as cards — including a broken file shown with its exact error — and opening the Lifecycle showcase."],
  ["B2", "AddAiProvider", "load", "Add an AI provider", "The AI provider dialog: Hugging Face, OpenAI, Anthropic and Gemini; the key stays in the browser. Check key lists the models the key may call and picks a small one."],
  ["B3", "GenerateFromDescription", "load", "Generate a scenario from a description", "Plain language in, an editable scenario out.", true],
  ["B4", "DropScenarioFile", "load", "Drop a scenario file", "Drop a scenario JSON file onto the Load screen and land on Compose."],
  ["B5", "ReopenPreviousRun", "load", "Re-open what a previous run executed", "Pick an archived run and get exactly the timeline it executed, as a new scenario."],
  ["C1", "ComposeTour", "compose", "A tour of the Compose screen", "Track canvas, load shape, request composition, request catalogue and the expected-requests overlay; zoom and scenario length."],
  ["C2", "Tracks", "compose", "Tracks: add, rename, recolour, reorder, delete", "Add a track, rename it, give it a colour, drag it to the top, move it with the arrows, and delete it."],
  ["C3", "Loads", "compose", "Loads: add, drag, resize, reshape, remove", "Drag a load along its track (5-second snap), stretch it, add one on an empty spot, cycle through all six shapes, tune its rate, delete it."],
  ["C4", "RequestCompositionAndCatalogue", "compose", "Request composition and the catalogue", "The weighted request mix, catalogue search and filters, adding a pattern, weights, the parameter dialog, authoring-only patterns, removing a request."],
  ["C5", "VisualAndCode", "compose", "Visual and Code: one document, two views", "Edit the JSON directly — the timeline follows; a typo is flagged in place."],
  ["C6", "RenameDownloadUpload", "compose", "Rename, download and upload", "Rename, download as JSON, change something, upload the file back; a file that isn't a timeline is refused with the reason."],
  ["C7", "ExchangeCapture", "compose", "Exchange capture settings", "Decide up front how much of each request and response a run keeps."],
  ["C8", "EditWithAi", "compose", "Edit the timeline with AI", "One instruction, applied to the whole timeline.", true],
  ["C9", "LightAndDark", "compose", "Light and dark", "The whole UI, charts included, in both themes."],
  ["D1", "EstimateAndConcretePlan", "run", "Before you press Run: estimate and concrete plan", "The load-generator estimate on hover, and the compiled, time-ordered request schedule — without sending a request."],
  ["D2", "LiveRun", "run", "A live run", "Req/s, totals, failures and p95 streaming live against BaSyx; locked target and navigation while it runs; a marked jump cut to the end."],
  ["D3", "InspectRequestsAndResponses", "run", "Inspect requests and responses", "Sort and filter the request/response log, narrow it to one load, and open the literal request and response."],
  ["D4", "StopAndReopenArchivedRun", "run", "Stop, run again, reopen an archived run", "Stop a run part-way, then reopen an archived run whose error log shows a saturated server."],
  ["E1", "ReadingARunReport", "analyze", "Reading a run report", "The requests account, self-explaining terms, per-load latency box plots, and the charts below."],
  ["E2", "TimelineAsFilter", "analyze", "The timeline is the filter", "Click loads and track heads to recompute every number for just them; clear the selection; toggle from the By-load table."],
  ["E3", "ServerSaturation", "analyze", "When the server saturates", "A 2,000 req/s burst against a local BaSyx: a third of the requests fail, latency hits the timeout, and the Errors table groups the failures."],
  ["E4", "CompareRuns", "analyze", "Compare runs from the archive", "Switch the report between a stopped run and a completed one."],
];


export const WALKTHROUGH = {
  id: "W",
  slug: "KaigaraInTwoMinutes",
  title: "Kaigara in two minutes",
  description:
    "Test a BaSyx connection, open the Lifecycle showcase, reshape its loads, run it live against the server, inspect a literal PUT, and narrow the analysis to the updates.",
};

const sectionTitle = (id) => SECTIONS.find((s) => s.id === id)?.title ?? id;

export const CLIPS = CLIPS_RAW.map(([id, slug, section, title, description, needsKey]) => ({
  id,
  slug,
  section,
  title,
  description,
  needsKey: Boolean(needsKey),
  name: `${id}-${sectionTitle(section)}-${slug}`,
}));

/** The media base name for a clip id ("W" is the walkthrough). */
export function mediaName(id) {
  if (id === "W") return `W-Walkthrough-${WALKTHROUGH.slug}`;
  const clip = CLIPS.find((c) => c.id === id);
  if (!clip) throw new Error(`No clip ${id} in clips.mjs`);
  return clip.name;
}
