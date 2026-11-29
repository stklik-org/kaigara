import { beforeAll, describe, expect, it } from "vitest";
import {
  LoadTimeline,
  parseLoadTimeline,
  RequestComposition,
  RequestSpec,
  INSTANTIABLE_IDTA_TEMPLATES,
  ATTACHMENT_SAMPLES,
  type LoadTimelineData,
  type RequestSpecData,
} from "@kaigara/shared-types";
import { makeLoad, makeTimeline } from "@/test/fixtures";
import { PROMPT_EXAMPLES } from "@/lib/assist/scenarioPrompt";
import { adoptSpec, adoptTemplates, catalogPromptSection, pickProblems } from "./adoptTemplates";
import { requestTemplate } from "./catalog";
import { loadIdtaTemplates } from "./templateIndex";
import { defaultConfig, initBindings, optionsFor, resolveRequest, shellExtensionIssue, strategiesFor, templateSelectionIssue } from "./resolve";
import { engineGaps, shellGeneratorFrom, toRequestSpec } from "./toRequestSpec";

beforeAll(async () => {
  await loadIdtaTemplates();
});

function spec(data: Partial<RequestSpecData> & Pick<RequestSpecData, "operation" | "target">): RequestSpecData {
  return { id: "r", weight: 3, generator: { kind: "randomized", sizeBytes: 0 }, ...data };
}

/** What the parameter dialog would save for this spec's pick — the invariant under test. */
function resaved(data: RequestSpecData): RequestSpecData {
  const template = requestTemplate(data.templateId!)!;
  return toRequestSpec(template, data.bindings!, data.weight, data.id).toJSON();
}

function timelineOf(...specs: RequestSpecData[]): LoadTimeline {
  const base = makeTimeline();
  const load = makeLoad("load-1").with({ requests: new RequestComposition(specs.map((s) => RequestSpec.fromJSON(s))) });
  return base.with({ tracks: [base.tracks[0].with({ loads: [load] })] });
}

