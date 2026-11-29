/// <reference types="vite/client" />

/** Dev-only defaults for the shipped "remote-aas" connection — see `lib/api/devTargetDefaults.ts`.
 *  Put real values in `.env.local` (gitignored), never in a committed `.env` file. */
interface ImportMetaEnv {
  /** Replaces the placeholder base URL. */
  readonly VITE_DEV_TARGET_BASE_URL?: string;
  /** OAuth2 client-credentials exchange, performed by the backend. */
  readonly VITE_DEV_TARGET_TOKEN_URL?: string;
  readonly VITE_DEV_TARGET_CLIENT_ID?: string;
  readonly VITE_DEV_TARGET_CLIENT_SECRET?: string;
  readonly VITE_DEV_TARGET_SCOPE?: string;
  /** A static header sent verbatim on every request; defaults to `Authorization`. Only applied
   *  when OAuth2 isn't configured. */
  readonly VITE_DEV_TARGET_AUTH_HEADER?: string;
  /** The full header value, verbatim — e.g. `Bearer <token>` or a raw API key. */
  readonly VITE_DEV_TARGET_AUTH_VALUE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
