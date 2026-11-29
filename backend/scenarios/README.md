# Scenario library

The folder `GET /api/scenarios` serves. Each file is one serialized scenario document — the same
shape the Load screen's drop zone accepts and the Compose screen's Code view shows, so a file here
and a file a user drags in are not two different kinds of thing. Adding a scenario is copying a
file in; there is no upload endpoint and no storage schema.

Every track carries its own `color` (a hex from the shared palette in `@kaigara/shared-types`'s
`trackPalette.ts`), so a scenario looks the same for everyone who opens it. A file that arrives
without colours gets them assigned when it is loaded — but then they only exist in that person's
session, which is why the shipped files carry theirs.

Every request is a pick from a card in the Compose screen's request catalogue — `templateId` and
`bindings`, exactly what `toRequestSpec()` writes when that card is added — so each one opens in
the parameter dialog like anything authored there. `backend/test/scenarioLibrary.test.ts` rejects
a request with no card, or with a card the catalogue will not let anyone add. Updates use the two
PUT cards (Replace AAS, Replace Submodel); the PATCH cards are still authoring-only.

Creates mint their identifiers from a per-scenario "Sequence" format (`AAS-crud-<Num>`,
`SM-website-<Num>`, …). That is deterministic, so re-running a scenario that does not delete what
it creates, against the same server, collides with the previous run's identifiers — run
`purge-repository` in between.

Point the library somewhere else with `KAIGARA_SCENARIOS_DIR` (absolute, or relative to the
process working directory). A file that fails to parse or validate is still *listed*, with its
issues, rather than silently missing — see `src/scenarios/library.ts`.

`backend/test/scenarioLibrary.test.ts` validates every file here, so a stray hand-edit that the
app would reject fails the build instead of the Load screen.

## What ships

| File | What it is |
|---|---|
| `shape-showcase.json` | Every load shape on one 10-minute timeline. The walkthrough scenario. |
| `minimal-crud.json` | One AAS + submodel through create → read → delete, 10 s apart. |
| `lifecycle-showcase.json` | 20 shells + 20 submodels created together, read (ramp, constant), updated by PUT (sine, burst), then deleted — four self-cleaning minutes. The screencast scenario. |
| `persistence-latency.json` | Inject one shell, then poll for it every 1 ms. |
| `purge-repository.json` | Teardown: DELETE every shell and submodel already on the target (up to a cap). |
| `component-manufacturer.json` | Workload profile — the baseline: read-heavy CRUD. |
| `public-website.json` | Workload profile — read-dominant. |
| `process-integrator.json` | Workload profile — write-heavy, extra-large submodels. |

### `persistence-latency`

Two tracks over 30 s: an `individual` load fires **one** `create shell` at t=0, and a `constant`
load reads the shell collection at **1000 req/s — one request per millisecond** for the whole run.
The question it answers is how long after the write the shell becomes visible to a reader.

Two things about it are worth knowing before reading its numbers:

- The injected shell is a "Create AAS" pick with a "Sequence" identifier. Being the only request
  of its kind, it always mints `https://kaigara.example/ids/aas/persistence-probe-0`, so its
  identifier is known before the run rather than invented per request.
- The poll is "List shells (paged)", the **paged collection GET** (`GET /shells?limit=20`). So it
  measures when the write becomes visible to a *collection read*, not a `GET /shells/{id}`.

### `minimal-crud`

One `AAS lifecycle` track, 30 s, three `individual` loads 10 s apart: `create` (a shell and a
submodel), `read`, `delete` (submodel then shell) — two requests per step, one per entity. For the
same lifecycle with an update step, see `lifecycle-showcase`.

`read` and `delete` keep the catalogue's default identifier source, "Created in scenario", so they
address the very shell and submodel the `create` step minted (`AAS-crud-0`, `SM-crud-0`) — the
compiler works that out before the run, so nothing is discovered at run time.

### `purge-repository`

Two tracks, both a `constant` 200 req/s load for 120 s: one `DELETE /submodels/{id}`, one
`DELETE /shells/{id}`, each with `idPool.source: "server"` and `maxIds: 100000`, so the pre-load
harvest pages the target's shell and submodel collections (up to that cap) before the deletes start.
Both are the catalogue's "Purge — Delete AAS/Submodel" cards, whose `onEmpty: "warn"` means an empty
side is skipped with a warning rather than failing the run.

Each delete claims distinct harvested identifiers (see
[Compile-time identifiers](../../docs/architecture.md#compile-time-identifiers)), so every entity is
deleted at most once and no request re-deletes what is already gone. The load's budget is
200 req/s × 120 s = 24 000 deletes per repository:

- **A smaller corpus** finishes early: the remaining iterations have nothing left to address and
  are counted as skipped (`kaigara_skipped_no_id`), and the compile warns about them up front.
- **A larger corpus** (more than 24 000 entities, or more than `maxIds`) is only partly removed.
  Raise the rate, the duration or `maxIds`, or simply run it again.
- Entities created on the target *after* the harvest are not touched.

Check `GET /shells?limit=1` and `GET /submodels?limit=1` afterwards if you need certainty.

## The workload profiles

`component-manufacturer`, `public-website` and `process-integrator` are three workload archetypes
for an AAS repository serving different kinds of clients. Their **shape** is the settled part;
their request composition is deliberately approximate.

### Shape

Every track follows the same shape over 600 s: a `ramp` up over the first fifth (120 s), a
`constant` hold, and a `ramp` down over the last fifth. Each profile has one track per kind of
traffic: shells, submodels, submodel elements and (except `process-integrator`) queries.

### Rates

Peak rates assume 100 concurrent clients at a 100 ms round trip, i.e. **10 req/s per client**, so
all three profiles peak at 1000 req/s in total:

| Profile | shells | submodels | submodel-elements | queries |
|---|---:|---:|---:|---:|
| component-manufacturer | 200 | 400 | 200 | 200 |
| public-website | 120 | 640 | 120 | 120 |
| process-integrator | 20 | 80 | 900 | — |

Edit the rates if a target's real latency is known. The shape and the proportions are what carry
each profile's character.

### Composition (approximate)

Reads are "List shells/submodels (paged)". Writes are "Create AAS" with the Standard shell payload
and "Create Submodel" with a size-targeted one: 4 kB for `normal`, 64 kB for
`process-integrator`'s extra-large submodels. The read:write weights per track are 20:1 for
`component-manufacturer`, 100:1 for `public-website`, and write-dominant for `process-integrator`.

Three things are approximated, because the engine cannot issue them yet:

- **Submodel updates.** The profiles were translated with creates only, so writes are creates (PUT
  updates could now be added). The read:write proportion is kept; the kind of write is not.
- **Submodel-element operations.** The metamodel targets `shell` and `submodel`, so the
  `submodel-elements` track carries submodel-level requests at the right *rate* but the wrong
  *granularity*.
- **Queries.** The AAS Query API is not modelled, so the query track issues plain collection reads.

Seeding counts and the submodel templates to seed with are carried as `preparation` steps. The
backend does not execute that phase yet, so they are declarative, but they are part of the
profile's data and belong in the document.
