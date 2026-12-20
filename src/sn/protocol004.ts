/**
 * Standard Notes protocol 004: payload framing and item encryption.
 *
 * An encrypted string is
 *   004:<nonce hex>:<ciphertext base64>:<AAD base64>[:<extra base64>]
 * where the trailing segment is absent on older payloads (and reads as "e30=").
 * XChaCha20-Poly1305 authenticates the *base64 text* of the AAD segment, not
 * the decoded JSON inside it.
 *
 * Key hierarchy:
 *   password --Argon2id--> 64 bytes = master key (32) | server password (32, hex)
 *   SN|ItemsKey.enc_item_key  sealed by the master key; AAD.kp = account key params
 *   SN|ItemsKey.content       sealed by the key inside enc_item_key; holds the real items key
 *   other items' enc_item_key sealed by the items key; AAD.kp = that items key's uuid
 *   other items' content      sealed by the per-item key from enc_item_key; AAD = {u, v}
 *
 * Public protocol description: https://standardnotes.com/help/security/encryption
 */

import {
  argon2id64,
  bytesToString,
  fromBase64,
  fromHex,
  randomBytes,
  sha256Hex,
  stringToBytes,
  toBase64,
  toHex,
  xchachaDecrypt,
  xchachaEncrypt,
} from "./crypto.js";
import type { NoteType } from "./types.js";

const PROTOCOL = "004";
const SN_APP_DOMAIN = "org.standardnotes.sn";
const NONCE_LENGTH = 24;
const KEY_LENGTH = 32;
/** base64 of "{}" â€” the placeholder the official clients write as the optional segment. */
const EMPTY_EXTRA_B64 = "e30=";

/** Editor identifiers the official apps use for the built-in rich note types. */
const EDITOR_BY_TYPE: Partial<Record<NoteType, string>> = {
  markdown: "org.standardnotes.advanced-markdown-editor",
  super: "com.standardnotes.super-editor",
  code: "org.standardnotes.code-editor",
};

export interface KeyParams004 {
  version: "004";
  identifier: string;
  pw_nonce: string;
  origination?: string;
  created?: string;
}

export interface RootKey {
  masterKey: Uint8Array;
  serverPassword: string;
  keyParams: KeyParams004;
}

// Fixed Argon2id cost parameters from the protocol 004 specification.
const ARGON_OPS_LIMIT = 5;
const ARGON_MEM_BYTES = 64 * 1024 * 1024;

/**
 * Stretch the account password into the protocol 004 root key material.
 * The salt is the first 16 bytes (32 hex chars) of SHA-256 over
 * "<identifier>:<pw_nonce>", with the identifier kept exactly as the server sent it.
 */
export async function deriveRootKey(password: string, keyParams: KeyParams004): Promise<RootKey> {
  if (keyParams.version !== PROTOCOL) {
    throw new Error(
      `Only protocol 004 is supported; got version ${keyParams.version}. ` +
        "Upgrade your account via the Standard Notes app first.",
    );
  }
  const saltSeed = `${keyParams.identifier}:${keyParams.pw_nonce}`;
  const saltBytes = await fromHex((await sha256Hex(saltSeed)).substring(0, 32));
  const stretched = await argon2id64(password, saltBytes, ARGON_OPS_LIMIT, ARGON_MEM_BYTES);
  return {
    masterKey: stretched.slice(0, KEY_LENGTH),
    serverPassword: await toHex(stretched.slice(KEY_LENGTH, KEY_LENGTH * 2)),
    keyParams,
  };
}

export interface ParsedPayload {
  version: string;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  /** The base64 text of the AAD segment â€” this string's bytes are the AEAD associated data. */
  aadB64: string;
  /** The decoded AAD JSON (u = item uuid, v = version, kp = key reference). */
  aad: Record<string, unknown>;
  additionalDataB64: string;
}

/** Split and decode a "004:..." payload string. */
export async function parseEncryptedString(content: string): Promise<ParsedPayload> {
  if (content.startsWith(`${PROTOCOL}_Asym:`)) {
    throw new Error("Asymmetric 004 payload (shared vault invite) is not supported");
  }
  const segments = content.split(":");
  if (segments.length !== 4 && segments.length !== 5) {
    throw new Error(`Invalid 004 payload: expected 4 or 5 parts, got ${segments.length}`);
  }
  const version = segments[0] as string;
  if (version !== PROTOCOL) {
    throw new Error(`Unsupported payload version: ${version}`);
  }
  const aadB64 = segments[3] as string;
  let aad: Record<string, unknown>;
  try {
    aad = JSON.parse(bytesToString(await fromBase64(aadB64))) as Record<string, unknown>;
  } catch {
    throw new Error("004 payload AAD is not valid JSON");
  }
  return {
    version,
    nonce: await fromHex(segments[1] as string),
    ciphertext: await fromBase64(segments[2] as string),
    aadB64,
    aad,
    additionalDataB64: segments[4] ?? EMPTY_EXTRA_B64,
  };
}

