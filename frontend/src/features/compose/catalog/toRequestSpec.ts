import {
  AttachmentGenerator,
  ExactGenerator,
  isAttachmentSampleId,
  RandomizedGenerator,
  RequestSpec,
  IdtaTemplateGenerator,
  isInstantiableIdtaTemplate,
  ShellGenerator,
  idShortFor,
  isValidIdShort,
  type ParameterBinding,
  type IdtaOptionalElements,
  type IdtaVariation,
  type InstantiableIdtaTemplate,
  type RequestIdPoolData,
  type RequestMintIdData,
  type RequestOperation,
  type RequestTargetEntity,
} from "@kaigara/shared-types";
import { requestTemplate } from "./catalog";
import { engineFallbackFor, formatBytes, generatesBody, sampleOf, strategyDef, templateFamiliesFor } from "./resolve";
import { idtaTemplatesOrEmpty } from "./templateIndex";
import type { RequestTemplate } from "./types";

/**
 * The single seam between the catalogue and the metamodel.
 *
 * A catalogue pick has to become a `RequestSpec`, because that is what the Code view shows, what
 * `POST /api/runs` accepts and what the engine compiles. `operation`/`target`/`weight`/`generator`
 * stay the executable truth; `templateId`/`bindings` ride along so the editor can reopen the pick
 * and a later compiler can act on the detail the four-way mapping cannot express.
 *
 * Keeping the conversion in one file is what lets the catalogue describe endpoints the engine
 * cannot issue yet — see {@link engineGaps}, which says out loud what is lost on the way. The
 * reverse direction (a spec with no pick gets one) is `adoptTemplates.ts`, which lowers every pick
 * it attaches back through here to prove it describes what the spec runs.
 */

const TARGET_ENTITY: Record<RequestTemplate["target"], RequestTargetEntity> = {
  aas: "shell",
  submodel: "submodel",
  // A composite starts by addressing a shell; its submodel steps hang off that.
  both: "shell",
};

/** Rough serialized size of an instance of one IDTA template — used only to give the engine's
 *  randomised payload a realistic size until it can instantiate the template itself. */
function estimateTemplateBytes(family: string): number {
  const template = idtaTemplatesOrEmpty().find((candidate) => candidate.family === family);
  return template ? Math.max(256, template.elements * 96) : 1024;
}

/** A whole, non-negative count from a strategy config, or `fallback` when it holds none. */
function configCount(config: Record<string, unknown>, key: string, fallback: number): number {
  const value = config[key];
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;
}

/**
 * The "Standard" shell payload's config — one checkbox per optional extension, each with its own
 * existing/non-existing choice — lowered into the `ShellGenerator` the engine reads. An unticked
 * extension is simply absent, so nothing ticked is the plain standard shell. `max` never drops
 * below `min` here; the dialog refuses that combination anyway ({@link shellExtensionIssue} in
 * resolve.ts).
 */
export function shellGeneratorFrom(config: Record<string, unknown>): ShellGenerator {
  const source = (key: string) => (config[key] === "non-existing" ? "non-existing" : "existing") as "existing" | "non-existing";
  const min = configCount(config, "submodelsMin", 1);
  const max = Math.max(min, configCount(config, "submodelsMax", 3));
  return new ShellGenerator({
    ...(config.thumbnail === true ? { thumbnail: { source: source("thumbnailSource") } } : {}),
    ...(config.derivedFrom === true ? { derivedFrom: { source: source("derivedFromSource") } } : {}),
    ...(config.submodels === true ? { submodels: { min, max, source: source("submodelsSource") } } : {}),
  });
}

/** The catalogue's displayed option values (kept as they are, so saved picks stay valid) and the
 *  metamodel's — see `IDTA_VARIATIONS`/`IDTA_OPTIONAL_ELEMENTS` for what each one does. */
export const IDTA_VARIATION_OPTIONS: Record<string, IdtaVariation> = {
  "identifiers only": "identifiers-only",
  realistic: "realistic",
  maximal: "maximal",
};
export const IDTA_OPTIONAL_OPTIONS: Record<string, IdtaOptionalElements> = {
  "omit all": "omit",
  "as sampled": "sampled",
  "include all": "include",
};

/** An "IDTA template" pick lowered into the generator that instantiates it — the two settings left
 *  out at their defaults (realistic, sampled), as the generator itself writes them. */
export function idtaGeneratorFrom(families: InstantiableIdtaTemplate[], config: Record<string, unknown>): IdtaTemplateGenerator {
  const variation = IDTA_VARIATION_OPTIONS[String(config.variation)] ?? "realistic";
  const optionalElements = IDTA_OPTIONAL_OPTIONS[String(config.optionalElements)] ?? "sampled";
  return new IdtaTemplateGenerator({
    templates: families,
    ...(variation !== "realistic" ? { variation } : {}),
    ...(optionalElements !== "sampled" ? { optionalElements } : {}),
  });
}

