import type { InstantiableIdtaTemplate } from "./idtaTemplates.ts";

/**
 * How a RequestSpec's payload data is produced. Mirrors the LoadShape polymorphism pattern (kind
 * field + concrete subclasses, see loadShape.ts) so the Request Composition panel can switch
 * generator-specific fields the same way LoadShapePanel switches shape-specific fields.
 */
export type RequestGeneratorKind = "randomized" | "exact" | "mutate" | "shell" | "idta-template" | "attachment";

export interface RandomizedGeneratorData {
  kind: "randomized";
  /** Payload size, in bytes, of each freshly-randomized request body. The size actually sent when
   *  `sizeBytesPool` is also set and has more than one entry — kept as the representative value
   *  for anything that only wants a single number (the Compose overlay's estimate, the catalogue's
   *  own preview), so it never becomes meaningless just because a pool exists. */
  sizeBytes: number;
  /** When set with more than one entry, each generated request draws its payload size uniformly
   *  at random from this pool instead of always using `sizeBytes` — e.g. one entry per submodel
   *  template family when the catalogue's "IDTA template" payload pick names more than one
   *  (`toRequestSpec.ts`'s `generatorFor`), so a run genuinely varies which one's size shows up
   *  request to request rather than picking one family once for the whole load. */
  sizeBytesPool?: number[];
}

/** A single literal payload sent on every request — hand-authored via "Specify payload in
 *  editor" rather than tuned through numeric fields, since there's no one scalar that describes
 *  a fixed value. */
export interface ExactGeneratorData {
  kind: "exact";
  value: string;
}

/** Starts from a base payload and randomly alters a share of it per request — between Randomized
 *  (no fixed structure) and Exact (no variation) for targets that need requests to look like a
 *  real record while still varying. */
export interface MutateGeneratorData {
  kind: "mutate";
  baseValue: string;
  /** Share of the base value's fields/bytes altered per request, 0-100. */
  mutationRatePercent: number;
}

/** Whether a reference embedded in a generated shell names something that really exists —
 *  `existing`: one found on the target before the load starts (the compile-time harvest) or created
 *  by this run before the request's load starts; `non-existing`: a fresh identifier nothing has,
 *  i.e. a deliberately dangling reference. */
export type ShellReferenceSource = "existing" | "non-existing";

/**
 * A structurally realistic IDTA-01001 Asset Administration Shell, instead of Randomized's minimal
 * shell padded to a byte count. With no optional field set this is the "standard" shell: `idShort`,
 * `category`, a `displayName` and `description` in English and German, and `assetKind: "Instance"`.
 * Each optional field extends that standard shell by one more part:
 *
 *  - `thumbnail`   — `assetInformation.defaultThumbnail`: one already on a shell of the target
 *                    (`existing`), or a path to a file that is not there (`non-existing`).
 *  - `derivedFrom` — a ModelReference to another shell.
 *  - `submodels`   — between `min` and `max` (inclusive, drawn per request) Submodel references.
 *
 * Only describes shells: a `submodel` target with this generator is a validation error.
 */
export interface ShellGeneratorData {
  kind: "shell";
  thumbnail?: { source: ShellReferenceSource };
  derivedFrom?: { source: ShellReferenceSource };
  submodels?: { min: number; max: number; source: ShellReferenceSource };
}

/** How much of an IDTA template instance changes from request to request.
 *  - `identifiers-only` — only the submodel's id/idShort: every value is the template's own example
 *    (or a fixed value of the right type where the template gives none), every repeatable element
 *    appears once.
 *  - `realistic` (default) — the template's example values are still kept, values it leaves empty
 *    vary per request, and repeatable (ZeroToMany/OneToMany) elements appear 1–3 times.
 *  - `maximal` — as realistic, but every repeatable element appears 3 times: the largest instance. */
export const IDTA_VARIATIONS = ["identifiers-only", "realistic", "maximal"] as const;
export type IdtaVariation = (typeof IDTA_VARIATIONS)[number];

