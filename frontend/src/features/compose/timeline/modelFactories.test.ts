import { describe, expect, it } from "vitest";
import {
  BellShape,
  ConstantShape,
  ExactGenerator,
  IndividualShape,
  LoadShape,
  MutateGenerator,
  RampShape,
  RandomizedGenerator,
  RequestSpec,
  SineShape,
  SpikeShape,
  type LoadShapeKind,
  type RequestGeneratorKind,
} from "@kaigara/shared-types";
import {
  createDefaultGenerator,
  createDefaultShape,
  createLoad,
  createTrack,
  defaultKindForTrack,
  patchGenerator,
  patchShape,
  withSpecFields,
} from "./modelFactories";
import { getShapeVisual } from "./shapeVisuals";
import { buildEffects } from "./timelineAdapters";

const KINDS: LoadShapeKind[] = ["ramp", "constant", "spike", "sine", "bell", "individual"];
const CLASS_OF = {
  ramp: RampShape,
  constant: ConstantShape,
  spike: SpikeShape,
  sine: SineShape,
  bell: BellShape,
  individual: IndividualShape,
} satisfies Record<LoadShapeKind, unknown>;

describe("shape factories cover every kind", () => {
  it.each(KINDS)("createDefaultShape(%s) builds that kind's class", (kind) => {
    const shape = createDefaultShape(kind);
    expect(shape).toBeInstanceOf(CLASS_OF[kind]);
    expect(shape.kind).toBe(kind);
  });

  it.each(KINDS)("%s has a timeline effect and a visual", (kind) => {
    expect(Object.keys(buildEffects())).toContain(kind);
    const visual = getShapeVisual(createDefaultShape(kind));
    expect(visual.label).toBeTruthy();
    expect(visual.detail).toMatch(/\S/);
    expect(visual.Glyph).toBeTypeOf("function");
    expect(visual.instantaneous).toBe(createDefaultShape(kind).instantaneous);
  });

  it("buildEffects offers exactly the six kinds", () => {
    expect(Object.keys(buildEffects()).sort()).toEqual([...KINDS].sort());
  });

  it("instantaneous kinds are never resizable, and constant is the one fixed-position kind", () => {
    for (const kind of KINDS) {
      const visual = getShapeVisual(createDefaultShape(kind));
      if (visual.instantaneous) expect(visual.flexible).toBe(false);
      expect(visual.movable).toBe(kind !== "constant");
    }
  });

  it("a ramp down takes the mirrored glyph and the fail tone", () => {
    const up = getShapeVisual(RampShape.createDefault("up"));
    const down = getShapeVisual(RampShape.createDefault("down"));
    expect(down.Glyph).not.toBe(up.Glyph);
    expect(down.colorVar).toBe("--color-status-fail");
    expect(up.colorVar).not.toBe(down.colorVar);
  });

  it("shape details name the key numbers", () => {
    expect(getShapeVisual(new RampShape({ direction: "up", fromRatePerSec: 5, toRatePerSec: 50 })).detail).toBe("5 → 50 req/s");
    expect(getShapeVisual(new ConstantShape({ ratePerSec: 12 })).detail).toBe("12 req/s");
    expect(getShapeVisual(new BellShape({ peakRatePerSec: 80 })).detail).toBe("peak 80 req/s");
    expect(getShapeVisual(new IndividualShape({ requestCount: 1 })).detail).toBe("1 request · ≤6 s");
    expect(getShapeVisual(new IndividualShape({ requestCount: 3 })).detail).toBe("3 requests · ≤6 s");
    expect(getShapeVisual(new SpikeShape({ magnitudeRatePerSec: 250 })).detail).toBe("250 req/s · 6 s");
    expect(getShapeVisual(new SineShape({ baseRatePerSec: 100, amplitudeRatePerSec: 20, direction: "fall" })).detail).toContain("falls first");
  });
});

describe("patchShape", () => {
  it("keeps the class and untouched fields, and changes only the patched one", () => {
    const original = new RampShape({ direction: "up", fromRatePerSec: 1, toRatePerSec: 2 });
    const patched = patchShape(original, { toRatePerSec: 99 });

    expect(patched).toBeInstanceOf(RampShape);
    expect(patched).not.toBe(original);
    expect(patched.toJSON()).toEqual({ kind: "ramp", direction: "up", fromRatePerSec: 1, toRatePerSec: 99 });
    expect(original.toJSON()).toEqual({ kind: "ramp", direction: "up", fromRatePerSec: 1, toRatePerSec: 2 });
  });

  it.each(KINDS)("%s keeps its methods after a patch (an object spread would lose them)", (kind) => {
    const shape = createDefaultShape(kind);
    const patched = patchShape(shape, {});
    expect(patched).toBeInstanceOf(LoadShape);
    expect(typeof patched.rateAt).toBe("function");
    expect(JSON.stringify(patched)).toBe(JSON.stringify(shape));
  });

  it("the patched shape's curve reflects the patch", () => {
    const patched = patchShape(new ConstantShape({ ratePerSec: 1 }), { ratePerSec: 77 });
    expect(patched.rateAt(0, 10)).toBe(77);
  });
});

