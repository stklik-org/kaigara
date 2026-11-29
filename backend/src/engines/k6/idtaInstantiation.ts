/**
 * Instantiating a published IDTA submodel template per request, inside k6 — the engine side of the
 * catalogue's "IDTA template" payload (`IdtaTemplateGeneratorData` in shared-types).
 *
 * The templates come from the committed extract `idta/templates.json` (`npm run idta:extract`), in
 * which every element carries `$card` (One | ZeroToOne | ZeroToMany | OneToMany) and `$examples`.
 * An instance follows the template, not a random shape:
 *
 *  - **Structure, semanticIds, value types, descriptions** are the template's own, unchanged; the
 *    submodel keeps the template's semanticId and administration, becomes `kind: Instance`, and
 *    gets the request's id as both `id` and `idShort` (`idShortFor`).
 *  - **Cardinality** decides presence and count: One is always there once; ZeroToOne/ZeroToMany are
 *    optional (`optionalElements`: omit / sampled at 50 % / include); ZeroToMany/OneToMany repeat
 *    (`variation`: once / 1–3 / 3 times). A repeated element in a collection is numbered —
 *    `__00__`/`{00}` placeholders and trailing numbers (`EndpointDescription01`) are filled in, a
 *    plain idShort gets `01`, `02`, … — and items of a SubmodelElementList carry no idShort.
 *  - **Values**: the template's own example value where it gives one (its `value`, else an
 *    `ExampleValue` qualifier); only an element the template leaves empty gets a value generated for
 *    its value type and name — fixed under `identifiers-only`, varying per request otherwise.
 *
 * Nothing here runs in this process: it is ES2015 source text the k6 scripts embed.
 */

import { readFileSync } from "node:fs";

import type { IdtaOptionalElements, IdtaVariation } from "@kaigara/shared-types";

import { ID_SHORT_FOR } from "./idShort.ts";

const EXTRACT = new URL("./idta/templates.json", import.meta.url);

interface ExtractedTemplate {
  family: string;
  idta: string | null;
  version: string;
  source: string;
  submodel: Record<string, unknown>;
}

let cache: Map<string, ExtractedTemplate> | null = null;

/** The committed extract, by family. Read once, on first use. */
export function extractedTemplates(): Map<string, ExtractedTemplate> {
  cache ??= new Map(
    (JSON.parse(readFileSync(EXTRACT, "utf8")) as { templates: ExtractedTemplate[] }).templates.map((template) => [template.family, template]),
  );
  return cache;
}

