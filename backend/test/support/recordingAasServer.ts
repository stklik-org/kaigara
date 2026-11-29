/**
 * A demo AAS server that **remembers every request it receives** — the oracle of the engine suite.
 *
 * It speaks just enough of the IDTA-01002 repository surface for Kaigara's generated k6 scripts
 * (the same subset as `src/devtools/stubAasServer.ts`), but where the dev stub is something to
 * point a benchmark at, this one is something to *ask afterwards*: what arrived, in which order,
 * at what time, addressing which identifier, carrying how many bytes, and what did it answer.
 * Tests compare that log against what the authored timeline said should happen.
 *
 * Each instance listens on its own ephemeral port and keeps its own log, so tests can run in
 * parallel without seeing each other's traffic.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { RequestOperation } from "@kaigara/shared-types";

export type Collection = "shells" | "submodels";

/** One request as the server saw it. `atMs` is taken when the request *arrives*, before its body is
 *  read, on the same clock for every request — so differences between entries are real elapsed time. */
export interface RecordedRequest {
  seq: number;
  /** Epoch milliseconds, sub-millisecond resolution. */
  atMs: number;
  method: string;
  path: string;
  query: Record<string, string>;
  collection?: Collection;
  /** The AAS operation this HTTP call is: GET collection = query, GET one = read, POST = create,
   *  PUT = update, DELETE = delete. `describe` is the service-description probe. */
  operation: RequestOperation | "describe" | "unknown";
  /** The decoded identifier from the path (read/update/delete) or from the body (create). */
  entityId?: string;
  bodyBytes: number;
  /** Request headers, names lower-cased. */
  headers: Record<string, string>;
  status: number;
}

export interface RecordingServerOptions {
  /** Shells and submodels each get this many seeded entities, so a corpus harvest finds something. */
  seed?: number;
  /** Artificial per-request latency. */
  latencyMs?: number;
  /** When set, every request must carry `Authorization: Bearer <token>`; others get 401 (still logged). */
  bearerToken?: string;
}

type Entity = { id: string; [key: string]: unknown };

/** Sub-millisecond and comparable across requests — `Date.now()` alone would quantise a 100 req/s
 *  stream into visible steps. */
function nowMs(): number {
  return performance.timeOrigin + performance.now();
}

function decodeId(segment: string): string | undefined {
  try {
    return Buffer.from(segment, "base64url").toString("utf8");
  } catch {
    return undefined;
  }
}

/** The operation and collection a request is, from its method and path alone — for answers that never look at the entity. */
function classify(method: string, segments: string[]): Pick<RecordedRequest, "operation" | "collection"> {
  const collection = segments[0] === "shells" || segments[0] === "submodels" ? (segments[0] as Collection) : undefined;
  if (!collection) return { operation: segments[0] === "description" ? "describe" : "unknown" };
  const operation =
    segments.length === 1
      ? method === "GET" ? "query" : method === "POST" ? "create" : "unknown"
      : method === "GET" ? "read" : method === "PUT" ? "update" : method === "DELETE" ? "delete" : "unknown";
  return { operation, collection };
}

export class RecordingAasServer {
  readonly requests: RecordedRequest[] = [];
  readonly entities: Record<Collection, Map<string, Entity>> = { shells: new Map(), submodels: new Map() };

  private readonly server: Server;
  private readonly latencyMs: number;
  private readonly seed: number;
  private readonly bearerToken?: string;
  private port = 0;

  constructor(options: RecordingServerOptions = {}) {
    this.latencyMs = options.latencyMs ?? 0;
    this.seed = options.seed ?? 10;
    this.bearerToken = options.bearerToken;
    for (const collection of ["shells", "submodels"] as const) {
      for (let i = 0; i < this.seed; i++) {
        const id = this.seedId(collection, i);
        this.entities[collection].set(id, { id, idShort: `seed_${i}` });
      }
    }
    this.server = createServer((request, response) => {
      const arrivedAt = nowMs();
      const run = (): void => void this.handle(request, response, arrivedAt);
      if (this.latencyMs > 0) setTimeout(run, this.latencyMs);
      else run();
    });
    this.server.keepAliveTimeout = 60_000;
  }

