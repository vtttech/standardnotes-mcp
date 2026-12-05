import keytar from "@napi-rs/keyring/keytar.js";

/**
 * Keychain service name. Renamed from "mcp-standardnotes" to
 * "standardnotes-mcp" in 3.0.0; sessions stored under the old name are
 * moved over transparently the first time they're read, so nobody has to
 * log in again. An explicit KEYCHAIN_SERVICE disables the migration — the
 * operator chose the name, we don't touch anything else.
 */
const LEGACY_SERVICE = "mcp-standardnotes";
export const KEYCHAIN_SERVICE =
  process.env.KEYCHAIN_SERVICE ?? "standardnotes-mcp";
const MIGRATE = process.env.KEYCHAIN_SERVICE === undefined;

export interface StoredSession {
  serverUrl: string;
  email: string;
  sessionPayload: {
    access_token: string;
    refresh_token: string;
  };
  /** Hex-encoded 32-byte root master key. Required for local decryption on resume. */
  masterKeyHex: string;
  keyParams: unknown;
  /** Last sync_token from the server, used to incremental-sync on restart. */
  syncToken?: string | null;
  savedAt: string;
}

export async function saveSession(
  email: string,
  session: StoredSession,
): Promise<void> {
  if (!email) throw new Error("email required");
  await keytar.setPassword(KEYCHAIN_SERVICE, email, JSON.stringify(session));
}

/** Read the session, moving it from the legacy service name if needed. */
async function readRaw(email: string): Promise<string | null> {
  const raw = await keytar.getPassword(KEYCHAIN_SERVICE, email);
  if (raw || !MIGRATE) return raw;
  const legacy = await keytar.getPassword(LEGACY_SERVICE, email);
  if (!legacy) return null;
  await keytar.setPassword(KEYCHAIN_SERVICE, email, legacy);
  await keytar.deletePassword(LEGACY_SERVICE, email);
  return legacy;
}

export async function loadSession(
  email: string,
): Promise<StoredSession | null> {
  if (!email) throw new Error("email required");
  const raw = await readRaw(email);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSession;
  } catch {
    throw new Error("Stored session is corrupt; run `standardnotes-mcp-login` again.");
  }
}

export async function deleteSession(email: string): Promise<boolean> {
  const deleted = await keytar.deletePassword(KEYCHAIN_SERVICE, email);
  const legacyDeleted = MIGRATE
    ? await keytar.deletePassword(LEGACY_SERVICE, email)
    : false;
  return deleted || legacyDeleted;
}

/** Emails with a stored session, under the current or legacy service name. */
export async function storedAccounts(): Promise<string[]> {
  const current = await keytar.findCredentials(KEYCHAIN_SERVICE);
  const legacy = MIGRATE ? await keytar.findCredentials(LEGACY_SERVICE) : [];
  return [...new Set([...current, ...legacy].map((c) => c.account))];
}
