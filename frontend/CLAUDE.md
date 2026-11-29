# frontend/CLAUDE.md

Loaded when working under `frontend/`. Repo-wide rules (the timeline document and its two views,
track colours, load shapes) stay in the root `CLAUDE.md`.

## Architecture

Feature-based, under `frontend/src/`:

- `app/` — `AppShell.tsx`: the persistent Connect→Load→Compose→Run→Analyze pill nav (click-to-jump,
  not a wizard) that wraps every route, plus the theme provider. Routes are declared in `App.tsx`.
- `features/{connect,load,compose,run,analyze}/` — one folder per lifecycle stage. `compose/` has
  the most going on: `ComposePage` (Visual/Code toggle, the Run button), `timeline/` (the
  `@xzdarcy/react-timeline-editor` track canvas, its adapters, and the model factories that create
  what it edits), `panels/` (the info row — Load shape · Request composition · Request catalogue —
  in `ResizableColumns`, plus the parameter dialog and the small labelled fields they share),
  `catalog/` (**the payload editor's data**, see below), `overlay/` (the expected-requests preview
  chart), `editor/` (the Monaco JSON view + serialization), and `store/` (`scenarioStore`, the
  single source of truth both views read and write). `run/RunPage` takes the run to follow from `?runId=`, which Compose
  sets after posting a timeline, and reads the track stack from `scenarioStore` — the backend holds
  an execution plan, not the authored document. Compose, Run and Analyze share one layout and one
  canvas. `components/ui/StageLayout` is the three-pane stack all three render — the selected
  Load's shape/composition on top (two matched-width columns, `panels/panelLayout.ts`, beside a
  per-stage third column: catalogue / live execution / totals of the selection, `analyze/RunTotals.tsx`), the timeline in the
  middle, the stage's own data at the bottom (expected requests / request-response log / charts
  for the selected Loads) — with one set of persisted pane sizes.
  `compose/timeline/TimelineCanvas` is the one timeline: toolbar row, resizable head column, row
  height, ruler, end marker; zoom and head width live in `timelineViewStore`, shared across screens.
  `TimelineView` (edit) and `ReadOnlyTimeline` (play on Run, filter on Analyze) only differ in their
  heads and the interaction props they pass. Change the look in the canvas, never per screen.
