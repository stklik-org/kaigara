import type { RequestSample } from "../engines/adapter.ts";

/**
 * The one selection rule for `GET /api/runs/:id/requests`, shared by a live run
 * (`RunService.fullRequestLog`) and an archived one (the route, over `K6RunArchive.analysisSource`): with a `loadId`, every request of that Load (all of its
 * compiled `loadKey`s, one per request type); without one, the `tail` most recent requests across the whole
 * run, or nothing at all when no `tail` is asked for. `total` is the count before `tail` cut it.
 */
export function selectRequestLog(
  samples: RequestSample[],
  loads: { key: string; loadId: string }[],
  loadId: string | undefined,
  tail: number | undefined,
): { samples: RequestSample[]; total: number } {
  if (loadId !== undefined) {
    const allowedKeys = new Set(loads.filter((load) => load.loadId === loadId).map((load) => load.key));
    const matching = samples.filter((sample) => allowedKeys.has(sample.loadKey));
    return { samples: matching, total: matching.length };
  }
  if (tail === undefined || tail <= 0) return { samples: [], total: samples.length };
  return { samples: samples.slice(-tail), total: samples.length };
}