describe("adoptSpec — the deterministic mapping", () => {
  const mappings: [RequestSpecData["operation"], RequestSpecData["target"], string][] = [
    ["create", "shell", "create-aas"],
    ["create", "submodel", "create-submodel"],
    ["read", "shell", "read-aas"],
    ["read", "submodel", "read-submodel"],
    ["update", "shell", "replace-aas"],
    ["update", "submodel", "replace-submodel"],
    ["delete", "shell", "delete-aas"],
    ["delete", "submodel", "delete-submodel"],
    ["query", "shell", "list-shells"],
    ["query", "submodel", "list-submodels"],
  ];

  it.each(mappings)("maps a plain %s %s onto %s, keeping id and weight", (operation, target, templateId) => {
    const sendsBody = operation === "create" || operation === "update";
    // A shell create's ordinary payload is the Standard shell; Create AAS has no size target.
    const body: RequestSpecData["generator"] =
      operation === "create" && target === "shell" ? { kind: "shell" } : { kind: "randomized", sizeBytes: sendsBody ? 700 : 0 };
    const plain = spec({ operation, target, generator: body });
    const { spec: adopted, outcome } = adoptSpec(plain);

    expect(outcome).toBe("mapped");
    expect(adopted.templateId).toBe(templateId);
    expect(adopted).toMatchObject({ id: "r", weight: 3, operation, target });
    if (sendsBody) {
      expect(adopted.generator).toEqual(body);
      expect(resaved(adopted)).toEqual(adopted);
    }
  });

  it("reads a server id pool off the spec, with the engine defaults spelled out", () => {
    const { spec: adopted } = adoptSpec(spec({ operation: "delete", target: "submodel", idPool: { source: "server" } }));
    expect(adopted.bindings?.smId).toEqual({ strategy: "from-server", config: { maxIds: 1000, onEmpty: "warn" } });
    expect(adopted.idPool).toEqual({ source: "server", maxIds: 1000, onEmpty: "warn" });
  });

  it("keeps a create's mint format, an exact body and a deliberate duplicate", () => {
    const minted = adoptSpec(
      spec({ operation: "create", target: "submodel", generator: { kind: "exact", value: "{}" }, mintId: { format: "SM-<Num>-x" } }),
    ).spec;
    expect(minted.bindings).toMatchObject({ smId: { strategy: "sequence", config: { format: "SM-<Num>-x" } }, payload: { strategy: "custom-json", config: { json: "{}" } } });
    expect(minted.mintId).toEqual({ format: "SM-<Num>-x" });

    const duplicate = adoptSpec(spec({ operation: "create", target: "shell", generator: { kind: "shell" }, idPool: { source: "created" } })).spec;
    expect(duplicate.bindings?.aasId.strategy).toBe("existing");
    expect(resaved(duplicate)).toEqual(duplicate);
  });

  it("gives a mint-less create the catalogue's sequence format, but only when allowed", () => {
    const plain = spec({ operation: "create", target: "shell", generator: { kind: "shell" } });
    expect(adoptSpec(plain).spec.mintId).toEqual({ format: "AAS-<Num>" });
    expect(adoptSpec(plain, { allowMintDefault: false }).outcome).toBe("plain");
  });

  it("leaves what no pick can express as plain values rather than attaching a pick that lies", () => {
    const cases: RequestSpecData[] = [
      // create-aas only offers minimal/standard payloads
      spec({ operation: "create", target: "shell", generator: { kind: "exact", value: "{}" }, mintId: { format: "A<Num>" } }),
      spec({ operation: "update", target: "submodel", generator: { kind: "mutate", baseValue: "{}", mutationRatePercent: 5 } }),
      // ...so a sized randomized shell (anything but Minimal's 256 B) has no pick.
      spec({ operation: "create", target: "shell", generator: { kind: "randomized", sizeBytes: 700 }, mintId: { format: "A<Num>" } }),
      spec({ operation: "create", target: "submodel", generator: { kind: "randomized", sizeBytes: 100, sizeBytesPool: [100, 200] } }),
      spec({ operation: "create", target: "shell", generator: { kind: "randomized", sizeBytes: 100 }, references: { target: "submodel", count: 2 } }),
    ];
    for (const plain of cases) {
      const { spec: adopted, outcome } = adoptSpec({ ...plain, templateId: "bogus", bindings: {} });
      expect(outcome).toBe("plain");
      expect(adopted).toEqual(plain);
    }
  });
});

