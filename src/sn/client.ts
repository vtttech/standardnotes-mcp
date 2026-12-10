import { logger } from "../security/logger.js";
import * as http from "./http.js";
import {
  decryptItemsKey,
  decryptNote,
  decryptSmartView,
  decryptTag,
  deriveRootKey,
  encryptNote,
  encryptTag,
  normalizeSuperText,
  type DecryptedItemsKey,
  type DecryptedNote,
  type DecryptedSmartView,
  type DecryptedTag,
  type KeyParams004,
  type RootKey,
  type TagReference,
} from "./protocol004.js";
import { loadSession, saveSession } from "./session.js";
import { cacheTtlMs, ensureFresh } from "./cache.js";
import {
  makeParentRef,
  parentUuidOf,
  stripParentRefs,
  subtreeTagUuids,
  wouldCreateCycle,
} from "./tagHierarchy.js";
import type {
  LinkedNote,
  Note,
  NoteLinks,
  NoteSummary,
  NoteType,
  ReplaceInResult,
  ReplacementSpec,
  SearchOptions,
  SearchResult,
  SizeDelta,
  SmartViewResult,
  SmartViewSummary,
  Tag,
  TagSummary,
  VaultStats,
} from "./types.js";
import { isToolError, ToolError } from "../security/errors.js";
import { assertSafeRegex } from "../security/regex.js";
import { continuesBlock, getSectionBody, insertIntoSection, outline } from "./markdownSections.js";
import { searchDecryptedNotes } from "./search.js";
import {
  evaluatePredicate,
  isPredicateJson,
  notePredicateTarget,
  summarizePredicate,
} from "./predicates.js";
import {
  resolveScope,
  scopeAllows,
  scopeReport,
  type ResolvedScope,
  type ScopeReport,
  type TagScopeConfig,
} from "./scope.js";
import { aiPolicyOf, type AiPolicy } from "./governance.js";
import { extractTasks, setTaskState } from "./tasks.js";
import {
  deleteFrontmatterKey,
  parseFrontmatter,
  setFrontmatterKey,
} from "./frontmatter.js";
import { fromHex, toHex } from "./crypto.js";
import { snTimestampToMs } from "./dates.js";
import { hasWikilinkTo, nativeLinkUuids, parseWikilinks, titleKey } from "./links.js";
import {
  decideNoteType,
  entitlementFromRoles,
  canViewRevision,
  isPaid,
  paidFeatureError,
  type Entitlement,
} from "./entitlement.js";

/** A template as notes_create_from_template sees it (see getTemplate). */
export interface TemplateNote {
  uuid: string;
  title: string;
  text: string;
  noteType: NoteType;
  /** The template's folders this client can see; empty when none. */
  visibleTagUuids: string[];
}

export interface SnClient {
  listNotes(opts: {
    limit: number;
    offset: number;
    includeTrashed: boolean;
    tag?: string;
    // When filtering by tag, also match notes tagged with any descendant
    // (SN sidebar "folder" behavior). Off by default so existing callers
    // keep the strict direct-tag semantics.
    includeDescendants?: boolean;
  }): Promise<NoteSummary[]>;
  stats(): Promise<VaultStats>;
  searchNotes(opts: SearchOptions): Promise<SearchResult>;
  getNote(uuid: string): Promise<Note | null>;
  createNote(input: {
    title: string;
    text: string;
    noteType?: NoteType;
    /** Open the new note in this plugin editor (paid plans only). */
    editor?: string;
    tags?: string[];
  }): Promise<string>;
  createNotesBatch(
    inputs: Array<{
      title: string;
      text: string;
      noteType?: NoteType;
      /** Open the new note in this plugin editor (paid plans only). */
      editor?: string;
      tags?: string[];
    }>,
  ): Promise<Array<{ uuid: string; title: string }>>;
  updateNotesBatch(
    inputs: Array<{
      uuid: string;
      title?: string;
      text?: string;
      noteType?: NoteType;
      editor?: string;
      tags?: string[];
      trashed?: boolean;
      archived?: boolean;
      pinned?: boolean;
    }>,
  ): Promise<{
    updated: string[];
    failed: Array<{ uuid: string; error: string }>;
  }>;
  deleteNotesBatch(
    uuids: string[],
    permanent: boolean,
  ): Promise<{
    deleted: string[];
    failed: Array<{ uuid: string; error: string }>;
  }>;
  updateNote(input: {
    uuid: string;
    title?: string;
    text?: string;
    noteType?: NoteType;
    editor?: string;
    tags?: string[];
    trashed?: boolean;
    archived?: boolean;
    pinned?: boolean;
  }): Promise<SizeDelta>;
  appendNote(input: {
    uuid: string;
    content: string;
    position: "append" | "prepend";
    section?: string;
  }): Promise<SizeDelta>;
  replaceInNote(input: {
    uuid: string;
    replacements: ReplacementSpec[];
  }): Promise<ReplaceInResult>;
  getSection(noteUuid: string, sectionPath: string): Promise<string>;
  getOutline(
    noteUuid: string,
  ): Promise<Array<{ level: number; title: string; path: string[] }>>;
  updateFrontmatter(input: {
    uuid: string;
    operation: "set" | "delete";
    key: string;
    value?: unknown;
  }): Promise<SizeDelta & { frontmatter: Record<string, unknown> }>;
  deleteNote(uuid: string, permanent: boolean): Promise<void>;
  listTags(): Promise<TagSummary[]>;
  getTag(uuid: string): Promise<Tag | null>;
  createTag(input: { title: string; parent?: string }): Promise<string>;
  // `parent`: undefined = leave the parent link alone;
  //          string   = re-parent under that tag UUID;
  //          null     = move the tag back to the top level.
  updateTag(input: {
    uuid: string;
    title?: string;
    parent?: string | null;
  }): Promise<void>;
  deleteTag(uuid: string): Promise<void>;
  attachTag(noteUuid: string, tagUuid: string): Promise<void>;
  detachTag(noteUuid: string, tagUuid: string): Promise<void>;
  listSmartViews(): Promise<SmartViewSummary[]>;
  listNoteRevisions(noteUuid: string): Promise<
    Array<{
      uuid: string;
      createdAt: string;
      updatedAt: string;
      requiredRole: string;
    }>
  >;
  getNoteRevision(
    noteUuid: string,
    revisionUuid: string,
  ): Promise<{
    revisionUuid: string;
    noteUuid: string;
    title: string;
    text: string;
    noteType: NoteType;
    revisionCreatedAt: string;
  }>;
  restoreNoteRevision(
    noteUuid: string,
    revisionUuid: string,
  ): Promise<SizeDelta>;
  listNotesCreatedBetween(
    startMs: number,
    endMs: number,
  ): Promise<NoteSummary[]>;
  listTasks(opts: {
    includeDone: boolean;
    tag?: string;
    noteUuid?: string;
    limit: number;
  }): Promise<
    Array<{
      noteUuid: string;
      noteTitle: string;
      line: number;
      text: string;
      done: boolean;
    }>
  >;
  toggleTask(
    noteUuid: string,
    line: number,
    done: boolean,
  ): Promise<SizeDelta>;
  runSmartView(
    idOrTitle: string,
    opts: { limit: number; offset: number },
  ): Promise<SmartViewResult>;
  runPredicateQuery(
    predicate: unknown,
    opts: { limit: number; offset: number },
  ): Promise<SmartViewResult>;
  sync(): Promise<{ notes: number; tags: number; syncedAt: string }>;
  /** The account's SN plan, from the roles SN reports. Never overridable. */
  entitlement(): Entitlement;
  /** uuids of the visible tags a visible note is filed under. */
  getNoteTagUuids(uuid: string): Promise<string[]>;
  /**
   * Notes filed under the templates folder: every tag whose uuid or title
   * matches `tag`, at any depth, plus its subfolders. Unlike a normal tag
   * filter, the folder itself may sit outside SN_READ_TAGS (on a free plan
   * "Templates" cannot be nested under the scope root). By default only
   * notes this client can already see are returned. With `shared`
   * (SN_SHARED_TEMPLATES) templates outside SN_READ_TAGS are included too.
   * Either way, denied folders and `ai: no-access` notes never appear, and
   * trashed notes are skipped. null when no folder matches.
   */
  listTemplateNotes(tag: string, opts?: { shared?: boolean }): Promise<NoteSummary[] | null>;
  /**
   * One template from that same set, for notes_create_from_template: just
   * what rendering needs, plus the template's folders this client can see
   * (empty for a shared template outside its scope). Never exposes the
   * template to any other tool, and nothing here can write to it. null when
   * the note is not in the set.
   */
  getTemplate(
    tag: string,
    uuid: string,
    opts?: { shared?: boolean },
  ): Promise<TemplateNote | null>;
  /**
   * uuids of the SN_READ_TAGS roots that resolved, or null when no
   * allowlist is configured. Lets a tool file a new note inside the scope
   * when it has no other in-scope folder to use.
   */
  scopeRootUuids(): string[] | null;
  /** How each SN_READ_TAGS / SN_DENY_TAGS entry resolved against the vault. */
  scopeReport(): ScopeReport | null;
  /** Whether the vault has been loaded (false while Standard Notes was unreachable at startup). */
  ready(): boolean;
  /** Outgoing links, backlinks and unresolved [[wikilinks]] of one note. */
  getLinks(uuid: string): Promise<NoteLinks>;
  /**
   * Link `uuid` → `target`: a [[wikilink]] in the text (plain-text and
   * markdown notes, every plan) plus a native SN link on paid plans.
   */
  linkNotes(input: {
    uuid: string;
    target: string;
    section?: string;
  }): Promise<SizeDelta & { wikilinkAdded: boolean; nativeLinkAdded: boolean }>;
}

export interface SnClientConfig {
  serverUrl: string;
  email: string;
  /** Tag-based read scope (SN_READ_TAGS / SN_DENY_TAGS). Absent = unrestricted. */
  scope?: TagScopeConfig;
  /** Frontmatter AI governance enforcement (SN_GOVERNANCE). Default true. */
  governance?: boolean;
  /**
   * Identity of the connected AI client, used for per-client governance
   * keys (ai-<name>). Called lazily per check: SN_CLIENT_NAME when set,
   * otherwise the name the client reports in the MCP handshake.
   */
  clientName?: () => string | null;
  /**
   * SN_NEW_NOTE_EDITOR: editor identifier (e.g. a custom plugin) for new
   * notes created without an explicit noteType. Paid accounts only:
   * Standard Notes doesn't let free accounts install custom plugins, so
   * free accounts keep the plain-text default.
   */
  newNoteEditor?: string | null;
}

interface ClientState {
  serverUrl: string;
  email: string;
  authToken: string;
  refreshToken: string;
  rootKey: RootKey;
  itemsKeys: Map<string, DecryptedItemsKey>;
  defaultItemsKeyUuid: string | null;
  notesCache: Map<string, DecryptedNote>;
  tagsCache: Map<string, DecryptedTag>;
  smartViewsCache: Map<string, DecryptedSmartView>;
  encryptedItemsRaw: Map<string, http.RawItem>;
  syncToken: string | null;
  // Timestamp (ms) of the last successful fullSync — drives ensureFresh's
  // TTL check. Set to 0 before the first sync so ensureFresh always fires.
  lastSyncAt: number;
  // UUIDs whose payload failed to decrypt on the most recent fullSync
  // pass. Reset at the start of every fullSync so a fix upstream (e.g. an
  // items_key that arrives on a later sync page) can clear the count.
  decryptFailedNotes: Set<string>;
  decryptFailedTags: Set<string>;
  scope: TagScopeConfig;
  governance: boolean;
  clientName: () => string | null;
  newNoteEditor: string | null;
  // Account role names from the latest authenticated response's
  // meta.auth.roles (CORE_USER = free; PLUS_USER / PRO_USER = paid).
  // null until the first response that carries them.
  roles: string[] | null;
}

// Cache TTL policy lives in ./cache.ts so the ensureFresh helper can be
// unit-tested without spinning up the full crypto+http stack.

