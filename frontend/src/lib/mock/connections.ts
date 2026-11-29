import type { ServerConnection } from "@kaigara/shared-types";

/** Seed targets, not fixtures: the Connect screen writes the user's own edits over these (see
 *  `lib/api/connectionsClient.ts`). Reachability starts out unknown on purpose — only an actual
 *  probe may claim a server is up. Every remote entry uses an `.example` domain: fill in a real
 *  server on the Connect screen, or through `.env.local` (see `lib/api/devTargetDefaults.ts`). */
export const mockConnections: ServerConnection[] = [
  {
    id: "remote-aas",
    name: "Remote AAS server",
    environment: "placeholder · fill in a real server before use",
    baseUrl: "https://aas.example.org/api/v3",
    apiVersion: "IDTA-01002-3.1",
    conformanceProfile: "not declared",
    conformanceStatus: "unknown",
    reachable: "unknown",
    active: false,
    defaultTimeoutSeconds: 30,
    scrapeResourceMetrics: false,
  },
  {
    id: "remote-aas-oauth2",
    name: "Remote AAS server (OAuth2)",
    // Shows the shape of a server behind an OAuth2 client-credentials exchange. Every value is a
    // placeholder; `clientSecret` is blank on purpose — a real secret never belongs in a committed
    // file. Fill all four in on the Connect screen's OAuth2 section.
    environment: "placeholder · OAuth2 client credentials",
    baseUrl: "https://aas-secured.example.org/api/v3",
    apiVersion: "IDTA-01002-3.1",
    conformanceProfile: "not declared",
    conformanceStatus: "unknown",
    reachable: "unknown",
    active: false,
    defaultTimeoutSeconds: 30,
    scrapeResourceMetrics: false,
    oauth2: {
      tokenUrl: "https://login.example.org/oauth2/v2.0/token",
      clientId: "00000000-0000-0000-0000-000000000000",
      clientSecret: "",
      scope: "api://aas-server/.default",
    },
  },
  {
    id: "fake-aas-local",
    name: "Fake AAS (local)",
    // Kaigara's own in-memory stub, not a real AAS server implementation — see
    // `npm run stub-aas -w backend`. `npm run dev` starts it, which is why it is the active default.
    environment: "Kaigara's own stub · npm run stub-aas -w backend",
    baseUrl: "http://127.0.0.1:8081/api/v3",
    apiVersion: "IDTA-01002-3.1",
    conformanceProfile: "not declared",
    conformanceStatus: "unknown",
    reachable: "unknown",
    active: true,
    defaultTimeoutSeconds: 30,
    scrapeResourceMetrics: false,
  },
  {
    id: "basyx-local",
    name: "Eclipse BaSyx",
    // Same default port the stub above uses — run one or the other locally, not both at once
    // (`npm run dev -- --no-stub`). BaSyx 2.0 serves the API at the root, with no `/api/v3`
    // prefix. 127.0.0.1 rather than `localhost`: with two servers on :8081 (IPv4 and IPv6),
    // Node and k6 resolve `localhost` differently and would talk to different ones.
    environment: "local docker · v3 API",
    baseUrl: "http://127.0.0.1:8081",
    apiVersion: "IDTA-01002-3.1",
    conformanceProfile: "SSP-001 full",
    conformanceStatus: "full",
    reachable: "unknown",
    active: false,
    defaultTimeoutSeconds: 30,
    scrapeResourceMetrics: false,
  },
];
