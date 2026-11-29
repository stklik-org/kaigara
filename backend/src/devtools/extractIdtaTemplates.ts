/**
 * Extracts the IDTA submodel templates the engine instantiates (`INSTANTIABLE_IDTA_TEMPLATES` in
 * shared-types) from the vendored template library into one committed, normalized file:
 * `src/engines/k6/idta/templates.json`. Run with `npm run idta:extract -w backend`.
 *
 * Why a committed extract: `frontend/submodel-templates/` is downloaded, not committed (see its
 * README), but the engine must be able to instantiate a template on a fresh clone. The extract is
 * small — the enabled templates' submodels only, no shells, concept descriptions, PDFs or AASX.
 *
 * Why normalized: the published templates encode the same facts in several spellings. Cardinality
 * is an `SMT/Cardinality`, `Cardinality` or `Multiplicity` qualifier; example values sit in the
 * element's own `value` or in `SMT/ExampleValue`, `ExampleValue` or `SMT/ExampleValue/<system>`
 * qualifiers; some examples are wrapped in literal quotes (`"\"Muster AG\""`). Each element here
 * instead carries `$card` (One | ZeroToOne | ZeroToMany | OneToMany) and `$examples` (strings),
 * with every template qualifier removed — the runtime instantiator (`../engines/k6/idtaInstantiation.ts`)
 * reads only those and strips every `$`-key from what it sends.
 *
 * File choice per family, so uncommenting a family just works: the latest version, and within it
 * the plain template — not `withOperations`, `forAASMetamodelV3.1`, `Example`/`Sample` or
 * `without_examplevalues` variants.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { INSTANTIABLE_IDTA_TEMPLATES } from "@kaigara/shared-types";

const HERE = dirname(fileURLToPath(import.meta.url));
const LIBRARY = resolve(HERE, "../../../frontend/submodel-templates");
export const EXTRACT_FILE = resolve(HERE, "../engines/k6/idta/templates.json");

type Json = Record<string, any>;

interface InventoryEntry {
  family: string;
  versionPath: string;
  idtaNumber: string | null;
  idtaVersion: string | null;
  file: string;
  submodels: { idShort: string; kind: string }[];
}

const CARDINALITY_TYPES = new Set(["SMT/Cardinality", "Cardinality", "Multiplicity"]);
const CARDINALITIES = new Set(["One", "ZeroToOne", "ZeroToMany", "OneToMany"]);
const isExampleQualifier = (type: string) => type === "ExampleValue" || type === "SMT/ExampleValue" || type.startsWith("SMT/ExampleValue/");
const VARIANT = /withOperations|forAASMetamodelV3\.1|_Example_|_Sample_|without_examplevalues/i;

/** `"\"Muster AG\""` -> `Muster AG`: some templates quote their example strings literally. */
function unquote(text: string): string {
  const trimmed = text.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed;
}

/** Compares the numeric segments only — some version paths carry a sub-folder name first
 *  (`Digital Product Passport Part-1/1/0/1`). */
