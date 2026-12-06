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

describe("email case", () => {
  it("finds a session saved with different capitals", async () => {
    await saveSession("Me@Example.com", { ...session, email: "Me@Example.com" });
    const loaded = await loadSession("me@example.com");
    expect(loaded?.email).toBe("Me@Example.com");
  });

  it("re-saving with different capitals updates the same entry", async () => {
    await saveSession("Me@Example.com", session);
    await saveSession("me@example.com", { ...session, savedAt: "2026-02-02T00:00:00Z" });
    expect(await storedAccounts()).toEqual(["Me@Example.com"]);
    expect((await loadSession("ME@EXAMPLE.COM"))?.savedAt).toBe("2026-02-02T00:00:00Z");
  });

  it("logout works with different capitals", async () => {
    await saveSession("Me@Example.com", session);
    expect(await deleteSession("me@example.com")).toBe(true);
    expect(await storedAccounts()).toEqual([]);
  });

  it("an exact match wins when two entries differ only in case", async () => {
    await saveSession("a@b.co", session);
    store.set(`standardnotes-mcp\u0000A@b.co`, JSON.stringify({ ...session, email: "A@b.co" }));
    expect((await loadSession("A@b.co"))?.email).toBe("A@b.co");
    expect((await loadSession("a@b.co"))?.email).toBe("a@b.co");
  });
});