/** An "Upload payload" pick lowered into the generator that uploads it — the selected sample ids,
 *  unknown ones dropped (a stale pick must not post a document the validator rejects). */
export function attachmentGeneratorFrom(config: Record<string, unknown>): AttachmentGenerator {
  const files = Array.isArray(config.files) ? (config.files as unknown[]).map(String).filter(isAttachmentSampleId) : [];
  return new AttachmentGenerator({ files });
}

function generatorFor(template: RequestTemplate, bindings: Record<string, ParameterBinding>) {
  for (const parameter of template.parameters ?? []) {
    if (parameter.type === "attachment" && bindings[parameter.id]?.strategy === "upload-payload") {
      return attachmentGeneratorFrom(bindings[parameter.id].config ?? {});
    }
  }
  for (const parameter of template.parameters ?? []) {
    if (parameter.type !== "payload-template") continue;
    const binding = bindings[parameter.id];
    const config = binding?.config ?? {};
    switch (binding?.strategy) {
      case "custom-json":
        return new ExactGenerator({ value: typeof config.json === "string" ? config.json : "{}" });
      case "minimal":
        // "Empty": no padding at all — the bare shell, or a submodel with no elements.
        return new RandomizedGenerator({ sizeBytes: 0 });
      case "size-target":
        return new RandomizedGenerator({ sizeBytes: typeof config.bytes === "number" ? config.bytes : 4096 });
      case "standard":
        return shellGeneratorFrom(config);
      case "idta-template": {
        const families = templateFamiliesFor(template, bindings, binding);
        // A submodel request gets real instances of the chosen templates. The one exception is the
        // composite "Create AAS + Submodels": it lowers to its first step, a *shell*, so it keeps a
        // shell body sized like the templates (its submodel steps are not compiled yet).
        if (TARGET_ENTITY[template.target] === "submodel") {
          const instantiable = families.filter(isInstantiableIdtaTemplate);
          if (instantiable.length > 0) return idtaGeneratorFrom(instantiable, config);
        }
        const sizes = families.map(estimateTemplateBytes);
        return sizes.length > 0
          ? new RandomizedGenerator({ sizeBytes: sizes[0], ...(sizes.length > 1 ? { sizeBytesPool: sizes } : {}) })
          : RandomizedGenerator.createDefault();
      }
      default:
        return RandomizedGenerator.createDefault();
    }
  }
  return RandomizedGenerator.createDefault();
}

/** Operations that actually address an entity by identifier. A create mints its own and a query
 *  pages a collection, so an id pool on either would be a setting nothing consults — the metamodel
 *  validator warns about exactly that, and there is no reason to author it in the first place. */
const ID_ADDRESSING: readonly string[] = ["read", "update", "delete"];

/**
 * Lowers a "From server" identifier binding into the one executable field the engine reads.
 *
 * This is the only place a *binding* becomes behaviour rather than provenance, and it is
 * deliberately narrow: the engine needs to know it must harvest before the load, and how far to
 * page. Everything else about the binding stays descriptive.
 */
function idPoolFor(
  template: RequestTemplate,
  bindings: Record<string, ParameterBinding>,
): RequestIdPoolData | undefined {
  if (!ID_ADDRESSING.includes(template.operation)) return undefined;

  for (const parameter of template.parameters ?? []) {
    if (!parameter.type.endsWith("identifier") || !parameter.bindsTo.startsWith("path.")) continue;
    const binding = bindings[parameter.id];
    if (binding?.strategy !== "from-server") continue;

    const config = binding.config ?? {};
    return {
      source: "server",
      ...(typeof config.maxIds === "number" ? { maxIds: config.maxIds } : {}),
      ...(config.onEmpty === "warn" || config.onEmpty === "fail" ? { onEmpty: config.onEmpty } : {}),
    };
  }
  return undefined;
}

/**
 * Lowers a `create`'s own "New identifier" binding — "Sequence" or "Existing" in create-aas.json /
 * create-submodel.json — into the two fields the engine actually reads. The two are mutually
 * exclusive by construction (one strategy is picked at a time), so at most one of `mintId`/`idPool`
 * ever comes back set. See `RequestMintIdData`/`RequestIdPoolData`'s own doc comments for what each
 * means to the engine; this function only reads the strategy's own config, same as {@link idPoolFor}.
 */
function createIdFor(
  template: RequestTemplate,
  bindings: Record<string, ParameterBinding>,
): { mintId?: RequestMintIdData; idPool?: RequestIdPoolData } {
  if (template.operation !== "create") return {};

  for (const parameter of template.parameters ?? []) {
    if (!parameter.type.endsWith("identifier") || parameter.bindsTo !== "body.id") continue;
    const binding = bindings[parameter.id];
    const config = binding?.config ?? {};

    if (binding?.strategy === "sequence") {
      return typeof config.format === "string" ? { mintId: { format: config.format } } : {};
    }
    if (binding?.strategy === "existing") {
      // "created": this run's own duplicates, falling back to the server's — see
      // RequestIdPoolData's own doc comment. Never "server" outright: the whole point of
      // "Existing" is duplicating something real, and this run's own creates are the identifiers
      // this pick can actually promise exist.
      return { idPool: { source: "created", ...(typeof config.maxIds === "number" ? { maxIds: config.maxIds } : {}) } };
    }
  }
  return {};
}

