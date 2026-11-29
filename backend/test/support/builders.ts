/**
 * Builders for the timelines the engine suite authors. Deliberately small: a load is a shape plus
 * the request types it carries, a track is a row of loads — the same vocabulary as the Compose screen.
 */

import {
  Load,
  LoadTimeline,
  RandomizedGenerator,
  RequestComposition,
  RequestSpec,
  Track,
  type RequestOperation,
  type RequestTargetEntity,
} from "@kaigara/shared-types";

export type ShapeOf = ConstructorParameters<typeof Load>[0]["shape"];

export function spec(
  id: string,
  operation: RequestOperation,
  target: RequestTargetEntity,
  weight = 1,
  extra: Partial<ConstructorParameters<typeof RequestSpec>[0]> = {},
): RequestSpec {
  return new RequestSpec({
    id,
    operation,
    target,
    weight,
    generator: new RandomizedGenerator({ sizeBytes: 64 }),
    ...extra,
  });
}

/** `durationSeconds` is ignored (0) for the instantaneous shapes, as the model requires. */
export function load(id: string, startSeconds: number, durationSeconds: number, shape: ShapeOf, ...requests: RequestSpec[]): Load {
  return new Load({ id, startSeconds, durationSeconds, shape, requests: new RequestComposition(requests) });
}

export function track(id: string, ...loads: Load[]): Track {
  return new Track({ id, label: id, loads });
}

export function timelineOf(totalDurationSeconds: number, ...tracks: Track[]): LoadTimeline {
  return new LoadTimeline({ totalDurationSeconds, tracks });
}