describe("pickProblems / adoptSpec — the author's own pick", () => {
  it("accepts a consistent pick, completing omitted parameters with defaults", () => {
    const own = spec({
      operation: "query",
      target: "submodel",
      templateId: "list-submodels",
      bindings: {},
    });
    expect(pickProblems(own)).toEqual([]);
    const { spec: adopted, outcome } = adoptSpec(own);
    expect(outcome).toBe("kept");
    expect(adopted.bindings?.pageSize).toEqual({ strategy: "fixed", config: { limit: 20, paging: "first page only" } });
  });

  it("keeps an intent the mapping would not choose (a negative test)", () => {
    const own = spec({ operation: "read", target: "shell", templateId: "read-aas", bindings: { aasId: { strategy: "non-existing", config: { maxIds: 50 } } } });
    expect(pickProblems(own)).toEqual([]);
    expect(adoptSpec(own).spec.bindings?.aasId.strategy).toBe("non-existing");
  });

  it("names each kind of mistake, and the mapping replaces the pick", () => {
    const wrong: [RequestSpecData, RegExp][] = [
      [spec({ operation: "read", target: "shell" }), /no "templateId"/],
      [spec({ operation: "read", target: "shell", templateId: "nope", bindings: {} }), /not one of the catalogue templates/],
      [spec({ operation: "read", target: "shell", templateId: "read-submodel", bindings: {} }), /read of a submodel, but the request is a read of a shell/],
      [spec({ operation: "read", target: "shell", templateId: "read-aas", bindings: { aasId: { strategy: "random" } } }), /strategy "random"; allowed: created-in-scenario/],
      [spec({ operation: "read", target: "shell", templateId: "read-aas", bindings: { id: { strategy: "fixed" } } }), /unknown parameter "id"/],
      [spec({ operation: "read", target: "shell", templateId: "read-aas", bindings: { aasId: { strategy: "from-server", config: { onEmpty: "panic" } } }, idPool: { source: "server" } }), /must be one of "warn", "fail"/],
      [spec({ operation: "read", target: "shell", templateId: "read-aas", bindings: { aasId: { strategy: "from-server", config: { limit: 3 } } }, idPool: { source: "server" } }), /unknown field "limit"/],
      [spec({ operation: "read", target: "shell", templateId: "read-aas", bindings: { aasId: { strategy: "from-server" } } }), /idPool .* but the request has nothing/],
      [
        spec({ operation: "create", target: "submodel", generator: { kind: "randomized", sizeBytes: 900 }, templateId: "create-submodel", bindings: { smId: { strategy: "sequence", config: { format: "SM-<Num>" } }, payload: { strategy: "size-target", config: { bytes: 400 } } }, mintId: { format: "SM-<Num>" } }),
        /generator .*"sizeBytes":400.* but the request has .*"sizeBytes":900/,
      ],
      [
        spec({ operation: "create", target: "submodel", generator: { kind: "randomized", sizeBytes: 900 }, templateId: "create-submodel", bindings: { smId: { strategy: "sequence" }, payload: { strategy: "idta-template", config: { families: ["Not a template"] } } }, mintId: { format: "SM-<Num>" } }),
        /unknown IDTA templates: "Not a template"/,
      ],
    ];
    for (const [own, message] of wrong) {
      expect(pickProblems(own).join("\n")).toMatch(message);
      expect(["mapped", "plain"]).toContain(adoptSpec(own).outcome);
    }
  });

  it("keeps an IDTA template pick whose generator is the instance it describes — and only that", () => {
    const bindings = { smId: { strategy: "sequence", config: { format: "SM-<Num>" } }, payload: { strategy: "idta-template", config: { families: ["Digital nameplate"] } } };
    const own = spec({
      operation: "create",
      target: "submodel",
      generator: { kind: "idta-template", templates: ["Digital nameplate"] },
      templateId: "create-submodel",
      bindings,
      mintId: { format: "SM-<Num>" },
    });
    expect(pickProblems(own)).toEqual([]);
    expect(adoptSpec(own).spec.generator).toEqual({ kind: "idta-template", templates: ["Digital nameplate"] });

    // A random body of some size does not stand in for a template instance.
    const sized = { ...own, generator: { kind: "randomized" as const, sizeBytes: 1 } };
    expect(pickProblems(sized).join("\n")).toMatch(/the bindings produce generator .*"idta-template"/);
  });

  it("refuses an IDTA template the engine cannot instantiate", () => {
    const own = spec({
      operation: "create",
      target: "submodel",
      generator: { kind: "randomized", sizeBytes: 1 },
      templateId: "create-submodel",
      bindings: { smId: { strategy: "sequence", config: { format: "SM-<Num>" } }, payload: { strategy: "idta-template", config: { families: ["Carbon Footprint"] } } },
      mintId: { format: "SM-<Num>" },
    });
    expect(pickProblems(own).join("\n")).toMatch(/cannot instantiate: "Carbon Footprint"/);
  });
});

