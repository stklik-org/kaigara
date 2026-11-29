# Development

## Setup

You need **Node ≥ 22.18** (the backend and the tests run `.ts` files through Node's own type
stripping, so there is no build step) and the **k6** binary on `PATH` to run benchmarks. The
easiest way to get both, pinned, is the Dev Container.

### Dev Container (recommended)

[`.devcontainer/`](../.devcontainer) describes one Docker image carrying everything the project
needs: `node:24-bookworm-slim` plus `git` and the `k6` binary lifted out of the official
`grafana/k6` image. Both versions are pinned as build args in `.devcontainer/Dockerfile`.
`K6_VERSION` is pinned because two people on the same commit should be measuring with the same
engine. Bump it deliberately, and say so next to any results that straddle the bump.

You need Docker (Docker Desktop, OrbStack, Rancher Desktop: anything speaking the Docker API) plus
either VS Code with the **Dev Containers** extension or the `devcontainer` CLI.

- **VS Code:** open the folder and accept **Reopen in Container**. The first start builds the
  image and runs `npm install`; later starts reuse both. VS Code forwards 5173, 5174 and 8081 as
  they come up.
- **CLI:**

  ```bash
  npm install -g @devcontainers/cli
  devcontainer up --workspace-folder .        # uncomment "appPort" in devcontainer.json first
  devcontainer exec --workspace-folder . bash
  ```

  The CLI has no forwarding agent: `appPort` publishes the ports the plain Docker way.

The container sets `HOST=0.0.0.0`, because a loopback bind is unreachable from a published port.
The Node servers read it, and `npm run dev` passes `--host` to Vite.

Things worth knowing:

- **`node_modules` becomes a Linux `node_modules`.** Several dependencies ship per-platform
  binaries. When switching between container and host, re-run `npm install` on the side you
  switch to.
- **Services on your host stay reachable** at `http://host.docker.internal:<port>`, e.g. an
  Eclipse BaSyx stack running on the host. `127.0.0.1` inside the container means the container.
- **The container runs as the unprivileged `node` user, without `sudo`.** To keep an extra tool,
  add it to the Dockerfile and rebuild, so the next person gets it too.

### Native

Install Node ≥ 22.18 and [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/), then
`npm install` at the repository root (npm workspaces: `frontend`, `backend`,
`packages/shared-types`).

## Running the stack

```bash
npm run dev                    # orchestrator :5174 + stub AAS :8081 + Vite :5173, one terminal
npm run dev -- --no-stub       # the same without the stub, for aiming at a real server
npm run stop                   # stop whatever holds 5173 / 5174 / 8081, naming each
```

`npm run dev` runs one process per service, prefixes and colours their output, and stops all of
them with Ctrl-C or when any one dies. It refuses to start if a port is already taken and names
the process holding it. That matters because the backend runs under `node --watch`, which keeps
its supervisor alive after a failed `listen`, so a second copy would look like it is running while
requests still reach the first.

Open <http://localhost:5173>, then go Connect → activate a target → Load or Compose → **Run**. The
stub AAS server is the default active target. Use a real server whenever you have one; a target on
the same machine competes with the load generator for CPU.

The individual services also start on their own:

```bash
npm run dev -w frontend        # Vite alone: Connect, Load and Compose work, runs do not
npm run dev -w backend         # the orchestrator alone on :5174 (restarts on change)
npm run stub-aas -w backend    # the stub AAS server alone on :8081
```

Vite alone mounts the backend's probe and scenario-library modules in-process. To run benchmarks
with Vite started by hand, set `KAIGARA_BACKEND_URL=http://127.0.0.1:5174`, or the Run button posts
into the Vite dev server and gets a 404. A second orchestrator on purpose is
`PORT=5175 npm start -w backend`.

The orchestrator's whole API is browsable and executable at <http://127.0.0.1:5174/swagger>.

### A real target with credentials

For a remote server you use often, put its details in `frontend/.env.local` (gitignored) and the
shipped "Remote AAS server" connection picks them up. See
`frontend/src/lib/api/devTargetDefaults.ts`:

```bash
VITE_DEV_TARGET_BASE_URL=https://my-aas-server.example.org/api/v3
VITE_DEV_TARGET_TOKEN_URL=…  VITE_DEV_TARGET_CLIENT_ID=…  VITE_DEV_TARGET_CLIENT_SECRET=…  VITE_DEV_TARGET_SCOPE=…
# or a static header: VITE_DEV_TARGET_AUTH_HEADER=Authorization  VITE_DEV_TARGET_AUTH_VALUE="Bearer …"
```

These are inlined into a `vite build`, so never build a distributable on a machine that has them
set (the Docker build excludes `.env.*`).

## Tests and checks

```bash
npm test -w @kaigara/backend          # node --test: compiler, output parser, library, API docs, analysis
npm test -w @kaigara/shared-types     # metamodel round-trip, validation, palette contrast
npm test -w @kaigara/frontend         # Vitest + Testing Library
npm run typecheck -w @kaigara/backend
npm run lint -w frontend              # oxlint
npm run build -w frontend             # tsc -b && vite build
npm run schema:check -w @kaigara/shared-types   # generated JSON Schema matches its TS source
npm run test:e2e -w frontend          # Playwright (run `npx playwright install chromium` once)
npm run test:engine:smoke -w backend  # real k6 vs a recording AAS server, one case per shape (~1.5 min)
npm run test:engine -w backend        # the full engine suite (~6.5 min)
```

CI runs all of these (`.github/workflows/docker-image.yml`) before building the image. The
component READMEs say what each suite guards.

## Reference material

`frontend/submodel-templates/` holds the official IDTA submodel templates, AAS schemas and
specification PDFs. They are **downloaded, not committed** (177 MB). Run
`frontend/submodel-templates/refresh.sh` once on a fresh clone if you work on the request
catalogue or the IDTA template payloads. Its `inventory.json` (committed) indexes every template.
The normalized subset the engine instantiates is committed separately as
`backend/src/engines/k6/idta/templates.json` (`npm run idta:extract -w backend`), so running the
tool needs none of it.

## Diagrams

`docs/metamodel.puml` and `docs/architecture.puml` are PlantUML. After an edit, re-render with
`plantuml -tpng docs/metamodel.puml docs/architecture.puml`, which overwrites the committed PNGs,
and commit both.