const INSTANTIATE = String.raw`function randInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}
function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}
function pad(number, width) {
  let text = String(number);
  while (text.length < width) text = "0" + text;
  return text;
}
// A fixed value under "identifiers-only", a varying one otherwise.
function vary(fixed, varied) {
  return VARIATION === "identifiers-only" ? fixed : varied();
}

// How many copies of an element with this cardinality one instance gets.
function countFor(card) {
  if (card === "ZeroToOne" || card === "ZeroToMany") {
    if (OPTIONAL_ELEMENTS === "omit") return 0;
    if (OPTIONAL_ELEMENTS === "sampled" && Math.random() < 0.5) return 0;
  }
  if (card === "ZeroToMany" || card === "OneToMany") {
    if (VARIATION === "identifiers-only") return 1;
    if (VARIATION === "maximal") return 3;
    return randInt(1, 3);
  }
  return 1;
}

// The idShort of copy index (0-based) of total, for an element with this cardinality.
function numberedIdShort(idShort, card, index, total) {
  if (idShort.indexOf("__00__") !== -1) return idShort.replace("__00__", pad(index + 1, 2));
  if (idShort.indexOf("{00}") !== -1) return idShort.replace("{00}", pad(index + 1, 2));
  if (card !== "ZeroToMany" && card !== "OneToMany") return idShort;
  const numbered = /^(.*?)(\d+)$/.exec(idShort);
  if (numbered) return numbered[1] + pad(index + 1, numbered[2].length);
  return total > 1 ? idShort + pad(index + 1, 2) : idShort;
}

// "ManufacturerProductType" -> "Manufacturer product type"
function words(idShort) {
  const spaced = String(idShort || "value").replace(/_+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}
function slug(idShort) {
  return words(idShort).toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

// A string for an element the template leaves empty, chosen by what its name says it holds.
function stringFor(idShort) {
  const name = String(idShort || "").toLowerCase();
  if (/mail/.test(name)) return "info@example.com";
  if (/phone|fax/.test(name)) return vary("+49 621 1234567", function () { return "+49 621 " + randInt(1000000, 9999999); });
  if (/url|uri|link|website|homepage|endpoint/.test(name)) return "https://www.example.com/" + slug(idShort);
  if (/version|revision/.test(name)) return vary("1.0.0", function () { return randInt(1, 4) + "." + randInt(0, 9) + "." + randInt(0, 20); });
  if (/country/.test(name)) return "DE";
  if (/language/.test(name)) return "en";
  if (/zip|postal/.test(name)) return "68161";
  if (/city|town/.test(name)) return "Mannheim";
  if (/street/.test(name)) return "Musterstraße 1";
  if (/serial|number|identifier|code|id$/.test(name)) {
    return vary(slug(idShort).slice(0, 3).toUpperCase() + "-0001", function () { return slug(idShort).slice(0, 3).toUpperCase() + "-" + pad(randInt(1, 9999), 4); });
  }
  return words(idShort);
}

function isoDate(daysBack) {
  return new Date(Date.now() - daysBack * 86400000).toISOString().slice(0, 10);
}

// A value of valueType for an element the template leaves empty.
function generatedValue(valueType, idShort) {
  switch (valueType) {
    case "xs:boolean": return vary("true", function () { return pick(["true", "false"]); });
    case "xs:int": case "xs:integer": case "xs:long": case "xs:short": case "xs:byte":
    case "xs:unsignedInt": case "xs:unsignedLong": case "xs:unsignedShort": case "xs:unsignedByte":
    case "xs:nonNegativeInteger": case "xs:positiveInteger":
      return vary("1", function () { return String(randInt(1, 1000)); });
    case "xs:negativeInteger": case "xs:nonPositiveInteger":
      return vary("-1", function () { return String(-randInt(1, 1000)); });
    case "xs:decimal": case "xs:double": case "xs:float":
      return vary("1.5", function () { return (Math.random() * 1000).toFixed(2); });
    case "xs:date": return vary("2024-01-01", function () { return isoDate(randInt(0, 1500)); });
    case "xs:dateTime": return vary("2024-01-01T00:00:00Z", function () { return isoDate(randInt(0, 1500)) + "T" + pad(randInt(0, 23), 2) + ":" + pad(randInt(0, 59), 2) + ":00Z"; });
    case "xs:time": return vary("12:00:00", function () { return pad(randInt(0, 23), 2) + ":" + pad(randInt(0, 59), 2) + ":00"; });
    case "xs:duration": return vary("PT1H", function () { return "PT" + randInt(1, 48) + "H"; });
    case "xs:gYear": return vary("2024", function () { return String(randInt(2015, 2026)); });
    case "xs:gYearMonth": return vary("2024-01", function () { return randInt(2015, 2026) + "-" + pad(randInt(1, 12), 2); });
    case "xs:anyURI": return "https://www.example.com/" + slug(idShort);
    case "xs:base64Binary": return "a2FpZ2FyYQ==";
    case "xs:hexBinary": return "4B41494741524121";
    default: return stringFor(idShort);
  }
}

// The template's own value, else one of its example values, else a generated one.
function propertyValue(proto) {
  if (typeof proto.value === "string" && proto.value !== "") return proto.value;
  if (proto.$examples && proto.$examples.length > 0) return VARIATION === "identifiers-only" ? proto.$examples[0] : pick(proto.$examples);
  return generatedValue(proto.valueType, proto.idShort);
}

const EXTENSIONS = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/svg+xml": "svg", "text/xml": "xml",
  "application/xml": "xml", "application/json": "json", "text/plain": "txt", "text/csv": "csv", "application/zip": "zip" };

// One instance of proto, named idShort (null inside a list, where items carry none).
function instance(proto, idShort) {
  const element = {};
  for (const key in proto) {
    if (key.charAt(0) === "$" || key === "value" || key === "statements" || key === "annotations") continue;
    element[key] = proto[key];
  }
  if (idShort === null) delete element.idShort;
  else element.idShort = idShort;

  switch (proto.modelType) {
    case "SubmodelElementCollection": {
      const children = instantiateAll(proto.value, false);
      if (children.length > 0) element.value = children;
      break;
    }
    case "SubmodelElementList": {
      const items = instantiateAll(proto.value, true);
      if (items.length > 0) element.value = items;
      break;
    }
    case "Entity": {
      const statements = instantiateAll(proto.statements, false);
      if (statements.length > 0) element.statements = statements;
      if (element.entityType === "SelfManagedEntity" && !element.globalAssetId && !(element.specificAssetIds && element.specificAssetIds.length)) {
        element.globalAssetId = "https://www.example.com/assets/" + slug(proto.idShort);
      }
      break;
    }
    case "AnnotatedRelationshipElement": {
      const annotations = instantiateAll(proto.annotations, false);
      if (annotations.length > 0) element.annotations = annotations;
      break;
    }
    case "Property":
      element.value = propertyValue(proto);
      break;
    case "MultiLanguageProperty":
      element.value = proto.value && proto.value.length > 0
        ? proto.value
        : [{ language: "en", text: proto.$examples && proto.$examples.length > 0 ? proto.$examples[0] : words(proto.idShort) }];
      break;
    case "Range":
      element.min = proto.min !== undefined && proto.min !== "" ? proto.min : vary("0", function () { return String(randInt(0, 10)); });
      element.max = proto.max !== undefined && proto.max !== "" ? proto.max : vary("100", function () { return String(randInt(50, 500)); });
      break;
    case "File":
      element.contentType = proto.contentType || "application/pdf";
      element.value = proto.value || ("/aasx/files/" + slug(proto.idShort || "file") + "." + (EXTENSIONS[element.contentType] || "bin"));
      break;
    case "Blob":
      element.contentType = proto.contentType || "text/plain";
      element.value = proto.value || "a2FpZ2FyYQ==";
      break;
    default:
      // ReferenceElement, RelationshipElement, Capability, ...: as the template has them.
      if (proto.value !== undefined && proto.value !== null) element.value = proto.value;
  }
  return element;
}

// Every instance of every proto in protos: as many copies of each as its cardinality allows.
function instantiateAll(protos, inList) {
  const out = [];
  for (const proto of protos || []) {
    const count = countFor(proto.$card);
    for (let i = 0; i < count; i++) {
      out.push(instance(proto, inList ? null : numberedIdShort(proto.idShort || "Element", proto.$card, i, count)));
    }
  }
  return out;
}

function instantiateSubmodel(template, id) {
  const submodel = {};
  for (const key in template) {
    if (key.charAt(0) === "$" || key === "submodelElements") continue;
    submodel[key] = template[key];
  }
  submodel.id = id;
  submodel.idShort = idShortFor(id);
  submodel.kind = "Instance";
  const elements = instantiateAll(template.submodelElements, false);
  if (elements.length > 0) submodel.submodelElements = elements;
  return submodel;
}`;

