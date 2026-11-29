import { describe, expect, it } from "vitest";
import { PARAMETER_TYPES, REQUEST_TEMPLATES, catalogIssues, requestTemplate } from "./catalog";
import { base64url, initBindings, resolveRequest } from "./resolve";
import { engineGaps, toRequestSpec } from "./toRequestSpec";
import { RequestSpec } from "@kaigara/shared-types";

function template(id: string) {
  const found = requestTemplate(id);
  if (!found) throw new Error(`no template ${id}`);
  return found;
}

describe("request catalogue", () => {
  it("has no dangling references between cards, parameter types and strategies", () => {
    expect(catalogIssues()).toEqual([]);
  });

  it("has unique ids", () => {
    expect(new Set(REQUEST_TEMPLATES.map((t) => t.id)).size).toBe(REQUEST_TEMPLATES.length);
    expect(new Set(PARAMETER_TYPES.map((t) => t.id)).size).toBe(PARAMETER_TYPES.length);
  });

  it.each(REQUEST_TEMPLATES.map((t) => [t.id, t] as const))("%s resolves and compiles with default bindings", (_id, t) => {
    const bindings = initBindings(t);

    expect(() => resolveRequest(t, bindings)).not.toThrow();
    if (t.kind !== "composite") {
      const spec = toRequestSpec(t, bindings, 1);
      expect(spec.templateId).toBe(t.id);
      expect(RequestSpec.fromJSON(JSON.parse(JSON.stringify(spec))).toJSON()).toEqual(spec.toJSON());
    }
    expect(Array.isArray(engineGaps(t, bindings))).toBe(true);
  });
});

describe("resolveRequest", () => {
  it("base64url-encodes identifiers in the path, as the engine does", () => {
    const t = template("read-aas");
    const bindings = initBindings(t);
    bindings.aasId = { strategy: "fixed", config: { value: "https://example.com/aas/1" } };

    const resolved = resolveRequest(t, bindings);

    expect(resolved.method).toBe("GET");
    expect(resolved.path).toBe(`/shells/${base64url("https://example.com/aas/1")}`);
    expect(resolved.expect).toEqual([200]);
  });

  it("encodes URL-unsafe characters without padding", () => {
    expect(base64url("a?b>c")).toBe("YT9iPmM");
    expect(base64url("")).toBe("");
  });

  it("describes a composite as its ordered steps", () => {
    const composite = REQUEST_TEMPLATES.find((t) => t.kind === "composite");
    if (!composite) return;

    const resolved = resolveRequest(composite, initBindings(composite));

    expect(resolved.steps).toEqual((composite.steps ?? []).map((s) => s.ref));
  });
});
