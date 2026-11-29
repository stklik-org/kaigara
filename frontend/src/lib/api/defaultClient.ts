import type { ApiClient } from "./client";
import { createAnalysisClient } from "./analysisClient";
import { createMockApiClient } from "./mockClient";
import { createConnectionsClient } from "./connectionsClient";
import { createRunsClient } from "./runsClient";
import { createScenariosClient } from "./scenariosClient";

/**
 * The client the app runs on. Every slice is real: `connections.test()` reaches an actual AAS
 * server through the backend probe, `scenarios` reads the orchestrator's scenario-library folder,
 * `runs.start()` posts the composed timeline to the orchestrator, which compiles it into an engine
 * script and executes it against the target, and `analysis` aggregates a run's requests
 * server-side. `createMockApiClient()` remains the base only for tests and backend-less use.
 */
export function createDefaultApiClient(): ApiClient {
  return {
    ...createMockApiClient(),
    connections: createConnectionsClient(),
    scenarios: createScenariosClient(),
    runs: createRunsClient(),
    analysis: createAnalysisClient(),
  };
}
