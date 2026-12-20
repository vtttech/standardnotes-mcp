import { beforeEach, describe, expect, it, vi } from "vitest";

// In-memory stand-in for the OS keychain: service + account -> secret.
const vault = new Map<string, string>();
const slot = (service: string, account: string): string => `${service}|${account}`;

vi.mock("@napi-rs/keyring/keytar.js", () => ({
  default: {
    getPassword: vi.fn(async (service: string, account: string) => vault.get(slot(service, account)) ?? null),
    setPassword: vi.fn(async (service: string, account: string, secret: string) => {
      vault.set(slot(service, account), secret);
    }),
    deletePassword: vi.fn(async (service: string, account: string) => vault.delete(slot(service, account))),
    findCredentials: vi.fn(async (service: string) => {
      const prefix = `${service}|`;
      const found: Array<{ account: string; password: string }> = [];
      for (const [entry, password] of vault) {
        if (!entry.startsWith(prefix)) continue;
        found.push({ account: entry.slice(prefix.length), password });
      }
      return found;
    }),
  },
}));

import { deleteSession, loadSession, saveSession } from "./session.js";

const sample = {
  serverUrl: "https://example.test",
  email: "a@b.co",
  sessionPayload: { access_token: "t", refresh_token: "r" },
  masterKeyHex: "00".repeat(32),
  keyParams: {},
  savedAt: "2026-01-01T00:00:00Z",
};

beforeEach(() => vault.clear());

describe("session storage", () => {
  it("stores and reads a session back", async () => {
    await saveSession("a@b.co", {
      serverUrl: "https://api.standardnotes.com",
      email: "a@b.co",
      sessionPayload: { access_token: "a", refresh_token: "b" },
      masterKeyHex: "00".repeat(32),
      keyParams: { version: "004" },
      savedAt: new Date().toISOString(),
    });
    const back = await loadSession("a@b.co");
    expect(back?.email).toBe("a@b.co");
    expect(back?.keyParams).toEqual({ version: "004" });
  });

  it("gives null for an account that was never stored", async () => {
    expect(await loadSession("nobody@x.co")).toBeNull();
  });

  it("reports a corrupt entry instead of returning garbage", async () => {
    vault.set(slot("standardnotes-mcp", "corrupt@x.co"), "{not json");
    await expect(loadSession("corrupt@x.co")).rejects.toThrow(/corrupt/);
  });

  it("deletes an entry", async () => {
    await saveSession("a@b.co", sample);
    expect(await deleteSession("a@b.co")).toBe(true);
    expect(await loadSession("a@b.co")).toBeNull();
  });

  it("refuses an empty email", async () => {
    await expect(loadSession("")).rejects.toThrow(/email/);
  });
});