/**
 * JSON.parse for content that has already been authenticated and decrypted.
 * Only items sealed under our own keys reach this point, so a parse failure
 * means a corrupt item, not tampering â€” name the item instead of letting a
 * bare SyntaxError escape into the caller's per-item error handling.
 */
function parseDecryptedContent<T>(json: string, kind: string, uuid: string): T {
  try {
    return JSON.parse(json) as T;
  } catch {
    throw new Error(`Decrypted ${kind} content for ${uuid} is not valid JSON`);
  }
}

/** Open one "004:..." payload with `key` and check that its AAD names `expectedUuid`. */
export async function decryptString(
  content: string,
  key: Uint8Array,
  expectedUuid: string,
): Promise<string> {
  const payload = await parseEncryptedString(content);
  const named = payload.aad["u"];
  if (named !== expectedUuid) {
    throw new Error(`Payload AAD uuid mismatch: expected ${expectedUuid}, got ${String(named)}`);
  }
  const aadBytes = await stringToBytes(payload.aadB64);
  const plain = await xchachaDecrypt(payload.ciphertext, aadBytes, payload.nonce, key);
  return bytesToString(plain);
}

/** Seal `plaintext` as a 5-segment "004:..." payload bound to `aadObject`. */
export async function encryptString(
  plaintext: string,
  key: Uint8Array,
  aadObject: Record<string, unknown>,
): Promise<string> {
  const nonce = await randomBytes(NONCE_LENGTH);
  const aadB64 = await toBase64(await stringToBytes(JSON.stringify(aadObject)));
  const sealed = await xchachaEncrypt(
    await stringToBytes(plaintext),
    await stringToBytes(aadB64),
    nonce,
    key,
  );
  const nonceHex = await toHex(nonce);
  const sealedB64 = await toBase64(sealed);
  return `${PROTOCOL}:${nonceHex}:${sealedB64}:${aadB64}:${EMPTY_EXTRA_B64}`;
}

/** 32 random bytes, suitable as an items key or a per-item key. */
export async function generateItemsKeyRaw(): Promise<Uint8Array> {
  return randomBytes(KEY_LENGTH);
}

export interface EncryptedItemInput {
  uuid: string;
  content_type: string;
  content: string;
  enc_item_key: string;
  items_key_id?: string | null;
  created_at?: string;
  updated_at?: string;
  created_at_timestamp?: number;
  updated_at_timestamp?: number;
  deleted?: boolean;
}

export interface DecryptedItemsKey {
  uuid: string;
  itemsKey: Uint8Array;
  version: "004";
}

/**
 * Decrypt a content_type "SN|ItemsKey" item.
 *
 * Two layers: `enc_item_key` is opened by the root key's master key and yields
 * a hex wrapping key; `content`, opened by that wrapping key, is JSON whose
 * `itemsKey` field is the vault items key that seals every other item.
 */
export async function decryptItemsKey(
  item: EncryptedItemInput,
  rootKey: RootKey,
): Promise<DecryptedItemsKey> {
  const wrapKeyHex = await decryptString(item.enc_item_key, rootKey.masterKey, item.uuid);
  const wrapKey = await fromHex(wrapKeyHex);
  const json = await decryptString(item.content, wrapKey, item.uuid);
  const body = parseDecryptedContent<{ version?: string; itemsKey?: string }>(
    json,
    "items_key",
    item.uuid,
  );
  if (body.version !== undefined && body.version !== PROTOCOL) {
    throw new Error(`items_key has non-004 version: ${body.version}`);
  }
  const keyHex = body.itemsKey;
  if (keyHex === undefined || !/^[0-9a-f]{64}$/i.test(keyHex)) {
    throw new Error(`items_key content missing valid 'itemsKey' field for ${item.uuid}`);
  }
  return { uuid: item.uuid, itemsKey: await fromHex(keyHex), version: "004" };
}

export interface DecryptedNote {
  uuid: string;
  title: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  trashed: boolean;
  /** SN requires re-auth in the app before showing a protected note; kept out of AI context. */
  protected: boolean;
  /** Edit lock from appData["org.standardnotes.sn"].locked: readable, never writable. */
  locked: boolean;
  archived: boolean;
  pinned: boolean;
  noteType: NoteType;
  updated_at_timestamp: number;
  created_at_timestamp: number;
  /** SN's own reference list (NoteToNote links and friends), re-emitted on every write. */
  references: TagReference[];
  /** Every content key this server does not model; merged back on write so edits never strip state. */
  extra: Record<string, unknown>;
}

