import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { Script } from "node:vm";

import {
  IDTA_OPTIONAL_ELEMENTS,
  IDTA_VARIATIONS,
  INSTANTIABLE_IDTA_TEMPLATES,
  IdtaTemplateGenerator,
  IndividualShape,
  Load,
  LoadTimeline,
  RequestComposition,
  RequestSpec,
  Track,
  type IdtaOptionalElements,
  type IdtaVariation,
  type InstantiableIdtaTemplate,
} from "@kaigara/shared-types";

import { EXTRACT_FILE, extract, render } from "../src/devtools/extractIdtaTemplates.ts";
import { compileTimeline } from "../src/engines/k6/compileTimeline.ts";
import { extractedTemplates } from "../src/engines/k6/idtaInstantiation.ts";
import { planScripts } from "../src/engines/k6/k6Plan.ts";

type Json = Record<string, any>;

test("the committed extract holds exactly the enabled templates, in the allow-list's order", () => {
  assert.deepEqual([...extractedTemplates().keys()], [...INSTANTIABLE_IDTA_TEMPLATES]);
});

// inventory.json is committed but the template files it indexes are downloaded (refresh.sh), so a
// fresh clone has the index without the templates: check for the files the extract reads.
const TEMPLATE_LIBRARY = new URL("../../frontend/submodel-templates/", import.meta.url);
const templatesDownloaded = (JSON.parse(readFileSync(EXTRACT_FILE, "utf8")).templates as { source: string }[]).every(({ source }) => existsSync(new URL(source, TEMPLATE_LIBRARY)));

test("the committed extract is what idta:extract produces from the vendored templates", { skip: !templatesDownloaded && "frontend/submodel-templates not downloaded (run its refresh.sh)" }, () => {
  assert.equal(readFileSync(EXTRACT_FILE, "utf8"), render(extract().templates), "run `npm run idta:extract -w backend` and commit the result");
});

async function bodyForOf(templates: InstantiableIdtaTemplate[], variation?: IdtaVariation, optionalElements?: IdtaOptionalElements) {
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
              new RequestSpec({
                id: "r",
                operation: "create",
                target: "submodel",
                weight: 1,
                generator: new IdtaTemplateGenerator({ templates, ...(variation ? { variation } : {}), ...(optionalElements ? { optionalElements } : {}) }),
                mintId: { format: "SM-<Num>" },
              }),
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
  const end = content.indexOf("// The generator:");
  assert.ok(start !== -1 && end > start);
  const bodyFor = new Script(`${content.slice(start, end)}\nbodyFor`).runInNewContext({}) as (id: string) => string;
  return { bodyFor: (id: string) => JSON.parse(bodyFor(id)) as Json, warnings, content };
}

const ID_SHORT = /^[a-zA-Z][a-zA-Z0-9_-]*[a-zA-Z0-9_]$/;
const OPTIONAL = new Set(["ZeroToOne", "ZeroToMany"]);
const REPEATABLE = new Set(["ZeroToMany", "OneToMany"]);