describe("adoptTemplates", () => {
  it("reports issues with document paths and counts each outcome", () => {
    const adopted = adoptTemplates(
      timelineOf(
        spec({ id: "a", operation: "read", target: "submodel" }),
        spec({ id: "b", operation: "query", target: "shell", templateId: "list-shells", bindings: {} }),
      ),
    );
    expect(adopted.issues).toEqual([{ path: "tracks/0/loads/0/requests/requests/0", message: expect.stringMatching(/no "templateId"/) }]);
    expect(adopted.counts).toMatchObject({ mapped: 1, kept: 1 });
    expect(adopted.timeline.tracks[0].loads[0].requests.requests.every((r) => r.templateId)).toBe(true);
  });

  it("leaves the user's untouched requests alone, and never changes what they execute", () => {
    const untouchedCreate = spec({ id: "c", operation: "create", target: "shell", generator: { kind: "randomized", sizeBytes: 300 } });
    const untouchedRead = spec({ id: "r", operation: "read", target: "shell" });
    const picked = adoptSpec(spec({ id: "p", operation: "read", target: "submodel" })).spec;
    const trusted = timelineOf(untouchedCreate, untouchedRead, picked);

    const adopted = adoptTemplates(trusted, trusted);
    const [create, read, kept] = adopted.timeline.tracks[0].loads[0].requests.requests.map((r) => r.toJSON());
    expect(adopted.issues).toEqual([]);
    expect(create).toEqual(untouchedCreate); // no mint format sneaks in
    expect(read.templateId).toBe("read-aas"); // a lossless pick is still added
    expect(kept).toEqual(picked);
  });
});

describe("the catalogue the assist is taught", () => {
  it("passes every request in the shipped scenario library as a correct pick", () => {
    // The same folder the backend serves; read at build time like the catalogue itself.
    const library = import.meta.glob<{ phases: { method: LoadTimelineData } }>("../../../../../backend/scenarios/*.json", {
      eager: true,
      import: "default",
    });
    expect(Object.keys(library).length).toBeGreaterThan(0);
    for (const [name, document] of Object.entries(library)) {
      for (const track of document.phases.method.tracks) {
        for (const load of track.loads) {
          for (const request of load.requests.requests) {
            expect([name, request.id, pickProblems(request)]).toEqual([name, request.id, []]);
          }
        }
      }
    }
  });

  it("teaches worked examples that need no repair", () => {
    for (const example of Object.values(PROMPT_EXAMPLES)) {
      const timeline = parseLoadTimeline(example as unknown as LoadTimelineData);
      const adopted = adoptTemplates(timeline);
      expect(adopted.issues).toEqual([]);
      expect(adopted.counts.kept).toBeGreaterThan(0);
    }
  });

  it("lists the engine templates, their strategies and the IDTA names", () => {
    const section = catalogPromptSection(["Digital nameplate"]);
    expect(section).toContain('"read-submodel"');
    expect(section).toContain("submodel-identifier/from-server: { maxIds: integer (>=1 <=100000) = 1000");
    expect(section).toContain('"Digital nameplate"');
    expect(section).not.toContain('"create-aas-with-submodels"');
    expect(section).not.toContain('"read-submodel-value"');
  });
});