export async function createClientFromLogin(
  config: SnClientConfig,
  password: string,
  mfaPrompt?: () => Promise<string>,
): Promise<SnClient> {
  if (!password) throw new Error("password required");
  const codeVerifier = http.generateCodeVerifier();
  const codeChallenge = http.computeCodeChallenge(codeVerifier);
  // Standard Notes verifies MFA inside the /v2/login-params handler — when 2FA
  // is enabled, this first call fails with `mfa-required` and we must re-call
  // login-params with `{ [mfa_key]: code }`. The /v2/login endpoint itself does
  // NOT recheck MFA, so the prompt belongs around this call, not around login().
  let params: http.LoginParamsResponse;
  try {
    params = await http.getLoginParams(
      { serverUrl: config.serverUrl },
      config.email,
      codeChallenge,
    );
  } catch (err) {
    if (!(err instanceof http.SnApiError) || err.tag !== "mfa-required") {
      throw err;
    }
    if (!mfaPrompt) {
      throw new Error(
        "Two-factor authentication is enabled on this account. " +
          "Run `standardnotes-mcp-login` interactively (it wires the MFA prompt).",
      );
    }
    const mfaKey =
      (err.payload as { mfa_key?: string } | undefined)?.mfa_key ?? "";
    if (!mfaKey) {
      throw new Error(
        "Server requested 2FA but did not return an mfa_key field. " +
          "This is likely a server bug or a non-standard MFA flow.",
      );
    }
    const code = (await mfaPrompt()).trim();
    if (!code) {
      throw new Error("Empty 2FA code; aborting login.");
    }
    params = await http.getLoginParams(
      { serverUrl: config.serverUrl },
      config.email,
      codeChallenge,
      { [mfaKey]: code },
    );
  }
  const keyParams: KeyParams004 = {
    version: "004",
    identifier: params.identifier,
    pw_nonce: params.pw_nonce,
    origination: params.origination,
    created: params.created,
  };
  const rootKey = await deriveRootKey(password, keyParams);
  const loginRes = await http.login(
    { serverUrl: config.serverUrl },
    config.email,
    rootKey.serverPassword,
    codeVerifier,
  );

  const state: ClientState = {
    serverUrl: config.serverUrl,
    email: config.email,
    authToken: loginRes.session.access_token,
    refreshToken: loginRes.session.refresh_token,
    rootKey,
    itemsKeys: new Map(),
    defaultItemsKeyUuid: null,
    notesCache: new Map(),
    tagsCache: new Map(),
    smartViewsCache: new Map(),
    encryptedItemsRaw: new Map(),
    syncToken: null,
    lastSyncAt: 0,
    decryptFailedNotes: new Set(),
    decryptFailedTags: new Set(),
    scope: config.scope ?? { readTags: null, denyTags: [] },
    governance: config.governance ?? true,
    clientName: config.clientName ?? (() => null),
    newNoteEditor: config.newNoteEditor ?? null,
    roles: null,
  };

  await saveSession(config.email, {
    serverUrl: config.serverUrl,
    email: config.email,
    sessionPayload: {
      access_token: loginRes.session.access_token,
      refresh_token: loginRes.session.refresh_token,
    },
    masterKeyHex: await toHex(rootKey.masterKey),
    keyParams: loginRes.key_params ?? keyParams,
    savedAt: new Date().toISOString(),
  });

  await fullSync(state);
  return buildClient(state);
}

export async function createClientFromSession(
  config: SnClientConfig,
): Promise<SnClient> {
  const stored = await loadSession(config.email);
  if (!stored) {
    throw new Error(
      "No session found. Run `standardnotes-mcp-login` to authenticate first.",
    );
  }
  if (!stored.masterKeyHex || !/^[0-9a-f]{64}$/i.test(stored.masterKeyHex)) {
    throw new Error(
      "Stored session is missing a valid masterKey; run `standardnotes-mcp-login` again.",
    );
  }
  const keyParams = stored.keyParams as KeyParams004;
  const rootKey: RootKey = {
    masterKey: await fromHex(stored.masterKeyHex),
    serverPassword: "",
    keyParams,
  };
  const state: ClientState = {
    serverUrl: stored.serverUrl,
    email: stored.email,
    authToken: stored.sessionPayload.access_token,
    refreshToken: stored.sessionPayload.refresh_token,
    rootKey,
    itemsKeys: new Map(),
    defaultItemsKeyUuid: null,
    notesCache: new Map(),
    tagsCache: new Map(),
    smartViewsCache: new Map(),
    encryptedItemsRaw: new Map(),
    // Always start with a null syncToken on cold boot — incremental sync
    // skips items_keys (they rarely change), and we have nothing in
    // encryptedItemsRaw to fall back on after a fresh process. The
    // stored syncToken remains in the persisted session for future
    // reuse if we ever start caching the encrypted vault snapshot too.
    syncToken: null,
    lastSyncAt: 0,
    decryptFailedNotes: new Set(),
    decryptFailedTags: new Set(),
    scope: config.scope ?? { readTags: null, denyTags: [] },
    governance: config.governance ?? true,
    clientName: config.clientName ?? (() => null),
    newNoteEditor: config.newNoteEditor ?? null,
    roles: null,
  };
  // A failed first sync doesn't stop the server: an AI app that can't start
  // it just drops it, and the user has to restart the app. Instead the
  // server starts, every tool call syncs first (and reports sn_unavailable
  // or the real error), and an outage is retried in the background.
  try {
    await fullSync(state);
  } catch (err) {
    const unavailable = isToolError(err) && err.reason === "sn_unavailable";
    logger.warn(
      unavailable
        ? "Standard Notes isn't responding; starting anyway and retrying in the background"
        : "First sync failed; starting anyway (tool calls will report the error)",
      { message: err instanceof Error ? err.message : String(err) },
    );
    if (unavailable) retryFirstSync(state);
  }
  return buildClient(state);
}

async function persistSession(state: ClientState): Promise<void> {
  await saveSession(state.email, {
    serverUrl: state.serverUrl,
    email: state.email,
    sessionPayload: {
      access_token: state.authToken,
      refresh_token: state.refreshToken,
    },
    masterKeyHex: await toHex(state.rootKey.masterKey),
    keyParams: state.rootKey.keyParams,
    syncToken: state.syncToken,
    savedAt: new Date().toISOString(),
  });
}

async function refreshTokens(state: ClientState): Promise<void> {
  logger.info("Access token rejected (401); refreshing");
  let fresh: http.SessionTokens;
  try {
    fresh = await http.refreshSession(
      { serverUrl: state.serverUrl },
      state.authToken,
      state.refreshToken,
    );
  } catch (refreshErr) {
    // An outage during the refresh says nothing about the session: don't
    // send the user off to log in again for it.
    if (http.isUnavailable(refreshErr)) throw refreshErr;
    throw new Error(
      "Session refresh failed; run `standardnotes-mcp-login` to re-authenticate. " +
        (refreshErr instanceof Error ? refreshErr.message : String(refreshErr)),
    );
  }
  state.authToken = fresh.access_token;
  state.refreshToken = fresh.refresh_token;
  await persistSession(state);
}

/**
 * Standard Notes is down or not answering: a clear, retryable error for the
 * AI instead of a raw 503 page or a timeout stack.
 */
function unavailableError(err: unknown): ToolError {
  const detail =
    err instanceof http.SnApiError
      ? `HTTP ${err.status}`
      : err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")
        ? "no answer within 30 seconds"
        : "network error";
  return new ToolError(
    "sn_unavailable",
    `Standard Notes isn't responding right now (${detail}).`,
    "Tell the user, and try again in a minute or two. The problem is on Standard Notes' side or the network; nothing needs to be set up again.",
  );
}

async function withAvailability<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (http.isUnavailable(err)) throw unavailableError(err);
    throw err;
  }
}

function callSync(
  state: ClientState,
  params: Parameters<typeof http.sync>[1],
): Promise<http.SyncResponse> {
  return withAvailability(() => callSyncOnce(state, params));
}

async function callSyncOnce(
  state: ClientState,
  params: Parameters<typeof http.sync>[1],
): Promise<http.SyncResponse> {
  const record = (res: http.SyncResponse): http.SyncResponse => {
    const roles = res.meta?.auth?.roles;
    if (roles) state.roles = roles.map((r) => r.name);
    return res;
  };
  try {
    return record(
      await http.sync(
        { serverUrl: state.serverUrl, authToken: state.authToken },
        params,
      ),
    );
  } catch (err) {
    if (
      !(err instanceof http.SnApiError) ||
      err.status !== 401 ||
      !state.refreshToken
    ) {
      throw err;
    }
    await refreshTokens(state);
    return record(
      await http.sync(
        { serverUrl: state.serverUrl, authToken: state.authToken },
        params,
      ),
    );
  }
}

/** Authenticated GET with the same 401-refresh-retry behavior as callSync. */
function authedCall<T>(
  state: ClientState,
  fn: (cfg: { serverUrl: string; authToken: string }) => Promise<T>,
): Promise<T> {
  return withAvailability(() => authedCallOnce(state, fn));
}

async function authedCallOnce<T>(
  state: ClientState,
  fn: (cfg: { serverUrl: string; authToken: string }) => Promise<T>,
): Promise<T> {
  const cfg = (): { serverUrl: string; authToken: string } => ({
    serverUrl: state.serverUrl,
    authToken: state.authToken,
  });
  try {
    return await fn(cfg());
  } catch (err) {
    if (
      !(err instanceof http.SnApiError) ||
      err.status !== 401 ||
      !state.refreshToken
    ) {
      throw err;
    }
    await refreshTokens(state);
    return await fn(cfg());
  }
}

/**
 * What the next sync still has to decrypt. A sync only decrypts the items
 * the server sent since the last one (plus earlier failures), not the whole
 * vault, so large vaults stay fast. `full` forces every item to be
 * decrypted: on the first sync of a state, and when an items key changes
 * (items encrypted with it may now decrypt differently).
 */
interface PendingDecrypt {
  full: boolean;
  uuids: Set<string>;
}
const pendingDecrypts = new WeakMap<ClientState, PendingDecrypt>();

function pendingFor(state: ClientState): PendingDecrypt {
  let p = pendingDecrypts.get(state);
  if (!p) {
    p = { full: true, uuids: new Set() };
    pendingDecrypts.set(state, p);
  }
  return p;
}

/** Stores a raw item from the server and queues it for decryption. */
function storeRaw(state: ClientState, item: http.RawItem): void {
  state.encryptedItemsRaw.set(item.uuid, item);
  const p = pendingFor(state);
  p.uuids.add(item.uuid);
  if (item.content_type === "SN|ItemsKey") p.full = true;
}

/** Folds items the server sent back into the raw cache; deletions drop out of every cache. */
function applyRetrieved(state: ClientState, items: http.RawItem[]): void {
  for (const item of items) {
    if (item.deleted) {
      if (state.itemsKeys.has(item.uuid)) pendingFor(state).full = true;
      state.encryptedItemsRaw.delete(item.uuid);
      state.notesCache.delete(item.uuid);
      state.tagsCache.delete(item.uuid);
      state.smartViewsCache.delete(item.uuid);
      state.itemsKeys.delete(item.uuid);
      continue;
    }
    storeRaw(state, item);
  }
}

/** States that have completed at least one sync (their vault is loaded). */
const firstSyncDone = new WeakSet<ClientState>();
/** The sync running for a state, so concurrent callers share it. */
const syncInFlight = new WeakMap<ClientState, Promise<void>>();

/**
 * Syncs with the server. One sync per state at a time: a caller that
 * arrives while one is running waits for it instead of starting a second
 * one over the same caches (tool calls can overlap, and so can the
 * background retry after a failed first sync).
 */
function fullSync(state: ClientState): Promise<void> {
  const running = syncInFlight.get(state);
  if (running) return running;
  const run = fullSyncOnce(state).finally(() => syncInFlight.delete(state));
  syncInFlight.set(state, run);
  return run;
}

/** Retry delays after a failed first sync; the last one repeats. */
const FIRST_SYNC_RETRY_MS = [5_000, 15_000, 30_000, 60_000, 120_000];

/**
 * Keeps trying the first sync in the background while Standard Notes is
 * unavailable, so the vault is loaded by the time the user asks something.
 * Stops once any sync succeeds (a tool call's own sync counts), or on an
 * error that waiting won't fix (that one reaches the AI on the next call).
 */
function retryFirstSync(state: ClientState, delays = FIRST_SYNC_RETRY_MS): void {
  let attempt = 0;
  const schedule = (): void => {
    const delay = delays[Math.min(attempt, delays.length - 1)] ?? 120_000;
    attempt++;
    setTimeout(run, delay).unref();
  };
  const run = (): void => {
    if (firstSyncDone.has(state)) return;
    fullSync(state).then(
      () => logger.info("Connected to Standard Notes after a failed start"),
      (err: unknown) => {
        if (isToolError(err) && err.reason === "sn_unavailable") {
          schedule();
          return;
        }
        logger.warn("Background sync stopped", { message: err instanceof Error ? err.message : String(err) });
      },
    );
  };
  schedule();
}

