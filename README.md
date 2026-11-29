# 貝殻 Kaigara

*A generic, standards-based benchmarking tool for Asset Administration Shell (AAS) servers.*

(kaigara means "seashell", a small nod to the Administration *Shell* the tool benchmarks.)

Kaigara lets you describe a benchmark as a declarative **scenario**: tracks of loads on a
timeline, each with a rate curve (ramp, constant, spike, sine, bell or a fixed number of requests)
and a weighted mix of IDTA-01002 requests with realistic payloads. It then runs that scenario
against any AAS server that speaks the standardised REST API, through [k6](https://k6.io), and
analyses the result. The same scenario runs unmodified against different server implementations,
which is what makes their numbers comparable.

![The Compose screen](docs/images/walkthrough/03-compose.jpg)

## What it does

| Screen | |
|---|---|
| **Connect** | Manage target servers (base URL, headers, OAuth2 client credentials) and probe them for reachability and advertised conformance profiles, using standard endpoints only. |
| **Load** | Open a scenario from the built-in library, a JSON file, an earlier run, or a plain-language description turned into a scenario by an optional LLM step. |
| **Compose** | Edit the timeline visually or as JSON. Both views edit one document, and the bytes the JSON view shows are exactly what gets executed. A request catalogue covers create/read/update/delete/query on shells and submodels, IDTA submodel template instances and file attachments. |
| **Run** | Compile the timeline into small, readable k6 scripts (one per request type), run them, and watch live throughput, latency and errors. Inspect each request/response. |
| **Analyze** | Throughput, percentiles, latency distribution, status codes, errors and dropped requests for a whole run or any selection of its loads, from the complete request record. |

[**The walkthrough**](docs/walkthrough.md) tours all five screens with screenshots.

The orchestrator's whole API is browsable and executable at `/swagger`, so a benchmark can also be
driven without the UI.

### Status

The load phase of a scenario runs end to end. A scenario also carries preparation,
precondition, postcondition and cleanup phases. These are not executed yet and are reported as
`skipped`. Persistent run history, saving scenarios back to the library, correctness checks and
resource-usage correlation are not built yet. The scenario format is still settling; see
[Not yet built](docs/architecture.md#not-yet-built).

## Quick start

With Docker and nothing else:

```bash
docker run --rm -p 5174:5174 ghcr.io/stklik-org/kaigara:latest
```

Open <http://localhost:5174>. To have something to point it at, start the bundled stub AAS server
next to it, or use any AAS server reachable from the container. [`docs/docker.md`](docs/docker.md)
covers both, plus keeping your own scenarios and run archive, image tags, and building the image
yourself.

From a checkout (Node ≥ 22.18 and k6 on `PATH`, or the Dev Container, which has both):

```bash
npm install
npm run dev        # orchestrator :5174 + stub AAS server :8081 + UI on http://localhost:5173
```

[`docs/development.md`](docs/development.md) has the full development setup.

## Documentation

| Document | What it covers |
|---|---|
| [`docs/walkthrough.md`](docs/walkthrough.md) | Using the tool, screen by screen |
| [`docs/architecture.md`](docs/architecture.md) | How it is built and why: design principles, the run pipeline, the engine adapter seam, how a timeline compiles to k6 |
| [`docs/metamodel.png`](docs/metamodel.png) | The scenario metamodel (class diagram; [PlantUML source](docs/metamodel.puml)) |
| [`docs/architecture.png`](docs/architecture.png) | The system architecture ([PlantUML source](docs/architecture.puml)) |
| [`docs/development.md`](docs/development.md) | Dev Container, running the stack, tests and checks |
| [`docs/docker.md`](docs/docker.md) | Running, building and publishing the Docker image |
| [`frontend/README.md`](frontend/README.md) | The UI: screens, data seam, request catalogue, browser storage |
| [`backend/README.md`](backend/README.md) | The orchestrator: API, run pipeline, payload generation, environment, tests |
| [`backend/scenarios/README.md`](backend/scenarios/README.md) | The shipped demo scenarios |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | How to contribute |

## Repository layout

```
frontend/                 React + TypeScript + Vite: the five screens
backend/                  Fastify orchestrator: probe, scenario library, runs, k6 adapter, analysis
  scenarios/                the shipped demo scenarios, as data
packages/shared-types/    the metamodel, its validator, generated JSON Schema and wire contract
docs/                     user and architecture documentation, diagrams
scripts/                  dev-stack launcher, port guard, image smoke test
.devcontainer/            the development container (Node + pinned k6)
Dockerfile                the deployment image; docker-compose.yml runs it from a checkout
.github/workflows/        CI: checks, browser and engine tests, image build and publish
CLAUDE.md                 conventions for AI coding assistants (useful reading for humans too)
```

`packages/shared-types/` is the part worth knowing about first. The frontend and the backend
import the *same* metamodel, validator and wire contract, so the document the Compose screen
shows is byte-identical to the one the orchestrator validates and executes.

## Guiding principles

- **Standards-first.** All interaction with a target server goes through the standardised
  IDTA-01002 API, never vendor-specific internals.
- **Minimal footprint.** The tool's own overhead must never compete with the load it generates.
- **Scenarios are data.** Benchmarks are declarative documents that can be shared, versioned and
  edited in a UI or a text editor.
- **Inspectable.** What the engine will do can be read before it runs, and every run's exact
  inputs are archived.
- **Pluggable.** The load engine sits behind an adapter interface. k6 is the one implemented.

## Contributing

Contributions are welcome. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) first; it covers setup, the
checks a change must pass, and the conventions that keep the two Compose views and the two ends of
the API in sync.

## Licence

Copyright © 2026 Stefan Klikovits and Johannes Kepler University Linz.

Kaigara is free software under the [GNU Affero General Public License v3.0](LICENSE). You may
use, study, modify and share it. If you distribute it, or let others use a modified version over a
network, you must make your source available under the same licence and keep the copyright and
author notices in [`NOTICE`](NOTICE). k6 is a separate program (also AGPL-3.0), invoked as an
external process.