/** The payload block of an "IDTA template" script: the chosen templates (from the committed extract),
 *  the two settings, `idShortFor`, the instantiator and `bodyFor(id)`. */
export function idtaTemplateBlock(families: readonly string[], variation: IdtaVariation, optionalElements: IdtaOptionalElements): string {
  const templates = families.map((family) => {
    const template = extractedTemplates().get(family);
    if (!template) throw new Error(`no extract of the IDTA template "${family}" — run \`npm run idta:extract -w backend\``);
    return template;
  });
  return [
    "// The payload for one identifier: a real instance of one of these IDTA submodel templates, drawn per request,",
    `// built from the template itself (variation: ${variation}, optional elements: ${optionalElements}):`,
    ...templates.map((template) => `//   ${template.family} ${template.version} (IDTA ${template.idta ?? "?"}) <- ${template.source}`),
    "// The templates are © Industrial Digital Twin Association, CC BY 4.0 (https://github.com/admin-shell-io/submodel-templates).",
    `const VARIATION = ${JSON.stringify(variation)};`,
    `const OPTIONAL_ELEMENTS = ${JSON.stringify(optionalElements)};`,
    `const IDTA_TEMPLATES = ${JSON.stringify(templates.map((template) => template.submodel))};`,
    "",
    ID_SHORT_FOR,
    "",
    INSTANTIATE,
    "",
    String.raw`function bodyFor(id) {
  return JSON.stringify(instantiateSubmodel(pick(IDTA_TEMPLATES), id));
}`,
  ].join("\n");
}