describe("generator factories", () => {
  const generators: [RequestGeneratorKind, unknown][] = [
    ["randomized", RandomizedGenerator],
    ["exact", ExactGenerator],
    ["mutate", MutateGenerator],
  ];

  it.each(generators)("createDefaultGenerator(%s) builds that kind's class", (kind, cls) => {
    const generator = createDefaultGenerator(kind);
    expect(generator).toBeInstanceOf(cls as new (...args: never[]) => unknown);
    expect(generator.kind).toBe(kind);
  });

  it("patchGenerator keeps the class", () => {
    const patched = patchGenerator(new RandomizedGenerator({ sizeBytes: 10 }), { sizeBytes: 500 });
    expect(patched).toBeInstanceOf(RandomizedGenerator);
    expect(patched.toJSON()).toEqual({ kind: "randomized", sizeBytes: 500 });
  });
});

describe("withSpecFields", () => {
  it("returns a real RequestSpec with only the patched fields changed", () => {
    const spec = new RequestSpec({
      id: "r",
      operation: "read",
      target: "shell",
      weight: 1,
      generator: new RandomizedGenerator({ sizeBytes: 0 }),
    });
    const next = withSpecFields(spec, { weight: 5, operation: "delete" });

    expect(next).toBeInstanceOf(RequestSpec);
    expect(next.id).toBe("r");
    expect(next.target).toBe("shell");
    expect(next.weight).toBe(5);
    expect(next.operation).toBe("delete");
    expect(spec.weight).toBe(1);
  });

  it("keeps the catalogue provenance and id-pool fields it was not asked to change", () => {
    const spec = new RequestSpec({
      id: "r",
      operation: "read",
      target: "shell",
      weight: 1,
      generator: new RandomizedGenerator({ sizeBytes: 0 }),
      templateId: "get-aas",
      bindings: {},
      idPool: { source: "server" },
    });

    const next = withSpecFields(spec, { weight: 3 });

    expect(next.toJSON()).toEqual({ ...spec.toJSON(), weight: 3 });
  });
});

describe("createLoad", () => {
  it.each(KINDS)("%s starts with its kind's default shape and no requests", (kind) => {
    const load = createLoad(kind, 10);
    expect(load.shape.kind).toBe(kind);
    expect(load.requests.requests).toHaveLength(0);
    expect(load.id.startsWith(`${kind}-new-`)).toBe(true);
  });

  it("pins instantaneous kinds to a duration of 0 and gives sustained kinds a real one", () => {
    for (const kind of KINDS) {
      const load = createLoad(kind, 0);
      if (load.shape.instantaneous) expect(load.durationSeconds).toBe(0);
      else expect(load.durationSeconds).toBeGreaterThan(0);
    }
  });

  it("rounds the start and never goes before 0", () => {
    expect(createLoad("constant", 12.6).startSeconds).toBe(13);
    expect(createLoad("constant", -5).startSeconds).toBe(0);
  });

  it("never hands out the same id twice", () => {
    const ids = new Set(Array.from({ length: 50 }, () => createLoad("spike", 0).id));
    expect(ids.size).toBe(50);
  });
});

describe("defaultKindForTrack", () => {
  it.each([
    ["ramp", "ramp"],
    ["periodic-burst", "sine"],
    ["peak-event", "bell"],
    ["spike", "spike"],
    ["base-load", "constant"],
    ["individual", "individual"],
  ])("track %s adds a %s", (trackId, kind) => {
    expect(defaultKindForTrack(trackId)).toBe(kind);
  });

  it("falls back to constant for a track it does not recognise", () => {
    expect(defaultKindForTrack("something-custom")).toBe("constant");
  });
});

describe("createTrack", () => {
  it("is empty and colourless so the store can assign one", () => {
    const track = createTrack();
    expect(track.loads).toEqual([]);
    expect(track.color).toBeUndefined();
    expect(track.label).toBe("New track");
    expect(createTrack().id).not.toBe(track.id);
  });
});