- `lib/api/` — **the seam between UI and data.** `client.ts` defines the `ApiClient` interface
  (connections/scenarios/runs/analysis); `ApiProvider.tsx` + `ApiContext.ts` supply an
  implementation via context, and `defaultClient.ts` composes the one the app runs on. Every
  screen reads through `useApi()`, never the data modules directly, so a data source can be
  swapped here without changing feature code.
  - `connectionsClient.ts` — **real, not mocked**: `test()` probes the target server through the
    backend, and the connection list is the user's own, persisted in `localStorage`. Seed entries live
    in `lib/mock/connections.ts` (`.example` placeholders, the local stub, local BaSyx);
    `lib/api/devTargetDefaults.ts` fills the placeholder from `VITE_DEV_TARGET_*` in `.env.local`.
  - `runsClient.ts` — **real, not mocked**: `start()` serializes the composed timeline
    (`LoadTimeline.toJSON()`, byte-identical to what the Code view shows) and posts it to
    `POST /api/runs`; live state arrives over SSE. There is no separate export format to keep in
    sync — that is the point. The mock client's run methods reject with "requires the backend"
    rather than faking a run, because inventing latency numbers for someone who came to measure
    real ones is worse than an error.
  - `scenariosClient.ts` — **real, not mocked**: `library()`/`instantiate()` read the backend's
    scenario-library folder. The Vite dev server mounts that same module in-process (like the
    probe, it only needs a filesystem), so `npm run dev -w frontend` alone shows a populated Load
    screen. Broken files come back *listed* with their issues rather than omitted, and the Load
    screen renders them as unopenable cards.
  - `analysisClient.ts` — **real, not mocked**: `get(runId, loadIds?)` reads
    `GET /api/runs/:id/analysis`, computed server-side from the run's complete request record (live
    or archived — `backend/src/runs/runAnalysis.ts`). The Analyze screen's filter is a Load
    selection made on the run's timeline (a track-head click toggles all of its Loads), resolved
    to `loadId`s in `analyze/analysisFilter.ts`; nothing or everything selected means the whole
    run. The backend filters by Load only. The Run screen fetches the same analysis once for a finished run and overlays it
    (`run/runArchiveView.ts`'s `withRunAnalysis`), which is what gives a reopened archived run its
    req/s series, error log and exact stats.
  - `mockClient.ts` — the base for tests and backend-less use, with static data in `lib/mock/`. It reuses
    `createConnectionsClient` with a fake probe, so there is one connections implementation, not
    two. `lib/mock/connections.ts` seeds the list; its entries are starting points the user edits,
    not fixtures, which is why their `reachable` is `"unknown"` until an actual probe runs. Its
    `scenarios`, `runs` **and** `analysis` methods all reject with "requires the Kaigara backend":
    the library is a folder on disk, a run needs a real engine subprocess, an analysis is nothing but
    a real run's numbers, and a stand-in for any of them would be worse than an error.
  - `httpError.ts` — one `ApiRequestError` base and one response reader, so every slice surfaces
    the backend's `{ error, issues }` the same way; `RunRequestError`/`ScenarioRequestError`
    subclass it purely so callers can tell them apart with `instanceof`.
- `components/charts/` — dependency-free hand-rolled chart primitives: `TimeSeriesChart` (lines on
  one y-axis, crosshair + tooltip, legend for ≥2 series), `ColumnChart` (HTML columns, ≤24px,
  per-column hover), `BoxPlot` (horizontal latency boxes on a shared log axis: p25–p75 box, p50
  line, p95/p99 ticks, min–max whisker) and the Run screen's `Sparkline`. Single-axis on purpose: two units means two
  charts. The latency-percentile lines use the sequential `--color-chart-p50/p95/p99` ramp in
  `index.css`, validated against both themes' surfaces — re-validate before changing it, and keep
  status colours for status. uPlot remains the swap-in if these ever have to
  stream; don't grow them into a general charting library.
- `components/ui/` — small presentational primitives (`AiIcon` — the one glyph for every AI-related affordance —, `Badge`, `Button`, `HelpTerm` — a dotted-underlined term with a hover/focus explanation, for jargon like p95 —, `Panel`,
  `SegmentedControl`, `IssueList`, `ResizableRows`).
- `lib/storage.ts`, `lib/useAsyncData.ts` — the two cross-cutting helpers. All `localStorage` goes
  through the first (it cannot throw, so no call site repeats a bare try/catch); every
  fetch-on-mount goes through the second, which owns the cancellation flag so no screen hand-rolls
  it.

Imports that cross a top-level boundary (`app/`, `components/`, `lib/`, another feature) use the
`@/` alias that `vite.config.ts` and `tsconfig.app.json` already define; imports within a feature
stay relative. There should be no `../../` anywhere.

### The request catalogue is data, not code

`features/compose/catalog/` is how a Load's payload is authored. `request-templates/*.json` is one
file per card in the catalogue panel; `parameter-types/*.json` is one file per way of filling a
parameter, each strategy carrying the JSON Schema that `SchemaFields.tsx` renders. **Adding an
endpoint or a generation strategy is a file drop** — `import.meta.glob` reads the folder with no
build step, and `catalogIssues()` surfaces a card that names a strategy which does not exist.

Two rules keep that from leaking into the executable model:

- `toRequestSpec.ts` is the **only** place the catalogue meets `@kaigara/shared-types`. A pick
  becomes an ordinary `RequestSpec`; `operation`/`target`/`weight`/`generator` stay the executable
  truth and `templateId`/`bindings` are additive provenance, so a document without them still
  round-trips byte-identically and runs — the composition list just shows it read-only. The
  shipped library is not such a document: every request in `backend/scenarios/` is a pick from a
  card the catalogue lets you add, which `backend/test/scenarioLibrary.test.ts` enforces.
  Its one inverse is `adoptTemplates.ts`, which gives a pick-less request (the AI assist's, mostly)
  a `templateId`/`bindings` — the model's own if they check out, else a deterministic
  operation × target mapping — and only ever one that lowers back through `toRequestSpec` to what
  the spec already executes, so opening and saving the dialog never silently changes a run. The
  same file generates the CATALOGUE section of the assist prompt, so a new card teaches the model
  too; `lib/assist/completeTimeline.ts` feeds a wrong pick back in the one repair round.
- `backend/src/timeline/aasOperations.ts` remains the single source of endpoints. The catalogue
  contains patterns the engine cannot issue yet (`$value`, `$metadata`, `$query`,
  `/lookup/shells`, sequences); those cards are marked `"execution": "authoring"`, and
  `engineGaps()` derives from that table what the engine will do instead. Never add an endpoint to
  a card expecting the engine to follow — grow the table.

`templates.index.json` in that folder is generated from `frontend/submodel-templates` (54 IDTA
templates, ~1 000 real idShortPaths) and is lazily imported, so the dropdowns offer real elements
without putting 140 KB in the main bundle.

## Tests

Vitest (`vitest.config.ts`, separate from `vite.config.ts` so the backend dev middleware is not
loaded) with Testing Library on jsdom; tests are colocated as `*.test.ts(x)`. Rules that keep them
honest: drive screens through `renderWithApi` and a fake `ApiClient` rather than mocking `fetch`
(only `connectionsClient.test.ts` stubs `fetch`, because the HTTP probe is what it tests); build
documents with the metamodel classes in `src/test/fixtures.ts`, never object literals; mock Monaco
(see `CodeEditorView.test.tsx`) and leave the real editor to the Playwright spec in `e2e/`. The
setup file polyfills `localStorage` because newer Node versions shadow jsdom's with a broken one.
