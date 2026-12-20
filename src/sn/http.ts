import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { Agent, fetch, type Dispatcher } from "undici";
import { logger } from "../security/logger.js";
import { redactString } from "../security/redact.js";
import type { KeyParams004 } from "./protocol004.js";

const requireJson = createRequire(import.meta.url);
const { version: PKG_VERSION } = requireJson("../../package.json") as { version: string };

/**
 * Request identity. A browser-looking User-Agent now backfires: Cloudflare
 * treats "claims Chrome but has a server TLS fingerprint" as impersonation and
 * challenges harder, while an honest UA naming this project passes the same
 * edge (issue #6). Keep it truthful.
 */
const CLIENT_NAME = `standardnotes-mcp/${PKG_VERSION}`;

// The api-gateway rejects requests missing these version headers with HTTP 400
// "your client version is no longer supported". It gates on the headers, not
// the body `api` field. Raise them together when the gateway raises its floor.
const SNJS_VERSION = "2.211.7";
const APP_VERSION = "Desktop-3.201.27";

export interface HttpConfig {
  serverUrl: string;
  authToken?: string;
}

export interface LoginParamsResponse {
  identifier: string;
  pw_nonce: string;
  version: "004";
  origination?: string;
  created?: string;
}

export interface SessionTokens {
  access_token: string;
  refresh_token: string;
  access_expiration: number;
  refresh_expiration: number;
}

export interface LoginResponse {
  session: SessionTokens;
  key_params: KeyParams004;
  user: { uuid: string; email: string };
}

export interface RawItem {
  uuid: string;
  content_type: string;
  content: string;
  enc_item_key: string;
  items_key_id?: string | null;
  created_at: string;
  updated_at: string;
  created_at_timestamp: number;
  updated_at_timestamp: number;
  deleted: boolean;
}

export interface SyncResponse {
  retrieved_items: RawItem[];
  saved_items: RawItem[];
  conflicts: unknown[];
  sync_token: string;
  cursor_token?: string;
  integrity_hash?: string;
  /** The api-gateway's envelope metadata (account roles, files server). */
  meta?: ResponseMeta;
}

/**
 * The `meta` block the api-gateway attaches to authenticated responses. Its
 * `auth.roles` tells the account plan: CORE_USER free, PLUS_USER/PRO_USER paid.
 * Read-only; we never echo it back.
 */
export interface ResponseMeta {
  auth?: { userUuid?: string; roles?: Array<{ uuid?: string; name: string }> };
  server?: { filesServerUrl?: string };
}

/** Reduce the gateway's `meta` to the fields we actually read. */
export function parseResponseMeta(raw: unknown): ResponseMeta | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const root = raw as Record<string, unknown>;
  const out: ResponseMeta = {};

  const auth = root.auth as Record<string, unknown> | undefined;
  if (auth !== undefined && typeof auth === "object" && Array.isArray(auth.roles)) {
    const roles: Array<{ name: string }> = [];
    for (const role of auth.roles) {
      if (
        typeof role === "object" &&
        role !== null &&
        typeof (role as { name?: unknown }).name === "string"
      ) {
        roles.push({ name: (role as { name: string }).name });
      }
    }
    out.auth = { roles };
  }

  const server = root.server as Record<string, unknown> | undefined;
  if (server !== undefined && typeof server === "object" && typeof server.filesServerUrl === "string") {
    out.server = { filesServerUrl: server.filesServerUrl };
  }
  return out;
}

export interface MfaRequiredError extends Error {
  tag: "mfa-required";
  mfaKey: string;
}

/** Upper bound on a single request, so an outage cannot hang a tool call forever. */
export const REQUEST_TIMEOUT_MS = 30_000;

/**
 * True when the failure is on Standard Notes' side (5xx, timeout, network
 * error) rather than the request being refused â€” worth retrying later.
 */
export function isUnavailable(err: unknown): boolean {
  if (err instanceof SnApiError) return err.status >= 500;
  if (!(err instanceof Error)) return false;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  // undici reports DNS/refused/reset failures as TypeError "fetch failed".
  return err instanceof TypeError && /fetch failed/i.test(err.message);
}

export class SnApiError extends Error {
  readonly tag: string | undefined;
  readonly status: number;
  readonly payload: unknown;
  constructor(message: string, tag: string | undefined, status: number, payload: unknown) {
    super(message);
    this.tag = tag;
    this.status = status;
    this.payload = payload;
  }
}

interface SnError {
  tag?: string;
  message?: string;
  payload?: unknown;
}

interface SnEnvelope<T> {
  meta?: unknown;
  // Auth endpoints put the error at the top level; sync endpoints nest it
  // under `data`. Accept both.
  error?: SnError;
  data?: (T & { error?: SnError }) | undefined;
}