  /** The API root to hand to a run as `target.baseUrl`. */
  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}/api/v3`;
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Identifiers the seed put on the server, for tests that address pre-existing entities. */
  seededIds(collection: Collection): string[] {
    return Array.from({ length: this.seed }, (_, i) => this.seedId(collection, i));
  }

  private seedId(collection: Collection, index: number): string {
    return `https://kaigara.test/seed/${collection === "shells" ? "shell" : "submodel"}/${index}`;
  }

  private record(entry: Omit<RecordedRequest, "seq">): void {
    this.requests.push({ seq: this.requests.length, ...entry });
  }

  private async handle(request: IncomingMessage, response: ServerResponse, atMs: number): Promise<void> {
    const url = new URL(request.url ?? "/", "http://localhost");
    const method = request.method ?? "GET";
    const path = url.pathname.replace(/^\/api\/v3/, "");
    const segments = path.split("/").filter(Boolean);
    const query = Object.fromEntries(url.searchParams.entries());
    const headers = Object.fromEntries(
      Object.entries(request.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : (value ?? "")]),
    );
    const base = { atMs, method, path: url.pathname, query, headers };

    const reply = (status: number, body?: unknown): void => {
      if (body === undefined) {
        response.writeHead(status).end();
        return;
      }
      const payload = JSON.stringify(body);
      response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }).end(payload);
    };

    if (this.bearerToken !== undefined && headers.authorization !== `Bearer ${this.bearerToken}`) {
      request.resume();
      const denied = classify(method, segments);
      this.record({ ...base, ...denied, bodyBytes: 0, status: 401 });
      reply(401, { error: "unauthorized" });
      return;
    }

    if (segments.length === 1 && segments[0] === "description") {
      this.record({ ...base, operation: "describe", bodyBytes: 0, status: 200 });
      reply(200, { profiles: [] });
      return;
    }

    const collection = segments[0] as Collection;
    if (collection !== "shells" && collection !== "submodels") {
      this.record({ ...base, operation: "unknown", bodyBytes: 0, status: 404 });
      reply(404, { error: "unknown path" });
      return;
    }
    const store = this.entities[collection];

    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    const withBase = { ...base, collection, bodyBytes: raw.length };

    if (segments.length === 1) {
      if (method === "GET") {
        const limit = Math.max(1, Math.min(1000, Number(query.limit ?? 20)));
        this.record({ ...withBase, operation: "query", status: 200 });
        reply(200, { result: [...store.values()].slice(0, limit), paging_metadata: {} });
        return;
      }
      if (method === "POST") {
        let parsed: Entity | undefined;
        try {
          parsed = JSON.parse(raw.toString("utf8")) as Entity;
        } catch {
          parsed = undefined;
        }
        if (typeof parsed?.id !== "string") {
          this.record({ ...withBase, operation: "create", status: 400 });
          reply(400, { error: 'Body must be JSON carrying a string "id".' });
          return;
        }
        store.set(parsed.id, parsed);
        this.record({ ...withBase, operation: "create", entityId: parsed.id, status: 201 });
        reply(201, parsed);
        return;
      }
      this.record({ ...withBase, operation: "unknown", status: 405 });
      reply(405, { error: "method not allowed" });
      return;
    }

    const entityId = decodeId(segments[1]);
    if (segments.length === 2 && entityId !== undefined) {
      const known = store.has(entityId);
      if (method === "GET") {
        this.record({ ...withBase, operation: "read", entityId, status: known ? 200 : 404 });
        if (known) reply(200, store.get(entityId));
        else reply(404, { error: "not found" });
        return;
      }
      if (method === "PUT") {
        if (known) store.set(entityId, { ...(JSON.parse(raw.toString("utf8") || "{}") as Entity), id: entityId });
        this.record({ ...withBase, operation: "update", entityId, status: known ? 204 : 404 });
        reply(known ? 204 : 404);
        return;
      }
      if (method === "DELETE") {
        store.delete(entityId);
        this.record({ ...withBase, operation: "delete", entityId, status: known ? 204 : 404 });
        reply(known ? 204 : 404);
        return;
      }
    }

    this.record({ ...withBase, operation: "unknown", status: 404 });
    reply(404, { error: "unknown path" });
  }
}
