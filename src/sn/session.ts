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
  // Save over an existing entry that differs only in case, so one account
  // never ends up with two keychain entries.
  await keytar.setPassword(KEYCHAIN_SERVICE, await resolveAccount(email), JSON.stringify(session));
}

/**
 * The keychain entry name actually stored for this email. Emails are not
 * case-sensitive, but keychain entry names are: a session saved at login as
 * "Me@example.com" must still be found when SN_EMAIL says "me@example.com".
 * An exact match wins; otherwise the one stored entry that differs only in
 * case is used. The email sent to Standard Notes is never changed.
 */
export async function resolveAccount(email: string): Promise<string> {
  const wanted = email.trim();
  const accounts = await storedAccounts();
  if (accounts.includes(wanted)) return wanted;
  const matches = accounts.filter((a) => a.toLowerCase() === wanted.toLowerCase());
  return matches.length === 1 && matches[0] ? matches[0] : wanted;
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
  const raw = await readRaw(await resolveAccount(email));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSession;
  } catch {
    throw new Error("Stored session is corrupt; run `standardnotes-mcp-login` again.");
  }
}

export async function deleteSession(rawEmail: string): Promise<boolean> {
  const email = await resolveAccount(rawEmail);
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
