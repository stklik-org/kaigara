import {
  LoadTimeline,
  RequestComposition,
  ATTACHMENT_SAMPLES,
  isAttachmentSampleId,
  isInstantiableIdtaTemplate,
  RequestSpec,
  type ParameterBinding,
  type RequestIdPoolData,
  type RequestOperation,
  type RequestSpecData,
  type RequestTargetEntity,
} from "@kaigara/shared-types";
import { REQUEST_TEMPLATES, requestTemplate } from "./catalog";
import { defaultConfig, initBindings, strategiesFor, strategyDef } from "./resolve";
import { idtaTemplatesOrEmpty } from "./templateIndex";
import { IDTA_OPTIONAL_OPTIONS, IDTA_VARIATION_OPTIONS, toRequestSpec } from "./toRequestSpec";
import type { JsonSchemaProperty, RequestTemplate, TemplateParameter } from "./types";

/**
 * Gives requests that arrive *without* a usable catalogue pick — from the AI assist, typically —
 * the `templateId`/`bindings` the Compose editor needs to reopen them in the parameter dialog.
 *
 * The one invariant everything here serves: **a spec only carries a pick that lowers back to what
 * it executes.** The parameter dialog saves through {@link toRequestSpec}, so a pick whose
 * bindings say something different from the spec's `generator`/`idPool`/`mintId` would silently
 * change the run the first time someone opened and saved it. Every pick — the model's own, or the
 * one {@link mappedPick} derives — is therefore lowered and compared on exactly the fields the
 * engine reads (`compileTimeline.ts`: a generator only for operations that send a body, `idPool`
 * with its engine defaults filled in, `mintId` only where it is consulted, `references`).
 *
 * Two tiers, in order:
 *  1. The model's own `templateId`/`bindings`, checked against the catalogue ({@link pickProblems}).
 *     The problems are phrased for the model, so the assist's repair round can hand them back.
 *  2. Otherwise a deterministic operation × target mapping onto the engine-executable template,
 *     with the bindings read off the executable fields. Lossless by construction where it applies;
 *     where it cannot be (an exact body on a shell create, a mutate generator, embedded references)
 *     the spec is left as plain values — read-only in the editor, exactly as before — rather than
 *     given a pick that would lie.
 */

/** The patterns the assist may pick from: one request each (no composites — the engine does not
 *  compile sequences), and executed as written. `addDisabled` PUTs stay in: they are the only
 *  `update` patterns there are, and an `update` the model writes has to map to something. */
export const ASSIST_TEMPLATES: readonly RequestTemplate[] = REQUEST_TEMPLATES.filter(
  (template) => template.kind !== "composite" && template.execution === "engine",
);

const ASSIST_TEMPLATE_IDS = new Set(ASSIST_TEMPLATES.map((template) => template.id));

const TARGET_ENTITY: Record<RequestTemplate["target"], RequestTargetEntity> = {
  aas: "shell",
  submodel: "submodel",
  both: "shell",
};

/** The fallback: one engine template per (operation, target) — the same call the engine issues. */
const MAPPED_TEMPLATE: Record<RequestOperation, Record<RequestTargetEntity, string>> = {
  create: { shell: "create-aas", submodel: "create-submodel" },
  read: { shell: "read-aas", submodel: "read-submodel" },
  update: { shell: "replace-aas", submodel: "replace-submodel" },
  delete: { shell: "delete-aas", submodel: "delete-submodel" },
  query: { shell: "list-shells", submodel: "list-submodels" },
};

/** The engine's own defaults (`compileTimeline.ts`), which the catalogue's schema defaults match —
 *  so an omitted value and its default are the same request. */
const ENGINE_MAX_IDS = 1000;
const ENGINE_ON_EMPTY = "warn";

const SENDS_BODY: readonly RequestOperation[] = ["create", "update"];

// ── Engine equivalence ─────────────────────────────────────────────────────────────────────────

