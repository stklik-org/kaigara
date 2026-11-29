/**
 * Dev-only seed for the shipped "remote-aas" connection's target and credentials.
 *
 * `lib/mock/connections.ts` ships `remote-aas` with a placeholder base URL. For local development,
 * `.env.local` (gitignored — never `.env` or `.env.example`) can point it at a real server, so it
 * survives a `localStorage` clear without retyping it into the Connect screen:
 *
 *   VITE_DEV_TARGET_BASE_URL=https://my-aas-server.example.org/api/v3
 *
 *   # Either an OAuth2 client-credentials exchange (performed by the backend, never the browser) …
 *   VITE_DEV_TARGET_TOKEN_URL=https://login.example.org/<tenant>/oauth2/v2.0/token
 *   VITE_DEV_TARGET_CLIENT_ID=<client id>
 *   VITE_DEV_TARGET_CLIENT_SECRET=<client secret>
 *   VITE_DEV_TARGET_SCOPE=api://<server>/.default
 *
 *   # … or a static header, sent verbatim on every request (ignored when OAuth2 is configured).
 *   VITE_DEV_TARGET_AUTH_HEADER=Authorization
 *   VITE_DEV_TARGET_AUTH_VALUE=Bearer <token>
 *
 * `vite build` inlines `VITE_*` values into the bundle, so a `dist/` built on a machine that has
 * these set carries them. The Docker build excludes `.env.*`; any other build does not.
 *
 * This only **fills gaps**, never overwrites: the base URL is replaced only while it is still
 * blank or the shipped placeholder, OAuth2 fields only while blank, and a header only under a name
 * the connection does not already carry. Once the Connect screen's form has written a real value,
 * that value wins. Applied once, at connectionsClient init; a no-op when no `VITE_DEV_TARGET_*`
 * variable is set.
 */

import type { OAuth2ClientCredentials, ServerConnection } from "@kaigara/shared-types";

const DEV_TARGET_ID = "remote-aas";
const PLACEHOLDER_BASE_URL = "https://aas.example.org/api/v3";
const DEFAULT_HEADER_NAME = "Authorization";

function env(name: keyof ImportMetaEnv): string | undefined {
  return import.meta.env[name]?.trim() || undefined;
}

export function applyDevTargetDefaults(connections: ServerConnection[]): ServerConnection[] {
  const baseUrl = env("VITE_DEV_TARGET_BASE_URL");
  const headerName = env("VITE_DEV_TARGET_AUTH_HEADER") ?? DEFAULT_HEADER_NAME;
  const headerValue = env("VITE_DEV_TARGET_AUTH_VALUE");
  const oauth2Env: Partial<OAuth2ClientCredentials> = {
    tokenUrl: env("VITE_DEV_TARGET_TOKEN_URL"),
    clientId: env("VITE_DEV_TARGET_CLIENT_ID"),
    clientSecret: env("VITE_DEV_TARGET_CLIENT_SECRET"),
    scope: env("VITE_DEV_TARGET_SCOPE"),
  };
  const anyOAuth2 = Object.values(oauth2Env).some(Boolean);

  if (!baseUrl && !headerValue && !anyOAuth2) return connections;

  return connections.map((connection) => {
    if (connection.id !== DEV_TARGET_ID) return connection;

    const nextBaseUrl =
      baseUrl && (!connection.baseUrl || connection.baseUrl === PLACEHOLDER_BASE_URL) ? baseUrl : connection.baseUrl;

    let nextOAuth2 = connection.oauth2;
    if (anyOAuth2) {
      const current = connection.oauth2 ?? { tokenUrl: "", clientId: "", clientSecret: "", scope: "" };
      const merged: OAuth2ClientCredentials = {
        tokenUrl: current.tokenUrl || oauth2Env.tokenUrl || "",
        clientId: current.clientId || oauth2Env.clientId || "",
        clientSecret: current.clientSecret || oauth2Env.clientSecret || "",
        scope: current.scope || oauth2Env.scope || "",
      };
      const changed = (Object.keys(merged) as (keyof OAuth2ClientCredentials)[]).some(
        (key) => merged[key] !== (connection.oauth2?.[key] ?? ""),
      );
      if (changed) nextOAuth2 = merged;
    }

    // The static header only makes sense when OAuth2 isn't the plan — otherwise an env-var header
    // would silently outrank the token exchange with no indication why.
    const nextHeaders =
      headerValue && !nextOAuth2 && !connection.headers?.[headerName]
        ? { ...connection.headers, [headerName]: headerValue }
        : connection.headers;

    if (nextBaseUrl === connection.baseUrl && nextHeaders === connection.headers && nextOAuth2 === connection.oauth2) {
      return connection;
    }
    return { ...connection, baseUrl: nextBaseUrl, headers: nextHeaders, oauth2: nextOAuth2 };
  });
}