function compareVersionPaths(a: string, b: string): number {
  const numeric = (path: string) => path.split("/").filter((segment) => /^\d+$/.test(segment)).map(Number);
  const pa = numeric(a);
  const pb = numeric(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The one file of `family` to extract — see the module comment for the rule. */
export function chooseFile(entries: InventoryEntry[], family: string): InventoryEntry {
  const candidates = entries.filter((entry) => entry.family === family && entry.submodels.some((sm) => sm.kind === "Template"));
  if (candidates.length === 0) throw new Error(`no template file for "${family}" in the inventory`);
  const latest = candidates.reduce((best, entry) => (compareVersionPaths(entry.versionPath, best.versionPath) > 0 ? entry : best));
  const sameVersion = candidates.filter((entry) => entry.versionPath === latest.versionPath);
  const plain = sameVersion.filter((entry) => !VARIANT.test(entry.file.split("/").at(-1) ?? ""));
  // Ties (one version number, several folders — e.g. the DPP's 1/0/0 and 1/0/1) go to the newest
  // folder: file paths compared with numeric collation, descending.
  return (plain.length > 0 ? plain : sameVersion).sort((a, b) => b.file.localeCompare(a.file, "en", { numeric: true }))[0];
}

/** One element, normalized: `$card`/`$examples` instead of template qualifiers, quotes unwrapped,
 *  children normalized recursively. Everything else is kept exactly as the template has it. */
export function normalizeElement(element: Json, where: string, notes: string[]): Json {
  const out: Json = {};
  let card = "One";
  const examples: string[] = [];
  for (const qualifier of element.qualifiers ?? []) {
    const type = String(qualifier.type ?? "");
    if (CARDINALITY_TYPES.has(type)) {
      if (CARDINALITIES.has(qualifier.value)) card = qualifier.value;
      else notes.push(`${where}: unknown cardinality ${JSON.stringify(qualifier.value)}, treated as One`);
    } else if (isExampleQualifier(type) && typeof qualifier.value === "string" && qualifier.value.trim() !== "") {
      examples.push(unquote(qualifier.value));
    }
    // Every other qualifier (AllowedIdShort, Naming, RequiredLang, ...) guides authoring the
    // template; none of them belongs in an instance.
  }
  for (const [key, value] of Object.entries(element)) {
    if (key === "qualifiers") continue;
    out[key] = value;
  }
  out.$card = card;
  if (examples.length > 0) out.$examples = examples;

  const path = `${where}/${element.idShort ?? "[]"}`;
  if (element.modelType === "Property" && typeof element.value === "string") out.value = unquote(element.value);
  if (element.modelType === "MultiLanguageProperty" && Array.isArray(element.value)) {
    out.value = element.value
      .filter((entry: Json) => typeof entry?.text === "string" && entry.text.trim() !== "")
      .map((entry: Json) => ({ ...entry, text: unquote(entry.text) }));
    if (out.value.length === 0) delete out.value;
  }
  if (element.modelType === "SubmodelElementCollection" && Array.isArray(element.value)) {
    out.value = normalizeChildren(element.value, path, notes);
  }
  if (element.modelType === "SubmodelElementList" && Array.isArray(element.value)) {
    // List items carry no idShort, so there is nothing to deduplicate by.
    out.value = element.value.map((child: Json) => normalizeElement(child, path, notes));
  }
  if (element.modelType === "Entity" && Array.isArray(element.statements)) {
    out.statements = normalizeChildren(element.statements, path, notes);
  }
  if (element.modelType === "AnnotatedRelationshipElement" && Array.isArray(element.annotations)) {
    out.annotations = element.annotations.map((child: Json) => normalizeElement(child, path, notes));
  }
  return out;
}

/**
 * Children of a collection/entity/submodel, normalized — and with a repeated idShort dropped: an
 * instance must not repeat one among siblings (AASd-022), yet a published template occasionally
 * does (IDTA 02018 Maintenance Instructions lists `ReferenceNameOfMaintenance` twice in one
 * collection). The first is kept and the drop is reported, so it is never silent.
 */
export function normalizeChildren(children: Json[], where: string, notes: string[]): Json[] {
  const seen = new Map<string, Json>();
  const out: Json[] = [];
  for (const child of children) {
    const idShort = child.idShort;
    if (typeof idShort === "string" && seen.has(idShort)) {
      const identical = JSON.stringify(seen.get(idShort)) === JSON.stringify(child);
      notes.push(`${where}: dropped a ${identical ? "duplicate" : "conflicting second"} "${idShort}" — sibling idShorts must be unique`);
      continue;
    }
    if (typeof idShort === "string") seen.set(idShort, child);
    out.push(normalizeElement(child, where, notes));
  }
  return out;
}

export interface ExtractedTemplate {
  family: string;
  idta: string | null;
  version: string;
  source: string;
  submodel: Json;
}

export function extract(families: readonly string[] = INSTANTIABLE_IDTA_TEMPLATES): { templates: ExtractedTemplate[]; notes: string[] } {
  const inventory = JSON.parse(readFileSync(join(LIBRARY, "inventory.json"), "utf8")) as { templates: InventoryEntry[] };
  const notes: string[] = [];
  const templates = families.map((family) => {
    const entry = chooseFile(inventory.templates, family);
    const document = JSON.parse(readFileSync(join(LIBRARY, entry.file), "utf8")) as Json;
    const submodel = (document.submodels as Json[]).find((candidate) => candidate.kind === "Template") ?? document.submodels[0];
    const { submodelElements, qualifiers: _qualifiers, ...header } = submodel;
    return {
      family,
      idta: entry.idtaNumber,
      version: entry.idtaVersion ?? entry.versionPath.replaceAll("/", "."),
      source: entry.file,
      submodel: { ...header, submodelElements: normalizeChildren(submodelElements ?? [], family, notes) },
    };
  });
  return { templates, notes };
}

export function render(templates: ExtractedTemplate[]): string {
  return `${JSON.stringify(
    {
      $comment:
        "GENERATED by `npm run idta:extract -w backend` from frontend/submodel-templates — do not edit. " +
        "Derived from the IDTA submodel templates (https://github.com/admin-shell-io/submodel-templates), " +
        "© Industrial Digital Twin Association, licensed CC BY 4.0: template qualifiers are normalized into " +
        "$card/$examples, everything else is unchanged.",
      templates,
    },
    null,
    1,
  )}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { templates, notes } = extract();
  writeFileSync(EXTRACT_FILE, render(templates), "utf8");
  for (const template of templates) console.log(`idta:extract — ${template.family} ${template.version} <- ${template.source}`);
  for (const note of notes) console.log(`idta:extract — note: ${note}`);
  console.log(`idta:extract — wrote ${EXTRACT_FILE}`);
}