function normalizedIdPool(spec: RequestSpecData): RequestIdPoolData | undefined {
  const pool = spec.idPool;
  if (spec.operation === "query") return undefined;
  if (!pool) return spec.operation === "create" ? undefined : { source: "created" };
  // A "created" pool is never harvested with a limit; only its presence (on a create) matters.
  if (pool.source === "created") return { source: "created" };
  return { source: "server", maxIds: pool.maxIds ?? ENGINE_MAX_IDS, onEmpty: pool.onEmpty ?? ENGINE_ON_EMPTY };
}

/** What the engine reads off a spec, in a comparable form. `sizeFromTemplate` drops the payload
 *  size: an "IDTA template" pick sizes its body from the template index, which a model cannot
 *  compute — the pick wins there, by design (see {@link adoptSpec}). */
function executionKey(spec: RequestSpecData, sizeFromTemplate = false): string {
  const sendsBody = SENDS_BODY.includes(spec.operation);
  const generator = !sendsBody ? null : sizeFromTemplate ? { kind: spec.generator.kind } : spec.generator;
  const idPool = normalizedIdPool(spec);
  return JSON.stringify({
    operation: spec.operation,
    target: spec.target,
    generator,
    idPool: idPool ?? null,
    // Consulted only by a create that mints (one reusing an identifier has nothing to format).
    mintId: spec.operation === "create" && !spec.idPool ? (spec.mintId ?? null) : null,
    references: spec.references ?? null,
  });
}

function describeDifference(expected: RequestSpecData, lowered: RequestSpecData): string[] {
  const out: string[] = [];
  const show = (value: unknown) => (value === undefined ? "nothing" : JSON.stringify(value));
  if (SENDS_BODY.includes(expected.operation) && JSON.stringify(expected.generator) !== JSON.stringify(lowered.generator)) {
    out.push(`the bindings produce generator ${show(lowered.generator)}, but the request has ${show(expected.generator)}`);
  }
  if (JSON.stringify(normalizedIdPool(expected)) !== JSON.stringify(normalizedIdPool(lowered))) {
    out.push(`the bindings produce idPool ${show(lowered.idPool)}, but the request has ${show(expected.idPool)}`);
  }
  if (expected.operation === "create" && JSON.stringify(expected.mintId) !== JSON.stringify(lowered.mintId)) {
    out.push(`the bindings produce mintId ${show(lowered.mintId)}, but the request has ${show(expected.mintId)}`);
  }
  if (expected.references) out.push("a catalogue pick cannot express references; leave them out");
  return out.length > 0 ? out : ["the bindings do not describe what the request executes"];
}

/** The canonical spec a pick lowers to, keeping what the pick does not decide: id and weight, and
 *  — for a request that sends no body — the generator the author wrote, which nothing reads. */
function lower(spec: RequestSpecData, template: RequestTemplate, bindings: Record<string, ParameterBinding>): RequestSpecData {
  const lowered = toRequestSpec(template, bindings, spec.weight, spec.id).toJSON();
  if (!SENDS_BODY.includes(spec.operation)) lowered.generator = spec.generator;
  return lowered;
}

// ── Tier 1: the author's own pick ──────────────────────────────────────────────────────────────

