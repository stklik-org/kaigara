/**
 * What a size-targeted submodel *contains* — the runtime JavaScript a k6 script embeds to build one
 * IDTA-01001 Submodel per request for a **Size target** body (`RandomizedGenerator` on a submodel):
 * randomized submodel elements of every common kind — Property (string, int, double, boolean,
 * dateTime), MultiLanguageProperty, Range, File and nested SubmodelElementCollections — added until
 * the body reaches the requested size, then topped up exactly. String lengths scale with √(size), so
 * a bigger target means both more elements *and* longer values rather than one of them alone: ~4 KB
 * is a few dozen elements with ~30-character values, ~64 KB a few hundred with ~130-character ones,
 * 10 MB some thousands with ~1.6 KB ones.
 *
 * The synthetic semanticId is Kaigara's own (`SEMANTIC_PREFIX`), not an IDTA one — a benchmark must
 * not claim a conformance it does not have. Real IDTA template instances are built by
 * `idtaInstantiation.ts` instead.
 *
 * Everything here is plain ES2015 source text: it runs inside k6, not in this process.
 */

/** Random helpers and one builder per element kind. */
const ELEMENT_HELPERS = String.raw`function randInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}
function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}
// A number between min and max whose logarithm is uniform — small values as likely as large ones.
function logUniform(min, max) {
  return min * Math.pow(max / min, Math.random());
}
function decimal(min, max, digits) {
  return (min + Math.random() * (max - min)).toFixed(digits);
}
function isoDate(maxDaysBack) {
  return new Date(Date.now() - randInt(0, maxDaysBack) * 86400000).toISOString().slice(0, 10);
}
function isoDateTime(maxDaysBack) {
  return new Date(Date.now() - Math.floor(Math.random() * maxDaysBack * 86400000)).toISOString().slice(0, 19) + "Z";
}
// [english, german] -> an IDTA-01001 language string list.
function langs(pair) {
  return [{ language: "en", text: pair[0] }, { language: "de", text: pair[1] }];
}
function property(idShort, valueType, value) {
  return { modelType: "Property", idShort: idShort, valueType: valueType, value: String(value) };
}
function mlp(idShort, pair) {
  return { modelType: "MultiLanguageProperty", idShort: idShort, value: langs(pair) };
}
function range(idShort, min, max) {
  return { modelType: "Range", idShort: idShort, valueType: "xs:double", min: String(min), max: String(max) };
}
function file(idShort, path, contentType) {
  return { modelType: "File", idShort: idShort, contentType: contentType, value: path };
}
function collection(idShort, value) {
  // IDTA-01001's JSON serialisation forbids an empty list, so an empty collection carries none.
  return value.length > 0
    ? { modelType: "SubmodelElementCollection", idShort: idShort, value: value }
    : { modelType: "SubmodelElementCollection", idShort: idShort };
}
`;

