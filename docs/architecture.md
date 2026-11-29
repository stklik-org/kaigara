# Architecture

This document describes how Kaigara is built and why. It records the design as it stands, so
read it before changing anything structural. The component READMEs (`frontend/`, `backend/`,
`backend/scenarios/`) go one level deeper into their own code.

![System architecture](architecture.png)

*Source: [`architecture.puml`](architecture.puml). The scenario metamodel is drawn separately in
[`metamodel.png`](metamodel.png) ([source](metamodel.puml)). Re-render either with
`plantuml -tpng docs/<name>.puml`; it writes onto the committed PNG.*

## Contents

- [Design principles](#design-principles)
- [Components](#components)
- [The scenario document](#the-scenario-document)
- [The run pipeline](#the-run-pipeline)
- [Engine adapter seam](#engine-adapter-seam)
- [Licensing boundary](#licensing-boundary)
- [Compiling a timeline for k6](#compiling-a-timeline-for-k6)
  - [Shape → executor](#shape--executor)
  - [One script per request type](#one-script-per-request-type)
  - [Compile-time identifiers](#compile-time-identifiers)
  - [Credentials never enter a generated file](#credentials-never-enter-a-generated-file)
- [Results: live view, archive and analysis](#results-live-view-archive-and-analysis)
- [Not yet built](#not-yet-built)

## Design principles

**Standards-first.** Every interaction with a target server goes through the standardised
IDTA-01002 REST API, never vendor-specific internals. The probe asks for the Service Description;
the engine issues only calls from one endpoint table (`backend/src/timeline/aasOperations.ts`).
That is what lets the same scenario run unmodified against any conformant implementation, and what
makes numbers from different servers comparable at all.

**Minimal footprint.** The tool's own work must not compete for CPU, memory or network with the
load it is generating. This shapes many small decisions: the generated k6 scripts issue no request
the scenario did not author; raw per-request events are aggregated server-side and the live view
receives one small message per second; post-run analysis runs only when someone asks for it; the
charts are dependency-free SVG (uPlot is the intended swap-in if they ever have to stream); and the
shared validator is hand-rolled rather than pulling a schema library into the browser bundle.

**Scenarios are data, not code.** A benchmark is a declarative JSON document, not a script. The
scenario library is a folder you drop files into, the Load screen accepts the same files, and the
Compose screen edits exactly that document. Reusable workload profiles are data in that folder,
not hard-coded tables.

**One document, two views.** The Compose screen's Visual and Code views are two renderings of
*one* `LoadTimeline`, not an editor plus an export. Serialization is `JSON.stringify(timeline)`,
and those bytes are what the Code view shows, what Download writes and what `POST /api/runs`
validates and executes. There is no second export format to drift out of sync.

**One model, both ends.** The metamodel, its validator, the generated JSON Schema and the run wire
contract live in `packages/shared-types`, imported unchanged by the frontend and the backend. A
file the Load screen accepts is a file the backend accepts, and vice versa.

**Inspectable translation.** What the engine is about to do must be answerable by reading, not by
running: `POST /api/runs/compile` returns every generated file, the Run screen shows the concrete
schedule, and every run's exact inputs are archived with a command line that re-runs them by hand.

**Engine-agnostic results.** Scenario, run state and analysis types say nothing about k6.
Engine vocabulary stays behind the adapter seam (see below).

## Components

| Component | What it is |
|---|---|
| `frontend/` | React 19 + TypeScript + Vite. Five screens: Connect → Load → Compose → Run → Analyze. All data goes through one `ApiClient` seam (`src/lib/api/`). An optional LLM assist (`src/lib/assist/`) runs entirely in the browser. |
| `backend/` | Fastify orchestrator on `:5174`. Connection probe, scenario library, run service, k6 adapter, analysis. Self-documented at `/swagger`. Runs TypeScript directly on Node (type stripping), so there is no build step. |
| `packages/shared-types/` | The metamodel classes, `loadTimelineValidation.ts` (the single validator for untrusted timelines), `scenarioDocument.ts` (the single reader for untrusted scenario files), the generated JSON Schema, and the run/analysis wire types. |
| `backend/scenarios/` | The shipped demo scenarios, as data. Validated by the backend test suite. |
| k6 | The load generator, run as an external subprocess. |
| Stub AAS server | `backend/src/devtools/stubAasServer.ts`, an in-memory stand-in for development and demos only. |

The connection probe and the scenario library are deliberately free of Fastify. The Vite dev
server mounts the *same* modules in-process, so `npm run dev -w frontend` alone is enough for the
Connect and Load screens. Probing happens in Node, never the browser: CORS would make an arbitrary
AAS server unreachable and indistinguishable from one that is down. In production the orchestrator
serves the built UI itself (`KAIGARA_UI_DIR`) from the same origin as the API, so the frontend
calls relative `/api/...` paths with no proxy, CORS or build-time base URL.

## The scenario document

![Scenario metamodel](metamodel.png)

A **Scenario** has five phases (preparation, preconditions, method, postconditions, cleanup). Only
`method`, a **LoadTimeline**, is modelled in detail and executed; the other four are ordered lists
of opaque steps, carried in the document and reported `skipped` by a run.

A LoadTimeline holds **Tracks** (organisational lanes, each with its own colour) holding
**Loads**. A Load pairs a **LoadShape** (the request-rate curve over its window) with a
**RequestComposition** (a weighted list of **RequestSpecs**: operation × target entity × weight ×
payload **RequestGenerator**, plus identifier pool, references and id format).

Conventions that keep this model sound:

- `LoadShape.rateAt(elapsed, duration)` is the **one** definition of a shape's rate. The Compose
  preview chart and the k6 compiler both sample it, so neither has a per-kind `switch` and the
  preview cannot disagree with the run. Narrow shapes with `instanceof`, not `kind === "…"`.
- Never object-spread a metamodel instance; that drops the prototype. Use `.with()`, or for the
  polymorphic `LoadShape`/`RequestGenerator`, `patchShape`/`patchGenerator`, which round-trip
  through `toJSON()`/`fromJSON()`.
- Untrusted text is parsed through `parseLoadTimeline`/`parseScenarioDocument`, never `fromJSON`
  directly.
- The JSON Schema in `packages/shared-types/schema/` is **generated** from
  `src/loadTimelineSchema.ts` (`npm run schema:emit`), and CI checks it is current. Because the
  schema says `additionalProperties: false`, a field missing from it would make the editor flag a
  document the app itself wrote.
- Adding a field touches four places, in order: the class and its `toJSON`/`fromJSON` (omit
  optional fields when unset, so older documents keep round-tripping byte-identically) →
  `loadTimelineSchema.ts` → `loadTimelineValidation.ts` → if the engine should act on it,
  `backend/src/engines/k6/compileTimeline.ts`.
- A track's colour is written into the document (literal hex from `trackPalette.ts`, each entry
  ≥ 3:1 contrast against both themes' surfaces), so a scenario looks the same for everyone who
  opens it.

The Compose screen's **request catalogue** (`frontend/src/features/compose/catalog/`) is the
authoring surface for RequestSpecs. It is data too: one JSON file per request card and one per
parameter strategy. A pick becomes an ordinary RequestSpec through `toRequestSpec.ts`;
`templateId`/`bindings` ride along so the dialog can reopen it, while
`operation`/`target`/`generator` stay the executable truth.

## The run pipeline

```
POST /api/runs { timeline, target }
  → RunService.create()
      resolve target (incl. OAuth2 token exchange)
      → adapter.compile({ runId, timeline, target, scenarioName, workDir })
           validate · split · design identifier pools · render      (all inside engines/k6/)
         ← CompiledRun { artifacts, warnings, summary }
      record the run (only after a successful compile)
      → adapter.start(context, compiled, onSamples)
           spawn `k6 run main.js`, tail --out json → RequestSample batches
      → MetricsAggregator  → RunView over SSE (≈1 message/s)
  ← RunView
```

A compile that throws never becomes a run: the run record is inserted only after `compile()`
succeeds, and the work directory is removed if it fails. Validation errors answer 422 with the same
per-path issue list the Code view shows.

## Engine adapter seam

The "compile → run → parse" step sits behind the `EngineAdapter` interface
(`backend/src/engines/adapter.ts`). The architecture is pluggable: further engines would register
as further adapters, with the scenario format, the HTTP API and the results schema unchanged.
**Only the k6 adapter exists**, and no other adapter is built speculatively.

An adapter is handed the **authored timeline** plus the resolved target, and compiles it itself.
No intermediate "execution plan" crosses the seam. What comes back is deliberately thin:

- `compile()` returns a `CompiledRun`: the generated artifacts, non-blocking warnings, and a
  `CompiledRunSummary` (scenario name, duration, expected requests, one key/label per load), which
  is exactly what `RunService` needs to project a `RunView` and attribute live samples to loads.
- `start()` emits `RequestSample` batches and finally an exit status.

Nothing about scripts, executors, VUs or subprocesses crosses back. The k6 plan (`K6Plan`) is
internal to `engines/k6/`. A second engine would bring its own compiler. What it would share with
k6 is the metamodel, the IDTA-01002 endpoint table (`timeline/aasOperations.ts`) and the weight
arithmetic (`timeline/requestShares.ts`), the pieces any load tool would need.

Why not an engine-neutral intermediate representation? Without a second engine to validate it
against, such an IR would be guesswork. k6, Gatling and Locust do share the primitives Kaigara
needs (constant rate, linear ramp, fixed iteration count), so a real IR is possible later, designed
against two concrete engines.

Two inspection-only endpoints, `POST /api/runs/compile` and `POST /api/runs/concrete-plan`, call
the k6 compiler directly rather than through the adapter. Adding an adapter method for two debug
callers would be speculative surface. `planTimeline()` is the synchronous half of the compiler
(validate, split, schedule) and contacts nothing, which is why the concrete-plan view sends no
request at all.

## Licensing boundary

k6 is AGPL-3.0. It is run strictly **as an external subprocess**, exactly as a person would from a
terminal, and never linked into Kaigara's process. Nothing in the repository imports k6 code: the
adapter writes scripts, spawns a binary, and reads its output. The k6 version is pinned in the Dev
Container and the deployment image, because the engine version is part of every number the tool
produces.

## Compiling a timeline for k6

`backend/src/engines/k6/compileTimeline.ts` does all the thinking, so the generated scripts can be
as plain as hand-written ones. Its four steps: **validate** (the shared validator), **split** each
load into one script per request type, **design the request pools** (which identifiers each script
addresses), and **render** (`scriptTemplates.ts`).

### Shape → executor

A timeline is compiled directly into k6's executor vocabulary. Each authored shape maps to
exactly one k6 executor, chosen by type rather than by inspecting a sampled curve:

| Shape | k6 executor |
|---|---|
| `constant` | `constant-arrival-rate` |
| `spike` | `constant-arrival-rate`, held for `INSTANTANEOUS_WINDOW_SECONDS` (6 s) |
| `ramp` (endpoints differ) | `ramping-arrival-rate`, one stage |
| `ramp` (endpoints equal) | `constant-arrival-rate` |
| `individual` | `shared-iterations` (exactly N requests, within at most 6 s) |
| `sine`, `bell` | `ramping-arrival-rate`, 16 stages sampled from `rateAt()` |

`sine` and `bell` are the one place the plan approximates, because k6 has no curved executor.
Executor configs (rates, stages, VU pools) are resolved at compile time. VU pools are sized as
`rate × assumed latency`. A pool of ≤ 100 VUs is preallocated in full, because k6 drops an
iteration that falls due while it starts a VU mid-run, which is exactly what a load's cold first
second would trigger.

### One script per request type

Each load is split into **one small script per request type**. The load's executor is scaled to that
type's weight share, so a 70/30 read/create load at 100 req/s becomes a 70 req/s read script and a
30 req/s create script. An `individual` load's literal count is split by largest remainder so the
parts add back up exactly. A rate that is not a whole number per second is expressed per minute
(`rate: 200, timeUnit: "1m"`), which keeps a third of 10 req/s exact.

- **Every script is standalone.** It exports its own `EXECUTOR`, an `options` naming it, and a
  default function, so `k6 run <script>.js` runs just that request type. That works because k6
  ignores an imported module's `options` and default export.
- **A thin `main.js`** imports every script, schedules each as one k6 scenario at its load's
  `startTime`, and writes the summary. It is one k6 process because a timeline is one measurement:
  one clock, one VU budget, one summary.
- **The request generator is `requestFor(i)`**, indexed by `exec.scenario.iterationInTest` (k6's
  global iteration number for the scenario). A per-VU generator would restart per VU and let two
  VUs create the same identifier.
- **A load stays one unit in the results.** Every script of a load carries the same `load` tag, and
  a `script` tag distinguishes request types within it.

The cost: a five-request load is five k6 scenarios, each with its own VU pool, so a very wide
composition needs slightly more VUs.

### Compile-time identifiers

`read`, `update` and `delete` need identifiers that exist on the server; `create` needs ones that do
not exist yet. These are decided **by the backend, before any script is written**, and each script
carries the literal list it addresses (`const IDS = [...]`, with a comment saying where they came
from). A generated script never discovers server state, never sends a request the timeline did not
author, and has no `setup()`.

1. **Harvest** (`harvestIdentifiers.ts`): page the target's shell and submodel collections once per
   entity that needs it (bounded by `idPool.maxIds`).
2. **Design the pools**, walking the scripts in schedule order:
   - **Creates first.** Each mints its expected count plus a little headroom; those identifiers
     exist from the moment its executor window closes. An `Exact` create contributes the identifier
     its literal body names.
   - **Deletes next, in start order.** Each claims the identifiers it will remove (this run's own
     first, or the target's for `idPool.source: "server"`), so no two deletes target the same
     entity and nothing later addresses what was removed.
   - **Reads and updates last**, cycling over whatever is alive for their whole window.

The model is conservative: a script only addresses identifiers that exist before it starts, so a
read running concurrently with the create that would feed it falls back to server data (and says
so). The payoff is that "which identifier does this request address?" is answered by reading the
script. Problems surface as compile-time warnings with counts and offsets, for example a delete
with more iterations than entities or a read that starts before anything exists. Iterations that
still find nothing to address at run time are counted (`kaigara_skipped_no_id`), not silently
dropped. A `server`-sourced request whose harvest is empty skips with a warning by default
(`onEmpty: "warn"`) or fails the compile (`onEmpty: "fail"`, HTTP 400).

`POST /api/runs/compile` therefore contacts the target when the timeline addresses existing
entities: the identifiers it shows are the ones a real run would use.

### Credentials never enter a generated file

Target headers (a bearer token, an API key) reach k6 only through the `KAIGARA_HEADERS`
environment variable. `plan.json` is redacted wherever it is written or returned, because the
generated files are archived to disk and served over the API. OAuth2 client credentials are
exchanged for a token by the backend (`connections/oauth2.ts`), cached in memory, and never reach
the browser's requests or a script.

## Results: live view, archive and analysis

- **Live.** k6 writes `--out json` to a file that the adapter tails once per second (a file rather
  than stdout, because k6 interleaves its progress UI on stdout). `MetricsAggregator` keeps
  per-second buckets, a bounded latency reservoir and a small ring buffer of recent requests, and
  the Run screen receives one `RunView` per second over SSE.
- **Archive.** Each run's exact inputs (`main.js`, every script, redacted `plan.json`, fixed
  request payloads, the authored timeline) and k6's metric stream are kept under `KAIGARA_LOG_DIR`
  (default `k6-logs/`), with an `ExecutionPlan.txt` holding the literal `k6 run` command line and a
  `cd … && k6 run …` to re-run it by hand. Archiving never fails a benchmark.
- **Analysis.** `backend/src/runs/runAnalysis.ts` is the one definition of every post-run number:
  req/s over the active window, peak 1-second rate, nearest-rank percentiles, time series,
  histogram, and per-Load / per-operation / per-status / per-error breakdowns, plus **dropped**
  requests (due but never sent because no VU was free). It is pure and engine-neutral, streams the
  archived metric file rather than reading it whole (a 10-minute run passes 500 MB), and serves a
  live run and a reopened archived run alike. The Analyze screen filters by selecting Loads on the
  run's own timeline.

Runs themselves are held in memory, behind a `RunStore` seam, so the run list is empty after a
restart. The archive is what lets an earlier run be reopened and analysed.

## Not yet built

- The preparation, precondition, postcondition and cleanup phases. Only `method` runs; the others
  report `skipped` rather than `done`, so a clean run is never mistaken for "correctness checks
  passed".
- Persistent storage for run history, saved scenarios and connections. The library is read-only (a
  scenario is saved by writing a file), and connections live in the browser's `localStorage`.
- Correctness checking against the official AAS schemas, and resource-usage correlation (target
  CPU/memory).
- Element-level request targets (beyond `shell` and `submodel`) and the AAS Query API.
- Access control on the orchestrator itself. It has no authentication and accepts any CORS origin.
  It binds `127.0.0.1` by default, but the Docker image binds `0.0.0.0`, so don't publish that port
  anywhere untrusted.