describe("Create AAS shell payloads — Empty, and Standard with its extensions", () => {
  const createAas = () => requestTemplate("create-aas")!;
  const payload = () => createAas().parameters!.find((parameter) => parameter.type === "payload-template")!;
  const standard = () => strategiesFor(payload()).find((candidate) => candidate.id === "standard")!;

  it("defaults to Standard with nothing ticked, which lowers to a bare shell generator", () => {
    const bindings = initBindings(createAas());
    expect(bindings[payload().id].strategy).toBe("standard");
    expect(toRequestSpec(createAas(), bindings, 1).generator.toJSON()).toEqual({ kind: "shell" });
  });

  it("offers only Empty and Standard — no Size target, no separate Customized", () => {
    expect(strategiesFor(payload()).map((strategy) => strategy.id)).toEqual(["minimal", "standard"]);
  });

  it("never offers the shell-only Standard on a submodel payload", () => {
    for (const id of ["create-submodel", "replace-submodel", "create-aas-with-submodels"]) {
      const parameter = requestTemplate(id)!.parameters!.find((candidate) => candidate.type === "payload-template")!;
      expect(strategiesFor(parameter).map((strategy) => strategy.id)).not.toContain("standard");
    }
  });

  it("stacks its extensions, each choice shown only under its own ticked checkbox", () => {
    const schema = standard().schema!;
    expect(schema["x-layout"]).toBe("stack");
    for (const [field, dependsOn] of [
      ["thumbnailSource", "thumbnail"],
      ["derivedFromSource", "derivedFrom"],
      ["submodelsSource", "submodels"],
      ["submodelsMin", "submodels"],
      ["submodelsMax", "submodels"],
    ]) {
      expect(schema.properties![field]["x-show-when"]).toEqual({ field: dependsOn, equals: true });
    }
    // Every reference choice — thumbnail included — is existing/non-existing, existing by default.
    for (const field of ["thumbnailSource", "derivedFromSource", "submodelsSource"]) {
      expect(schema.properties![field].enum).toEqual(["existing", "non-existing"]);
      expect(defaultConfig(standard())[field]).toBe("existing");
    }
  });

  it("lowers only the ticked extensions, each with its own existing/non-existing choice", () => {
    const defaults = defaultConfig(standard());
    expect(shellGeneratorFrom(defaults).toJSON()).toEqual({ kind: "shell" });
    expect(
      shellGeneratorFrom({
        ...defaults,
        thumbnail: true,
        thumbnailSource: "non-existing",
        derivedFrom: true,
        submodels: true,
        submodelsMin: 2,
        submodelsMax: 4,
      }).toJSON(),
    ).toEqual({
      kind: "shell",
      thumbnail: { source: "non-existing" },
      derivedFrom: { source: "existing" },
      submodels: { min: 2, max: 4, source: "existing" },
    });
  });

  it("adopts a zero-byte randomized shell create as Empty, and lowers Empty to exactly that", () => {
    const empty = strategiesFor(payload()).find((strategy) => strategy.id === "minimal")!;
    expect(empty.label).toBe("Empty");
    const bindings = { ...initBindings(createAas()), [payload().id]: { strategy: "minimal", config: {} } };
    expect(toRequestSpec(createAas(), bindings, 1).generator.toJSON()).toEqual({ kind: "randomized", sizeBytes: 0 });

    const { spec: adopted, outcome } = adoptSpec(spec({ operation: "create", target: "shell", generator: { kind: "randomized", sizeBytes: 0 } }));
    expect(outcome).toBe("mapped");
    expect(adopted.bindings?.[payload().id]?.strategy).toBe("minimal");
    expect(resaved(adopted)).toEqual(adopted);
  });

  it("refuses an inverted submodel range", () => {
    expect(shellExtensionIssue({ submodels: true, submodelsMin: 3, submodelsMax: 1 })).toMatch(/at least/);
    expect(shellExtensionIssue({ submodels: false, submodelsMin: 3, submodelsMax: 1 })).toBeUndefined();
    const bindings = { ...initBindings(createAas()), [payload().id]: { strategy: "standard", config: { submodels: true, submodelsMin: 5, submodelsMax: 2 } } };
    expect(templateSelectionIssue(createAas(), bindings)).toMatch(/at least/);
  });

  it.each([
    [{ kind: "shell" } as const],
    [{ kind: "shell", derivedFrom: { source: "existing" }, submodels: { min: 0, max: 2, source: "non-existing" } } as const],
    [{ kind: "shell", thumbnail: { source: "non-existing" } } as const],
  ])("adopts a hand-written %j shell generator as Standard, and re-saves it unchanged", (generator) => {
    const { spec: adopted } = adoptSpec(spec({ operation: "create", target: "shell", generator }));
    expect(adopted.bindings?.[payload().id]?.strategy).toBe("standard");
    expect(adopted.generator).toEqual(generator);
    expect(resaved(adopted)).toEqual(adopted);
  });
});

