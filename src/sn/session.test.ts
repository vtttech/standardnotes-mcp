import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
const k = (s: string, a: string) => `${s}\u0000${a}`;

vi.mock("@napi-rs/keyring/keytar.js", () => ({
  default: {
    getPassword: vi.fn(async (s: string, a: string) => store.get(k(s, a)) ?? null),
    setPassword: vi.fn(async (s: string, a: string, v: string) => {
      store.set(k(s, a), v);
    }),
    deletePassword: vi.fn(async (s: string, a: string) => store.delete(k(s, a))),
    findCredentials: vi.fn(async (s: string) =>
      [...store.entries()]
        .filter(([key]) => key.startsWith(`${s}\u0000`))
        .map(([key, password]) => ({ account: key.split("\u0000")[1]!, password })),
    ),
  },
}));

import { deleteSession, loadSession, saveSession, storedAccounts } from "./session.js";

const session = {
  serverUrl: "https://example.test",
  email: "a@b.co",
  sessionPayload: { access_token: "t", refresh_token: "r" },
  masterKeyHex: "00".repeat(32),
  keyParams: {},
  savedAt: "2026-01-01T00:00:00Z",
};

beforeEach(() => store.clear());

describe("session storage", () => {
  it("round-trips a session", async () => {
    await saveSession("a@b.co", {
      serverUrl: "https://api.standardnotes.com",
      email: "a@b.co",
      sessionPayload: { access_token: "a", refresh_token: "b" },
      masterKeyHex: "00".repeat(32),
      keyParams: { version: "004" },
      savedAt: new Date().toISOString(),
    });
    const loaded = await loadSession("a@b.co");
    expect(loaded?.email).toBe("a@b.co");
    expect(loaded?.keyParams).toEqual({ version: "004" });
  });

  it("returns null when missing", async () => {
    expect(await loadSession("missing@x.co")).toBeNull();
  });

  it("throws on corrupt payload", async () => {
    store.set(k("standardnotes-mcp", "corrupt@x.co"), "{not json");
    await expect(loadSession("corrupt@x.co")).rejects.toThrow(/corrupt/);
  });

  it("deletes", async () => {
    await saveSession("a@b.co", session);
    expect(await deleteSession("a@b.co")).toBe(true);
    expect(await loadSession("a@b.co")).toBeNull();
  });

  it("rejects empty email", async () => {
    await expect(loadSession("")).rejects.toThrow(/email/);
  });
});

describe("keychain rename migration", () => {
  it("moves a session from the legacy service name on first read", async () => {
    store.set(k("mcp-standardnotes", "a@b.co"), JSON.stringify(session));
    expect(await storedAccounts()).toEqual(["a@b.co"]);
    expect(await loadSession("a@b.co")).toEqual(session);
    expect(store.has(k("standardnotes-mcp", "a@b.co"))).toBe(true);
    expect(store.has(k("mcp-standardnotes", "a@b.co"))).toBe(false);
  });

  it("prefers the new name and logout clears both", async () => {
    store.set(k("standardnotes-mcp", "a@b.co"), JSON.stringify(session));
    store.set(k("mcp-standardnotes", "a@b.co"), "stale");
    expect(await loadSession("a@b.co")).toEqual(session);
    await deleteSession("a@b.co");
    expect(store.size).toBe(0);
  });
});