/** What happens to the template's optional (ZeroToOne/ZeroToMany) elements: left out, each
 *  included with a 50 % chance per request (`sampled`, the default), or always included. */
export const IDTA_OPTIONAL_ELEMENTS = ["omit", "sampled", "include"] as const;
export type IdtaOptionalElements = (typeof IDTA_OPTIONAL_ELEMENTS)[number];

/**
 * A real instance of a published IDTA submodel template, built per request by the engine following
 * the template itself: its structure, semanticIds and value types, its cardinalities, and its own
 * example values — generating a value of the right type only where the template gives none. Each
 * request draws one of `templates` at random. Only templates in `INSTANTIABLE_IDTA_TEMPLATES`
 * (idtaTemplates.ts) can be named; only submodels can be targeted.
 */
export interface IdtaTemplateGeneratorData {
  kind: "idta-template";
  templates: InstantiableIdtaTemplate[];
  /** Absent means `realistic`. */
  variation?: IdtaVariation;
  /** Absent means `sampled`. */
  optionalElements?: IdtaOptionalElements;
}

/**
 * File bytes for IDTA-01002's attachment upload — the body of
 * `PUT /submodels/{id}/submodel-elements/{idShortPath}/attachment`, sent as multipart/form-data.
 * Each request uploads one of `files`, drawn at random, from the generated sample set
 * (`ATTACHMENT_SAMPLES` in attachmentSamples.ts — PNGs from 64 KB to 10 MB, PDFs from 0.5 MB to
 * 20 MB). Only an `update` against a `submodel` can carry it: the upload replaces the content of a
 * File element of an existing submodel.
 */
export interface AttachmentGeneratorData {
  kind: "attachment";
  /** `AttachmentSample` ids; at least one. */
  files: string[];
}

export type RequestGeneratorData =
  | RandomizedGeneratorData
  | ExactGeneratorData
  | MutateGeneratorData
  | ShellGeneratorData
  | IdtaTemplateGeneratorData
  | AttachmentGeneratorData;

export abstract class RequestGenerator {
  abstract readonly kind: RequestGeneratorKind;
  abstract readonly label: string;
  abstract toJSON(): RequestGeneratorData;

  static fromJSON(data: RequestGeneratorData): RequestGenerator {
    switch (data.kind) {
      case "randomized":
        return new RandomizedGenerator(data);
      case "exact":
        return new ExactGenerator(data);
      case "mutate":
        return new MutateGenerator(data);
      case "shell":
        return new ShellGenerator(data);
      case "idta-template":
        return new IdtaTemplateGenerator(data);
      case "attachment":
        return new AttachmentGenerator(data);
      default: {
        // Exhaustiveness guard: TS considers the switch above complete for the
        // RequestGeneratorData union, but untrusted input (e.g. a hand-edited JSON document) can
        // still carry a `kind` outside it at runtime — fail loudly here rather than silently
        // returning undefined further down the call chain.
        const unreachable: never = data;
        throw new Error(`Unknown RequestGenerator kind: ${JSON.stringify(unreachable)}`);
      }
    }
  }
}

export class RandomizedGenerator extends RequestGenerator {
  readonly kind = "randomized" as const;
  readonly label = "Randomized";
  sizeBytes: number;
  sizeBytesPool?: number[];

  constructor(data: Omit<RandomizedGeneratorData, "kind">) {
    super();
    this.sizeBytes = data.sizeBytes;
    this.sizeBytesPool = data.sizeBytesPool;
  }

  toJSON(): RandomizedGeneratorData {
    return { kind: "randomized", sizeBytes: this.sizeBytes, ...(this.sizeBytesPool ? { sizeBytesPool: this.sizeBytesPool } : {}) };
  }

  static createDefault(): RandomizedGenerator {
    return new RandomizedGenerator({ sizeBytes: 256 });
  }
}