function configProblems(field: string, spec: JsonSchemaProperty, value: unknown): string | undefined {
  switch (spec.type) {
    case "integer":
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return `${field} must be a number`;
      if (spec.type === "integer" && !Number.isInteger(value)) return `${field} must be an integer`;
      if (spec.minimum !== undefined && value < spec.minimum) return `${field} must be at least ${spec.minimum}`;
      if (spec.maximum !== undefined && value > spec.maximum) return `${field} must be at most ${spec.maximum}`;
      return undefined;
    }
    case "boolean":
      return typeof value === "boolean" ? undefined : `${field} must be true or false`;
    case "array": {
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return `${field} must be an array of strings`;
      if (spec.minItems !== undefined && value.length < spec.minItems) return `${field} needs at least ${spec.minItems} entries`;
      const source = spec.items?.["x-options-from"];
      if (source === "attachment-samples") {
        const unknown = value.filter((item) => !isAttachmentSampleId(item as string));
        if (unknown.length > 0) return `${field} names unknown sample files: ${unknown.map((u) => JSON.stringify(u)).join(", ")}`;
      }
      if (source === "idta-templates" || source === "instantiable-idta-templates") {
        const known = new Set(idtaTemplatesOrEmpty().map((template) => template.family));
        const unknown = known.size > 0 ? value.filter((item) => !known.has(item as string)) : [];
        if (unknown.length > 0) return `${field} names unknown IDTA templates: ${unknown.map((u) => JSON.stringify(u)).join(", ")}`;
        const notInstantiable = source === "instantiable-idta-templates" ? value.filter((item) => !isInstantiableIdtaTemplate(item as string)) : [];
        if (notInstantiable.length > 0) {
          return `${field} names IDTA templates the engine cannot instantiate: ${notInstantiable.map((u) => JSON.stringify(u)).join(", ")}`;
        }
      }
      return undefined;
    }
    default: {
      if (typeof value !== "string") return `${field} must be a string`;
      if (spec.enum && !spec.enum.includes(value)) return `${field} must be one of ${spec.enum.map((e) => JSON.stringify(e)).join(", ")}`;
      return undefined;
    }
  }
}

/** One parameter's binding, checked and completed with the strategy's defaults — the same
 *  defaults the dialog opens with, so a model may omit what it does not care about. */
function checkBinding(
  parameter: TemplateParameter,
  given: unknown,
  problems: string[],
): ParameterBinding {
  const where = `binding "${parameter.id}"`;
  if (given === undefined) return initBindingFor(parameter);

  if (!given || typeof given !== "object" || Array.isArray(given)) {
    problems.push(`${where} must be an object { "strategy", "config" }`);
    return initBindingFor(parameter);
  }
  const { strategy: strategyId, config } = given as { strategy?: unknown; config?: unknown };
  const allowed = strategiesFor(parameter).map((strategy) => strategy.id);
  if (typeof strategyId !== "string" || !allowed.includes(strategyId)) {
    problems.push(`${where} has strategy ${JSON.stringify(strategyId)}; allowed: ${allowed.join(", ")}`);
    return initBindingFor(parameter);
  }
  if (config !== undefined && (!config || typeof config !== "object" || Array.isArray(config))) {
    problems.push(`${where}.config must be an object`);
    return initBindingFor(parameter);
  }

  const strategy = strategyDef(parameter, strategyId);
  const properties = strategy?.schema?.properties ?? {};
  const givenConfig = (config ?? {}) as Record<string, unknown>;
  for (const [field, value] of Object.entries(givenConfig)) {
    const spec = properties[field];
    if (!spec) {
      const fields = Object.keys(properties);
      problems.push(
        `${where}.config has unknown field "${field}" for strategy "${strategyId}"` +
          (fields.length > 0 ? ` (fields: ${fields.join(", ")})` : " (it takes none)"),
      );
      continue;
    }
    const problem = configProblems(`${where}.config.${field}`, spec, value);
    if (problem) problems.push(problem);
  }
  return { strategy: strategyId, config: { ...defaultConfig(strategy), ...givenConfig } };
}

function initBindingFor(parameter: TemplateParameter): ParameterBinding {
  return initBindings({ parameters: [parameter] } as RequestTemplate)[parameter.id];
}

/**
 * Why the spec's own `templateId`/`bindings` cannot stay as they are — empty when they can.
 * Messages are addressed to whoever wrote the spec (the model, in the repair round).
 */
export function pickProblems(spec: RequestSpecData): string[] {
  return checkPick(spec).problems;
}

