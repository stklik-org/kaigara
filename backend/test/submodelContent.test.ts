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
  Track,
  type RequestGenerator,
} from "@kaigara/shared-types";

import { compileTimeline } from "../src/engines/k6/compileTimeline.ts";
import { planScripts } from "../src/engines/k6/k6Plan.ts";

type Json = Record<string, any>;

/** Compiles one submodel create with `generator` and returns its script's `bodyFor`, evaluated on
 *  its own — exactly what one request sends. */
async function bodyForOf(generator: RequestGenerator): Promise<(id: string) => string> {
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
            shape: new IndividualShape({ requestCount: 1 }),
            requests: new RequestComposition([
              new RequestSpec({ id: "r", operation: "create", target: "submodel", weight: 1, generator, mintId: { format: "urn:sm:<Num>" } }),
            ]),
          }),
        ],
      }),
    ],
  });
  const { plan, files } = await compileTimeline(timeline, {
    target: { baseUrl: "http://127.0.0.1:1/", timeoutSeconds: 1, headers: {} },
    harvest: async () => [],
    nonce: "nonce",
  });
  const [script] = planScripts(plan);
  const content = files.find((file) => file.name === script.file)!.content;
  const start = content.indexOf("// The payload for one identifier");
  const end = content.indexOf("// The generator:");
  assert.ok(start !== -1 && end > start, "expected a payload block before the generator");
  return new Script(`${content.slice(start, end)}\nbodyFor`).runInNewContext({});
}

const ID_SHORT = /^[a-zA-Z][a-zA-Z0-9_-]*[a-zA-Z0-9_]+$/;

/** Every submodel element, depth first, with the path it sits at. */
function* elements(list: Json[] | undefined, path = ""): Generator<[string, Json]> {
  for (const element of list ?? []) {
    yield [`${path}/${element.idShort}`, element];
    if (element.modelType === "SubmodelElementCollection") yield* elements(element.value, `${path}/${element.idShort}`);
  }
}

/** The IDTA-01001 rules a generated body could plausibly break: idShort syntax and uniqueness
 *  among siblings, no empty lists, language strings within their length limits, string values. */
function assertWellFormed(submodel: Json): void {
  assert.equal(submodel.modelType, "Submodel");
  assert.equal(submodel.kind, "Instance");
  assert.match(submodel.idShort, ID_SHORT);
  const siblings = (list: Json[] | undefined, where: string) => {
    if (list === undefined) return;
    assert.ok(list.length > 0, `${where}: an empty list is not valid IDTA-01001 JSON`);
    const ids = list.map((element) => element.idShort);
    assert.equal(new Set(ids).size, ids.length, `${where}: duplicate idShorts ${ids.join(", ")}`);
  };
  siblings(submodel.submodelElements, "submodelElements");
  for (const [path, element] of elements(submodel.submodelElements)) {
    assert.match(element.idShort, ID_SHORT, path);
    assert.ok(element.idShort.length <= 128, `${path}: idShort too long`);
    switch (element.modelType) {
      case "Property":
        assert.equal(typeof element.value, "string", `${path}: a Property value is a string`);
        assert.match(element.valueType, /^xs:/);
        break;
      case "MultiLanguageProperty":
        for (const entry of element.value) assert.ok(entry.text.length <= 1023, `${path}: language string over 1023 characters`);
        break;
      case "Range":
        assert.equal(typeof element.min, "string");
        assert.equal(typeof element.max, "string");
        break;
      case "File":
        assert.ok(element.contentType && element.value, `${path}: a File needs a path and content type`);
        break;
      case "SubmodelElementCollection":
        siblings(element.value, path);
        break;
      default:
        assert.fail(`${path}: unexpected modelType ${element.modelType}`);
    }
  }
}

/** Sizes and shape statistics of `count` size-targeted bodies of `bytes`. */
async function sizedStats(bytes: number, count: number) {
  const bodyFor = await bodyForOf(new RandomizedGenerator({ sizeBytes: bytes }));
  const stats = { sizes: [] as number[], elements: [] as number[], longestString: 0, meanStringLength: 0, kinds: new Set<string>() };
  let stringTotal = 0;
  let strings = 0;
  for (let i = 0; i < count; i++) {
    const text = bodyFor(`SM-${i}`);
    const submodel = JSON.parse(text) as Json;
    assertWellFormed(submodel);
    stats.sizes.push(Buffer.byteLength(text));
    let n = 0;
    for (const [, element] of elements(submodel.submodelElements)) {
      n += 1;
      stats.kinds.add(element.modelType === "Property" ? `Property ${element.valueType}` : element.modelType);
      if (element.modelType === "Property" && element.valueType === "xs:string") {
        stats.longestString = Math.max(stats.longestString, element.value.length);
        stringTotal += element.value.length;
        strings += 1;
      }
    }
    stats.elements.push(n);
  }
  stats.meanStringLength = stringTotal / Math.max(1, strings);
  return stats;
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

test("a size target is reached exactly, by many randomized elements of every kind", async () => {
  for (const bytes of [1024, 4096, 65536]) {
    const stats = await sizedStats(bytes, 20);
    assert.deepEqual(new Set(stats.sizes), new Set([bytes]), `${bytes} B: sizes ${[...new Set(stats.sizes)].join(", ")}`);
  }
  const stats = await sizedStats(4096, 30);
  assert.ok(mean(stats.elements) >= 15, `4 KB averaged only ${mean(stats.elements)} elements`);
  // Not one long string: the biggest single value is a small share of the body.
  assert.ok(stats.longestString < 4096 / 4, `a 4 KB body had a ${stats.longestString}-character string`);
  for (const kind of ["Property xs:string", "MultiLanguageProperty", "Range", "File", "SubmodelElementCollection"]) {
    assert.ok(stats.kinds.has(kind), `no ${kind} in 30 bodies of 4 KB`);
  }
  assert.ok([...stats.kinds].filter((kind) => kind.startsWith("Property ") && kind !== "Property xs:string").length >= 3, "few non-string Properties");
});

test("a bigger target grows both the element count and the string length", async () => {
  const small = await sizedStats(4096, 20);
  const large = await sizedStats(262144, 3);
  assert.ok(mean(large.elements) > 5 * mean(small.elements), `elements: ${mean(small.elements)} -> ${mean(large.elements)}`);
  assert.ok(large.meanStringLength > 2 * small.meanStringLength, `string length: ${small.meanStringLength} -> ${large.meanStringLength}`);
});

test("a target too small for any element still sends a valid submodel", async () => {
  const bodyFor = await bodyForOf(new RandomizedGenerator({ sizeBytes: 64 }));
  const submodel = JSON.parse(bodyFor("SM-0"));
  assert.equal(submodel.submodelElements, undefined);
  assert.equal(submodel.modelType, "Submodel");
});
