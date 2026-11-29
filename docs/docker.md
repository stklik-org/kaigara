# Running Kaigara with Docker

To *use* the tool rather than work on it you need Docker and nothing else. CI publishes a
ready-made image to the GitHub Container Registry on every push to `main`. It holds the
orchestrator, the k6 engine and the built UI:

```bash
docker run --rm -p 5174:5174 ghcr.io/stklik-org/kaigara:latest
```

Then open <http://localhost:5174>. The API and its Swagger UI answer on the same port
(`/api/...`, `/swagger`), the demo scenarios are built in, and there is nothing to configure.
Ctrl-C stops it.

The image exists for `linux/amd64` and `linux/arm64`, and Docker pulls the native one. That matters
more than usual here: an arm64 laptop running an amd64 image under emulation would be measuring its
emulation layer as much as the server under test.

## A server to point it at

A benchmark needs an AAS server on the other end. Enter it on the Connect screen as an address the
*container* can reach. A server on your own machine is `http://host.docker.internal:<port>/api/v3`
(on Linux, add `--add-host=host.docker.internal:host-gateway` to the `docker run`). Never use
`localhost`, which inside the container means the container itself.

With no server at hand, the same image carries the stub AAS server used in development:

```bash
docker network create kaigara
docker run -d --rm --name stub-aas --network kaigara -e PORT=8081 \
  ghcr.io/stklik-org/kaigara:latest node backend/src/devtools/stubAasServer.ts
docker run --rm -p 5174:5174 --network kaigara ghcr.io/stklik-org/kaigara:latest
```

Then connect to `http://stub-aas:8081/api/v3`. Afterwards, run `docker stop stub-aas && docker
network rm kaigara`. From a checkout, `KAIGARA_IMAGE=ghcr.io/stklik-org/kaigara:latest docker
compose --profile demo up` does all of that in one command. Either way the load generator and its
target share one machine's CPU, so the numbers mean nothing. This setup is for seeing the tool
work, not for measuring.

## Keeping your own scenarios and runs

The container keeps nothing you do not mount:

| To… | add to `docker run` |
|---|---|
| offer your own scenario library instead of the bundled demos | `-v "$PWD/my-scenarios:/app/scenarios:ro" -e KAIGARA_SCENARIOS_DIR=/app/scenarios` |
| keep the run archive (every generated k6 script, plan and exact `k6 run` command line) | `-v kaigara-k6-logs:/app/k6-logs` |
| serve on another port | `-p 8080:5174`, then open :8080 |

The archive goes in a named volume rather than a host folder because a volume takes its ownership
from the image, so the unprivileged user inside can write to it on every host. Use
`docker cp <container>:/app/k6-logs .` to copy it out. Runs themselves are held in memory, so a
restarted container starts with an empty run list. Archived runs can still be reopened from the
Run and Analyze screens.

The orchestrator has no authentication, and the image binds `0.0.0.0`. Don't publish its port
anywhere untrusted.

## Which image

| Tag | is |
|---|---|
| `latest`, `main` | the tip of `main` |
| `sha-<commit>` | one exact commit (7-character hash), the one to name next to results that must be reproducible |
| `1.2.3`, `1.2` | a `v1.2.3` release tag |

`docker pull ghcr.io/stklik-org/kaigara:latest` updates. The k6 version is pinned inside the image,
because it is part of every number the tool produces. `docker run --rm
ghcr.io/stklik-org/kaigara:latest k6 version` says which one.

A refused pull (`denied` or `unauthorized`) means the package is private. Either log in first
(`docker login ghcr.io` with a GitHub personal access token carrying `read:packages`) or have the
owner make it public (see below).

## Building the image yourself

The same image builds from a checkout, which is the way to try a change before it is pushed:

```bash
docker compose up --build                  # the tool on http://localhost:5174
docker compose --profile demo up --build   # ... plus a stub AAS server on :8081 to point it at
docker compose down
```

It uses one port, because the frontend addresses the API with relative `/api/...` paths. Served by
the orchestrator itself (`KAIGARA_UI_DIR`), there is no proxy, no CORS and no build-time base URL to
configure. `backend/scenarios/` is mounted read-only, so a scenario can be added by dropping a file
in rather than rebuilding, and the run archive goes to a named volume that outlives
`docker compose down`. In this setup the stub answers the orchestrator at
`http://stub-aas:8081/api/v3`.

To check a build the way CI checks it before publishing:

```bash
docker build -t kaigara:local .
node scripts/smoke-test-image.mjs kaigara:local
```

The smoke test starts the image beside the stub, and fails unless:

- the UI is served,
- the orchestrator finds k6 and its scenario library,
- the stub is reachable through the connection probe,
- a real k6 run gets requests to it,
- the run archive is written,
- `docker stop` is honoured promptly.

It takes a few seconds, removes everything it starts, and binds a random port, so it can run next
to a development stack. The build itself also loads the backend's entry module, so a stale import
fails the build instead of producing an image that dies on first start.

## How the image gets published

`.github/workflows/docker-image.yml` runs on every push to `main`, every `v*` tag, every pull
request, and on demand (*Actions → Docker image → Run workflow*). First it runs the repository's
checks: tests, typechecks, `schema:check`, frontend lint and build, a Playwright browser test and
the k6 engine suite. If any fails, no image is built. The image for the runner's own platform is
built next and has to pass the smoke test above. Only then are both platforms built and pushed
under the tags listed. Pull requests go through the same build and smoke test but push nothing.

GHCR needs no setup, because the workflow logs in with the repository's own `GITHUB_TOKEN`. One
step remains after the very first publish: GHCR creates a new package as **private**, whatever
the repository's visibility. To let anyone pull without logging in, open the package (the
repository's *Packages* sidebar → `kaigara`) → *Package settings* → *Change visibility* →
*Public*.

To publish to a different registry, set the repository variable `IMAGE_NAME` to the full image name,
registry host included and tag left off (`registry.example.org/aas/kaigara`), and the repository
secrets `REGISTRY_USERNAME` and `REGISTRY_PASSWORD`.
