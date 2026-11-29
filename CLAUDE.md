# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) and other AI coding assistants when
working in this repository. Human contributors will find the same rules, with more context, in
`CONTRIBUTING.md` and `docs/architecture.md`.

## What this is

Kaigara (貝殻, "seashell", a nod to the Asset Administration *Shell*) is a generic, standards-based
benchmarking tool for AAS (Asset Administration Shell) servers. Connect, Load, Compose, Run and
Analyze are real end to end. A composed timeline is validated, compiled into a set of small k6
scripts (one per request type of each load, at its share of the load's rate, carrying the literal
identifiers it addresses, scheduled by a thin `main.js`) and executed against a target server,
with live metrics streamed back. Analyze aggregates the run's complete request record
server-side (`backend/src/runs/runAnalysis.ts`, `GET /api/runs/:id/analysis`), filtered by
clicking Loads or track heads on the run's own timeline. Not built yet: the four non-`method`
phases (preparation, pre/postconditions, cleanup), which do not run at all, persistent run
history, and resource-usage correlation. The scenario format is still settling.

**Read `docs/architecture.md` before proposing structural changes.** It records the design
principles and the decisions behind the engine adapter seam, the k6 compilation model and
compile-time identifier resolution. Don't re-derive or re-litigate those from scratch.

## Repository layout

- `README.md`: what the tool is, quick start, documentation map.
- `docs/`: user-facing and architecture documentation. `walkthrough.md` (the five-screen tour,
  screenshots under `images/walkthrough/`), `architecture.md`, `development.md`, `docker.md`, and
  the PlantUML diagrams `metamodel.puml`/`.png` and `architecture.puml`/`.png`. Re-render a diagram
  with `plantuml -tpng docs/<name>.puml`; the `@startuml <name>` line matches the filename, so it
  overwrites the committed PNG.
- `frontend/`: the React/TypeScript/Vite app. Its architecture notes live in `frontend/CLAUDE.md`.
- `frontend/submodel-templates/`: vendored IDTA reference material, **downloaded, not committed**
  (`.gitignore` keeps only its README, `refresh.sh`, `index.py` and `inventory.json`; run
  `refresh.sh` on a fresh clone if you need it). All published submodel template families, the AAS
  metamodel schemas with their conformance examples, and the IDTA-0100x specification PDFs.
  **`inventory.json` is the index** (IDTA number, version, `idShort`, `semanticId`, element count
  per template).
- `backend/`: Fastify orchestrator. Connection probe (`src/connections/`), scenario library
  (`src/scenarios/library.ts`, a folder of documents, `KAIGARA_SCENARIOS_DIR`), timeline execution
  (`src/runs/` → `src/engines/k6/`, `POST /api/runs`), run archive and analysis. The whole surface
  is browsable and executable at **`/swagger`**. **Read `backend/README.md` before touching the
  backend**; it explains the pipeline and its constraints.
- `backend/scenarios/`: the shipped demo scenarios, as data. Its README documents each one.
  `backend/test/scenarioLibrary.test.ts` validates every file.
- `backend/payloads/attachments/`: PNG/PDF samples for *Upload attachment* requests. **Generated,
  not committed** (`ATTACHMENT_SAMPLES` in shared-types; `npm run payloads:generate -w backend`).
- `packages/shared-types/`: the domain model shared by frontend and backend, so the two cannot
  drift. Scenario metamodel (`Scenario`/`LoadTimeline`/`Track`/`Load`, the polymorphic
  `LoadShape` and `RequestGenerator` hierarchies, `RequestComposition`), the run wire contract
  (`runExecution.ts`), and `ServerConnection`/`RunState`/`RunAnalysis`/`EngineId`.
  `loadTimelineValidation.ts` is the **single** validator for an untrusted timeline (Code view and
  backend), and `scenarioDocument.ts` the **single** reader for an untrusted scenario document
  (Load screen drop zone and backend library). The JSON Schema in `schema/` is *generated* from
  `src/loadTimelineSchema.ts` (`npm run schema:emit -w @kaigara/shared-types`), so never edit it
  by hand. Internal imports carry explicit `.ts` extensions so the backend can consume the package
  under plain `node`; keep new ones that way.

## Direction

- **Standards-first.** All interaction with a target server goes through the standardised IDTA
  REST API (IDTA-01002), via the one endpoint table `backend/src/timeline/aasOperations.ts`, never
  vendor-specific internals.
- **Pluggable engine, k6 only.** Compilation sits behind the `EngineAdapter` interface. Only the
  k6 adapter exists (k6 run as an external subprocess, never linked in-process: a licensing
  boundary, k6 is AGPL). Don't build other adapters speculatively, and don't let engine-specific
  fields leak into the shared scenario/run/results types. No plan crosses the adapter seam:
  `RunService` hands the adapter the authored timeline, and `K6Adapter.compile()` does the whole
  translation (`engines/k6/compileTimeline.ts`, harvesting through `harvestIdentifiers.ts` and
  rendering through `scriptTemplates.ts`), returning only a thin `CompiledRun` summary. `K6Plan`
  is internal to `engines/k6/`.
- **Scenarios are data.** A benchmark is a declarative document (preparation → precondition
  checks → method → postcondition checks → cleanup), editable visually and as JSON, backed by the
  same document.
- **Minimal footprint.** The tool's own UI/storage/bookkeeping must not compete for CPU, memory
  or network with the load it generates. This is why charts are small hand-rolled SVG (uPlot is
  the swap-in if they must stream), why metrics are aggregated server-side, and why the generated
  scripts send nothing the timeline did not author.

## Commands

Run from the repo root (npm workspaces):