/** Whether `idShort` is a (possibly numbered) copy of the template element `proto`. */
function isCopyOf(idShort: string, proto: Json): boolean {
  const base: string = proto.idShort ?? "";
  if (idShort === base) return true;
  for (const placeholder of ["__00__", "{00}"]) {
    if (base.includes(placeholder)) {
      const [before, after] = base.split(placeholder);
      return idShort.startsWith(before) && idShort.endsWith(after) && /^\d{2}$/.test(idShort.slice(before.length, idShort.length - after.length));
    }
  }
  if (!REPEATABLE.has(proto.$card)) return false;
  const numbered = /^(.*?)(\d+)$/.exec(base);
  if (numbered) return new RegExp(`^${numbered[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\d{${numbered[2].length}}$`).test(idShort);
  return new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\d{2}$`).test(idShort);
}

const VALUE_SHAPE: Record<string, RegExp> = {
  "xs:boolean": /^(true|false)$/,
  "xs:int": /^-?\d+$/,
  "xs:integer": /^-?\d+$/,
  "xs:long": /^-?\d+$/,
  "xs:unsignedInt": /^\d+$/,
  "xs:nonNegativeInteger": /^\d+$/,
  "xs:positiveInteger": /^\d+$/,
  "xs:double": /^-?\d+(\.\d+)?$/,
  "xs:float": /^-?\d+(\.\d+)?$/,
  "xs:decimal": /^-?\d+(\.\d+)?$/,
  "xs:date": /^\d{4}-\d{2}-\d{2}$/,
  "xs:dateTime": /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
  "xs:anyURI": /^https?:\/\/\S+$/,
};

interface Settings {
  variation: IdtaVariation;
  optionalElements: IdtaOptionalElements;
}

/** Checks `instances` (the children of one instance node) against `protos` (the same node's
 *  children in the template): every instance is a copy of a template element of the same kind and
 *  semantics, counts obey cardinality and settings, values are the template's (or typed). */
function conforms(protos: Json[] | undefined, instances: Json[] | undefined, inList: boolean, path: string, settings: Settings, stats: { repeated: number[] }) {
  const list = instances ?? [];
  assert.ok(instances === undefined || instances.length > 0, `${path}: empty list`);
  const ids = list.map((element) => element.idShort);
  if (!inList) assert.equal(new Set(ids).size, ids.length, `${path}: duplicate idShorts ${ids.join(", ")}`);

  const matched = new Map<Json, Json[]>((protos ?? []).map((proto) => [proto, []]));
  for (const element of list) {
    for (const key of Object.keys(element)) assert.ok(!key.startsWith("$") && key !== "qualifiers", `${path}: stray ${key}`);
    const proto = inList
      ? (protos ?? []).find((candidate) => candidate.modelType === element.modelType)
      : (protos ?? []).find((candidate) => isCopyOf(element.idShort, candidate));
    assert.ok(proto, `${path}/${element.idShort ?? "[]"}: not in the template`);
    matched.get(proto)!.push(element);
    const where = `${path}/${element.idShort ?? "[]"}`;
    if (inList) assert.equal(element.idShort, undefined, `${where}: a list item carries an idShort`);
    else assert.match(element.idShort, ID_SHORT, where);
    assert.equal(element.modelType, proto.modelType, where);
    assert.deepEqual(element.semanticId, proto.semanticId, `${where}: semanticId`);

    switch (element.modelType) {
      case "Property":
        if (typeof proto.value === "string" && proto.value !== "") assert.equal(element.value, proto.value, `${where}: the template's value`);
        else if (proto.$examples?.length) assert.ok(proto.$examples.includes(element.value), `${where}: one of the template's examples`);
        else {
          assert.equal(typeof element.value, "string", where);
          assert.notEqual(element.value, "", where);
          const shape = VALUE_SHAPE[proto.valueType];
          if (shape) assert.match(element.value, shape, `${where} (${proto.valueType})`);
        }
        break;
      case "MultiLanguageProperty":
        if (proto.value?.length) assert.deepEqual(element.value, proto.value, `${where}: the template's text`);
        else assert.ok(element.value.length > 0 && element.value.every((entry: Json) => entry.language && entry.text), where);
        break;
      case "File":
      case "Blob":
        assert.ok(element.contentType && element.value, `${where}: contentType and value`);
        if (proto.contentType) assert.equal(element.contentType, proto.contentType, where);
        break;
      case "Range":
        assert.ok(element.min !== undefined && element.max !== undefined, where);
        break;
      case "SubmodelElementCollection":
        conforms(proto.value, element.value, false, where, settings, stats);
        break;
      case "SubmodelElementList":
        assert.equal(element.typeValueListElement, proto.typeValueListElement, where);
        conforms(proto.value, element.value, true, where, settings, stats);
        break;
      case "Entity":
        conforms(proto.statements, element.statements, false, where, settings, stats);
        break;
    }
  }

  for (const [proto, copies] of matched) {
    const where = `${path}/${proto.idShort ?? "[]"} (${proto.$card})`;
    const count = copies.length;
    if (!OPTIONAL.has(proto.$card)) assert.ok(count >= 1, `${where}: mandatory, but missing`);
    if (!REPEATABLE.has(proto.$card)) assert.ok(count <= 1, `${where}: at most once, but ${count}`);
    if (OPTIONAL.has(proto.$card) && settings.optionalElements === "omit") assert.equal(count, 0, `${where}: optional elements are omitted`);
    if (OPTIONAL.has(proto.$card) && settings.optionalElements === "include") assert.ok(count >= 1, `${where}: optional elements are included`);
    if (REPEATABLE.has(proto.$card) && count > 0) {
      stats.repeated.push(count);
      if (settings.variation === "identifiers-only") assert.equal(count, 1, `${where}: once under identifiers-only`);
      if (settings.variation === "maximal") assert.equal(count, 3, `${where}: three times under maximal`);
      if (settings.variation === "realistic") assert.ok(count >= 1 && count <= 3, where);
    }
  }
}

