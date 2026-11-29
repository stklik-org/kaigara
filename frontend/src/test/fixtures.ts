import {
  ConstantShape,
  RandomizedGenerator,
  Load,
  LoadTimeline,
  RequestComposition,
  RequestSpec,
  Scenario,
  Track,
} from "@kaigara/shared-types";

export function makeLoad(id = "load-1", overrides: Partial<{ startSeconds: number; durationSeconds: number }> = {}): Load {
  return new Load({
    id,
    startSeconds: overrides.startSeconds ?? 0,
    durationSeconds: overrides.durationSeconds ?? 10,
    shape: new ConstantShape({ ratePerSec: 5 }),
    requests: new RequestComposition([
      new RequestSpec({
        id: `${id}-req`,
        operation: "read",
        target: "shell",
        weight: 1,
        generator: new RandomizedGenerator({ sizeBytes: 0 }),
      }),
    ]),
  });
}

export function makeTimeline(): LoadTimeline {
  return new LoadTimeline({
    totalDurationSeconds: 60,
    tracks: [new Track({ id: "track-a", label: "A", color: "#2977d6", loads: [makeLoad("load-1")] })],
  });
}

export function makeScenario(name = "Test scenario"): Scenario {
  return new Scenario({
    id: "test-scenario",
    name,
    description: "A scenario used by tests.",
    phases: { preparation: [], preconditions: [], method: makeTimeline(), postconditions: [], cleanup: [] },
  });
}