describe("Create Submodel payloads — IDTA template instances and a real size target", () => {
  const createSubmodel = () => requestTemplate("create-submodel")!;
  const payloadOf = (templateId: string) => requestTemplate(templateId)!.parameters!.find((parameter) => parameter.type === "payload-template")!;

  it("defaults to an IDTA template instance, which lowers to an idta-template generator", () => {
    const bindings = initBindings(createSubmodel());
    expect(bindings[payloadOf("create-submodel").id].strategy).toBe("idta-template");
    expect(toRequestSpec(createSubmodel(), bindings, 1).generator.toJSON()).toEqual({ kind: "idta-template", templates: ["Digital nameplate"] });
  });

  it("offers exactly what Create AAS + Submodels offers for its submodels, without the ignored Grow by", () => {
    const offered = strategiesFor(payloadOf("create-submodel"));
    expect(offered.map((strategy) => strategy.id)).toEqual(["idta-template", "minimal", "size-target", "custom-json"]);
    expect(Object.keys(offered.find((strategy) => strategy.id === "size-target")!.schema!.properties!)).toEqual(["bytes"]);
    const composite = payloadOf("create-aas-with-submodels");
    expect(composite.strategies).toEqual(payloadOf("create-submodel").strategies);
    expect(composite.default).toBe(payloadOf("create-submodel").default);
  });

  it("offers no built-in (non-IDTA) submodel template on any payload", () => {
    const strategies = strategiesFor(payloadOf("create-submodel")).concat(strategiesFor(payloadOf("create-aas-with-submodels")));
    expect(strategies.map((strategy) => strategy.id)).not.toContain("submodel-standard");
  });
});

describe("idShort = id, as the dialog previews it", () => {
  const cases: [string, string, string][] = [
    ["create-aas", "aasId", "AAS"],
    ["create-submodel", "smId", "SM"],
  ];

  it.each(cases)("%s previews idShort as the id itself for the default format, with no caveat", (templateId, idParam, prefix) => {
    const template = requestTemplate(templateId)!;
    const bindings = initBindings(template);
    const body = resolveRequest(template, bindings).body ?? "";
    expect(body).toContain(`"id": "${prefix}-0"`);
    expect(body).toContain(`"idShort": "${prefix}-0"`);
    expect(engineGaps(template, bindings).some((gap) => /idShort/.test(gap))).toBe(false);
    expect(bindings[idParam].strategy).toBe("sequence");
  });

  it.each(cases)("%s says up front when the format cannot double as an idShort", (templateId, idParam) => {
    const template = requestTemplate(templateId)!;
    const bindings = { ...initBindings(template), [idParam]: { strategy: "sequence", config: { format: "urn:example:<Num>" } } };
    expect(resolveRequest(template, bindings).body).toContain(`"idShort": "urn_example_0"`);
    expect(engineGaps(template, bindings)).toContainEqual(expect.stringMatching(/"urn:example:0" is not a legal idShort, so idShort will be "urn_example_0"/));
  });

  it("does not claim anything about a Custom JSON body, which is sent as written", () => {
    const template = requestTemplate("create-submodel")!;
    const bindings = {
      ...initBindings(template),
      smId: { strategy: "sequence", config: { format: "urn:example:<Num>" } },
      payload: { strategy: "custom-json", config: { json: "{}" } },
    };
    expect(resolveRequest(template, bindings).body).not.toContain("idShort");
    expect(engineGaps(template, bindings).some((gap) => /idShort/.test(gap))).toBe(false);
  });
});

