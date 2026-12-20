import keytar from "@napi-rs/keyring/keytar.js";

/** Keychain service name for stored sessions. Overridable via KEYCHAIN_SERVICE. */
export const KEYCHAIN_SERVICE = process.env.KEYCHAIN_SERVICE ?? "standardnotes-mcp";

export interface StoredSession {
  serverUrl: string;
  email: string;
  sessionPayload: {
    access_token: string;
    refresh_token: string;
  };
  /** Hex of the 32-byte root master key; needed to decrypt locally after a restart. */
  masterKeyHex: string;
  keyParams: unknown;
  /** Last sync token from the server, for an incremental sync on the next start. */
  syncToken?: string | null;
  savedAt: string;
}

function requireEmail(email: string): void {
  if (email === "") throw new Error("email required");
}

export async function saveSession(email: string, session: StoredSession): Promise<void> {
  requireEmail(email);
  // Store under the existing entry for this address even if its casing differs.
  const account = await resolveAccount(email);
  await keytar.setPassword(KEYCHAIN_SERVICE, account, JSON.stringify(session));
}

/**
 * The keychain entry name stored for this email. Email addresses are
 * case-insensitive but keychain names are not: an entry saved as
 * "Me@example.com" must be found when SN_EMAIL says "me@example.com".
 * An exact match wins; a single one differing only in case is used otherwise.
 * The address sent to Standard Notes is never altered.
 */
export async function resolveAccount(email: string): Promise<string> {
  const wanted = email.trim();
  const known = await storedAccounts();
  if (known.includes(wanted)) return wanted;
  const folded = known.filter((entry) => entry.toLowerCase() === wanted.toLowerCase());
  return folded.length === 1 && folded[0] !== undefined ? folded[0] : wanted;
}

export async function loadSession(email: string): Promise<StoredSession | null> {
  requireEmail(email);
  const raw = await keytar.getPassword(KEYCHAIN_SERVICE, await resolveAccount(email));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSession;
  } catch {
    throw new Error("Stored session is corrupt; run `standardnotes-mcp-login` again.");
  }
}

export async function deleteSession(rawEmail: string): Promise<boolean> {
  const email = await resolveAccount(rawEmail);
  return keytar.deletePassword(KEYCHAIN_SERVICE, email);
}

/** Emails holding a session under the current service name. */
export async function storedAccounts(): Promise<string[]> {
  const current = await keytar.findCredentials(KEYCHAIN_SERVICE);
  return current.map((credential) => credential.account);
}