/** Content keys the encrypt/decrypt pair owns; everything else travels in `extra`. */
const OWNED_NOTE_KEYS: ReadonlySet<string> = new Set([
  "title",
  "text",
  "noteType",
  "references",
  "trashed",
  "archived",
  "pinned",
  "preview_plain",
  "preview_html",
]);

/** Plain object guard used for untrusted content fields. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Keep references that carry a uuid and a content type, verbatim. */
function parseReferences(raw: unknown): TagReference[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is TagReference =>
      isRecord(entry) && typeof entry.uuid === "string" && typeof entry.content_type === "string",
  );
}

/** Tag references are rebuilt from the three known fields only. */
function parseTagReferences(raw: unknown): TagReference[] {
  if (!Array.isArray(raw)) return [];
  const kept: TagReference[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (typeof entry.uuid !== "string" || typeof entry.content_type !== "string") continue;
    const ref: TagReference = { uuid: entry.uuid, content_type: entry.content_type };
    if (typeof entry.reference_type === "string") ref.reference_type = entry.reference_type;
    kept.push(ref);
  }
  return kept;
}

export interface EncryptedNotePayload {
  content: string;
  enc_item_key: string;
  items_key_id: string;
}

export async function decryptNote(
  item: EncryptedItemInput,
  itemsKeyByUuid: Map<string, Uint8Array>,
): Promise<DecryptedNote> {
  const keyId = item.items_key_id;
  if (keyId === undefined || keyId === null || keyId === "") {
    throw new Error(`Note ${item.uuid} has no items_key_id`);
  }
  const itemsKey = itemsKeyByUuid.get(keyId);
  if (itemsKey === undefined) {
    throw new Error(`Unknown items_key ${keyId} for note ${item.uuid}`);
  }
  const perItemKey = await fromHex(await decryptString(item.enc_item_key, itemsKey, item.uuid));
  const json = await decryptString(item.content, perItemKey, item.uuid);
  const doc = parseDecryptedContent<{
    title?: string;
    text?: string;
    trashed?: boolean;
    protected?: boolean;
    archived?: boolean;
    pinned?: boolean;
    appData?: Record<string, Record<string, unknown> | undefined>;
    noteType?: string;
    references?: unknown;
  }>(json, "note", item.uuid);

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(doc as unknown as Record<string, unknown>)) {
    if (!OWNED_NOTE_KEYS.has(key)) extra[key] = value;
  }
  // The edit lock lives under the SN appData domain; other domains are not interpreted.
  const snDomain = doc.appData?.[SN_APP_DOMAIN];
  const locked = isRecord(snDomain) && snDomain["locked"] === true;

  return {
    uuid: item.uuid,
    title: doc.title ?? "",
    text: doc.text ?? "",
    trashed: doc.trashed === true,
    protected: doc.protected === true,
    locked,
    archived: doc.archived === true,
    pinned: doc.pinned === true,
    noteType: (doc.noteType as NoteType | undefined) ?? "plain-text",
    createdAt: item.created_at ?? "",
    updatedAt: item.updated_at ?? "",
    created_at_timestamp: item.created_at_timestamp ?? 0,
    updated_at_timestamp: item.updated_at_timestamp ?? 0,
    references: parseReferences(doc.references),
    extra,
  };
}

const PREVIEW_LIMIT = 160;

/** Rebuild appData keeping every domain, with SN's client_updated_at refreshed. */
function withFreshTimestamp(appData: unknown): Record<string, unknown> {
  const whole = isRecord(appData) ? appData : {};
  const snPart = isRecord(whole[SN_APP_DOMAIN]) ? (whole[SN_APP_DOMAIN] as Record<string, unknown>) : {};
  return {
    ...whole,
    [SN_APP_DOMAIN]: { ...snPart, client_updated_at: new Date().toISOString() },
  };
}

/**
 * Seal a note for sync. `itemsKey` is the vault items key (uuid + raw bytes).
 * Flags that are false are left out of the content object, matching the
 * official clients; unmodelled keys from the decrypted original ride along.
 */
