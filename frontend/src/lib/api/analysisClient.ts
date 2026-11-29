import type { RunAnalysis } from "@kaigara/shared-types";
import { ApiRequestError, readJsonOrThrow } from "./httpError";
import type { AnalysisClient } from "./client";

export class AnalysisRequestError extends ApiRequestError {}

/**
 * The real `analysis` slice: `GET /api/runs/:id/analysis`, which the backend computes from the
 * run's complete per-request record (`backend/src/runs/runAnalysis.ts`) — for a run it still holds
 * in memory or one reopened from the engine's archive, by its bare `runId` either way. Filtering is
 * the repeated `loadId` parameter; the Analyze screen resolves its Track/shape facets to loadIds
 * itself, from the unfiltered response's `loads`.
 */
export function createAnalysisClient(baseUrl = ""): AnalysisClient {
  return {
    async get(runId, loadIds) {
      const params = new URLSearchParams();
      for (const loadId of loadIds ?? []) params.append("loadId", loadId);
      const query = params.size > 0 ? `?${params}` : "";
      const response = await fetch(`${baseUrl}/api/runs/${encodeURIComponent(runId)}/analysis${query}`);
      return readJsonOrThrow<RunAnalysis, AnalysisRequestError>(
        response,
        (message, status, issues) => new AnalysisRequestError(message, status, issues),
      );
    },
  };
}
