import test from "node:test";
import assert from "node:assert/strict";
import { Script } from "node:vm";

import {
  IndividualShape,
  Load,
  LoadTimeline,
  RandomizedGenerator,
  RequestComposition,
  RequestSpec,
  ShellGenerator,
  IdtaTemplateGenerator,
  Track,
  idShortFor,
  isValidIdShort,
  type RequestGenerator,
  type RequestTargetEntity,
} from "@kaigara/shared-types";

import { compileTimeline } from "../src/engines/k6/compileTimeline.ts";
import { ID_SHORT_FOR } from "../src/engines/k6/idShort.ts";
import { planScripts } from "../src/engines/k6/k6Plan.ts";

const SAMPLES = [
  "AAS-1",
  "SM-417",
  "A",
  "",
  "urn:kaigara:aas:5",
  "https://kaigara.dev/ids/shell/nonce-0",
  "1-starts-with-digit",
  "ends-with-dash-",
  "Ünïcödé-id",
  `x${"y".repeat(200)}-tail-42`,
  `https://example.org/${"segment/".repeat(30)}17`,
];

test("idShortFor is the id itself when legal, and always a legal idShort", () => {
  assert.equal(idShortFor("AAS-1"), "AAS-1");
  assert.equal(idShortFor("SM-417"), "SM-417");
  assert.equal(idShortFor("urn:kaigara:aas:5"), "urn_kaigara_aas_5");
  assert.equal(idShortFor("1-starts-with-digit"), "id_1-starts-with-digit");
  for (const id of SAMPLES) assert.ok(isValidIdShort(idShortFor(id)), `${JSON.stringify(id)} -> ${idShortFor(id)}`);
  // Too long: the end — where the counter is — survives.
  assert.ok(idShortFor(`x${"y".repeat(200)}-tail-42`).endsWith("-tail-42"));
});

test("the k6 scripts' idShortFor behaves exactly like the shared one", () => {
  const scriptIdShortFor = new Script(`${ID_SHORT_FOR}\nidShortFor`).runInNewContext({}) as (id: string) => string;
  for (const id of SAMPLES) assert.equal(scriptIdShortFor(id), idShortFor(id), JSON.stringify(id));
});

async function compileCreate(target: RequestTargetEntity, generator: RequestGenerator, format?: string) {
  const timeline = new LoadTimeline({
    totalDurationSeconds: 60,
    tracks: [
      new Track({
        id: "t",
        label: "t",
        loads: [
          new Load({
            id: "l",
            startSeconds: 0,
            durationSeconds: 0,
            shape: new IndividualShape({ requestCount: 2 }),
            requests: new RequestComposition([
              new RequestSpec({ id: "r", operation: "create", target, weight: 1, generator, ...(format ? { mintId: { format } } : {}) }),
            ]),
          }),
        ],
      }),
    ],
  });
  const { plan, files, warnings } = await compileTimeline(timeline, {
    target: { baseUrl: "http://127.0.0.1:1/", timeoutSeconds: 1, headers: {} },
    harvest: async () => [],
    nonce: "nonce",
  });
  const [script] = planScripts(plan);
  const content = files.find((file) => file.name === script.file)!.content;
  const start = content.indexOf("// The payload for one identifier");
  const bodyFor = new Script(`${content.slice(start, content.indexOf("// The generator:"))}\nbodyFor`).runInNewContext({}) as (id: string) => string;
  return { ids: script.identifiers.list, bodyFor, warnings };
}

const generators: [string, RequestTargetEntity, RequestGenerator][] = [
  ["Empty shell", "shell", new RandomizedGenerator({ sizeBytes: 0 })],
  ["Standard shell", "shell", new ShellGenerator()],
  ["Standard shell with references", "shell", new ShellGenerator({ derivedFrom: { source: "non-existing" } })],
  ["Empty submodel", "submodel", new RandomizedGenerator({ sizeBytes: 0 })],
  ["sized submodel", "submodel", new RandomizedGenerator({ sizeBytes: 4096 })],
  ["IDTA template submodel", "submodel", new IdtaTemplateGenerator({ templates: ["Digital nameplate"] })],
];

for (const [name, target, generator] of generators) {
  test(`${name}: idShort equals the id for a legal identifier format, without a warning`, async () => {
    const { ids, bodyFor, warnings } = await compileCreate(target, generator, target === "shell" ? "AAS-<Num>" : "SM-<Num>");
    for (const id of ids) {
      const body = JSON.parse(bodyFor(id));
      assert.equal(body.id, id);
      assert.equal(body.idShort, id);
    }
    assert.equal(warnings.filter((w) => /idShort/.test(w.message)).length, 0);
  });
}

test("an identifier format that is no legal idShort falls back, and the compile says so", async () => {
  const { ids, bodyFor, warnings } = await compileCreate("shell", new ShellGenerator(), "urn:kaigara:aas:<Num>");
  const body = JSON.parse(bodyFor(ids[0]));
  assert.equal(body.idShort, idShortFor(ids[0]));
  assert.ok(isValidIdShort(body.idShort));
  const warning = warnings.find((w) => /not legal idShorts/.test(w.message));
  assert.ok(warning, "expected an idShort warning");
  assert.match(warning.message, /"urn:kaigara:aas:0".*becomes "urn_kaigara_aas_0".*AAS-<Num>/);
});