export async function encryptNote(
  note: {
    uuid: string;
    title: string;
    text: string;
    trashed?: boolean;
    archived?: boolean;
    pinned?: boolean;
    noteType?: NoteType;
    /** References to keep (edits); omitted or [] for a new note. */
    references?: TagReference[];
    /** Unmodelled content keys from the decrypted original (edits). */
    extra?: Record<string, unknown>;
  },
  itemsKey: { uuid: string; itemsKey: Uint8Array },
): Promise<EncryptedNotePayload> {
  const perItemKey = await generateItemsKeyRaw();
  // Items sealed under an items key take exactly {u, v} as AAD; `kp` is only
  // for items keys themselves and makes the official app drop the item.
  const aad = { u: note.uuid, v: PROTOCOL };

  const noteType = note.noteType ?? "plain-text";
  const extra = note.extra ?? {};
  // An existing editor choice (kept in extra) always wins over the type default.
  const keptEditor = extra["editorIdentifier"];
  const editor =
    typeof keptEditor === "string" && keptEditor !== "" ? keptEditor : EDITOR_BY_TYPE[noteType];

  const doc: Record<string, unknown> = {
    ...extra,
    title: note.title,
    text: note.text,
    noteType,
    references: note.references ?? [],
    appData: withFreshTimestamp(extra["appData"]),
  };
  if (editor !== undefined) doc["editorIdentifier"] = editor;
  if (noteType === "plain-text" || noteType === "markdown") {
    doc["preview_plain"] = note.text.slice(0, PREVIEW_LIMIT);
  }
  if (note.trashed === true) doc["trashed"] = true;
  if (note.archived === true) doc["archived"] = true;
  if (note.pinned === true) doc["pinned"] = true;

  const content = await encryptString(JSON.stringify(doc), perItemKey, aad);
  const enc_item_key = await encryptString(await toHex(perItemKey), itemsKey.itemsKey, aad);
  return { content, enc_item_key, items_key_id: itemsKey.uuid };
}

export interface TagReference {
  uuid: string;
  content_type: string;
  /** e.g. "TagToParentTag" for a nested tag's parent; older references omit it. */
  reference_type?: string;
}

export interface DecryptedTag {
  uuid: string;
  title: string;
  references: TagReference[];
  createdAt: string;
  updatedAt: string;
  updated_at_timestamp: number;
  created_at_timestamp: number;
}

export async function decryptTag(
  item: EncryptedItemInput,
  itemsKeyByUuid: Map<string, Uint8Array>,
): Promise<DecryptedTag> {
  const keyId = item.items_key_id;
  if (keyId === undefined || keyId === null || keyId === "") {
    throw new Error(`Tag ${item.uuid} has no items_key_id`);
  }
  const itemsKey = itemsKeyByUuid.get(keyId);
  if (itemsKey === undefined) {
    throw new Error(`Unknown items_key ${keyId} for tag ${item.uuid}`);
  }
  const perItemKey = await fromHex(await decryptString(item.enc_item_key, itemsKey, item.uuid));
  const json = await decryptString(item.content, perItemKey, item.uuid);
  const doc = parseDecryptedContent<{ title?: string; references?: unknown }>(json, "tag", item.uuid);
  return {
    uuid: item.uuid,
    title: doc.title ?? "",
    references: parseTagReferences(doc.references),
    createdAt: item.created_at ?? "",
    updatedAt: item.updated_at ?? "",
    created_at_timestamp: item.created_at_timestamp ?? 0,
    updated_at_timestamp: item.updated_at_timestamp ?? 0,
  };
}

export interface EncryptedTagPayload {
  content: string;
  enc_item_key: string;
  items_key_id: string;
}

export async function encryptTag(
  tag: { uuid: string; title: string; references: TagReference[] },
  itemsKey: { uuid: string; itemsKey: Uint8Array },
): Promise<EncryptedTagPayload> {
  const perItemKey = await generateItemsKeyRaw();
  // Same AAD rule as notes: {u, v} only, or the official app discards the item.
  const aad = { u: tag.uuid, v: PROTOCOL };
  const doc = {
    title: tag.title,
    references: tag.references,
    appData: { [SN_APP_DOMAIN]: { client_updated_at: new Date().toISOString() } },
  };
  const content = await encryptString(JSON.stringify(doc), perItemKey, aad);
  const enc_item_key = await encryptString(await toHex(perItemKey), itemsKey.itemsKey, aad);
  return { content, enc_item_key, items_key_id: itemsKey.uuid };
}

/**
 * Super notes store a Lexical document as JSON. Plain text handed to a Super
 * note is wrapped in the minimal root > paragraph > text document the editor
 * accepts; text that already is such a document passes through untouched.
 */
export function normalizeSuperText(text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  const root = isRecord(parsed) && isRecord(parsed["root"]) ? parsed["root"] : undefined;
  if (root !== undefined && root["type"] === "root" && Array.isArray(root["children"])) {
    return text;
  }
  return JSON.stringify({
    root: {
      children: [
        {
          children: [
            {
              detail: 0,
              format: 0,
              mode: "normal",
              style: "",
              text,
              type: "text",
              version: 1,
            },
          ],
          direction: "ltr",
          format: "",
          indent: 0,
          type: "paragraph",
          version: 1,
        },
      ],
      direction: "ltr",
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  });
}