async function fullSyncOnce(state: ClientState): Promise<void> {
  let cursorToken: string | undefined;
  let syncToken: string | undefined = state.syncToken ?? undefined;
  while (true) {
    const res = await callSync(state, { syncToken, cursorToken, limit: 150 });
    applyRetrieved(state, res.retrieved_items);
    syncToken = res.sync_token;
    cursorToken = res.cursor_token;
    if (!cursorToken) break;
  }
  state.syncToken = syncToken ?? null;

  const pending = pendingFor(state);
  const full = pending.full || state.itemsKeys.size === 0;

  if (full) {
    // Everything is decrypted again, so start the failure lists over.
    state.decryptFailedNotes.clear();
    state.decryptFailedTags.clear();

    // First pass: decrypt items_keys
    let mostRecentTs = -Infinity;
    for (const item of state.encryptedItemsRaw.values()) {
      if (item.content_type !== "SN|ItemsKey") continue;
      try {
        const k = await decryptItemsKey(item, state.rootKey);
        state.itemsKeys.set(k.uuid, k);
        const ts = item.updated_at_timestamp ?? 0;
        if (ts >= mostRecentTs) {
          mostRecentTs = ts;
          state.defaultItemsKeyUuid = k.uuid;
        }
      } catch (err) {
        logger.warn(`Failed to decrypt items_key ${item.uuid}`, {
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (state.itemsKeys.size === 0) {
      throw new Error(
        "No items_key decrypted — likely wrong password or account not on protocol 004.",
      );
    }
  }

  const itemsKeyBytesByUuid = new Map<string, Uint8Array>();
  for (const [u, k] of state.itemsKeys.entries()) {
    itemsKeyBytesByUuid.set(u, k.itemsKey);
  }

  // Which items to decrypt: all of them on a full pass; otherwise only those
  // the server sent since the last sync, plus earlier failures (an items key
  // that arrived since may fix them).
  let toDecrypt: http.RawItem[];
  if (full) {
    toDecrypt = [...state.encryptedItemsRaw.values()];
  } else {
    const uuids = new Set([
      ...pending.uuids,
      ...state.decryptFailedNotes,
      ...state.decryptFailedTags,
    ]);
    state.decryptFailedNotes.clear();
    state.decryptFailedTags.clear();
    toDecrypt = [];
    for (const u of uuids) {
      const item = state.encryptedItemsRaw.get(u);
      if (item) toDecrypt.push(item);
    }
  }

  // Second pass: decrypt notes
  for (const item of toDecrypt) {
    if (item.content_type !== "Note") continue;
    try {
      const note = await decryptNote(item, itemsKeyBytesByUuid);
      state.notesCache.set(note.uuid, note);
    } catch (err) {
      state.decryptFailedNotes.add(item.uuid);
      logger.warn(`Failed to decrypt note ${item.uuid}`, {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Third pass: decrypt tags
  for (const item of toDecrypt) {
    if (item.content_type !== "Tag") continue;
    try {
      const tag = await decryptTag(item, itemsKeyBytesByUuid);
      state.tagsCache.set(tag.uuid, tag);
    } catch (err) {
      state.decryptFailedTags.add(item.uuid);
      logger.warn(`Failed to decrypt tag ${item.uuid}`, {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Fourth pass: decrypt smart views (saved searches). Non-fatal on failure —
  // a broken view shouldn't block vault access.
  for (const item of toDecrypt) {
    if (item.content_type !== "SN|SmartView") continue;
    try {
      const view = await decryptSmartView(item, itemsKeyBytesByUuid);
      state.smartViewsCache.set(view.uuid, view);
    } catch (err) {
      logger.warn(`Failed to decrypt smart view ${item.uuid}`, {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  pending.full = false;
  pending.uuids.clear();

  state.lastSyncAt = Date.now();
  firstSyncDone.add(state);

  logger.info("Sync complete", {
    decrypted: full ? "all" : toDecrypt.length,
    notes: state.notesCache.size,
    tags: state.tagsCache.size,
    itemsKeys: state.itemsKeys.size,
    decryptFailedNotes: state.decryptFailedNotes.size,
    decryptFailedTags: state.decryptFailedTags.size,
  });

  try {
    await persistSession(state);
  } catch (err) {
    logger.warn("Failed to persist sync_token to keychain", {
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Characters of body text in list and search summaries (kept short: every
 * listed note costs the AI context window). */
const PREVIEW_CHARS = 120;

function toSummary(n: DecryptedNote): NoteSummary {
  return {
    uuid: n.uuid,
    title: n.title,
    updatedAt: n.updatedAt,
    preview: n.text.slice(0, PREVIEW_CHARS),
    trashed: n.trashed,
    protected: n.protected,
    locked: n.locked,
    archived: n.archived,
    pinned: n.pinned,
    noteType: n.noteType,
  };
}

function tagsForNote(
  noteUuid: string,
  tagsCache: Map<string, DecryptedTag>,
): string[] {
  const titles: string[] = [];
  for (const tag of tagsCache.values()) {
    if (tag.references.some((r) => r.uuid === noteUuid)) {
      titles.push(tag.title);
    }
  }
  return titles.sort((a, b) => a.localeCompare(b));
}

function toFullNote(
  n: DecryptedNote,
  tagsCache: Map<string, DecryptedTag>,
): Note {
  return {
    uuid: n.uuid,
    title: n.title,
    text: n.text,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    trashed: n.trashed,
    protected: n.protected,
    locked: n.locked,
    archived: n.archived,
    pinned: n.pinned,
    tags: tagsForNote(n.uuid, tagsCache),
    noteType: n.noteType,
    ...(typeof n.extra.editorIdentifier === "string" && n.extra.editorIdentifier !== ""
      ? { editor: n.extra.editorIdentifier }
      : {}),
  };
}

function toTagSummary(t: DecryptedTag): TagSummary {
  return {
    uuid: t.uuid,
    title: t.title,
    updatedAt: t.updatedAt,
    noteCount: t.references.filter((r) => r.content_type === "Note").length,
    parentUuid: parentUuidOf(t),
  };
}

function toFullTag(t: DecryptedTag): Tag {
  return {
    uuid: t.uuid,
    title: t.title,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    noteUuids: t.references
      .filter((r) => r.content_type === "Note")
      .map((r) => r.uuid),
    parentUuid: parentUuidOf(t),
  };
}

function buildClient(state: ClientState): SnClient {
  const defaultItemsKey = (): DecryptedItemsKey => {
    const uuid = state.defaultItemsKeyUuid;
    if (!uuid) throw new Error("No default items_key available");
    const k = state.itemsKeys.get(uuid);
    if (!k) throw new Error(`Default items_key ${uuid} missing from state`);
    return k;
  };

  const pushItems = async (items: unknown[]): Promise<http.SyncResponse> => {
    const res = await callSync(state, {
      syncToken: state.syncToken ?? undefined,
      items,
      limit: 150,
    });
    // A push response also carries changes made elsewhere since our last
    // sync token (edits and deletions in the SN app). Dropping them while
    // advancing the token loses them for good, so fold them in and mark
    // the decrypted caches stale; the next read re-decrypts.
    const retrieved = res.retrieved_items ?? [];
    applyRetrieved(state, retrieved);
    for (const saved of res.saved_items) {
      storeRaw(state, saved);
    }
    if (retrieved.length > 0) state.lastSyncAt = 0;
    // More pages pending: keep the old token so the next fullSync
    // re-fetches them instead of skipping past.
    if (res.cursor_token) {
      state.lastSyncAt = 0;
    } else {
      state.syncToken = res.sync_token ?? state.syncToken;
    }
    return res;
  };

  const submitNoteUpdate = async (
    uuid: string,
    merged: {
      uuid: string;
      title: string;
      text: string;
      trashed: boolean;
      archived: boolean;
      pinned: boolean;
      noteType: NoteType;
      references?: TagReference[];
      extra?: Record<string, unknown>;
    },
    attempt: number,
  ): Promise<http.RawItem> => {
    const raw = state.encryptedItemsRaw.get(uuid);
    if (!raw) throw new Error(`Note ${uuid} has no encrypted record`);
    const encrypted = await encryptNote(merged, {
      uuid: defaultItemsKey().uuid,
      itemsKey: defaultItemsKey().itemsKey,
    });
    const res = await pushItems([
      {
        ...raw,
        content: encrypted.content,
        enc_item_key: encrypted.enc_item_key,
        items_key_id: encrypted.items_key_id,
        updated_at: new Date().toISOString(),
        updated_at_timestamp: raw.updated_at_timestamp,
      },
    ]);
    const saved = res.saved_items.find((i) => i.uuid === uuid);
    if (saved) return saved;

    const conflict = res.conflicts.find((c) => {
      const cc = c as {
        server_item?: { uuid?: string };
        unsaved_item?: { uuid?: string };
      };
      return (
        cc.server_item?.uuid === uuid || cc.unsaved_item?.uuid === uuid
      );
    });
    if (!conflict) {
      throw new Error(
        `Server did not save note ${uuid} and reported no conflict`,
      );
    }
    const cc = conflict as {
      type?: string;
      server_item?: http.RawItem;
    };
    if (cc.type === "sync_conflict" && cc.server_item && attempt < 1) {
      logger.info(`sync_conflict on note ${uuid} — refreshing and retrying`);
      storeRaw(state, cc.server_item);
      return submitNoteUpdate(uuid, merged, attempt + 1);
    }
    throw new Error(
      `Conflict on note ${uuid} (type=${cc.type ?? "unknown"}, attempts=${
        attempt + 1
      }). Run the sync tool and retry.`,
    );
  };

  const pushTag = async (
    existing: DecryptedTag | null,
    next: { uuid: string; title: string; references: TagReference[] },
  ): Promise<DecryptedTag> => {
    const raw = state.encryptedItemsRaw.get(next.uuid);
    const encrypted = await encryptTag(next, {
      uuid: defaultItemsKey().uuid,
      itemsKey: defaultItemsKey().itemsKey,
    });
    const nowIso = new Date().toISOString();
    const item = raw
      ? {
          ...raw,
          content: encrypted.content,
          enc_item_key: encrypted.enc_item_key,
          items_key_id: encrypted.items_key_id,
          updated_at: nowIso,
          updated_at_timestamp: raw.updated_at_timestamp,
        }
      : {
          uuid: next.uuid,
          content_type: "Tag",
          content: encrypted.content,
          enc_item_key: encrypted.enc_item_key,
          items_key_id: encrypted.items_key_id,
          created_at: nowIso,
          updated_at: nowIso,
          created_at_timestamp: 0,
          updated_at_timestamp: 0,
          deleted: false,
        };
    const res = await pushItems([item]);
    const saved = res.saved_items.find((i) => i.uuid === next.uuid);
    if (!saved) {
      const conflict = res.conflicts.find(
        (c) =>
          (c as { unsaved_item?: { uuid?: string } }).unsaved_item?.uuid ===
          next.uuid,
      );
      throw new Error(
        `Server did not save tag ${next.uuid}` +
          (conflict ? ` (conflict: ${JSON.stringify(conflict)})` : ""),
      );
    }
    const stored: DecryptedTag = {
      uuid: next.uuid,
      title: next.title,
      references: next.references,
      createdAt: saved.created_at ?? existing?.createdAt ?? nowIso,
      updatedAt: saved.updated_at ?? nowIso,
      created_at_timestamp:
        saved.created_at_timestamp ?? existing?.created_at_timestamp ?? 0,
      updated_at_timestamp:
        saved.updated_at_timestamp ?? existing?.updated_at_timestamp ?? 0,
    };
    state.tagsCache.set(next.uuid, stored);
    return stored;
  };

  const attachTagInternal = async (
    noteUuid: string,
    tagUuid: string,
  ): Promise<void> => {
    if (!state.notesCache.has(noteUuid)) {
      throw new Error(`Note ${noteUuid} not found`);
    }
    const tag = state.tagsCache.get(tagUuid);
    if (!tag) throw new Error(`Tag ${tagUuid} not found`);
    if (tag.references.some((r) => r.uuid === noteUuid)) return;
    const nextRefs: TagReference[] = [
      ...tag.references,
      { uuid: noteUuid, content_type: "Note" },
    ];
    await pushTag(tag, { uuid: tag.uuid, title: tag.title, references: nextRefs });
  };

  const detachTagInternal = async (
    noteUuid: string,
    tagUuid: string,
  ): Promise<void> => {
    const tag = state.tagsCache.get(tagUuid);
    if (!tag) throw new Error(`Tag ${tagUuid} not found`);
    if (!tag.references.some((r) => r.uuid === noteUuid)) return;
    const nextRefs = tag.references.filter((r) => r.uuid !== noteUuid);
    await pushTag(tag, { uuid: tag.uuid, title: tag.title, references: nextRefs });
  };

  const syncTagsToNote = async (
    noteUuid: string,
    tagUuids: string[],
  ): Promise<void> => {
    const desired = new Set(tagUuids);
    for (const uuid of desired) {
      if (!state.tagsCache.has(uuid)) {
        throw new Error(`Tag ${uuid} not found`);
      }
    }
    // Replacing tags only touches tags this client can see: a scoped client
    // must not strip tags outside its scope that it doesn't know exist.
    const sc = currentScope();
    for (const tag of state.tagsCache.values()) {
      if (
        sc !== null &&
        (sc.hiddenTags.has(tag.uuid) || (sc.allowTags !== null && !sc.allowTags.has(tag.uuid)))
      ) {
        continue;
      }
      const hasRef = tag.references.some((r) => r.uuid === noteUuid);
      if (desired.has(tag.uuid) && !hasRef) {
        await attachTagInternal(noteUuid, tag.uuid);
      } else if (!desired.has(tag.uuid) && hasRef) {
        await detachTagInternal(noteUuid, tag.uuid);
      }
    }
  };

  const escapeRegExp = (s: string): string =>
    s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const applyOneReplacement = (
    text: string,
    r: ReplacementSpec,
  ): { text: string; count: number } => {
    if (r.useRegex) assertSafeRegex(r.find);
    const source = r.useRegex ? r.find : escapeRegExp(r.find);
    const flags = (r.replaceAll ? "g" : "") + (r.caseSensitive ? "" : "i");
    const re = new RegExp(source, flags);
    let count = 0;
    const out = text.replace(re, () => {
      count++;
      return r.replace;
    });
    return { text: out, count };
  };

  // Shared write path for the surgical text edits (append / replace_in).
  // Mirrors updateNote's invariants: unconditional sync first, super notes
  // refused (their body is rich-text JSON — line surgery would corrupt it),
  // conflict-retried push via submitNoteUpdate.
  const applyTextEdit = async (
    uuid: string,
    transform: (text: string) => string,
  ): Promise<SizeDelta> => {
    await ensureFresh(state, 0, () => fullSync(state));
    if (!scopeAllows(currentScope(), uuid)) throw noteNotFound(uuid);
    const existing = state.notesCache.get(uuid);
    if (!existing) {
      throw new ToolError(
        "note_not_found",
        `Note ${uuid} not found`,
        "Run notes_search or notes_list to find the note's uuid.",
      );
    }
    assertAiWritable(existing);
    if (existing.noteType === "super") {
      throw new ToolError(
        "unsupported_note_type",
        `Note ${uuid} is a super (rich-text) note; section append and search-replace only work on plain-text/markdown bodies.`,
        "Use notes_update to replace the whole body instead.",
      );
    }
    // A spreadsheet note's text is the editor's JSON document; editing it as
    // text would break the sheet.
    if (existing.noteType === "spreadsheet") {
      throw new ToolError(
        "unsupported_note_type",
        `Note ${uuid} is a spreadsheet; its cells can't be edited as text.`,
        "Read it with notes_get, then send all the cells with notes_update `rows`.",
      );
    }
    const raw = state.encryptedItemsRaw.get(uuid);
    if (!raw) throw new Error(`Note ${uuid} has no encrypted record`);
    const nextText = transform(existing.text);
    const merged = {
      uuid,
      title: existing.title,
      text: nextText,
      trashed: existing.trashed,
      archived: existing.archived,
      pinned: existing.pinned,
      noteType: existing.noteType,
      references: existing.references,
      extra: existing.extra,
    };
    const saved = await submitNoteUpdate(uuid, merged, 0);
    state.notesCache.set(uuid, {
      ...existing,
      text: nextText,
      createdAt: saved.created_at ?? existing.createdAt,
      updatedAt: saved.updated_at ?? existing.updatedAt,
      created_at_timestamp:
        saved.created_at_timestamp ?? existing.created_at_timestamp,
      updated_at_timestamp:
        saved.updated_at_timestamp ?? existing.updated_at_timestamp,
    });
    return {
      previousSizeInBytes: Buffer.byteLength(existing.text, "utf8"),
      currentSizeInBytes: Buffer.byteLength(nextText, "utf8"),
    };
  };

  // Resolve a tag filter (UUID or case-insensitive title) to the set of
  // note UUIDs it covers, optionally walking the whole subtree (SN sidebar
  // folder behavior). Shared by listNotes and searchNotes.
  const resolveTagFilter = (
    tag: string,
    includeDescendants: boolean,
  ): Set<string> => {
    const matched =
      state.tagsCache.get(tag) ??
      [...state.tagsCache.values()].find(
        (t) => t.title.toLowerCase() === tag.toLowerCase(),
      );
    const scf = currentScope();
    if (
      !matched ||
      (scf !== null && scf.hiddenTags.has(matched.uuid)) ||
      (scf !== null && scf.allowTags !== null && !scf.allowTags.has(matched.uuid))
    ) {
      throw new ToolError(
        "tag_not_found",
        `Tag not found: ${tag}`,
        "Run tags_list to see the available tags and their uuids.",
      );
    }
    const tagUuids = includeDescendants
      ? subtreeTagUuids(state.tagsCache, matched.uuid)
      : new Set([matched.uuid]);
    const allowed = new Set<string>();
    for (const uuid of tagUuids) {
      const t = state.tagsCache.get(uuid);
      if (!t) continue;
      for (const r of t.references) {
        if (r.content_type === "Note") allowed.add(r.uuid);
      }
    }
    return allowed;
  };

  const decodeCursor = (cursor: string | undefined): number => {
    if (cursor === undefined || cursor === "") return 0;
    try {
      const parsed = JSON.parse(
        Buffer.from(cursor, "base64url").toString("utf8"),
      ) as { o?: unknown };
      if (typeof parsed.o === "number" && parsed.o >= 0) return parsed.o;
    } catch {
      // fall through
    }
    throw new ToolError(
      "cursor_invalid",
      "The search cursor is not valid.",
      "Restart the search without a cursor and page using the returned nextCursor values.",
    );
  };

  const encodeCursor = (offset: number): string =>
    Buffer.from(JSON.stringify({ o: offset }), "utf8").toString("base64url");

  // Read scope (SN_READ_TAGS / SN_DENY_TAGS), re-resolved per call because
  // tag membership changes with every sync. Out-of-scope notes are treated
  // as nonexistent — "not found" rather than "forbidden" so the scope's
  // contents can't be probed.
  // ----- SN plan gating (see ./entitlement.ts) -----
  const ent = (): Entitlement => entitlementFromRoles(state.roles);
  // New notes default to markdown on paid accounts (the historical default)
  // and plain-text on free ones; an explicit type goes through
  // decideNoteType (paid editors → plain-text, super → refused).
  const noteTypeForCreate = (requested: NoteType | undefined): NoteType =>
    requested === undefined
      ? isPaid(ent())
        ? "markdown"
        : "plain-text"
      : decideNoteType(requested, ent()).noteType;
  // Type and editor for a new note. `editor` asks for a plugin editor by
  // identifier, which SN stores as noteType "unknown" plus editorIdentifier;
  // without an explicit type or editor, a configured SN_NEW_NOTE_EDITOR opens
  // it in that editor (paid accounts only: free accounts can't install
  // custom plugins).
  const assertCustomEditorAllowed = (): void => {
    if (!isPaid(ent())) {
      throw paidFeatureError(
        "Custom editors",
        ent(),
        "The note opens in the plan's own editor; its text works the same in any editor.",
      );
    }
  };
  const createShape = (
    requested: NoteType | undefined,
    editor: string | undefined,
  ): { noteType: NoteType; extra: Record<string, unknown> } => {
    if (editor !== undefined) {
      assertCustomEditorAllowed();
      return { noteType: "unknown", extra: { editorIdentifier: editor } };
    }
    return requested === undefined && state.newNoteEditor && isPaid(ent())
      ? { noteType: "unknown", extra: { editorIdentifier: state.newNoteEditor } }
      : { noteType: noteTypeForCreate(requested), extra: {} };
  };
  // A deliberate type change also drops the old editor, so the note opens in
  // the new type's editor; otherwise the note keeps its editor.
  const extraForType = (existing: DecryptedNote, nextType: NoteType): Record<string, unknown> => {
    if (nextType === existing.noteType || !("editorIdentifier" in existing.extra)) return existing.extra;
    const { editorIdentifier: _dropped, ...rest } = existing.extra;
    return rest;
  };
  // Updates keep a note's existing type; only an explicit change is gated.
  const noteTypeForUpdate = (
    requested: NoteType | undefined,
    existing: NoteType,
  ): NoteType =>
    requested === undefined || requested === existing
      ? existing
      : decideNoteType(requested, ent()).noteType;
  // Type and extra fields after an update. `editor` moves the note to a
  // plugin editor: SN stores that as noteType "unknown" plus the editor's
  // identifier, and the text is left alone. Custom plugins need a paid plan,
  // and a Super note's text isn't markdown, so both are refused.
  const updateShape = (
    existing: DecryptedNote,
    noteType: NoteType | undefined,
    editor: string | undefined,
  ): { nextType: NoteType; extra: Record<string, unknown> } => {
    if (editor !== undefined) {
      if (!isPaid(ent())) {
        throw paidFeatureError(
          "Custom editors",
          ent(),
          "The note keeps its current editor; its text works the same in any editor.",
        );
      }
      if (existing.noteType === "super") {
        throw new ToolError(
          "editor_unsupported",
          "Super notes can't be moved to a plugin editor: their text is stored in Super's own format, not markdown.",
          "Leave Super notes in Super, or have the user convert the note in the Standard Notes app first.",
        );
      }
      return { nextType: "unknown", extra: { ...existing.extra, editorIdentifier: editor } };
    }
    const nextType = noteTypeForUpdate(noteType, existing.noteType);
    return { nextType, extra: extraForType(existing, nextType) };
  };
  // Free accounts can view Super notes in the SN app but not edit them;
  // mirror that rather than editing their content on the account's behalf.
  const assertCanEditContent = (n: DecryptedNote, textChanging: boolean): void => {
    if (textChanging && n.noteType === "super" && !isPaid(ent())) {
      throw paidFeatureError(
        "Editing Super notes",
        ent(),
        "Super notes stay readable; create a plain-text note for new content.",
      );
    }
  };
  const assertCanNestTags = (): void => {
    if (!isPaid(ent())) {
      throw paidFeatureError(
        "Nested tags",
        ent(),
        "Create the tag at the top level instead (omit `parent`).",
      );
    }
  };

  const currentScope = (): ResolvedScope | null =>
    resolveScope(state.tagsCache, state.scope);

  /**
   * Notes under the templates folder (see listTemplateNotes), or null when
   * no non-denied folder matches `tag`. `shared` lifts only the
   * SN_READ_TAGS allowlist: SN_DENY_TAGS, governance and trash still apply.
   */
  const templateSet = (tag: string, shared: boolean): DecryptedNote[] | null => {
    const sc = currentScope();
    const byUuid = state.tagsCache.get(tag);
    const roots = (
      byUuid
        ? [byUuid]
        : [...state.tagsCache.values()].filter(
            (t) => t.title.toLowerCase() === tag.toLowerCase(),
          )
    ).filter((t) => sc === null || !sc.hiddenTags.has(t.uuid));
    if (roots.length === 0) return null;
    const noteUuids = new Set<string>();
    for (const root of roots) {
      for (const tu of subtreeTagUuids(state.tagsCache, root.uuid)) {
        if (sc !== null && sc.hiddenTags.has(tu)) continue;
        for (const r of state.tagsCache.get(tu)?.references ?? []) {
          if (r.content_type === "Note") noteUuids.add(r.uuid);
        }
      }
    }
    const visible = (uuid: string): boolean =>
      shared ? sc === null || !sc.deny.has(uuid) : scopeAllows(sc, uuid);
    return [...state.notesCache.values()].filter(
      (n) => noteUuids.has(n.uuid) && !n.trashed && visible(n.uuid) && aiReadable(n),
    );
  };

  const noteNotFound = (uuid: string): ToolError =>
    new ToolError(
      "note_not_found",
      `Note ${uuid} not found`,
      "Run notes_search or notes_list to find the note's uuid.",
    );

  // Frontmatter AI governance (see src/sn/governance.ts). `ai: no-access`
  // notes are invisible; `ai: read-only` notes reject every write path.
  const aiPolicy = (n: DecryptedNote): AiPolicy =>
    state.governance ? aiPolicyOf(n.text, state.clientName()) : "ok";

  // A note the user protected in the SN app (re-auth required to open it)
  // is invisible to the AI, exactly like `ai: no-access`: no title, body,
  // dates, tags, counts, search ranking or "it's protected" error — it is
  // indistinguishable from a note that doesn't exist. Applies even with
  // governance off, since protection is the user's own SN setting.
  const aiReadable = (n: DecryptedNote): boolean =>
    !n.protected && aiPolicy(n) !== "no-access";

  /** A note uuid that exists, is in scope and may be seen by the AI. */
  const noteVisible = (sc: ReturnType<typeof currentScope>, uuid: string): boolean => {
    const n = state.notesCache.get(uuid);
    return n !== undefined && scopeAllows(sc, uuid) && aiReadable(n);
  };

  const assertAiWritable = (n: DecryptedNote): void => {
    if (n.protected) throw noteNotFound(n.uuid);
    const p = aiPolicy(n);
    if (p === "no-access") throw noteNotFound(n.uuid);
    if (p === "read-only") {
      throw new ToolError(
        "governance_read_only",
        `Note ${n.uuid} has frontmatter "ai: read-only" — the user has marked it as not editable by AI.`,
        "Do not retry. If the user explicitly wants it edited, they can change or remove the `ai` frontmatter key.",
      );
    }
  };

  // Under an allowlist scope (SN_READ_TAGS), creates and retags must keep
  // the note inside the scope: at least one in-scope tag, never a denied
  // (hidden) tag. Without this a scoped client could mint notes it cannot
  // see or clean up, or untag existing notes out of its own scope.
  const assertTagsWithinScope = (
    sc: ResolvedScope | null,
    tags: string[] | undefined,
  ): void => {
    if (sc === null) return;
    const provided = tags ?? [];
    for (const t of provided) {
      if (sc.hiddenTags.has(t)) {
        throw new ToolError(
          "tag_not_found",
          `Tag ${t} not found`,
          "Run tags_list to see the available tags and their uuids.",
        );
      }
    }
    const allowTags = sc.allowTags;
    if (allowTags !== null && !provided.some((t) => allowTags.has(t))) {
      throw new ToolError(
        "scope_create_denied",
        "Your config scope (SN_READ_TAGS) requires notes you create or retag to stay filed under an in-scope tag; none of the provided tags qualify.",
        "Run tags_list to get an in-scope tag uuid and include it in `tags`.",
      );
    }
  };

  const tagNotFoundErr = (tagUuid: string): ToolError =>
    new ToolError(
      "tag_not_found",
      `Tag ${tagUuid} not found`,
      "Run tags_list to see the available tags and their uuids.",
    );

  // Tag visibility under scope: a scoped client only sees tags inside its
  // allowlist (and never denied tags). Without this, tag titles outside the
  // scope leak via tags_list — and tag writes become a read-escalation:
  // moving an out-of-scope tag under an allowed one would expose every
  // note in it.
  const assertTagVisible = (sc: ResolvedScope | null, tagUuid: string): void => {
    if (sc === null) return;
    if (sc.hiddenTags.has(tagUuid)) throw tagNotFoundErr(tagUuid);
    if (sc.allowTags !== null && !sc.allowTags.has(tagUuid)) {
      throw tagNotFoundErr(tagUuid);
    }
  };

  // Scope roots (the tags named in SN_READ_TAGS) are V's structure: a
  // scoped client may work inside them but never rename/move/delete them.
  const assertTagMutable = (sc: ResolvedScope | null, tagUuid: string): void => {
    assertTagVisible(sc, tagUuid);
    if (sc !== null && sc.allowRoots !== null && sc.allowRoots.has(tagUuid)) {
      throw new ToolError(
        "scope_tag_root",
        `Tag ${tagUuid} is a scope root and cannot be renamed, moved, or deleted by this client.`,
        "Ask V to restructure scope roots from the Standard Notes app.",
      );
    }
  };

  const tagsCountFor = (noteUuid: string): number => {    let count = 0;
    for (const tag of state.tagsCache.values()) {
      if (
        tag.references.some(
          (r) => r.uuid === noteUuid && r.content_type === "Note",
        )
      ) {
        count++;
      }
    }
    return count;
  };

  // Shared evaluation for smart views and ad-hoc predicate queries:
  // scope-filtered, predicate-matched, sorted by recency, paginated.
  const runPredicate = (
    predicate: Parameters<typeof evaluatePredicate>[0],
    { limit, offset }: { limit: number; offset: number },
  ): { notes: NoteSummary[]; totalCount: number } => {
    const sc = currentScope();
    const matched = [...state.notesCache.values()]
      .filter((n) => scopeAllows(sc, n.uuid))
      .filter((n) => aiReadable(n))
      .filter((n) =>
        evaluatePredicate(predicate, notePredicateTarget(n, tagsCountFor(n.uuid))),
      )
      .sort((a, b) => b.updated_at_timestamp - a.updated_at_timestamp);
    return {
      notes: matched.slice(offset, offset + limit).map(toSummary),
      totalCount: matched.length,
    };
  };

  // Fetch + decrypt one revision. AAD of the stored payload is the NOTE's
  // uuid, not the revision's — decrypt with item_uuid as the item identity.
  const revisionsRefused = (err: unknown): unknown =>
    err instanceof http.SnApiError && err.status === 403
      ? paidFeatureError(
          "Note history",
          ent(),
          "Use the Standard Notes app's built-in note history.",
        )
      : err;

  const fetchRevision = async (
    noteUuid: string,
    revisionUuid: string,
  ): Promise<{
    revisionUuid: string;
    noteUuid: string;
    title: string;
    text: string;
    noteType: NoteType;
    revisionCreatedAt: string;
  }> => {
    // Respect the plan's history window before fetching any content: the
    // revision's required_role comes from the listing (see canViewRevision).
    const listing = await authedCall(state, (cfg) =>
      http.listRevisions(cfg, noteUuid),
    ).catch((err: unknown) => {
      throw revisionsRefused(err);
    });
    const meta = listing.find((r) => r.uuid === revisionUuid);
    if (!meta) {
      throw new ToolError(
        "revision_not_found",
        `Revision ${revisionUuid} not found for this note.`,
        "List the available revisions with notes_history.",
      );
    }
    if (!canViewRevision(meta.required_role, ent())) {
      throw paidFeatureError(
        "Older note history",
        ent(),
        "Pick a more recent revision from notes_history.",
      );
    }
    const rev = await authedCall(state, (cfg) =>
      http.getRevision(cfg, noteUuid, revisionUuid),
    );
    if (!rev.content || !rev.enc_item_key) {
      throw new ToolError(
        "revision_empty",
        `Revision ${revisionUuid} has no content payload.`,
        "Pick another revision from notes_history.",
      );
    }
    const itemsKeyBytes = new Map<string, Uint8Array>();
    for (const [u, k] of state.itemsKeys.entries()) {
      itemsKeyBytes.set(u, k.itemsKey);
    }
    const decrypted = await decryptNote(
      {
        uuid: rev.item_uuid,
        content_type: "Note",
        content: rev.content,
        enc_item_key: rev.enc_item_key,
        items_key_id: rev.items_key_id,
        created_at: rev.created_at,
        updated_at: rev.updated_at,
      },
      itemsKeyBytes,
    );
    return {
      revisionUuid: rev.uuid,
      noteUuid,
      title: decrypted.title,
      text: decrypted.text,
      noteType: decrypted.noteType,
      revisionCreatedAt: rev.created_at,
    };
  };

  return {
    async listNotes({ limit, offset, includeTrashed, tag, includeDescendants }) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const sc = currentScope();
      let allowedNoteUuids: Set<string> | null = null;
      if (tag !== undefined && tag !== "") {
        // With includeDescendants, walk the sub-tree from the matched tag
        // and union the note refs of every tag inside it. Mirrors the SN
        // sidebar: clicking a parent folder shows every note filed under
        // any child, grandchild, etc.
        allowedNoteUuids = resolveTagFilter(tag, includeDescendants ?? false);
      }
      const all = [...state.notesCache.values()]
        .filter((n) => includeTrashed || !n.trashed)
        .filter((n) => scopeAllows(sc, n.uuid))
        .filter((n) => aiReadable(n))
        .filter((n) => !allowedNoteUuids || allowedNoteUuids.has(n.uuid))
        .sort((a, b) => b.updated_at_timestamp - a.updated_at_timestamp);
      return all.slice(offset, offset + limit).map(toSummary);
    },

    async stats() {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const sc = currentScope();
      // Same visibility as every other read: scope AND governance. Without
      // aiReadable an `ai: no-access` note could surface by title as the
      // largest/oldest/newest note and inflate the counts.
      const notes = [...state.notesCache.values()]
        .filter((n) => scopeAllows(sc, n.uuid))
        .filter((n) => aiReadable(n));
      const visibleTagCount = [...state.tagsCache.values()]
        .filter((t) => sc === null || !sc.hiddenTags.has(t.uuid))
        .filter(
          (t) => sc === null || sc.allowTags === null || sc.allowTags.has(t.uuid),
        ).length;
      const active = notes.filter((n) => !n.trashed);
      const byNoteType: Record<string, number> = {};
      let totalTextBytes = 0;
      let largest: VaultStats["largest"] = null;
      let oldestTs = Infinity;
      let oldest: VaultStats["oldest"] = null;
      let newestTs = -Infinity;
      let newest: VaultStats["newest"] = null;
      for (const n of active) {
        byNoteType[n.noteType] = (byNoteType[n.noteType] ?? 0) + 1;
        const bytes = Buffer.byteLength(n.text, "utf8");
        totalTextBytes += bytes;
        if (!largest || bytes > largest.bytes) {
          largest = { uuid: n.uuid, title: n.title, bytes };
        }
        if (n.created_at_timestamp > 0 && n.created_at_timestamp < oldestTs) {
          oldestTs = n.created_at_timestamp;
          oldest = { uuid: n.uuid, title: n.title, createdAt: n.createdAt };
        }
        if (n.updated_at_timestamp > newestTs) {
          newestTs = n.updated_at_timestamp;
          newest = { uuid: n.uuid, title: n.title, updatedAt: n.updatedAt };
        }
      }
      return {
        notes: {
          total: notes.length,
          active: active.length,
          trashed: notes.length - active.length,
        },
        tags: visibleTagCount,
        byNoteType,
        totalTextBytes,
        averageTextBytes:
          active.length === 0 ? 0 : Math.round(totalTextBytes / active.length),
        largest,
        oldest,
        newest,
        syncedAt: new Date(state.lastSyncAt).toISOString(),
        cacheAgeMs: Date.now() - state.lastSyncAt,
        // Vault-wide diagnostics; withheld from scoped clients, for whom
        // they'd describe items outside their scope.
        decryptFailures:
          sc === null
            ? {
                notes: state.decryptFailedNotes.size,
                tags: state.decryptFailedTags.size,
              }
            : { notes: 0, tags: 0 },
      };
    },

    async searchNotes(opts) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const sc = currentScope();
      let tagFilter: Set<string> | null = null;
      if (opts.tag !== undefined && opts.tag !== "") {
        tagFilter = resolveTagFilter(opts.tag, opts.includeDescendants);
      }
      const offset = decodeCursor(opts.cursor);
      const { hits, totalCount } = searchDecryptedNotes(
        state.notesCache.values(),
        {
          query: opts.query,
          mode: opts.mode,
          contextLength: opts.contextLength,
          maxMatchesPerHit: opts.maxMatchesPerHit,
          includeTrashed: opts.includeTrashed,
          noteType: opts.noteType,
          updatedAfter: opts.updatedAfter,
          updatedBefore: opts.updatedBefore,
          sort: opts.sort,
          fuzzy: opts.fuzzy,
          titleOnly: opts.titleOnly,
          exactTitle: opts.exactTitle,
          isAllowed: (uuid) => {
            if (!scopeAllows(sc, uuid)) return false;
            if (tagFilter !== null && !tagFilter.has(uuid)) return false;
            const n = state.notesCache.get(uuid);
            return n !== undefined && aiReadable(n);
          },
        },
      );
      const page = hits.slice(offset, offset + opts.limit);
      const nextOffset = offset + page.length;
      return {
        hits: page.map((h) => ({
          ...toSummary(h.note),
          matches: h.matches,
          totalMatches: h.totalMatches,
          truncated: h.truncated,
          fuzzy: h.fuzzy,
        })),
        totalCount,
        nextCursor: nextOffset < hits.length ? encodeCursor(nextOffset) : null,
      };
    },

    async getNote(uuid) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      if (!scopeAllows(currentScope(), uuid)) return null;
      const n = state.notesCache.get(uuid);
      if (!n || !aiReadable(n)) return null;
      return toFullNote(n, state.tagsCache);
    },

    async createNote({ title, text, noteType, editor, tags }) {
      assertTagsWithinScope(currentScope(), tags);
      const uuid = crypto.randomUUID();
      const shape = createShape(noteType, editor);
      const resolvedType: NoteType = shape.noteType;
      const resolvedText =
        resolvedType === "super" ? normalizeSuperText(text) : text;
      const encrypted = await encryptNote(
        {
          uuid,
          title,
          text: resolvedText,
          trashed: false,
          noteType: resolvedType,
          extra: shape.extra,
        },
        { uuid: defaultItemsKey().uuid, itemsKey: defaultItemsKey().itemsKey },
      );
      const nowIso = new Date().toISOString();
      const res = await pushItems([
        {
          uuid,
          content_type: "Note",
          content: encrypted.content,
          enc_item_key: encrypted.enc_item_key,
          items_key_id: encrypted.items_key_id,
          created_at: nowIso,
          updated_at: nowIso,
          created_at_timestamp: 0,
          updated_at_timestamp: 0,
          deleted: false,
        },
      ]);
      const saved = res.saved_items.find((i) => i.uuid === uuid);
      if (!saved) {
        const conflict = res.conflicts.find(
          (c) => (c as { unsaved_item?: { uuid?: string } }).unsaved_item?.uuid === uuid,
        );
        throw new Error(
          `Server did not save note ${uuid}` +
            (conflict ? ` (conflict: ${JSON.stringify(conflict)})` : ""),
        );
      }
      state.notesCache.set(uuid, {
        uuid,
        title,
        text: resolvedText,
        trashed: false,
        protected: false,
        locked: false,
        archived: false,
        pinned: false,
        noteType: resolvedType,
        createdAt: saved.created_at ?? nowIso,
        updatedAt: saved.updated_at ?? nowIso,
        created_at_timestamp: saved.created_at_timestamp ?? 0,
        updated_at_timestamp: saved.updated_at_timestamp ?? 0,
        references: [],
        extra: shape.extra,
      });
      if (tags && tags.length > 0) {
        for (const tagUuid of tags) {
          await attachTagInternal(uuid, tagUuid);
        }
      }
      return uuid;
    },

    async createNotesBatch(inputs) {
      if (inputs.length === 0) return [];
      const scCreate = currentScope();
      for (const input of inputs) {
        assertTagsWithinScope(scCreate, input.tags);
        noteTypeForCreate(input.noteType); // refuse paid-only types up front
        if (input.editor !== undefined) assertCustomEditorAllowed();
      }
      const nowIso = new Date().toISOString();
      type Prepared = {
        uuid: string;
        title: string;
        text: string;
        noteType: NoteType;
        extra: Record<string, unknown>;
        tags: string[];
      };
      const prepared: Prepared[] = inputs.map((input) => {
        const shape = createShape(input.noteType, input.editor);
        const resolvedType: NoteType = shape.noteType;
        const resolvedText =
          resolvedType === "super"
            ? normalizeSuperText(input.text)
            : input.text;
        return {
          uuid: crypto.randomUUID(),
          title: input.title,
          text: resolvedText,
          noteType: resolvedType,
          extra: shape.extra,
          tags: input.tags ?? [],
        };
      });
      const items = await Promise.all(
        prepared.map(async (p) => {
          const encrypted = await encryptNote(
            {
              uuid: p.uuid,
              title: p.title,
              text: p.text,
              trashed: false,
              noteType: p.noteType,
              extra: p.extra,
            },
            {
              uuid: defaultItemsKey().uuid,
              itemsKey: defaultItemsKey().itemsKey,
            },
          );
          return {
            uuid: p.uuid,
            content_type: "Note",
            content: encrypted.content,
            enc_item_key: encrypted.enc_item_key,
            items_key_id: encrypted.items_key_id,
            created_at: nowIso,
            updated_at: nowIso,
            created_at_timestamp: 0,
            updated_at_timestamp: 0,
            deleted: false,
          };
        }),
      );
      const res = await pushItems(items);
      const savedByUuid = new Map(res.saved_items.map((i) => [i.uuid, i]));
      const failed: string[] = [];
      for (const p of prepared) {
        const saved = savedByUuid.get(p.uuid);
        if (!saved) {
          failed.push(p.uuid);
          continue;
        }
        state.notesCache.set(p.uuid, {
          uuid: p.uuid,
          title: p.title,
          text: p.text,
          trashed: false,
          protected: false,
          locked: false,
          archived: false,
          pinned: false,
          noteType: p.noteType,
          createdAt: saved.created_at ?? nowIso,
          updatedAt: saved.updated_at ?? nowIso,
          created_at_timestamp: saved.created_at_timestamp ?? 0,
          updated_at_timestamp: saved.updated_at_timestamp ?? 0,
          references: [],
          extra: p.extra,
        });
      }
      if (failed.length > 0) {
        throw new Error(
          `Server did not save ${failed.length} note(s) in batch: ${failed.join(", ")}`,
        );
      }
      for (const p of prepared) {
        for (const tagUuid of p.tags) {
          await attachTagInternal(p.uuid, tagUuid);
        }
      }
      return prepared.map((p) => ({ uuid: p.uuid, title: p.title }));
    },

    async updateNotesBatch(inputs) {
      // One sync + one push for the whole batch; per-note failures are
      // collected instead of aborting the rest.
      await ensureFresh(state, 0, () => fullSync(state));
      const sc = currentScope();
      const failed: Array<{ uuid: string; error: string }> = [];
      type Prepared = {
        uuid: string;
        merged: {
          uuid: string;
          title: string;
          text: string;
          trashed: boolean;
          archived: boolean;
          pinned: boolean;
          noteType: NoteType;
        };
        existing: DecryptedNote;
        tags?: string[];
        item: Record<string, unknown>;
      };
      const prepared: Prepared[] = [];
      for (const input of inputs) {
        const existing = state.notesCache.get(input.uuid);
        // Visibility first: a protected or no-access note reports "not
        // found", never anything that confirms it exists.
        if (!existing || !scopeAllows(sc, input.uuid) || !aiReadable(existing)) {
          failed.push({ uuid: input.uuid, error: "not found" });
          continue;
        }
        if (existing.locked) {
          failed.push({ uuid: input.uuid, error: "edit-locked" });
          continue;
        }
        if (aiPolicy(existing) === "read-only") {
          failed.push({ uuid: input.uuid, error: "governance: ai read-only" });
          continue;
        }
        const raw = state.encryptedItemsRaw.get(input.uuid);
        if (!raw) {
          failed.push({ uuid: input.uuid, error: "no encrypted record" });
          continue;
        }
        if (input.tags !== undefined) {
          try {
            assertTagsWithinScope(sc, input.tags);
          } catch (err) {
            failed.push({
              uuid: input.uuid,
              error: err instanceof Error ? err.message : String(err),
            });
            continue;
          }
        }
        let nextType: NoteType;
        let nextExtra: Record<string, unknown>;
        try {
          assertCanEditContent(existing, input.text !== undefined);
          ({ nextType, extra: nextExtra } = updateShape(existing, input.noteType, input.editor));
        } catch (err) {
          failed.push({
            uuid: input.uuid,
            error: err instanceof Error ? err.message : String(err),
          });
          continue;
        }
        const nextTextRaw = input.text ?? existing.text;
        const nextText =
          nextType === "super" && input.text !== undefined
            ? normalizeSuperText(input.text)
            : nextTextRaw;
        const merged = {
          uuid: input.uuid,
          title: input.title ?? existing.title,
          text: nextText,
          trashed: input.trashed ?? existing.trashed,
          archived: input.archived ?? existing.archived,
          pinned: input.pinned ?? existing.pinned,
          noteType: nextType,
          references: existing.references,
          extra: nextExtra,
        };
        const encrypted = await encryptNote(merged, {
          uuid: defaultItemsKey().uuid,
          itemsKey: defaultItemsKey().itemsKey,
        });
        prepared.push({
          uuid: input.uuid,
          merged,
          existing,
          tags: input.tags,
          item: {
            ...raw,
            content: encrypted.content,
            enc_item_key: encrypted.enc_item_key,
            items_key_id: encrypted.items_key_id,
            updated_at: new Date().toISOString(),
            updated_at_timestamp: raw.updated_at_timestamp,
          },
        });
      }
      if (prepared.length > 0) {
        const res = await pushItems(prepared.map((p) => p.item));
        const savedByUuid = new Map(res.saved_items.map((i) => [i.uuid, i]));
        for (const p of prepared) {
          const saved = savedByUuid.get(p.uuid);
          if (!saved) {
            failed.push({ uuid: p.uuid, error: "server did not save" });
            continue;
          }
          state.notesCache.set(p.uuid, {
            ...p.existing,
            ...p.merged,
            createdAt: saved.created_at ?? p.existing.createdAt,
            updatedAt: saved.updated_at ?? p.existing.updatedAt,
            created_at_timestamp:
              saved.created_at_timestamp ?? p.existing.created_at_timestamp,
            updated_at_timestamp:
              saved.updated_at_timestamp ?? p.existing.updated_at_timestamp,
          });
        }
      }
      // Tag changes ride on the tag items, not the note push — apply after.
      for (const p of prepared) {
        if (p.tags !== undefined && state.notesCache.has(p.uuid)) {
          try {
            await syncTagsToNote(p.uuid, p.tags);
          } catch (err) {
            failed.push({
              uuid: p.uuid,
              error: `note saved but tags failed: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
        }
      }
      const failedUuids = new Set(failed.map((f) => f.uuid));
      return {
        updated: prepared.map((p) => p.uuid).filter((u) => !failedUuids.has(u)),
        failed,
      };
    },

    async deleteNotesBatch(uuids, permanent) {
      await ensureFresh(state, 0, () => fullSync(state));
      const sc = currentScope();
      const failed: Array<{ uuid: string; error: string }> = [];
      const items: Array<Record<string, unknown>> = [];
      const trashing: Array<{ uuid: string; existing: DecryptedNote }> = [];
      for (const uuid of uuids) {
        const raw = state.encryptedItemsRaw.get(uuid);
        const existing = state.notesCache.get(uuid);
        if (!raw || !existing || !scopeAllows(sc, uuid) || !aiReadable(existing)) {
          failed.push({ uuid, error: "not found" });
          continue;
        }
        if (existing.locked) {
          failed.push({ uuid, error: "edit-locked" });
          continue;
        }
        if (aiPolicy(existing) === "read-only") {
          failed.push({ uuid, error: "governance: ai read-only" });
          continue;
        }
        if (permanent) {
          items.push({
            uuid,
            content_type: "Note",
            deleted: true,
            content: "",
            enc_item_key: "",
            updated_at_timestamp: raw.updated_at_timestamp,
          });
        } else {
          const encrypted = await encryptNote(
            {
              uuid,
              title: existing.title,
              text: existing.text,
              trashed: true,
              archived: existing.archived,
              pinned: existing.pinned,
              noteType: existing.noteType,
              references: existing.references,
              extra: existing.extra,
            },
            {
              uuid: defaultItemsKey().uuid,
              itemsKey: defaultItemsKey().itemsKey,
            },
          );
          items.push({
            ...raw,
            content: encrypted.content,
            enc_item_key: encrypted.enc_item_key,
            items_key_id: encrypted.items_key_id,
            updated_at: new Date().toISOString(),
            updated_at_timestamp: raw.updated_at_timestamp,
          });
          trashing.push({ uuid, existing });
        }
      }
      if (items.length > 0) {
        const res = await pushItems(items);
        const savedByUuid = new Map(res.saved_items.map((i) => [i.uuid, i]));
        for (const uuid of uuids) {
          if (failed.some((f) => f.uuid === uuid)) continue;
          if (permanent) {
            state.notesCache.delete(uuid);
            state.encryptedItemsRaw.delete(uuid);
          } else {
            const t = trashing.find((x) => x.uuid === uuid);
            const saved = savedByUuid.get(uuid);
            if (t) {
              state.notesCache.set(uuid, {
                ...t.existing,
                trashed: true,
                updatedAt: saved?.updated_at ?? t.existing.updatedAt,
                updated_at_timestamp:
                  saved?.updated_at_timestamp ??
                  t.existing.updated_at_timestamp,
              });
            }
          }
        }
      }
      const failedUuids = new Set(failed.map((f) => f.uuid));
      return {
        deleted: uuids.filter((u) => !failedUuids.has(u)),
        failed,
      };
    },

    async updateNote({ uuid, title, text, noteType, editor, tags, trashed, archived, pinned }) {
      // Sync inconditionnel avant mutation : sinon on peut écraser une
      // révision plus récente produite par une autre instance du serveur
      // (cf. intakes/mcp-standardnotes-cache-staleness.md).
      await ensureFresh(state, 0, () => fullSync(state));
      if (!scopeAllows(currentScope(), uuid)) throw noteNotFound(uuid);
      const existing = state.notesCache.get(uuid);
      if (!existing) {
        throw new ToolError(
          "note_not_found",
          `Note ${uuid} not found`,
          "Run notes_search or notes_list to find the note's uuid.",
        );
      }
      const raw = state.encryptedItemsRaw.get(uuid);
      if (!raw) throw new Error(`Note ${uuid} has no encrypted record`);
      assertAiWritable(existing);
      assertCanEditContent(existing, text !== undefined);
      const contentChanged =
        title !== undefined ||
        text !== undefined ||
        noteType !== undefined ||
        editor !== undefined ||
        (archived !== undefined && archived !== existing.archived) ||
        (pinned !== undefined && pinned !== existing.pinned);
      const trashChanged =
        trashed !== undefined && trashed !== existing.trashed;
      let nextText = existing.text;
      if (contentChanged || trashChanged) {
        const { nextType, extra: nextExtra } = updateShape(existing, noteType, editor);
        const nextTextRaw = text ?? existing.text;
        nextText =
          nextType === "super" && text !== undefined
            ? normalizeSuperText(text)
            : nextTextRaw;
        const merged = {
          uuid,
          title: title ?? existing.title,
          text: nextText,
          trashed: trashed ?? existing.trashed,
          archived: archived ?? existing.archived,
          pinned: pinned ?? existing.pinned,
          noteType: nextType,
          references: existing.references,
          extra: nextExtra,
        };
        const saved = await submitNoteUpdate(uuid, merged, 0);
        state.notesCache.set(uuid, {
          ...existing,
          ...merged,
          createdAt: saved.created_at ?? existing.createdAt,
          updatedAt: saved.updated_at ?? existing.updatedAt,
          created_at_timestamp:
            saved.created_at_timestamp ?? existing.created_at_timestamp,
          updated_at_timestamp:
            saved.updated_at_timestamp ?? existing.updated_at_timestamp,
        });
      }
      if (tags !== undefined) {
        assertTagsWithinScope(currentScope(), tags);
        await syncTagsToNote(uuid, tags);
      }
      return {
        previousSizeInBytes: Buffer.byteLength(existing.text, "utf8"),
        currentSizeInBytes: Buffer.byteLength(nextText, "utf8"),
      };
    },

    async appendNote({ uuid, content, position, section }) {
      return applyTextEdit(uuid, (text) => {
        if (section !== undefined && section !== "") {
          return insertIntoSection(text, section, content, position);
        }
        const eol = text.includes("\r\n") ? "\r\n" : "\n";
        if (text === "") return content;
        if (position === "prepend") return content + eol + eol + text;
        // Rows appended to a note that ends in a table join the table
        // directly; a blank line between them would split it in two.
        const trimmed = text.replace(/(\r?\n)+$/, "");
        const lastLine = trimmed.split(/\r?\n/).pop();
        if (continuesBlock(lastLine, content)) return trimmed + eol + content;
        const sep = text.endsWith("\n") ? eol : eol + eol;
        return text + sep + content;
      });
    },

    async replaceInNote({ uuid, replacements }) {
      const perReplacement: Array<{ find: string; count: number }> = [];
      const delta = await applyTextEdit(uuid, (text) => {
        let out = text;
        for (const r of replacements) {
          const res = applyOneReplacement(out, r);
          out = res.text;
          perReplacement.push({ find: r.find, count: res.count });
        }
        return out;
      });
      return {
        ...delta,
        totalReplacements: perReplacement.reduce((n, p) => n + p.count, 0),
        perReplacement,
      };
    },

    async getSection(noteUuid, sectionPath) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      if (!scopeAllows(currentScope(), noteUuid)) throw noteNotFound(noteUuid);
      const n = state.notesCache.get(noteUuid);
      if (!n || !aiReadable(n)) throw noteNotFound(noteUuid);
      return getSectionBody(n.text, sectionPath);
    },

    async getOutline(noteUuid) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      if (!scopeAllows(currentScope(), noteUuid)) throw noteNotFound(noteUuid);
      const n = state.notesCache.get(noteUuid);
      if (!n || !aiReadable(n)) throw noteNotFound(noteUuid);
      return outline(n.text).map((h) => ({
        level: h.level,
        title: h.title,
        path: h.path,
      }));
    },

    async deleteNote(uuid, permanent) {
      await ensureFresh(state, 0, () => fullSync(state));
      if (!scopeAllows(currentScope(), uuid)) throw noteNotFound(uuid);
      const existingForPolicy = state.notesCache.get(uuid);
      if (existingForPolicy) assertAiWritable(existingForPolicy);
      const raw = state.encryptedItemsRaw.get(uuid);
      if (!raw) throw new Error(`Note ${uuid} not found`);
      if (permanent) {
        await pushItems([
          {
            uuid,
            content_type: "Note",
            deleted: true,
            content: "",
            enc_item_key: "",
            updated_at_timestamp: raw.updated_at_timestamp,
          },
        ]);
        state.notesCache.delete(uuid);
        state.encryptedItemsRaw.delete(uuid);
      } else {
        const existing = state.notesCache.get(uuid);
        if (!existing) throw new Error(`Note ${uuid} not found in cache`);
        const merged = { ...existing, trashed: true };
        const encrypted = await encryptNote(
          {
            uuid,
            title: merged.title,
            text: merged.text,
            trashed: true,
            archived: merged.archived,
            pinned: merged.pinned,
            noteType: merged.noteType,
            references: existing.references,
            extra: existing.extra,
          },
          {
            uuid: defaultItemsKey().uuid,
            itemsKey: defaultItemsKey().itemsKey,
          },
        );
        const res = await pushItems([
          {
            ...raw,
            content: encrypted.content,
            enc_item_key: encrypted.enc_item_key,
            items_key_id: encrypted.items_key_id,
            updated_at: new Date().toISOString(),
            updated_at_timestamp: raw.updated_at_timestamp,
          },
        ]);
        const saved = res.saved_items.find((i) => i.uuid === uuid);
        state.notesCache.set(uuid, {
          ...merged,
          updatedAt: saved?.updated_at ?? existing.updatedAt,
          updated_at_timestamp:
            saved?.updated_at_timestamp ?? existing.updated_at_timestamp,
        });
      }
    },

    async listTags() {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const sc = currentScope();
      return [...state.tagsCache.values()]
        .filter((t) => sc === null || !sc.hiddenTags.has(t.uuid))
        .filter((t) => sc === null || sc.allowTags === null || sc.allowTags.has(t.uuid))
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((t) => {
          const summary = toTagSummary(t);
          // Count only notes the AI may see (no protected / no-access /
          // out-of-scope notes, which a raw count would reveal).
          summary.noteCount = t.references.filter(
            (r) => r.content_type === "Note" && noteVisible(sc, r.uuid),
          ).length;
          return summary;
        });
    },

    async getTag(uuid) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const sc = currentScope();
      if (sc !== null && sc.hiddenTags.has(uuid)) return null;
      if (sc !== null && sc.allowTags !== null && !sc.allowTags.has(uuid)) {
        return null;
      }
      const t = state.tagsCache.get(uuid);
      if (!t) return null;
      const full = toFullTag(t);
      full.noteUuids = full.noteUuids.filter((id) => noteVisible(sc, id));
      return full;
    },

    async createTag({ title, parent }) {
      // Sync forcé : le duplicate-title-under-same-parent check ne vaut
      // rien sur un cache périmé.
      await ensureFresh(state, 0, () => fullSync(state));
      const scCreateTag = currentScope();
      if (scCreateTag !== null && scCreateTag.allowTags !== null && parent === undefined) {
        throw new ToolError(
          "scope_create_denied",
          "Your config scope (SN_READ_TAGS) requires new tags to be nested under an in-scope tag.",
          "Pass `parent` with an in-scope tag uuid (run tags_list).",
        );
      }
      if (parent !== undefined) {
        assertCanNestTags();
        assertTagVisible(scCreateTag, parent);
        if (!state.tagsCache.has(parent)) {
          throw new Error(`Parent tag ${parent} not found`);
        }
      }
      // SN allows same-title tags under different parents (like folders), so
      // scope the duplicate check to actual siblings, not the whole vault.
      const sibling = [...state.tagsCache.values()].find(
        (t) => t.title === title && parentUuidOf(t) === (parent ?? null),
      );
      if (sibling) {
        throw new Error(
          `Tag with title "${title}" already exists under the same parent (uuid=${sibling.uuid})`,
        );
      }
      const uuid = crypto.randomUUID();
      const references: TagReference[] =
        parent !== undefined ? [makeParentRef(parent)] : [];
      await pushTag(null, { uuid, title, references });
      return uuid;
    },

    async updateTag({ uuid, title, parent }) {
      await ensureFresh(state, 0, () => fullSync(state));
      const scUpdateTag = currentScope();
      assertTagMutable(scUpdateTag, uuid);
      if (
        parent === null &&
        scUpdateTag !== null &&
        scUpdateTag.allowTags !== null
      ) {
        throw new ToolError(
          "scope_move_denied",
          "Moving a tag to the top level would take it (and its notes) outside your config scope.",
          "Re-parent within your scope, or ask V to move it from the Standard Notes app.",
        );
      }
      if (parent !== undefined && parent !== null) {
        assertCanNestTags();
        assertTagVisible(scUpdateTag, parent);
      }
      const existing = state.tagsCache.get(uuid);
      if (!existing) throw new Error(`Tag ${uuid} not found`);
      if (title === undefined && parent === undefined) {
        throw new Error(
          `updateTag on ${uuid}: provide at least one of { title, parent }`,
        );
      }
      let references = existing.references;
      if (parent !== undefined) {
        if (parent !== null) {
          if (!state.tagsCache.has(parent)) {
            throw new Error(`Parent tag ${parent} not found`);
          }
          if (wouldCreateCycle(state.tagsCache, uuid, parent)) {
            throw new Error(
              `Cannot make tag ${uuid} a child of ${parent}: would create a cycle`,
            );
          }
        }
        references = stripParentRefs(references);
        if (parent !== null) references = [...references, makeParentRef(parent)];
      }
      const nextTitle = title ?? existing.title;
      // Same sibling-uniqueness check as createTag, using whatever parent the
      // tag will end up with after this update.
      const nextParent =
        parent !== undefined ? parent : parentUuidOf(existing);
      const sibling = [...state.tagsCache.values()].find(
        (t) =>
          t.uuid !== uuid &&
          t.title === nextTitle &&
          parentUuidOf(t) === (nextParent ?? null),
      );
      if (sibling) {
        throw new Error(
          `Tag with title "${nextTitle}" already exists under the same parent (uuid=${sibling.uuid})`,
        );
      }
      await pushTag(existing, {
        uuid,
        title: nextTitle,
        references,
      });
    },

    async deleteTag(uuid) {
      await ensureFresh(state, 0, () => fullSync(state));
      const scDelete = currentScope();
      assertTagMutable(scDelete, uuid);
      // Under an allowlist, deleting a tag can orphan more than notes:
      // child tags lose their parent link and fall out of scope, taking
      // their notes with them. Refuse while either is at stake.
      if (scDelete !== null && scDelete.allowTags !== null) {
        const allowTags = scDelete.allowTags;
        const childTags = [...state.tagsCache.values()].filter(
          (t) => parentUuidOf(t) === uuid && allowTags.has(t.uuid),
        );
        if (childTags.length > 0) {
          throw new ToolError(
            "scope_orphan",
            `Tag ${uuid} has ${childTags.length} child tag(s); deleting it would drop them (and their notes) outside your config scope.`,
            "Move the child tags to another in-scope parent first (tags_update), then delete.",
          );
        }
        const tag = state.tagsCache.get(uuid);
        const orphanedNotes = (tag?.references ?? []).filter((r) => {
          if (r.content_type !== "Note") return false;
          return ![...state.tagsCache.values()].some(
            (t) =>
              t.uuid !== uuid &&
              allowTags.has(t.uuid) &&
              t.references.some(
                (x) => x.uuid === r.uuid && x.content_type === "Note",
              ),
          );
        });
        if (orphanedNotes.length > 0) {
          throw new ToolError(
            "scope_orphan",
            `Deleting this tag would leave ${orphanedNotes.length} note(s) with no in-scope tag — they would immediately fall outside your config scope.`,
            "Re-file those notes under another in-scope tag first (tags_attach), then delete.",
          );
        }
      }
      const raw = state.encryptedItemsRaw.get(uuid);
      if (!raw) throw new Error(`Tag ${uuid} not found`);
      await pushItems([
        {
          uuid,
          content_type: "Tag",
          deleted: true,
          content: "",
          enc_item_key: "",
          updated_at_timestamp: raw.updated_at_timestamp,
        },
      ]);
      state.tagsCache.delete(uuid);
      state.encryptedItemsRaw.delete(uuid);
    },

    async attachTag(noteUuid, tagUuid) {
      await ensureFresh(state, 0, () => fullSync(state));
      // Scope escape guard: without this, a tag-scoped client could attach
      // an invisible note to an allowed tag and then read it.
      const sc = currentScope();
      const n = state.notesCache.get(noteUuid);
      if (!n || !scopeAllows(sc, noteUuid) || !aiReadable(n)) {
        throw noteNotFound(noteUuid);
      }
      assertAiWritable(n);
      assertTagVisible(sc, tagUuid);
      await attachTagInternal(noteUuid, tagUuid);
    },

    async detachTag(noteUuid, tagUuid) {
      await ensureFresh(state, 0, () => fullSync(state));
      const sc = currentScope();
      const n = state.notesCache.get(noteUuid);
      if (!n || !scopeAllows(sc, noteUuid) || !aiReadable(n)) {
        throw noteNotFound(noteUuid);
      }
      assertAiWritable(n);
      assertTagVisible(sc, tagUuid);
      // Under an allowlist, detaching the note's LAST in-scope tag would
      // orphan it: visible now, unreachable the moment the detach lands.
      if (sc !== null && sc.allowTags !== null) {
        const allowTags = sc.allowTags;
        const remaining = [...state.tagsCache.values()].filter(
          (t) =>
            t.uuid !== tagUuid &&
            allowTags.has(t.uuid) &&
            t.references.some(
              (r) => r.uuid === noteUuid && r.content_type === "Note",
            ),
        );
        if (remaining.length === 0) {
          throw new ToolError(
            "scope_orphan",
            "Detaching this tag would leave the note with no in-scope tag — it would immediately fall outside your config scope.",
            "Attach another in-scope tag first (tags_attach), then detach this one.",
          );
        }
      }
      await detachTagInternal(noteUuid, tagUuid);
    },

    async updateFrontmatter({ uuid, operation, key, value }) {
      let frontmatter: Record<string, unknown> = {};
      const delta = await applyTextEdit(uuid, (text) => {
        const next =
          operation === "set"
            ? setFrontmatterKey(text, key, value)
            : deleteFrontmatterKey(text, key);
        frontmatter = parseFrontmatter(next).data;
        return next;
      });
      return { ...delta, frontmatter };
    },

    async listNotesCreatedBetween(startMs, endMs) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const sc = currentScope();
      const createdTs = (n: DecryptedNote): number =>
        n.created_at_timestamp > 0
          ? snTimestampToMs(n.created_at_timestamp)
          : (Date.parse(n.createdAt) || 0);
      return [...state.notesCache.values()]
        .filter((n) => !n.trashed)
        .filter((n) => scopeAllows(sc, n.uuid))
        .filter((n) => aiReadable(n))
        .filter((n) => {
          const ts = createdTs(n);
          return ts >= startMs && ts <= endMs;
        })
        .sort((a, b) => createdTs(a) - createdTs(b))
        .map(toSummary);
    },

    async listTasks({ includeDone, tag, noteUuid, limit }) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const sc = currentScope();
      let tagFilter: Set<string> | null = null;
      if (tag !== undefined && tag !== "") {
        tagFilter = resolveTagFilter(tag, true);
      }
      const tasks: Array<{
        noteUuid: string;
        noteTitle: string;
        line: number;
        text: string;
        done: boolean;
      }> = [];
      for (const n of state.notesCache.values()) {
        if (tasks.length >= limit) break;
        if (n.trashed || n.noteType === "super") continue;
        if (noteUuid !== undefined && n.uuid !== noteUuid) continue;
        if (!scopeAllows(sc, n.uuid) || !aiReadable(n)) continue;
        if (tagFilter !== null && !tagFilter.has(n.uuid)) continue;
        for (const t of extractTasks(n.text)) {
          if (!includeDone && t.done) continue;
          tasks.push({
            noteUuid: n.uuid,
            noteTitle: n.title,
            line: t.line,
            text: t.text,
            done: t.done,
          });
          if (tasks.length >= limit) break;
        }
      }
      return tasks;
    },

    async toggleTask(noteUuid, line, done) {
      return applyTextEdit(noteUuid, (text) => setTaskState(text, line, done));
    },

    async listNoteRevisions(noteUuid) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const n = state.notesCache.get(noteUuid);
      if (!n || !scopeAllows(currentScope(), noteUuid) || !aiReadable(n)) {
        throw noteNotFound(noteUuid);
      }
      try {
        const revisions = await authedCall(state, (cfg) =>
          http.listRevisions(cfg, noteUuid),
        );
        return revisions
          .filter((r) => canViewRevision(r.required_role, ent()))
          .map((r) => ({
          uuid: r.uuid,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          requiredRole: r.required_role,
        }));
      } catch (err) {
        throw revisionsRefused(err);
      }
    },

    async getNoteRevision(noteUuid, revisionUuid) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const n = state.notesCache.get(noteUuid);
      if (!n || !scopeAllows(currentScope(), noteUuid) || !aiReadable(n)) {
        throw noteNotFound(noteUuid);
      }
      return fetchRevision(noteUuid, revisionUuid);
    },

    async restoreNoteRevision(noteUuid, revisionUuid) {
      await ensureFresh(state, 0, () => fullSync(state));
      const existing = state.notesCache.get(noteUuid);
      if (!existing || !scopeAllows(currentScope(), noteUuid)) {
        throw noteNotFound(noteUuid);
      }
      assertAiWritable(existing);
      const rev = await fetchRevision(noteUuid, revisionUuid);
      const merged = {
        uuid: noteUuid,
        title: rev.title,
        text: rev.text,
        trashed: existing.trashed,
        archived: existing.archived,
        pinned: existing.pinned,
        noteType: rev.noteType,
        references: existing.references,
        extra: extraForType(existing, rev.noteType),
      };
      const saved = await submitNoteUpdate(noteUuid, merged, 0);
      state.notesCache.set(noteUuid, {
        ...existing,
        ...merged,
        createdAt: saved.created_at ?? existing.createdAt,
        updatedAt: saved.updated_at ?? existing.updatedAt,
        created_at_timestamp:
          saved.created_at_timestamp ?? existing.created_at_timestamp,
        updated_at_timestamp:
          saved.updated_at_timestamp ?? existing.updated_at_timestamp,
      });
      return {
        previousSizeInBytes: Buffer.byteLength(existing.text, "utf8"),
        currentSizeInBytes: Buffer.byteLength(rev.text, "utf8"),
      };
    },

    async listSmartViews() {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      return [...state.smartViewsCache.values()]
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((v) => ({
          uuid: v.uuid,
          title: v.title,
          predicateSummary: summarizePredicate(v.predicate),
          updatedAt: v.updatedAt,
        }));
    },

    async runSmartView(idOrTitle, { limit, offset }) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const view =
        state.smartViewsCache.get(idOrTitle) ??
        [...state.smartViewsCache.values()].find(
          (v) => v.title.toLowerCase() === idOrTitle.toLowerCase(),
        );
      if (!view) {
        const available = [...state.smartViewsCache.values()]
          .map((v) => v.title)
          .join(", ");
        throw new ToolError(
          "smartview_not_found",
          `No smart view matches "${idOrTitle}".` +
            (available ? ` Available: ${available}.` : " No smart views exist."),
          "Run smartviews_list to see the saved views, or use notes_query for an ad-hoc predicate.",
        );
      }
      if (!isPredicateJson(view.predicate)) {
        throw new ToolError(
          "predicate_invalid",
          `Smart view "${view.title}" has no usable predicate.`,
          "The view may have been created by an unsupported client. Use notes_query with an explicit predicate instead.",
        );
      }
      const result = runPredicate(view.predicate, { limit, offset });
      return { view: { uuid: view.uuid, title: view.title }, ...result };
    },

    async runPredicateQuery(predicate, { limit, offset }) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      if (!isPredicateJson(predicate)) {
        throw new ToolError(
          "predicate_invalid",
          "The predicate must be an object with an `operator` field (leaf: {keypath, operator, value}; compound: {operator: \"and\"|\"or\", value: [...]}).",
          'Example: {"operator":"and","value":[{"keypath":"trashed","operator":"=","value":false},{"keypath":"title","operator":"startsWith","value":"Weekly"}]}',
        );
      }
      return { view: null, ...runPredicate(predicate, { limit, offset }) };
    },

    async sync() {
      await fullSync(state);
      // Counts reflect what this client may see, not the whole vault.
      const sc = currentScope();
      const notes = [...state.notesCache.values()].filter(
        (n) => scopeAllows(sc, n.uuid) && aiReadable(n),
      ).length;
      const tags = [...state.tagsCache.values()].filter(
        (t) =>
          sc === null ||
          (!sc.hiddenTags.has(t.uuid) &&
            (sc.allowTags === null || sc.allowTags.has(t.uuid))),
      ).length;
      return { notes, tags, syncedAt: new Date().toISOString() };
    },

    entitlement() {
      return ent();
    },

    async getNoteTagUuids(uuid) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const sc = currentScope();
      const n = state.notesCache.get(uuid);
      if (!n || !scopeAllows(sc, uuid) || !aiReadable(n)) throw noteNotFound(uuid);
      return [...state.tagsCache.values()]
        .filter(
          (t) =>
            t.references.some((r) => r.uuid === uuid && r.content_type === "Note") &&
            (sc === null ||
              (!sc.hiddenTags.has(t.uuid) &&
                (sc.allowTags === null || sc.allowTags.has(t.uuid)))),
        )
        .map((t) => t.uuid);
    },

    async listTemplateNotes(tag, opts) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const set = templateSet(tag, opts?.shared === true);
      if (set === null) return null;
      return set
        .sort((a, b) => a.title.localeCompare(b.title))
        .slice(0, 200)
        .map(toSummary);
    },

    async getTemplate(tag, uuid, opts) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const n = templateSet(tag, opts?.shared === true)?.find((t) => t.uuid === uuid);
      if (!n) return null;
      const sc = currentScope();
      // Only folders this client could see anyway: a shared template's
      // out-of-scope folders are never revealed or copied onto new notes.
      const visibleTagUuids = [...state.tagsCache.values()]
        .filter(
          (t) =>
            t.references.some((r) => r.uuid === uuid && r.content_type === "Note") &&
            (sc === null ||
              (!sc.hiddenTags.has(t.uuid) &&
                (sc.allowTags === null || sc.allowTags.has(t.uuid)))),
        )
        .map((t) => t.uuid);
      return { uuid: n.uuid, title: n.title, text: n.text, noteType: n.noteType, visibleTagUuids };
    },

    scopeRootUuids() {
      const sc = currentScope();
      return sc?.allowRoots !== null && sc?.allowRoots !== undefined ? [...sc.allowRoots] : null;
    },

    scopeReport() {
      // Before the first sync no tags are loaded, so every entry would
      // look unmatched.
      if (!firstSyncDone.has(state)) return null;
      return scopeReport(state.tagsCache, state.scope);
    },

    ready() {
      return firstSyncDone.has(state);
    },

    async getLinks(uuid) {
      await ensureFresh(state, cacheTtlMs(), () => fullSync(state));
      const sc = currentScope();
      // One visibility rule for source, targets and backlinkers: in scope,
      // AI-readable, not trashed. A hidden note is indistinguishable from a
      // missing one — never listed, never counted, never "resolved".
      const visible = (n: DecryptedNote | undefined): n is DecryptedNote =>
        n !== undefined && !n.trashed && scopeAllows(sc, n.uuid) && aiReadable(n);
      const source = state.notesCache.get(uuid);
      if (!visible(source)) throw noteNotFound(uuid);

      const visibleNotes = [...state.notesCache.values()].filter(visible);
      const byTitle = new Map<string, DecryptedNote[]>();
      for (const n of visibleNotes) {
        const k = titleKey(n.title);
        if (k === "") continue;
        const list = byTitle.get(k);
        if (list) list.push(n);
        else byTitle.set(k, [n]);
      }
      const ref = (n: DecryptedNote, via: LinkedNote["via"]): LinkedNote => ({
        uuid: n.uuid,
        title: n.title,
        protected: n.protected,
        via,
      });
      const addVia = (m: Map<string, LinkedNote>, n: DecryptedNote, v: "wikilink" | "native") => {
        const cur = m.get(n.uuid);
        if (!cur) m.set(n.uuid, ref(n, [v]));
        else if (!cur.via.includes(v)) cur.via.push(v);
      };

      const outgoing = new Map<string, LinkedNote>();
      const unresolved: string[] = [];
      const ambiguous: NoteLinks["ambiguous"] = [];
      if (source.noteType !== "super") {
        for (const link of parseWikilinks(source.text)) {
          const matches = (byTitle.get(titleKey(link.target)) ?? []).filter(
            (n) => n.uuid !== source.uuid,
          );
          if (matches.length === 0) unresolved.push(link.target);
          else if (matches.length === 1) addVia(outgoing, matches[0]!, "wikilink");
          else ambiguous.push({ target: link.target, candidates: matches.map((n) => ref(n, ["wikilink"])) });
        }
      }
      for (const target of nativeLinkUuids(source)) {
        const n = state.notesCache.get(target);
        if (visible(n) && n.uuid !== source.uuid) addVia(outgoing, n, "native");
      }

      const backlinks = new Map<string, LinkedNote>();
      const sourceKey = titleKey(source.title);
      for (const n of visibleNotes) {
        if (n.uuid === source.uuid) continue;
        if (
          sourceKey !== "" &&
          n.noteType !== "super" &&
          parseWikilinks(n.text).some((l) => titleKey(l.target) === sourceKey)
        ) {
          addVia(backlinks, n, "wikilink");
        }
        if (nativeLinkUuids(n).includes(source.uuid)) addVia(backlinks, n, "native");
      }
      return {
        uuid: source.uuid,
        title: source.title,
        outgoing: [...outgoing.values()],
        backlinks: [...backlinks.values()],
        unresolved,
        ambiguous,
      };
    },

    async linkNotes({ uuid, target, section }) {
      await ensureFresh(state, 0, () => fullSync(state));
      const sc = currentScope();
      const visible = (n: DecryptedNote | undefined): n is DecryptedNote =>
        n !== undefined && !n.trashed && scopeAllows(sc, n.uuid) && aiReadable(n);
      const source = state.notesCache.get(uuid);
      if (!visible(source)) throw noteNotFound(uuid);
      const dest = state.notesCache.get(target);
      if (!visible(dest)) throw noteNotFound(target);
      if (source.uuid === dest.uuid) {
        throw new ToolError("link_self", "A note cannot link to itself.");
      }
      assertAiWritable(source);
      const paid = isPaid(ent());
      const canWikilink =
        source.noteType !== "super" && !/[[\]|#\r\n]/.test(dest.title) && dest.title.trim() !== "";
      if (!canWikilink && !paid) {
        throw source.noteType === "super"
          ? paidFeatureError("Linking from Super notes", ent(), "Link from a plain-text note instead.")
          : new ToolError(
              "link_title_unsupported",
              `"${dest.title}" can't be written as a [[wikilink]] (empty, or contains [ ] | # or a line break).`,
              "Rename the target note, then link again.",
            );
      }

      let nextText = source.text;
      let wikilinkAdded = false;
      if (canWikilink && !hasWikilinkTo(source.text, dest.title)) {
        const link = `[[${dest.title.trim()}]]`;
        if (section !== undefined && section !== "") {
          nextText = insertIntoSection(source.text, section, link, "append");
        } else {
          const eol = source.text.includes("\r\n") ? "\r\n" : "\n";
          nextText =
            source.text === ""
              ? link
              : source.text + (source.text.endsWith("\n") ? eol : eol + eol) + link;
        }
        wikilinkAdded = true;
      }
      let nextRefs = source.references;
      let nativeLinkAdded = false;
      // Native links are a paid SN feature: written only for paid accounts.
      if (
        paid &&
        !source.references.some(
          (r) => r.uuid === dest.uuid && r.reference_type === "NoteToNote",
        )
      ) {
        nextRefs = [
          ...source.references,
          { uuid: dest.uuid, content_type: "Note", reference_type: "NoteToNote" },
        ];
        nativeLinkAdded = true;
      }
      const previousSizeInBytes = Buffer.byteLength(source.text, "utf8");
      if (!wikilinkAdded && !nativeLinkAdded) {
        return { previousSizeInBytes, currentSizeInBytes: previousSizeInBytes, wikilinkAdded, nativeLinkAdded };
      }
      const merged = {
        uuid: source.uuid,
        title: source.title,
        text: nextText,
        trashed: source.trashed,
        archived: source.archived,
        pinned: source.pinned,
        noteType: source.noteType,
        references: nextRefs,
        extra: source.extra,
      };
      const saved = await submitNoteUpdate(source.uuid, merged, 0);
      state.notesCache.set(source.uuid, {
        ...source,
        text: nextText,
        references: nextRefs,
        updatedAt: saved.updated_at ?? source.updatedAt,
        updated_at_timestamp: saved.updated_at_timestamp ?? source.updated_at_timestamp,
      });
      return {
        previousSizeInBytes,
        currentSizeInBytes: Buffer.byteLength(nextText, "utf8"),
        wikilinkAdded,
        nativeLinkAdded,
      };
    },
  };
}
