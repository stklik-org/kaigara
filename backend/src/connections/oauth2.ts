import type { OAuth2ClientCredentials } from "@kaigara/shared-types";

/**
 * OAuth2 client-credentials token exchange for a target that needs bearer auth (e.g. a service
 * account against an Entra ID or other OAuth2 identity provider).
 *
 * Runs here, never in the browser, for the same reason the connection probe does
 * (`connections/probe.ts`): the client secret must not reach the frontend at all, let alone a k6
 * script. A fresh token is fetched just-in-time before a probe or a run starts and cached in
 * memory, keyed by the credentials that produced it — identity providers generally discourage
 * requesting a new token per API call, and a token is typically good for about an hour, comfortably longer
 * than a probe or most dev-sized runs.
 *
 * There is deliberately no persistence and no cross-process sharing: this cache is only a
 * courtesy against back-to-back "Test" clicks or repeated compiles within one backend process
 * lifetime, not a durable token store.
 */

export class OAuth2TokenError extends Error {}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

/** Refetch this long before the token's own expiry, so a probe or a compile that starts using it
 *  does not race the token dying mid-request. */
const EXPIRY_SAFETY_MARGIN_MS = 60_000;
/** A token endpoint that never returns `expires_in` gets treated as short-lived rather than cached
 *  indefinitely. */
const FALLBACK_TTL_SECONDS = 300;
const TOKEN_REQUEST_TIMEOUT_MS = 15_000;

const cache = new Map<string, CachedToken>();

function cacheKey(credentials: OAuth2ClientCredentials): string {
  return `${credentials.tokenUrl}\u0000${credentials.clientId}\u0000${credentials.scope}`;
}

/** Exchanges `credentials` for a bearer access token, reusing a cached one while it is still
 *  comfortably valid. Throws `OAuth2TokenError` for anything that keeps a usable token from coming
 *  back — a bad secret, an unreachable tenant, a malformed response — so callers can tell "we
 *  couldn't even get a token" apart from the target server's own later 401/403. */
export async function resolveAccessToken(credentials: OAuth2ClientCredentials): Promise<string> {
  const missing = (["tokenUrl", "clientId", "clientSecret", "scope"] as const).filter((field) => !credentials[field]?.trim());
  if (missing.length > 0) {
    throw new OAuth2TokenError(`OAuth2 is configured for this connection but ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} empty.`);
  }

  const key = cacheKey(credentials);
  const cached = cache.get(key);
  if (cached && cached.expiresAtMs - EXPIRY_SAFETY_MARGIN_MS > Date.now()) return cached.accessToken;

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
    scope: credentials.scope,
  });

  let response: Response;
  try {
    response = await fetch(credentials.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new OAuth2TokenError(`Could not reach the token endpoint ${credentials.tokenUrl}: ${message}`);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new OAuth2TokenError(
      `Token endpoint ${credentials.tokenUrl} rejected the client credentials: HTTP ${response.status}${text ? ` — ${text}` : ""}`,
    );
  }

  let payload: { access_token?: string; expires_in?: number };
  try {
    payload = (await response.json()) as { access_token?: string; expires_in?: number };
  } catch {
    throw new OAuth2TokenError(`Token endpoint ${credentials.tokenUrl} did not return JSON.`);
  }
  if (!payload.access_token) {
    throw new OAuth2TokenError(`Token endpoint ${credentials.tokenUrl} did not return an access_token.`);
  }

  cache.set(key, {
    accessToken: payload.access_token,
    expiresAtMs: Date.now() + (payload.expires_in ?? FALLBACK_TTL_SECONDS) * 1000,
  });
  return payload.access_token;
}

/** Merges a resolved bearer token into a header set as `Authorization`, overriding any
 *  hand-authored `Authorization` header of the same connection — `oauth2` is the more specific
 *  configuration when both are present. A no-op when `credentials` is absent. */
export async function withResolvedAuth(
  headers: Record<string, string> | undefined,
  credentials: OAuth2ClientCredentials | undefined,
): Promise<Record<string, string>> {
  if (!credentials) return headers ?? {};
  const accessToken = await resolveAccessToken(credentials);
  return { ...headers, Authorization: `Bearer ${accessToken}` };
}
