import test from "node:test";
import assert from "node:assert/strict";

import {
  BellShape,
  ConstantShape,
  INSTANTANEOUS_WINDOW_SECONDS,
  IndividualShape,
  LoadShape,
  RampShape,
  SineShape,
  SpikeShape,
  collectLoadTimelineIssues,
  hasErrors,
  loadTimelineSchema,
  type LoadShapeData,
  type LoadShapeKind,
} from "../src/index.ts";

/**
 * The load-shape suite.
 *
 * Two layers. The per-shape tests pin down each curve at known points, so a change to a formula
 * fails loudly. The *contract* tests run every kind in `CASES` through the same invariants — and
 * `CASES` is typed `Record<LoadShapeKind, …>` and cross-checked against the JSON Schema and the
 * validator, so adding a shape without extending this file fails to compile or fails a test. That
 * is the point of it: a new shape is only finished when it is in this table.
 */

const DURATION = 40;

function closeTo(actual: number, expected: number, epsilon = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`);
}

interface ShapeCase {
  make: () => LoadShape;
  /** Sustained shapes run over a Load's duration; instantaneous ones are pinned to duration 0. */
  sustained: boolean;
  label: string;
  /** Numeric fields of the serialized form that the validator requires to be >= 0. */
  numericFields: string[];
}

const CASES: Record<LoadShapeKind, ShapeCase> = {
  ramp: {
    make: () => new RampShape({ direction: "up", fromRatePerSec: 10, toRatePerSec: 50 }),
    sustained: true,
    label: "Ramp up",
    numericFields: ["fromRatePerSec", "toRatePerSec"],
  },
  constant: {
    make: () => new ConstantShape({ ratePerSec: 25 }),
    sustained: true,
    label: "Constant",
    numericFields: ["ratePerSec"],
  },
  spike: {
    make: () => new SpikeShape({ magnitudeRatePerSec: 300 }),
    sustained: false,
    label: "Burst",
    numericFields: ["magnitudeRatePerSec"],
  },
  sine: {
    make: () => new SineShape({ baseRatePerSec: 100, amplitudeRatePerSec: 50, direction: "rise" }),
    sustained: true,
    label: "Sine",
    numericFields: ["baseRatePerSec", "amplitudeRatePerSec"],
  },
  bell: {
    make: () => new BellShape({ peakRatePerSec: 80 }),
    sustained: true,
    label: "Bell",
    numericFields: ["peakRatePerSec"],
  },
  individual: {
    make: () => new IndividualShape({ requestCount: 12 }),
    sustained: false,
    label: "Individual",
    numericFields: ["requestCount"],
  },
};

const KINDS = Object.keys(CASES) as LoadShapeKind[];

function timelineWith(shape: unknown, durationSeconds: number) {
  return {
    totalDurationSeconds: 100,
    tracks: [
      {
        id: "t",
        label: "T",
        loads: [
          {
            id: "l",
            startSeconds: 0,
            durationSeconds,
            shape,
            requests: {
              requests: [
                { id: "r", operation: "read", target: "shell", weight: 1, generator: { kind: "randomized", sizeBytes: 0 } },
              ],
            },
          },
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Per-shape curves
// ---------------------------------------------------------------------------------------------

test("ramp interpolates linearly from its start rate to its end rate", () => {
  const up = new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 100 });
  closeTo(up.rateAt(0, DURATION), 0);
  closeTo(up.rateAt(10, DURATION), 25);
  closeTo(up.rateAt(20, DURATION), 50);
  closeTo(up.rateAt(DURATION, DURATION), 100);

  const down = new RampShape({ direction: "down", fromRatePerSec: 100, toRatePerSec: 20 });
  closeTo(down.rateAt(0, DURATION), 100);
  closeTo(down.rateAt(20, DURATION), 60);
  closeTo(down.rateAt(DURATION, DURATION), 20);
});

test("ramp is labelled by its direction", () => {
  assert.equal(RampShape.createDefault("up").label, "Ramp up");
  assert.equal(RampShape.createDefault("down").label, "Ramp down");
});

test("ramp default up rises and default down falls", () => {
  const up = RampShape.createDefault("up");
  const down = RampShape.createDefault("down");
  assert.ok(up.toRatePerSec > up.fromRatePerSec);
  assert.ok(down.toRatePerSec < down.fromRatePerSec);
});

test("constant holds its rate for the whole duration", () => {
  const shape = new ConstantShape({ ratePerSec: 42 });
  assert.equal(shape.rateAt(), 42);
  assert.equal(shape.instantaneous, false);
});

test("spike reports its magnitude and is instantaneous", () => {
  const shape = new SpikeShape({ magnitudeRatePerSec: 250 });
  assert.equal(shape.rateAt(), 250);
  assert.equal(shape.instantaneous, true);
});

test("sine rise traces base → peak → base → trough → base", () => {
  const shape = new SineShape({ baseRatePerSec: 100, amplitudeRatePerSec: 50, direction: "rise" });
  closeTo(shape.rateAt(0, DURATION), 100);
  closeTo(shape.rateAt(10, DURATION), 150);
  closeTo(shape.rateAt(20, DURATION), 100);
  closeTo(shape.rateAt(30, DURATION), 50);
  closeTo(shape.rateAt(DURATION, DURATION), 100);
});

test("sine fall is the mirror image of sine rise", () => {
  const rise = new SineShape({ baseRatePerSec: 100, amplitudeRatePerSec: 50, direction: "rise" });
  const fall = new SineShape({ baseRatePerSec: 100, amplitudeRatePerSec: 50, direction: "fall" });
  for (const t of [0, 5, 10, 15, 25, 30, 35, 40]) {
    closeTo(rise.rateAt(t, DURATION) + fall.rateAt(t, DURATION), 200);
  }
  closeTo(fall.rateAt(10, DURATION), 50);
  closeTo(fall.rateAt(30, DURATION), 150);
});

test("sine never goes negative: an amplitude above the base flattens the trough at zero", () => {
  const shape = new SineShape({ baseRatePerSec: 20, amplitudeRatePerSec: 50, direction: "rise" });
  closeTo(shape.rateAt(30, DURATION), 0);
  for (let t = 0; t <= DURATION; t += 0.5) assert.ok(shape.rateAt(t, DURATION) >= 0);
});

test("bell is a single half-sine hump: zero at both ends, peak in the middle", () => {
  const shape = new BellShape({ peakRatePerSec: 80 });
  closeTo(shape.rateAt(0, DURATION), 0);
  closeTo(shape.rateAt(DURATION / 2, DURATION), 80);
  closeTo(shape.rateAt(DURATION, DURATION), 0, 1e-9);
  closeTo(shape.rateAt(10, DURATION), 80 * Math.SQRT1_2);
  closeTo(shape.rateAt(10, DURATION), shape.rateAt(30, DURATION));
});

test("bell delivers 2/π of peak × duration requests in total", () => {
  const shape = new BellShape({ peakRatePerSec: 100 });
  const step = 0.01;
  let total = 0;
  for (let t = 0; t < DURATION; t += step) total += shape.rateAt(t, DURATION) * step;
  closeTo(total, (2 / Math.PI) * 100 * DURATION, 1);
});

test("individual spreads its request count over whatever window it is shown in", () => {
  const shape = new IndividualShape({ requestCount: 12 });
  closeTo(shape.rateAt(0, INSTANTANEOUS_WINDOW_SECONDS), 12 / INSTANTANEOUS_WINDOW_SECONDS);
  closeTo(shape.rateAt(3, INSTANTANEOUS_WINDOW_SECONDS) * INSTANTANEOUS_WINDOW_SECONDS, 12);
  assert.equal(shape.instantaneous, true);
});

test("individual never divides by a window shorter than one second", () => {
  const shape = new IndividualShape({ requestCount: 5 });
  assert.equal(shape.rateAt(0, 0), 5);
  assert.equal(shape.rateAt(0, 0.25), 5);
  assert.equal(new IndividualShape({ requestCount: 0 }).rateAt(0, 6), 0);
});

test("the instantaneous window is a whole, positive number of seconds", () => {
  assert.ok(Number.isInteger(INSTANTANEOUS_WINDOW_SECONDS) && INSTANTANEOUS_WINDOW_SECONDS > 0);
});

test("elapsed time outside the load is clamped, not extrapolated", () => {
  const ramp = new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 100 });
  closeTo(ramp.rateAt(-10, DURATION), 0);
  closeTo(ramp.rateAt(DURATION * 3, DURATION), 100);
  const bell = new BellShape({ peakRatePerSec: 100 });
  closeTo(bell.rateAt(-10, DURATION), 0);
  closeTo(bell.rateAt(DURATION * 3, DURATION), 0, 1e-9);
});

test("a sustained shape over a zero-length load reports its starting rate rather than NaN", () => {
  closeTo(new RampShape({ direction: "up", fromRatePerSec: 7, toRatePerSec: 99 }).rateAt(0, 0), 7);
  closeTo(new SineShape({ baseRatePerSec: 7, amplitudeRatePerSec: 3, direction: "rise" }).rateAt(0, 0), 7);
  closeTo(new BellShape({ peakRatePerSec: 99 }).rateAt(0, 0), 0);
});

// ---------------------------------------------------------------------------------------------
// The contract every shape kind must satisfy
// ---------------------------------------------------------------------------------------------

test("every shape kind in the schema, the validator and this suite is the same set", () => {
  const definitions = loadTimelineSchema.definitions as Record<string, { properties?: { kind?: { const?: string } } }>;
  const schemaKinds = Object.entries(definitions)
    .filter(([name]) => name.endsWith("Shape"))
    .map(([, definition]) => definition.properties?.kind?.const)
    .filter((kind): kind is string => typeof kind === "string")
    .sort();

  assert.deepEqual(schemaKinds, [...KINDS].sort(), "a shape kind was added or removed without updating this suite");
});

for (const kind of KINDS) {
  const { make, sustained, label, numericFields } = CASES[kind];

  test(`${kind}: identifies itself consistently`, () => {
    const shape = make();
    assert.equal(shape.kind, kind);
    assert.equal(shape.label, label);
    assert.equal(shape.instantaneous, !sustained);
    assert.equal(shape.toJSON().kind, kind);
  });

  test(`${kind}: survives JSON as the same class, with the same data`, () => {
    const shape = make();
    const text = JSON.stringify(shape);
    const back = LoadShape.fromJSON(JSON.parse(text) as LoadShapeData);

    assert.ok(back instanceof shape.constructor);
    assert.deepEqual(back.toJSON(), shape.toJSON());
    assert.equal(JSON.stringify(back), text);
  });

  test(`${kind}: createDefault is a valid, clean shape of its own kind`, () => {
    const create = (shape: typeof RampShape | typeof ConstantShape | typeof SpikeShape | typeof SineShape | typeof BellShape | typeof IndividualShape) =>
      shape.createDefault();
    const byKind = {
      ramp: RampShape,
      constant: ConstantShape,
      spike: SpikeShape,
      sine: SineShape,
      bell: BellShape,
      individual: IndividualShape,
    } satisfies Record<LoadShapeKind, unknown>;

    const shape = create(byKind[kind]);
    assert.equal(shape.kind, kind);
    const issues = collectLoadTimelineIssues(timelineWith(shape.toJSON(), sustained ? 30 : 0));
    assert.deepEqual(issues, []);
  });

  test(`${kind}: rateAt is finite and non-negative everywhere, including out of range and zero duration`, () => {
    const shape = make();
    for (const duration of [0, 0.5, 1, 6, 40, 3600]) {
      for (const fraction of [-1, 0, 0.1, 0.25, 0.5, 0.75, 0.9, 1, 2]) {
        const rate = shape.rateAt(fraction * duration, duration);
        assert.ok(Number.isFinite(rate), `${kind} at ${fraction}×${duration} gave ${rate}`);
        assert.ok(rate >= 0, `${kind} at ${fraction}×${duration} gave negative ${rate}`);
      }
    }
  });

  test(`${kind}: validates clean at its natural duration`, () => {
    const issues = collectLoadTimelineIssues(timelineWith(make().toJSON(), sustained ? 30 : 0));
    assert.deepEqual(issues, []);
  });

  test(`${kind}: ${sustained ? "a zero duration warns that nothing will be sent" : "a non-zero duration warns that it is ignored"}`, () => {
    const issues = collectLoadTimelineIssues(timelineWith(make().toJSON(), sustained ? 0 : 10));
    assert.equal(hasErrors(issues), false);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].severity, "warning");
    assert.equal(issues[0].path, "tracks/0/loads/0/durationSeconds");
  });

  test(`${kind}: an unknown field is rejected, naming its path`, () => {
    const data = { ...make().toJSON(), surprise: 1 };
    const issues = collectLoadTimelineIssues(timelineWith(data, sustained ? 30 : 0));
    assert.ok(hasErrors(issues));
    assert.ok(issues.some((issue) => issue.path.startsWith("tracks/0/loads/0/shape")), JSON.stringify(issues));
  });

  for (const field of numericFields) {
    test(`${kind}: ${field} must be present`, () => {
      const data: Record<string, unknown> = { ...make().toJSON() };
      delete data[field];
      const issues = collectLoadTimelineIssues(timelineWith(data, sustained ? 30 : 0));
      assert.ok(issues.some((issue) => issue.severity === "error" && issue.path === `tracks/0/loads/0/shape/${field}`), JSON.stringify(issues));
    });

    test(`${kind}: ${field} must not be negative`, () => {
      const data = { ...make().toJSON(), [field]: -1 };
      const issues = collectLoadTimelineIssues(timelineWith(data, sustained ? 30 : 0));
      assert.ok(issues.some((issue) => issue.severity === "error" && issue.path === `tracks/0/loads/0/shape/${field}`), JSON.stringify(issues));
    });

    test(`${kind}: ${field} must be a number`, () => {
      const data = { ...make().toJSON(), [field]: "100" };
      const issues = collectLoadTimelineIssues(timelineWith(data, sustained ? 30 : 0));
      assert.ok(issues.some((issue) => issue.severity === "error" && issue.path === `tracks/0/loads/0/shape/${field}`), JSON.stringify(issues));
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Parsing a shape from untrusted data
// ---------------------------------------------------------------------------------------------

test("fromJSON refuses a kind it does not know rather than returning undefined", () => {
  assert.throws(() => LoadShape.fromJSON({ kind: "sawtooth" } as unknown as LoadShapeData), /Unknown LoadShape kind/);
});

test("the validator rejects an unknown or missing shape kind with the path to it", () => {
  const unknown = collectLoadTimelineIssues(timelineWith({ kind: "sawtooth" }, 30));
  assert.ok(unknown.some((issue) => issue.severity === "error" && issue.path === "tracks/0/loads/0/shape/kind"));

  const missing = collectLoadTimelineIssues(timelineWith({}, 30));
  assert.ok(hasErrors(missing));

  const absent = collectLoadTimelineIssues(timelineWith(undefined, 30));
  assert.ok(absent.some((issue) => issue.severity === "error" && issue.path === "tracks/0/loads/0/shape"));
});

test("a ramp whose rates contradict its direction is a warning, not an error", () => {
  const upButFalling = collectLoadTimelineIssues(
    timelineWith({ kind: "ramp", direction: "up", fromRatePerSec: 100, toRatePerSec: 10 }, 30),
  );
  assert.equal(hasErrors(upButFalling), false);
  assert.equal(upButFalling.length, 1);
  assert.match(upButFalling[0].message, /direction is "up"/);

  const downButRising = collectLoadTimelineIssues(
    timelineWith({ kind: "ramp", direction: "down", fromRatePerSec: 10, toRatePerSec: 100 }, 30),
  );
  assert.equal(hasErrors(downButRising), false);
  assert.match(downButRising[0].message, /direction is "down"/);
});

test("a flat ramp agrees with either direction", () => {
  for (const direction of ["up", "down"]) {
    const issues = collectLoadTimelineIssues(timelineWith({ kind: "ramp", direction, fromRatePerSec: 50, toRatePerSec: 50 }, 30));
    assert.deepEqual(issues, []);
  }
});

test("a direction outside the allowed set is an error for ramp and sine", () => {
  const ramp = collectLoadTimelineIssues(timelineWith({ kind: "ramp", direction: "sideways", fromRatePerSec: 0, toRatePerSec: 1 }, 30));
  assert.ok(ramp.some((issue) => issue.severity === "error" && issue.path === "tracks/0/loads/0/shape/direction"));

  const sine = collectLoadTimelineIssues(
    timelineWith({ kind: "sine", direction: "up", baseRatePerSec: 1, amplitudeRatePerSec: 1 }, 30),
  );
  assert.ok(sine.some((issue) => issue.severity === "error" && issue.path === "tracks/0/loads/0/shape/direction"));
});