let sequence = 0;

export function newRequestId(templateId: string): string {
  sequence += 1;
  return `${templateId}-${Date.now().toString(36)}-${sequence}`;
}

export function toRequestSpec(
  template: RequestTemplate,
  bindings: Record<string, ParameterBinding>,
  weight: number,
  id = newRequestId(template.id),
): RequestSpec {
  const createId = createIdFor(template, bindings);
  const idPool = idPoolFor(template, bindings) ?? createId.idPool;
  return new RequestSpec({
    id,
    operation: template.operation as RequestOperation,
    target: TARGET_ENTITY[template.target],
    weight,
    generator: generatorFor(template, bindings),
    templateId: template.id,
    bindings,
    ...(idPool ? { idPool } : {}),
    ...(createId.mintId ? { mintId: createId.mintId } : {}),
  });
}

/**
 * What the engine does *not* do with this pick today, in the user's words.
 *
 * Every line is derived from the same facts the backend uses (`describeOperation`'s table and the
 * generator kinds), so this cannot quietly drift into a lie. An empty list means the request runs
 * exactly as described.
 */
export function engineGaps(template: RequestTemplate, bindings: Record<string, ParameterBinding>): string[] {
  const gaps: string[] = [];
  const target = TARGET_ENTITY[template.target];

  if (template.kind === "composite") {
    gaps.push("Sequences are not compiled yet — each step would have to be added as its own request.");
    return gaps;
  }
  if (template.execution === "authoring") {
    gaps.push(
      `Issues ${engineFallbackFor(template.operation as RequestOperation, target)} instead of ` +
        `${template.endpoint?.method} ${template.endpoint?.path}.`,
    );
  }

  for (const parameter of template.parameters ?? []) {
    const binding = bindings[parameter.id];
    const strategy = strategyDef(parameter, binding?.strategy);
    if (!binding || !strategy) continue;

    if (parameter.type.endsWith("identifier") && parameter.bindsTo.startsWith("path.")) {
      const honoured =
        binding.strategy === "created-in-scenario" ||
        (binding.strategy === "from-server" && ID_ADDRESSING.includes(template.operation));
      if (!honoured) {
        gaps.push(
          `Draws the identifier from the pool this run created, falling back to ids found on the ` +
            `target — not "${strategy.label.toLowerCase()}".`,
        );
      }
    }
    if (parameter.type === "payload-template" && binding.strategy === "idta-template" && target !== "submodel") {
      // Only the composite, whose first step is a shell — a submodel request is a real instance.
      const families = templateFamiliesFor(template, bindings, binding);
      if (families.length <= 1) {
        const family = families[0] ?? "the template";
        gaps.push(`Sends a randomised ${target} of about ${formatBytes(estimateTemplateBytes(family))} rather than a ${family} instance.`);
      } else {
        const sizes = families.map(estimateTemplateBytes).map(formatBytes);
        gaps.push(
          `Sends a randomised ${target} sized like one of ${families.length} chosen templates ` +
            `(${sizes.join(" / ")}, picked at random per request) rather than an actual instance of any of them.`,
        );
      }
    }
    if (parameter.bindsTo === "body.id" && binding.strategy === "sequence" && generatesBody(template, bindings)) {
      const id = sampleOf(parameter, binding);
      if (id && !isValidIdShort(id)) {
        gaps.push(
          `"${id}" is not a legal idShort, so idShort will be "${idShortFor(id)}" instead of the id itself. ` +
            `A format of letters, digits, "_" and "-" (like ${target === "shell" ? "AAS" : "SM"}-<Num>) keeps the two identical.`,
        );
      }
    }
    if (parameter.type === "attachment" && binding.strategy !== "upload-payload") {
      gaps.push("Uploads no file — only the \"Upload payload\" sample files are generated.");
    }
    if (parameter.type === "query-condition") {
      gaps.push(`The condition is recorded but not sent; the engine pages the collection instead.`);
    }
    if (parameter.type === "page-size" && sampleOf(parameter, binding) !== "limit=20") {
      gaps.push("Pages at the engine's fixed limit of 20.");
    }
    if (parameter.type === "idshort-path") {
      gaps.push("Addresses the whole entity; the element path is recorded but not used.");
    }
  }

  return [...new Set(gaps)];
}

/** The editor's view of an existing spec: the pick it was made from, if it was made from one. */
export function draftFromSpec(spec: RequestSpec): {
  template: RequestTemplate | undefined;
  bindings: Record<string, ParameterBinding>;
} {
  const template = spec.templateId ? requestTemplate(spec.templateId) : undefined;
  return { template, bindings: spec.bindings ?? {} };
}