function checkPick(spec: RequestSpecData): { problems: string[]; adopted?: RequestSpecData } {
  if (spec.templateId === undefined) {
    return { problems: ['has no "templateId"/"bindings"; add the catalogue pattern it was picked from'] };
  }
  const template = requestTemplate(spec.templateId);
  if (!template || !ASSIST_TEMPLATE_IDS.has(template.id)) {
    return { problems: [`"templateId" ${JSON.stringify(spec.templateId)} is not one of the catalogue templates listed`] };
  }
  if (template.operation !== spec.operation || TARGET_ENTITY[template.target] !== spec.target) {
    return {
      problems: [
        `"templateId" "${template.id}" is a ${template.operation} of a ${TARGET_ENTITY[template.target]}, ` +
          `but the request is a ${spec.operation} of a ${spec.target}`,
      ],
    };
  }

  const problems: string[] = [];
  const given = spec.bindings ?? {};
  const parameters = template.parameters ?? [];
  for (const key of Object.keys(given)) {
    if (!parameters.some((parameter) => parameter.id === key)) {
      problems.push(
        `"bindings" has unknown parameter "${key}" for "${template.id}" (parameters: ${parameters.map((p) => p.id).join(", ") || "none"})`,
      );
    }
  }
  const bindings: Record<string, ParameterBinding> = {};
  for (const parameter of parameters) bindings[parameter.id] = checkBinding(parameter, given[parameter.id], problems);
  if (problems.length > 0) return { problems };

  const lowered = lower(spec, template, bindings);
  // An IDTA pick on a submodel *is* its generator (a real instance), so it must match exactly; only
  // the composite's shell lowering still sizes a randomized body from the templates, and leaves the
  // size to them.
  const sizeFromTemplate = spec.target !== "submodel" && Object.values(bindings).some((binding) => binding.strategy === "idta-template");
  if (executionKey(spec, sizeFromTemplate) !== executionKey(lowered, sizeFromTemplate)) {
    return { problems: describeDifference(spec, lowered) };
  }
  return { problems: [], adopted: lowered };
}

// ── Tier 2: the deterministic mapping ──────────────────────────────────────────────────────────

/**
 * The pick a spec's executable fields describe, on the one engine template for its
 * (operation, target). The bindings are read off `idPool`/`mintId`/`generator`; whatever they
 * cannot reproduce shows up as a mismatch in {@link adoptSpec}'s comparison, not here.
 */