describe("IDTA template payload — real instances of the instantiable templates", () => {
  const createSubmodel = () => requestTemplate("create-submodel")!;
  const idta = () => strategiesFor(payloadOf(createSubmodel())).find((strategy) => strategy.id === "idta-template")!;
  function payloadOf(template: ReturnType<typeof requestTemplate>) {
    return template!.parameters!.find((parameter) => parameter.type === "payload-template")!;
  }

  it("offers exactly the templates the engine can instantiate", () => {
    const options = (optionsFor(idta().schema!.properties!.families.items!, undefined) ?? []).map((option) => option.value);
    expect(options.sort()).toEqual([...INSTANTIABLE_IDTA_TEMPLATES].sort());
  });

  it("lowers to the instance generator, settings mapped and left out at their defaults", () => {
    const bindings = (config: Record<string, unknown>) => ({ ...initBindings(createSubmodel()), payload: { strategy: "idta-template", config: { ...defaultConfig(idta()), ...config } } });
    expect(toRequestSpec(createSubmodel(), bindings({ families: ["Digital nameplate"] }), 1).generator.toJSON()).toEqual({
      kind: "idta-template",
      templates: ["Digital nameplate"],
    });
    expect(
      toRequestSpec(createSubmodel(), bindings({ families: ["Time Series Data", "Technical_Data"], variation: "identifiers only", optionalElements: "include all" }), 1).generator.toJSON(),
    ).toEqual({ kind: "idta-template", templates: ["Time Series Data", "Technical_Data"], variation: "identifiers-only", optionalElements: "include" });
    // No more "sends a randomised submodel rather than an instance" — it is an instance.
    expect(engineGaps(createSubmodel(), bindings({ families: ["Digital nameplate"] })).some((gap) => /randomised/.test(gap))).toBe(false);
  });

  it.each([
    [{ kind: "idta-template", templates: ["Handover Documentation"] }],
    [{ kind: "idta-template", templates: ["Digital nameplate", "Contact Information"], variation: "maximal", optionalElements: "omit" }],
  ] as [RequestSpecData["generator"]][])("adopts a hand-written %j generator as the IDTA pick, and re-saves it unchanged", (generator) => {
    const { spec: adopted, outcome } = adoptSpec(spec({ operation: "create", target: "submodel", generator }));
    expect(outcome).toBe("mapped");
    expect(adopted.bindings?.payload?.strategy).toBe("idta-template");
    expect(adopted.generator).toEqual(generator);
    expect(resaved(adopted)).toEqual(adopted);
  });

  it("keeps the composite's shell lowering, which cannot carry a submodel instance", () => {
    const composite = requestTemplate("create-aas-with-submodels")!;
    const lowered = toRequestSpec(composite, initBindings(composite), 1);
    expect(lowered.target).toBe("shell");
    expect(lowered.generator.kind).toBe("randomized");
  });
});

describe("Upload attachment — the \"Upload payload\" sample files", () => {
  const template = () => requestTemplate("upload-attachment")!;

  it("opens on Upload payload, and offers every generated sample file", () => {
    const bindings = initBindings(template());
    expect(bindings.file).toEqual({ strategy: "upload-payload", config: { files: ["pdf-1mb"] } });
    const filesSpec = strategiesFor(template().parameters!.find((p) => p.id === "file")!)[0].schema!.properties!.files;
    expect(optionsFor(filesSpec.items!, undefined)?.map((option) => option.value)).toEqual(ATTACHMENT_SAMPLES.map((sample) => sample.id));
  });

  it("lowers a multi-select to an update of a submodel that uploads one of them per request — and says nothing is lost", () => {
    const bindings = { ...initBindings(template()), file: { strategy: "upload-payload", config: { files: ["png-64kb-160x136-72dpi", "pdf-20mb"] } } };
    const lowered = toRequestSpec(template(), bindings, 1, "up").toJSON();
    expect(lowered).toMatchObject({ operation: "update", target: "submodel", generator: { kind: "attachment", files: ["png-64kb-160x136-72dpi", "pdf-20mb"] } });
    expect(engineGaps(template(), bindings)).toEqual([]);
    expect(resolveRequest(template(), bindings).body).toMatch(/2 files, one chosen per request/);
  });

  it("maps a pick-less attachment upload onto the upload card, and rejects unknown sample files in a pick", () => {
    const plain = spec({ operation: "update", target: "submodel", generator: { kind: "attachment", files: ["pdf-2mb"] }, idPool: { source: "server" } });
    const { spec: adopted, outcome } = adoptSpec(plain);
    expect(outcome).toBe("mapped");
    expect(adopted.templateId).toBe("upload-attachment");
    expect(adopted.bindings?.file).toEqual({ strategy: "upload-payload", config: { files: ["pdf-2mb"] } });

    const wrong = { ...adopted, bindings: { ...adopted.bindings, file: { strategy: "upload-payload", config: { files: ["pdf-3mb"] } } } };
    expect(pickProblems(wrong).join(" ")).toMatch(/unknown sample files: "pdf-3mb"/);
  });
});
