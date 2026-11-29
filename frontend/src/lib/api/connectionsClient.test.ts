import { afterEach, describe, expect, it, vi } from "vitest";
import { createConnectionsClient } from "./connectionsClient";
import { mockConnections } from "../mock/connections";

const connection = { ...mockConnections[2] };

function probeWith(fetchImpl: typeof fetch) {
  vi.stubGlobal("fetch", fetchImpl);
  const client = createConnectionsClient({ persistLocally: false });
  return client.test(connection.id);
}

afterEach(() => vi.unstubAllGlobals());

describe("connections client (HTTP probe)", () => {
  it("posts the connection's target to the backend and records the answer", async () => {
    const answer = {
      reachable: true,
      probedUrl: `${connection.baseUrl}/description`,
      probedEndpoint: "description",
      detail: "ok",
      checkedAt: new Date().toISOString(),
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 }));

    const result = await probeWith(fetchMock as unknown as typeof fetch);

    expect(result.reachable).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/connections/test");
    expect(JSON.parse(init.body as string)).toMatchObject({ baseUrl: connection.baseUrl, timeoutSeconds: 30 });
  });

  it("reports an unreachable backend as probe-unavailable, not as a dead server", async () => {
    const result = await probeWith((async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch);

    expect(result.reachable).toBe(false);
    expect(result.error?.kind).toBe("probe-unavailable");
  });

  it("reports a non-JSON answer as probe-unavailable", async () => {
    const result = await probeWith((async () => new Response("<html>bad gateway</html>", { status: 502 })) as typeof fetch);

    expect(result.error?.kind).toBe("probe-unavailable");
    expect(result.detail).toContain("502");
  });

  it("reports a rejected request with the backend's own message", async () => {
    const result = await probeWith(
      (async () => new Response(JSON.stringify({ error: "Body must be { baseUrl }" }), { status: 400 })) as typeof fetch,
    );

    expect(result.error?.kind).toBe("probe-unavailable");
    expect(result.detail).toContain("Body must be { baseUrl }");
  });

  it("keeps a connection's reachability when the probe could not run", async () => {
    vi.stubGlobal("fetch", (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch);
    const client = createConnectionsClient({ persistLocally: false });

    await client.test(connection.id);

    const after = (await client.list()).find((c) => c.id === connection.id);
    expect(after?.reachable).toBe("unknown");
    expect(after?.lastTest?.error?.kind).toBe("probe-unavailable");
  });
});