function mappedPick(spec: RequestSpecData): { template: RequestTemplate; bindings: Record<string, ParameterBinding> } | undefined {
  // An upload's call is decided by its generator, not (operation, target) — as in the engine.
  const template = requestTemplate(
    spec.generator.kind === "attachment" ? "upload-attachment" : MAPPED_TEMPLATE[spec.operation]?.[spec.target],
  );
  if (!template) return undefined;

  const bindings = initBindings(template);
  for (const parameter of template.parameters ?? []) {
    const allowed = new Set(strategiesFor(parameter).map((strategy) => strategy.id));
    const bind = (strategy: string, config: Record<string, unknown>) => {
      if (allowed.has(strategy)) {
        bindings[parameter.id] = { strategy, config: { ...defaultConfig(strategyDef(parameter, strategy)), ...config } };
      }
    };

    if (parameter.type.endsWith("identifier") && parameter.bindsTo.startsWith("path.")) {
      if (spec.idPool?.source === "server") {
        bind("from-server", { maxIds: spec.idPool.maxIds ?? ENGINE_MAX_IDS, onEmpty: spec.idPool.onEmpty ?? ENGINE_ON_EMPTY });
      } else {
        bind("created-in-scenario", {});
      }
    } else if (parameter.type.endsWith("identifier") && parameter.bindsTo === "body.id") {
      if (spec.idPool) bind("existing", { maxIds: spec.idPool.maxIds ?? ENGINE_MAX_IDS });
      else if (spec.mintId) bind("sequence", { format: spec.mintId.format });
      // No mintId: the template's own default ("Sequence", the catalogue's format) stays — see
      // adoptSpec for why that one difference is accepted.
    } else if (parameter.type === "attachment" && spec.generator.kind === "attachment") {
      bind("upload-payload", { files: spec.generator.files });
    } else if (parameter.type === "payload-template") {
      const generator = spec.generator;
      if (generator.kind === "randomized" && !generator.sizeBytesPool?.length) {
        // "Empty" (strategy id "minimal") is exactly a zero-byte target; any other size needs Size
        // target, which Create AAS does not offer.
        if (generator.sizeBytes === 0) bind("minimal", {});
        else if (allowed.has("size-target")) bind("size-target", { bytes: generator.sizeBytes });
      }
      else if (generator.kind === "exact") bind("custom-json", { json: generator.value });
      else if (generator.kind === "idta-template")
        bind("idta-template", {
          families: generator.templates,
          variation: Object.keys(IDTA_VARIATION_OPTIONS).find((label) => IDTA_VARIATION_OPTIONS[label] === (generator.variation ?? "realistic")),
          optionalElements: Object.keys(IDTA_OPTIONAL_OPTIONS).find((label) => IDTA_OPTIONAL_OPTIONS[label] === (generator.optionalElements ?? "sampled")),
        });
      else if (generator.kind === "shell")
        bind("standard", {
          thumbnail: Boolean(generator.thumbnail),
          ...(generator.thumbnail ? { thumbnailSource: generator.thumbnail.source } : {}),
          derivedFrom: Boolean(generator.derivedFrom),
          ...(generator.derivedFrom ? { derivedFromSource: generator.derivedFrom.source } : {}),
          submodels: Boolean(generator.submodels),
          ...(generator.submodels
            ? { submodelsMin: generator.submodels.min, submodelsMax: generator.submodels.max, submodelsSource: generator.submodels.source }
            : {}),
        });
    }
  }
  return { template, bindings };
}

export type AdoptionOutcome = "kept" | "mapped" | "unchanged" | "plain";

/**
 * One spec through both tiers.
 *
 *  - `kept`      — its own pick was valid and is kept (completed with defaults, in canonical form).
 *  - `mapped`    — its pick was missing or wrong and the deterministic mapping replaced it.
 *  - `plain`     — nothing honest fits; it is returned without `templateId`/`bindings`.
 *  - `unchanged` — `trusted` already holds exactly this spec, which is returned untouched.
 *
 * `allowMintDefault` permits the mapping's one deliberate difference: a create that mints with
 * the engine's opaque default identifier gets the catalogue's "Sequence" format instead, as every
 * create picked from the catalogue does. That changes the minted identifiers' *spelling* only, so
 * it is allowed for freshly written specs — never for a user's untouched one.
 */
export function adoptSpec(
  spec: RequestSpecData,
  { allowMintDefault = true }: { allowMintDefault?: boolean } = {},
): { spec: RequestSpecData; outcome: Exclude<AdoptionOutcome, "unchanged"> } {
  const own = checkPick(spec);
  if (own.adopted) return { spec: own.adopted, outcome: "kept" };

  const { templateId: _templateId, bindings: _bindings, ...plain } = spec;
  const mapped = mappedPick(plain);
  if (mapped) {
    const lowered = lower(plain, mapped.template, mapped.bindings);
    const mintsByDefault = allowMintDefault && plain.operation === "create" && !plain.idPool && !plain.mintId;
    const expected = mintsByDefault ? { ...plain, mintId: lowered.mintId } : plain;
    if (executionKey(expected) === executionKey(lowered)) return { spec: lowered, outcome: "mapped" };
  }
  return { spec: plain, outcome: "plain" };
}

export interface PickIssue {
  /** Slash-separated, the same form as `ValidationIssue.path`. */
  path: string;
  message: string;
}

export interface Adoption {
  timeline: LoadTimeline;
  /** What the author got wrong about its own picks — the assist's repair round feeds these back. */
  issues: PickIssue[];
  counts: Record<AdoptionOutcome, number>;
}