// Cloudflare fronting api.standardnotes.com scores plain HTTP/1.1 as a bot;
// negotiating ALPN h2 (falling back to h1.1 for self-hosted servers) passes it.
let sharedDispatcher: Dispatcher | undefined;
let dispatcherBuilt = false;

function requestDispatcher(): Dispatcher {
  if (dispatcherBuilt && sharedDispatcher !== undefined) return sharedDispatcher;
  dispatcherBuilt = true;

  const agentOptions: ConstructorParameters<typeof Agent>[0] = { allowH2: true };
  const fingerprint = process.env.SN_CERT_FINGERPRINT;
  if (fingerprint !== undefined) {
    const want = fingerprint.replace(/:/g, "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(want)) {
      throw new Error(
        "SN_CERT_FINGERPRINT must be a SHA-256 fingerprint (64 hex chars, colons optional)",
      );
    }
    agentOptions.connect = {
      checkServerIdentity: (_host, certificate) => {
        const have = (certificate.fingerprint256 ?? "").replace(/:/g, "").toLowerCase();
        if (have !== want) {
          return new Error(
            `TLS cert pinning mismatch: server presented fingerprint ` +
              `${have || "<missing>"} but SN_CERT_FINGERPRINT expects ${want}`,
          );
        }
        return undefined;
      },
    };
    logger.info("TLS cert pinning enabled via SN_CERT_FINGERPRINT");
  }

  sharedDispatcher = new Agent(agentOptions);
  return sharedDispatcher;
}

// ----- PKCE helpers (Standard Notes' own flavour, not RFC 7636) -----
// verifier  = 64 lowercase hex chars (32 random bytes)
// challenge = base64url without padding of the hex SHA-256 of the verifier

export function generateCodeVerifier(): string {
  return randomBytes(32).toString("hex");
}

export function computeCodeChallenge(verifier: string): string {
  const digest = createHash("sha256").update(verifier, "utf8").digest("hex");
  return Buffer.from(digest, "utf8").toString("base64url");
}

/** Apply the default identity + version headers without stomping caller overrides. */
function withDefaultHeaders(base: Headers): Headers {
  const headers = new Headers(base);
  if (!headers.has("User-Agent")) headers.set("User-Agent", CLIENT_NAME);
  if (!headers.has("X-Client")) headers.set("X-Client", CLIENT_NAME);
  if (!headers.has("X-SNJS-Version")) headers.set("X-SNJS-Version", SNJS_VERSION);
  if (!headers.has("X-Application-Version")) headers.set("X-Application-Version", APP_VERSION);
  if (!headers.has("Accept")) headers.set("Accept", "application/json, text/plain, */*");
  if (!headers.has("Accept-Language")) headers.set("Accept-Language", "en-US,en;q=0.9");
  return headers;
}

async function snFetch<T>(url: string, init: RequestInit): Promise<T> {
  return (await snFetchWithMeta<T>(url, init)).data;
}

function collapseWhitespace(text: string): string {
  return redactString(text.slice(0, 200)).replace(/\s+/g, " ").trim();
}

async function snFetchWithMeta<T>(
  url: string,
  init: RequestInit,
): Promise<{ data: T; meta: ResponseMeta | undefined }> {
  const request = {
    ...init,
    headers: withDefaultHeaders(new Headers(init.headers)),
    dispatcher: requestDispatcher(),
    signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  };

  // The runtime shapes of DOM Headers and undici's Headers are compatible, but
  // @types/node >= 26 and undici's own types disagree; the unknown hop is the
  // sanctioned escape hatch.
  const response = await fetch(url, request as unknown as Parameters<typeof fetch>[1]);

  if (response.status === 429) {
    const retryAfter = response.headers.get("retry-after");
    const hint = retryAfter !== null ? ` Retry after ${retryAfter}s.` : "";
    throw new SnApiError(
      `Rate limited by Standard Notes server (HTTP 429).${hint} Wait before retrying â€” do not loop.`,
      "rate-limited",
      429,
      retryAfter !== null ? { retryAfter } : undefined,
    );
  }

  const text = await response.text();
  let envelope: SnEnvelope<T>;
  try {
    envelope = text ? (JSON.parse(text) as SnEnvelope<T>) : {};
  } catch {
    const snippet = collapseWhitespace(text);
    throw new SnApiError(
      `Non-JSON response from ${url} (status ${response.status})` +
        (snippet ? `: ${snippet}` : ""),
      undefined,
      response.status,
      undefined,
    );
  }

  const data = envelope.data;
  const error = envelope.error ?? data?.error;
  if (!response.ok || error !== undefined) {
    let message = error?.message ?? `HTTP ${response.status}`;
    if (error?.message === undefined) {
      const snippet = collapseWhitespace(text);
      if (snippet && snippet !== "{}") message += `: ${snippet}`;
    }
    throw new SnApiError(message, error?.tag, response.status, error?.payload);
  }

  return { data: (data ?? ({} as T)) as T, meta: parseResponseMeta(envelope.meta) };
}