/** The size-target filler: randomized elements until the body reaches the target size. */
const SIZED_FILLER = String.raw`// Technical-sounding filler words: ASCII only, so a string's length is its size in bytes.
const FILLER_WORDS = ("sensor drive valve pressure flow temperature housing module signal channel firmware calibration " +
  "torque speed voltage current gateway controller setpoint limit counter position level mode label status alarm " +
  "cycle batch order station line cell axis spindle feed tool clamp conveyor pump motor filter cooling").split(" ");
const ELEMENT_NAMES = ["Temperature", "Pressure", "Speed", "Torque", "Voltage", "Current", "Status", "Comment", "Setpoint",
  "Limit", "Counter", "Serial", "Note", "Position", "Flow", "Level", "Mode", "Label", "Batch", "Station"];
function fillerText(length) {
  let out = "";
  while (out.length < length) out += (out.length > 0 ? " " : "") + pick(FILLER_WORDS);
  return out.slice(0, length);
}
// One random element, its strings sized around typical (capped so it fits in remaining).
function randomElement(n, typical, remaining, depth) {
  const cap = Math.max(1, Math.min(remaining / 2, typical * 4));
  const length = function () {
    return Math.max(1, Math.round(Math.min(cap, logUniform(Math.max(1, typical / 4), typical * 4))));
  };
  const idShort = pick(ELEMENT_NAMES) + "_" + n;
  const r = Math.random();
  if (r < 0.3) return property(idShort, "xs:string", fillerText(length()));
  if (r < 0.5) {
    switch (randInt(0, 3)) {
      case 0: return property(idShort, "xs:int", randInt(-100000, 100000));
      case 1: return property(idShort, "xs:double", decimal(-1000, 1000, 3));
      case 2: return property(idShort, "xs:boolean", pick(["true", "false"]));
      default: return property(idShort, "xs:dateTime", isoDateTime(365));
    }
  }
  if (r < 0.65) {
    // A language string may hold at most 1023 characters.
    const textLength = Math.min(1023, length());
    return mlp(idShort, [fillerText(textLength), fillerText(textLength)]);
  }
  if (r < 0.75) return range(idShort, decimal(-100, 0, 2), decimal(0, 100, 2));
  if (r < 0.8) return file(idShort, "/aasx/files/" + idShort.toLowerCase() + ".pdf", "application/pdf");
  if (depth >= 2) return property(idShort, "xs:string", fillerText(length()));
  const children = [];
  for (let k = 0, count = randInt(2, 6); k < count; k++) {
    children.push(randomElement(k, typical, remaining / (count + 1), depth + 1));
  }
  return collection(idShort, children);
}
// Appends random elements to list until it has grown by exactly budget bytes (or as close as the
// smallest possible element allows). Sizes are tracked incrementally, never by re-serialising list.
function fillToSize(list, budget) {
  const typical = Math.max(8, Math.min(4000, Math.round(Math.sqrt(Math.max(budget, 1)) / 2)));
  let used = 0;
  let misses = 0;
  for (let n = 0; used < budget; n++) {
    const remaining = budget - used;
    const comma = list.length > 0 ? 1 : 0;
    // Room for the exact top-up below is always kept free, so the body never ends up short — with a
    // few bytes of slack, since the next top-up may cost slightly more (a comma once the list is no
    // longer empty, one more digit in "Padding_<n>").
    const padding = property("Padding_" + n, "xs:string", "");
    const paddingCost = JSON.stringify(padding).length + comma;
    const free = remaining - paddingCost - 4;
    // After a miss, near the end: smaller, flat elements, so the top-up stays a short string.
    const element = misses === 0 ? randomElement(n, typical, free, 0) : randomElement(n, Math.max(1, Math.min(typical, free / 8)), free, 2);
    const cost = JSON.stringify(element).length + comma;
    if (cost <= free) {
      list.push(element);
      used += cost;
      misses = 0;
      continue;
    }
    misses += 1;
    if (misses < 8 && free > 2 * typical) continue;
    // Nothing more fits: top up exactly with one string Property, and stop.
    if (remaining >= paddingCost) {
      padding.value = fillerText(remaining - paddingCost);
      list.push(padding);
    }
    break;
  }
}`;

const SIZED_BODY_FOR = String.raw`function bodyFor(id) {
  const SIZE_BYTES = pickSizeBytes();
  const submodel = {
    modelType: "Submodel",
    id: id,
    idShort: idShortFor(id),
    kind: "Instance",
    semanticId: { type: "ExternalReference", keys: [{ type: "GlobalReference", value: SEMANTIC_PREFIX + "Synthetic/1/0" }] },
    submodelElements: [],
  };
  fillToSize(submodel.submodelElements, SIZE_BYTES - JSON.stringify(submodel).length);
  // An empty list is not valid IDTA-01001 JSON — a target too small for any element sends none.
  if (submodel.submodelElements.length === 0) delete submodel.submodelElements;
  return JSON.stringify(submodel);
}`;

/** Prefix of the Kaigara semanticIds the generated submodels carry. */
export const SEMANTIC_PREFIX = "https://kaigara.dev/semantics/submodels/";

/** The element builders, filler and `bodyFor(id)` of a size-targeted submodel script; the caller
 *  supplies the header comment, `SIZE_BYTES_POOL` and `pickSizeBytes()` around it. */
export function sizedSubmodelBlock(): string {
  return [`const SEMANTIC_PREFIX = ${JSON.stringify(SEMANTIC_PREFIX)};`, "", ELEMENT_HELPERS, "", SIZED_FILLER, "", SIZED_BODY_FOR].join("\n");
}