/** Index of `trusted`'s specs by load and request id, as JSON — "the user's untouched request". */
function trustedSpecs(trusted: LoadTimeline | undefined): Map<string, string> {
  const index = new Map<string, string>();
  for (const track of trusted?.tracks ?? []) {
    for (const load of track.loads) {
      for (const request of load.requests.requests) index.set(`${load.id}\u0000${request.id}`, JSON.stringify(request.toJSON()));
    }
  }
  return index;
}

/**
 * Runs every spec of a timeline through {@link adoptSpec}.
 *
 * `trusted` is the document the author started from (the AI edit's current timeline). A spec that
 * comes back byte-identical to its counterpart there is the user's own, not the author's: it is
 * never reported as an issue, a pick it already carries is left exactly as it is, and the mapping
 * may only *add* a pick to it — never change what it executes, not even the minted identifiers'
 * spelling.
 */
export function adoptTemplates(timeline: LoadTimeline, trusted?: LoadTimeline): Adoption {
  const known = trustedSpecs(trusted);
  const issues: PickIssue[] = [];
  const counts: Record<AdoptionOutcome, number> = { kept: 0, mapped: 0, unchanged: 0, plain: 0 };

  const tracks = timeline.tracks.map((track, trackIndex) =>
    track.with({
      loads: track.loads.map((load, loadIndex) => {
        const requests = load.requests.requests.map((request, requestIndex) => {
          const data = request.toJSON();
          const untouched = known.get(`${load.id}\u0000${request.id}`) === JSON.stringify(data);

          if (untouched && data.templateId !== undefined) {
            counts.unchanged += 1;
            return request;
          }
          if (!untouched) {
            const path = `tracks/${trackIndex}/loads/${loadIndex}/requests/requests/${requestIndex}`;
            for (const message of pickProblems(data)) issues.push({ path, message });
          }
          const adopted = adoptSpec(data, { allowMintDefault: !untouched });
          counts[adopted.outcome] += 1;
          return RequestSpec.fromJSON(adopted.spec);
        });
        return load.with({ requests: new RequestComposition(requests) });
      }),
    }),
  );

  return { timeline: timeline.with({ tracks }), issues, counts };
}

// ── The prompt's half ──────────────────────────────────────────────────────────────────────────

function describeField(name: string, spec: JsonSchemaProperty): string {
  const type = spec.enum
    ? spec.enum.map((value) => JSON.stringify(value)).join("|")
    : spec.type === "array"
      ? "string[]"
      : (spec.type ?? "string");
  const range = [spec.minimum !== undefined ? `>=${spec.minimum}` : "", spec.maximum !== undefined ? `<=${spec.maximum}` : ""]
    .filter(Boolean)
    .join(" ");
  const fallback = spec.default !== undefined ? ` = ${JSON.stringify(spec.default)}` : "";
  return `${name}: ${type}${range ? ` (${range})` : ""}${fallback}`;
}

/**
 * The catalogue as the assist prompt teaches it: the templates a request may name, each
 * parameter's allowed strategies, and every strategy's config fields with their defaults — all
 * generated from the catalogue folder, so adding a template there teaches the model too.
 */