// ----- Authentication endpoints -----

/**
 * Fetch the account's key params (and, when extraBody carries an MFA code,
 * the MFA-verified params). On an account with two-factor auth the server
 * verifies the code inside this handler, so a retry re-posts here with
 * `{ [mfa_key]: code }`, not to /v2/login.
 */
export async function getLoginParams(
  cfg: HttpConfig,
  email: string,
  codeChallenge: string,
  extraBody?: Record<string, string>,
): Promise<LoginParamsResponse> {
  const params = await snFetch<LoginParamsResponse>(`${cfg.serverUrl}/v2/login-params`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      api: "20200115",
      code_challenge: codeChallenge,
      ...extraBody,
    }),
  });
  if (params.version !== "004" || !params.pw_nonce || !params.identifier) {
    throw new Error(
      "Account is not on protocol 004 or server returned unexpected shape. " +
        "Upgrade via the Standard Notes app and retry.",
    );
  }
  return params;
}

/**
 * Exchange the derived server password + PKCE verifier for a session.
 * MFA is not re-checked here (the gateway already verified it during
 * /v2/login-params), so the request carries no MFA field.
 */
export async function login(
  cfg: HttpConfig,
  email: string,
  serverPassword: string,
  codeVerifier: string,
): Promise<LoginResponse> {
  return snFetch<LoginResponse>(`${cfg.serverUrl}/v2/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password: serverPassword,
      code_verifier: codeVerifier,
      api: "20200115",
      ephemeral: false,
    }),
  });
}

export async function sync(
  cfg: HttpConfig & { authToken: string },
  params: {
    syncToken?: string;
    cursorToken?: string;
    limit?: number;
    items?: unknown[];
  },
): Promise<SyncResponse> {
  const payload: Record<string, unknown> = {
    api: "20200115",
    limit: params.limit ?? 150,
    items: params.items ?? [],
  };
  if (params.syncToken !== undefined) payload.sync_token = params.syncToken;
  if (params.cursorToken !== undefined) payload.cursor_token = params.cursorToken;

  const { data: page, meta } = await snFetchWithMeta<SyncResponse>(`${cfg.serverUrl}/v1/items`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cfg.authToken}`,
    },
    body: JSON.stringify(payload),
  });

  logger.debug("sync page", {
    retrieved: page.retrieved_items?.length ?? 0,
    saved: page.saved_items?.length ?? 0,
    hasCursor: Boolean(page.cursor_token),
  });

  return {
    retrieved_items: page.retrieved_items ?? [],
    saved_items: page.saved_items ?? [],
    conflicts: page.conflicts ?? [],
    sync_token: page.sync_token,
    cursor_token: page.cursor_token,
    integrity_hash: page.integrity_hash,
    meta,
  };
}

export async function refreshSession(
  cfg: HttpConfig,
  accessToken: string,
  refreshToken: string,
): Promise<SessionTokens> {
  return snFetch<SessionTokens>(`${cfg.serverUrl}/v1/sessions/refresh`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      access_token: accessToken,
      refresh_token: refreshToken,
      api: "20200115",
    }),
  });
}

// ----- Revisions -----

export interface RevisionMeta {
  uuid: string;
  content_type: string;
  created_at: string;
  updated_at: string;
  required_role: string;
}

export interface RevisionPayload {
  uuid: string;
  item_uuid: string;
  content: string | null;
  content_type: string;
  items_key_id: string | null;
  enc_item_key: string | null;
  created_at: string;
  updated_at: string;
}

export async function listRevisions(
  cfg: HttpConfig & { authToken: string },
  itemUuid: string,
): Promise<RevisionMeta[]> {
  const res = await snFetch<{ revisions?: RevisionMeta[] }>(
    `${cfg.serverUrl}/v2/items/${itemUuid}/revisions`,
    { method: "GET", headers: { Authorization: `Bearer ${cfg.authToken}` } },
  );
  return res.revisions ?? [];
}

export async function getRevision(
  cfg: HttpConfig & { authToken: string },
  itemUuid: string,
  revisionUuid: string,
): Promise<RevisionPayload> {
  const res = await snFetch<{ revision: RevisionPayload }>(
    `${cfg.serverUrl}/v2/items/${itemUuid}/revisions/${revisionUuid}`,
    { method: "GET", headers: { Authorization: `Bearer ${cfg.authToken}` } },
  );
  return res.revision;
}
