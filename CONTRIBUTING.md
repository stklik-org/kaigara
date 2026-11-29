# Contributing to Kaigara

Thanks for considering a contribution. This page covers getting set up, what a change must pass,
and the conventions that keep the codebase coherent.

## Before you start

- Read [`docs/architecture.md`](docs/architecture.md). It explains the design principles
  (standards-first, minimal footprint, scenarios as data) and the structural decisions, such as the
  engine adapter seam and how a timeline compiles to k6, that a change should fit into.
- For anything larger than a fix, open an issue first and describe what you want to change and
  why. It saves everyone a rewrite.
- Each workspace has its own README (`frontend/`, `backend/`, `backend/scenarios/`) describing where
  things live. [`CLAUDE.md`](CLAUDE.md) and [`frontend/CLAUDE.md`](frontend/CLAUDE.md) condense the
  conventions into rules. They are written for AI coding assistants but are just as useful for
  people.

## Setup

See [`docs/development.md`](docs/development.md). In short: open the repository in the Dev
Container (or install Node ≥ 22.18 and k6), run `npm install`, then `npm run dev`.

## Checks a change must pass

CI runs these on every pull request, and no image is built unless all of them pass:

```bash
npm test -w @kaigara/shared-types
npm test -w @kaigara/backend
npm test -w @kaigara/frontend
npm run typecheck -w @kaigara/backend
npm run schema:check -w @kaigara/shared-types
npm run lint -w frontend
npm run build -w frontend
npm run test:e2e -w frontend            # Playwright
npm run test:engine:smoke -w backend    # real k6 against a recording AAS server
```

Add or update tests with your change. Tests sit next to the code in the frontend
(`*.test.ts(x)`) and under `test/` in the backend and shared-types.

## Conventions that matter

These rules exist because breaking them causes bugs that show up far from where they were made:

- **One document, two views.** The Compose screen's Visual and Code views render one
  `LoadTimeline`. Serialization is `JSON.stringify(timeline)`. Never add a second export format.
- **Never object-spread a metamodel instance** (`{...load, x}` drops the prototype). Use `.with()`,
  or `patchShape`/`patchGenerator` for the polymorphic classes.
- **Parse untrusted documents** through `parseLoadTimeline`/`parseScenarioDocument`, never
  `fromJSON` directly. Invalid edits must report errors, never silently stop syncing.
- **Adding a metamodel field** touches, in order: the class and its `toJSON`/`fromJSON` (omit the
  field when unset) → `loadTimelineSchema.ts`, then `npm run schema:emit` → `loadTimelineValidation.ts`
  → `backend/src/engines/k6/compileTimeline.ts` if the engine should act on it. Never hand-edit
  the generated JSON Schema.
- **A new load shape** is a `LoadShape` subclass with its `fromJSON` case, a row in the `CASES`
  table of `packages/shared-types/test/loadShape.test.ts`, and a field block in `LoadShapePanel`.
  `rateAt()` is the only definition of its rate; don't re-derive the curve anywhere else.
- **Standards only.** Requests to a target go through the IDTA-01002 endpoint table in
  `backend/src/timeline/aasOperations.ts`. No vendor-specific endpoints.
- **Engine vocabulary stays behind the adapter.** Nothing k6-specific in `Scenario`, `RunState` or
  `RunAnalysis`. Don't build further engine adapters speculatively.
- **No secrets in committed files or generated scripts.** Credentials go in `.env.local`
  (gitignored) or the Connect screen. Target headers reach k6 only through an environment variable.
- **Internal imports in `packages/shared-types` carry explicit `.ts` extensions**, so the backend
  can run it under plain `node`.
- **Demo scenarios are data.** Adding one is dropping a JSON file into `backend/scenarios/`; the
  backend test suite validates every file there.
- **Diagrams** in `docs/` are PlantUML. Re-render the PNG when you change the source.

Code style is enforced by TypeScript's strict mode and oxlint. Comments explain *why*, describe
the code as it is now, and don't narrate its history (that's what commit messages are for).

## Pull requests

- Keep a pull request to one concern, and describe what changed and why.
- Update the relevant documentation (`docs/`, the workspace READMEs, `CLAUDE.md`) in the same pull
  request when behaviour, structure or conventions change.
- Sign off your commits (`git commit -s`) to certify the
  [Developer Certificate of Origin](https://developercertificate.org/): you wrote the change, or
  otherwise have the right to submit it under the project's licence.

## Licence

By contributing, you agree that your contributions are licensed under the
[GNU Affero General Public License v3.0](LICENSE), the project's licence, and that the copyright
and author notices in [`NOTICE`](NOTICE) are kept.