```bash
npm install                    # installs all workspaces
npm run dev                    # the whole stack: orchestrator :5174 + stub AAS :8081 + Vite :5173
npm run dev -- --no-stub       # ... without the stub AAS server
npm run stop                   # stop whatever holds 5173/5174/8081
npm run dev -w frontend        # Vite dev server alone (also serves the probe and library in-process)
npm run build -w frontend      # tsc -b && vite build
npm run lint -w frontend       # oxlint
npm run dev -w backend         # Fastify orchestrator on :5174 (node --watch, no build step)

npm test -w @kaigara/backend        # node --test: compiler, output parser, library, API docs, analysis
npm test -w @kaigara/shared-types   # node --test: timeline round-trip + validation
npm test -w @kaigara/frontend       # Vitest + Testing Library
npm run test:engine -w backend      # k6 engine suite: needs k6; `test:engine:smoke` = one case per shape
npm run test:e2e -w frontend        # Playwright (needs `npx playwright install chromium` once)
npm run typecheck -w @kaigara/backend
npm run schema:check -w @kaigara/shared-types   # JSON Schema still matches its TS source
npm run stub-aas -w backend         # dev-only in-memory AAS server on :8081
```

Adding a demo scenario is copying a JSON file into `backend/scenarios/`. It is data, not code, and
`npm test -w @kaigara/backend` validates every file there.

The connection probe runs in the Node process, never the browser (CORS would make an arbitrary
AAS server unreachable and indistinguishable from a down one). The Vite dev server mounts the
*same* `probeConnection` module and the *same* scenario-library module in-process, so
`npm run dev -w frontend` alone is enough to use the Connect and Load screens; see
`frontend/vite.config.ts`.

## Scenario model conventions (frontend, backend and shared-types)

### The timeline document, and its two views

The Compose screen's Visual and Code views are **two renderings of one document**, not an editor
plus an export. `scenarioStore` holds the single `LoadTimeline`; `TimelineView` mutates it through
the store's immutable helpers, and `CodeEditorView` debounces text back through
`editor/scenarioSerialization.ts`. Keeping that true is the whole design, so:

- Serialization is just `JSON.stringify(timeline)`: `toJSON()` cascades through
  Track/Load/LoadShape/RequestComposition. Never add a second, separate export shape; the bytes the
  Code view shows are the bytes posted to `POST /api/runs`.
- Never object-spread a metamodel instance (`{...load, x}`). That drops the prototype and yields a
  plain object whose `toJSON()`/`rateAt()` are gone. Use `.with()`; for the polymorphic classes that
  have none (LoadShape, RequestGenerator), use `patchShape`/`patchGenerator` in
  `compose/timeline/modelFactories.ts`, which round-trip through `toJSON()`/`fromJSON()`.
  `store/scenarioStore.ts` funnels every mutation through its own `mapTrack`/`mapLoad`.
- Parsing untrusted text goes through `parseText`/`parseLoadTimeline`, never `fromJSON` directly:
  the constructors only guard the polymorphic `kind` discriminants, so an unvalidated document
  produces a `LoadTimeline` full of `undefined` that fails much later and far away.
- Invalid edits **must not** silently stop syncing. The Code view's status bar reports errors
  (which block the update, leaving the last good document on the canvas) separately from warnings
  (which do not).

Adding a field to the metamodel means touching four places, in this order: the class + its
`toJSON`/`fromJSON`, `loadTimelineSchema.ts` (then `npm run schema:emit`), the matching rule in
`loadTimelineValidation.ts`, and, if the engine should act on it, the k6 adapter's compiler
`backend/src/engines/k6/compileTimeline.ts`. An optional field must be *omitted* from `toJSON`
when unset, or existing documents stop round-tripping byte-identically. A field missing from the
schema is worse than one missing everywhere: `additionalProperties: false` means the editor flags
a document the app itself just wrote.

### Track colours live in the document

A Track's colour is part of the scenario, not of the renderer. `withAssignedTrackColors` runs when
a scenario is loaded and `assignTrackColors` when a track is added (both in `scenarioStore`), so
the colour is written into the document at those two points rather than being re-derived on every
render. That makes a scenario look the same for everyone who opens it.

The palette is `packages/shared-types/src/trackPalette.ts`, **literal hex, not CSS variables**:
a `var(--…)` in a portable JSON document would mean nothing outside this app's stylesheet. So each
entry has to clear **≥ 3:1 contrast against `--color-surface` in *both* themes**, and
`test/trackPalette.test.ts` asserts it. Re-derive replacements against both surfaces, and don't
reorder the hues (the order keeps neighbouring tracks distinguishable).

`trackColorLookup` in `timeline/trackColors.ts` is a safety net for a track hand-written into the
Code view without a colour: it applies the same rule, so a colourless track never renders unstyled.

### Load shapes are classes, not tagged config

`LoadShape.rateAt(elapsed, duration)` is the one definition of a shape's request rate, and both the
Compose overlay chart (`overlay/computeRateCurve.ts`) and the k6 compiler sample it. That is why
neither has a per-kind `switch`, and why a new shape kind needs no changes in either: add the
subclass and its `fromJSON` case. A new kind is only finished once it has a row in the `CASES`
table of `packages/shared-types/test/loadShape.test.ts` (typed `Record<LoadShapeKind, …>` and
cross-checked against the JSON Schema) and a field block in `LoadShapePanel`, which
`LoadShapePanel.test.tsx` checks per kind. Re-deriving a curve anywhere else would let the preview
and the actual run disagree.

Narrow with `instanceof`, not `shape.kind === "..."`: TypeScript does not narrow a class hierarchy
on a discriminant-looking field.

## Writing style for code comments and docs

Describe the code as it is and why. Don't narrate its history ("used to", "no longer", "was
renamed"); that belongs in commit messages. Never commit credentials, tenant URLs or other
deployment-specific values; use `.env.local` and `.example` domains.