for (const family of INSTANTIABLE_IDTA_TEMPLATES) {
  test(`${family}: every instance conforms to the template, under every setting`, async () => {
    const template = extractedTemplates().get(family)!.submodel as Json;
    for (const variation of IDTA_VARIATIONS) {
      for (const optionalElements of IDTA_OPTIONAL_ELEMENTS) {
        const { bodyFor, warnings } = await bodyForOf([family], variation, optionalElements);
        assert.equal(warnings.filter((w) => /idShort/.test(w.message)).length, 0);
        const stats = { repeated: [] as number[] };
        for (let i = 0; i < 8; i++) {
          const id = `SM-${i}`;
          const submodel = bodyFor(id);
          assert.equal(submodel.id, id);
          assert.equal(submodel.idShort, id);
          assert.equal(submodel.kind, "Instance");
          assert.deepEqual(submodel.semanticId, template.semanticId);
          assert.equal(submodel.modelType, "Submodel");
          conforms(template.submodelElements, submodel.submodelElements, false, `${family}[${variation}/${optionalElements}]`, { variation, optionalElements }, stats);
        }
      }
    }
  });
}

test("identifiers-only with a fixed optional choice is the same instance every time, but for its id", async () => {
  const { bodyFor } = await bodyForOf(["Digital nameplate", "Maintenance Instructions"].slice(0, 1) as InstantiableIdtaTemplate[], "identifiers-only", "include");
  const strip = (submodel: Json) => JSON.stringify({ ...submodel, id: "", idShort: "" });
  assert.equal(strip(bodyFor("SM-1")), strip(bodyFor("SM-2")));
});

test("the template's example values come through as written — the nameplate's own manufacturer, not a random one", async () => {
  const { bodyFor } = await bodyForOf(["Digital nameplate"], "realistic", "include");
  const nameplate = bodyFor("SM-1");
  const byId = (list: Json[], idShort: string): Json | undefined => list.find((element) => element.idShort === idShort);
  assert.deepEqual(byId(nameplate.submodelElements, "ManufacturerName")!.value, [{ language: "de", text: "Muster AG" }]);
  assert.equal(byId(nameplate.submodelElements, "OrderCodeOfManufacturer")!.value, "FMABC1234");
  assert.equal(byId(nameplate.submodelElements, "URIOfTheProduct")!.value, "https://www.domain-abc.com/Model-Nr-1234/Serial-Nr-5678");
});

test("repeatable elements in a collection are numbered from their placeholder", async () => {
  const { bodyFor } = await bodyForOf(["Contact Information"], "maximal", "include");
  const contact = bodyFor("SM-1").submodelElements[0];
  const ip = contact.value.filter((element: Json) => /^IPCommunication/.test(element.idShort)).map((element: Json) => element.idShort);
  assert.deepEqual(ip, ["IPCommunication01", "IPCommunication02", "IPCommunication03"]);
});

test("a request may draw from several templates", async () => {
  const { bodyFor } = await bodyForOf(["Digital nameplate", "Time Series Data"]);
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) seen.add(bodyFor(`SM-${i}`).semanticId.keys[0].value);
  assert.equal(seen.size, 2);
});