export class ExactGenerator extends RequestGenerator {
  readonly kind = "exact" as const;
  readonly label = "Exact";
  value: string;

  constructor(data: Omit<ExactGeneratorData, "kind">) {
    super();
    this.value = data.value;
  }

  toJSON(): ExactGeneratorData {
    return { kind: "exact", value: this.value };
  }

  static createDefault(): ExactGenerator {
    return new ExactGenerator({ value: "{}" });
  }
}

export class MutateGenerator extends RequestGenerator {
  readonly kind = "mutate" as const;
  readonly label = "Mutate";
  baseValue: string;
  mutationRatePercent: number;

  constructor(data: Omit<MutateGeneratorData, "kind">) {
    super();
    this.baseValue = data.baseValue;
    this.mutationRatePercent = data.mutationRatePercent;
  }

  toJSON(): MutateGeneratorData {
    return { kind: "mutate", baseValue: this.baseValue, mutationRatePercent: this.mutationRatePercent };
  }

  static createDefault(): MutateGenerator {
    return new MutateGenerator({ baseValue: "{}", mutationRatePercent: 20 });
  }
}

export class ShellGenerator extends RequestGenerator {
  readonly kind = "shell" as const;
  readonly label = "AAS shell";
  thumbnail?: ShellGeneratorData["thumbnail"];
  derivedFrom?: ShellGeneratorData["derivedFrom"];
  submodels?: ShellGeneratorData["submodels"];

  constructor(data: Omit<ShellGeneratorData, "kind"> = {}) {
    super();
    this.thumbnail = data.thumbnail;
    this.derivedFrom = data.derivedFrom;
    this.submodels = data.submodels;
  }

  /** True when no optional part is set — the catalogue's "Standard" shell with no extension ticked. */
  get isStandard(): boolean {
    return !this.thumbnail && !this.derivedFrom && !this.submodels;
  }

  toJSON(): ShellGeneratorData {
    // Optional parts are omitted rather than written as undefined, so a standard shell serialises
    // to exactly `{ "kind": "shell" }`.
    return {
      kind: "shell",
      ...(this.thumbnail ? { thumbnail: this.thumbnail } : {}),
      ...(this.derivedFrom ? { derivedFrom: this.derivedFrom } : {}),
      ...(this.submodels ? { submodels: this.submodels } : {}),
    };
  }

  static createDefault(): ShellGenerator {
    return new ShellGenerator();
  }
}

export class IdtaTemplateGenerator extends RequestGenerator {
  readonly kind = "idta-template" as const;
  readonly label = "IDTA template";
  templates: InstantiableIdtaTemplate[];
  variation?: IdtaVariation;
  optionalElements?: IdtaOptionalElements;

  constructor(data: Omit<IdtaTemplateGeneratorData, "kind">) {
    super();
    this.templates = data.templates;
    this.variation = data.variation;
    this.optionalElements = data.optionalElements;
  }

  toJSON(): IdtaTemplateGeneratorData {
    // The two settings are omitted at their defaults, so the common pick stays short.
    return {
      kind: "idta-template",
      templates: this.templates,
      ...(this.variation ? { variation: this.variation } : {}),
      ...(this.optionalElements ? { optionalElements: this.optionalElements } : {}),
    };
  }

  static createDefault(): IdtaTemplateGenerator {
    return new IdtaTemplateGenerator({ templates: ["Digital nameplate"] });
  }
}

export class AttachmentGenerator extends RequestGenerator {
  readonly kind = "attachment" as const;
  readonly label = "Attachment upload";
  files: string[];

  constructor(data: Omit<AttachmentGeneratorData, "kind">) {
    super();
    this.files = data.files;
  }

  toJSON(): AttachmentGeneratorData {
    return { kind: "attachment", files: this.files };
  }

  static createDefault(): AttachmentGenerator {
    return new AttachmentGenerator({ files: ["pdf-1mb"] });
  }
}