export function catalogPromptSection(idtaFamilies: readonly string[]): string {
  const strategyLines = new Map<string, string>();
  const templateLines = ASSIST_TEMPLATES.map((template) => {
    const parameters = (template.parameters ?? []).map((parameter) => {
      const strategies = strategiesFor(parameter);
      for (const strategy of strategies) {
        const key = `${parameter.type}/${strategy.id}`;
        if (strategyLines.has(key)) continue;
        const fields = Object.entries(strategy.schema?.properties ?? {}).map(([name, spec]) => describeField(name, spec));
        strategyLines.set(key, `  - ${key}: { ${fields.join(", ")} }`);
      }
      const fallback = initBindingFor(parameter).strategy;
      return `    - "${parameter.id}" (${parameter.label}, type ${parameter.type}): ${strategies
        .map((strategy) => `"${strategy.id}"`)
        .join(" | ")}; default "${fallback}"`;
    });
    return [
      `  - "${template.id}" — ${template.operation} ${TARGET_ENTITY[template.target]}: ${template.summary}`,
      ...parameters,
    ].join("\n");
  });

  return `CATALOGUE — "templateId" and "bindings" (REQUIRED on every request)
Every RequestSpec MUST also carry "templateId" and "bindings": the catalogue pattern it is an instance of, and how each of that pattern's parameters is filled. The editor can only reopen a request that carries them.
- "templateId" is one of the templates below, and its operation and target MUST equal the request's own.
- "bindings" maps EVERY parameter id of that template to { "strategy": <one of its listed strategies>, "config": { <that strategy's fields> } }. Use only the fields listed for the strategy.
- The bindings and the executable fields MUST say the same thing. Derive the executable fields from the bindings exactly like this:
  - identifier of an existing entity (read/update/delete):
    "created-in-scenario" -> no "idPool";
    "from-server" { maxIds: M, onEmpty: E } -> "idPool": { "source": "server", "maxIds": M, "onEmpty": E };
    "fixed" / "non-existing" -> no "idPool" (recorded for the editor; the engine still draws created ids).
  - new identifier of a create:
    "sequence" { format: F } -> "mintId": { "format": F } and no "idPool" (F contains <Num> exactly once);
    "existing" { maxIds: M } -> "idPool": { "source": "created", "maxIds": M } and no "mintId" (a deliberate duplicate — only if asked for).
  - payload of a create/update:
    "size-target" { bytes: N } -> "generator": { "kind": "randomized", "sizeBytes": N };
    "custom-json" { json: S } -> "generator": { "kind": "exact", "value": S };
    "minimal" (labelled "Empty") -> "generator": { "kind": "randomized", "sizeBytes": 0 } — the bare entity, no padding;
    "standard" { thumbnail, thumbnailSource, derivedFrom, derivedFromSource, submodels, submodelsSource, submodelsMin, submodelsMax } -> "generator": { "kind": "shell", "thumbnail": { "source": thumbnailSource }, "derivedFrom": { "source": derivedFromSource }, "submodels": { "min": submodelsMin, "max": submodelsMax, "source": submodelsSource } }, each of the three parts present only when its boolean is true — all false is { "kind": "shell" }, the default for a shell create (shells only);
    "idta-template" { families: [...], variation: V, optionalElements: O } -> "generator": { "kind": "idta-template", "templates": [...same families], "variation": "identifiers-only" | "maximal" (leave out for "realistic"), "optionalElements": "omit" | "include" (leave out for "as sampled") } — a real instance of the named IDTA template, with names from the list below; submodels only. The default for a submodel create: use the template(s) the description names, else ["Digital nameplate"].
    "upload-payload" { files: [...] } -> "generator": { "kind": "attachment", "files": [...same ids] } — only on "upload-attachment" (update submodel); ids from the sample list below. The default when files, documents, images or attachments are uploaded: ["pdf-1mb"].
  - the "generator" of read/query/delete is ignored; keep { "kind": "randomized", "sizeBytes": 0 }.
- A "mutate" generator and "references" have no catalogue pattern — do not use them.

Templates (pattern id — operation target: summary; then its parameters and allowed strategies):
${templateLines.join("\n")}

Strategy config fields (parameter type/strategy: { field: type = default }):
${[...strategyLines.values()].join("\n")}

Sample files usable in "files": ${ATTACHMENT_SAMPLES.map((sample) => `${JSON.stringify(sample.id)} (${sample.label})`).join(", ")}
${idtaFamilies.length > 0 ? `\nIDTA submodel templates usable in "families": ${idtaFamilies.map((family) => JSON.stringify(family)).join(", ")}\n` : ""}`;
}
