import { beforeEach, describe, expect, it, vi } from "vitest";

// A real client over the encrypted fixture vault, with HTTP sync and the
// keychain mocked, and decryptNote spied on to count what each sync decrypts.
const { syncMock, loadSessionMock, decryptNoteSpy } = vi.hoisted(() => ({
  syncMock: vi.fn(),
  loadSessionMock: vi.fn(),
  decryptNoteSpy: vi.fn(),
}));

vi.mock("./http.js", async () => {
  const actual = await vi.importActual<typeof import("./http.js")>("./http.js");
  return { ...actual, sync: syncMock };
});

vi.mock("./session.js", () => ({
  loadSession: loadSessionMock,
  saveSession: vi.fn(),
  deleteSession: vi.fn(),
}));

vi.mock("./protocol004.js", async () => {
  const actual = await vi.importActual<typeof import("./protocol004.js")>("./protocol004.js");
  decryptNoteSpy.mockImplementation(actual.decryptNote);
  return { ...actual, decryptNote: decryptNoteSpy };
});

import { createClientFromSession } from "./client.js";
import { buildVault, uuid } from "./__fixtures__/vault.js";

const A = uuid(201);
const B = uuid(202);
const C = uuid(203);

async function setup() {
  const vault = await buildVault({
    notes: [
      { uuid: A, title: "A", text: "a" },
      { uuid: B, title: "B", text: "b" },
      { uuid: C, title: "C", text: "c" },
    ],
  });
  const responses: Array<{ retrieved_items: Array<Record<string, unknown>> }> = [];
  syncMock.mockImplementation(async (cfg: unknown, params: { items?: unknown[] }) => {
    const res = (await vault.sync(cfg, params)) as { retrieved_items: Array<Record<string, unknown>> };
    responses.push(res);
    return res;
  });
  loadSessionMock.mockResolvedValue(vault.session);
  const client = await createClientFromSession({ serverUrl: "https://example.test", email: "a@b.co" });
  return { client, vault, responses };
}

beforeEach(() => {
  syncMock.mockReset();
  loadSessionMock.mockReset();
  decryptNoteSpy.mockClear();
});

describe("sync decrypts only what changed", () => {
  it("decrypts every note on the first sync", async () => {
    await setup();
    expect(decryptNoteSpy).toHaveBeenCalledTimes(3);
  });

  it("decrypts nothing when nothing changed", async () => {
    const { client } = await setup();
    decryptNoteSpy.mockClear();
    await client.sync();
    expect(decryptNoteSpy).not.toHaveBeenCalled();
    expect((await client.getNote(A))?.text).toBe("a");
  });

  it("decrypts only the note that changed since the last sync", async () => {
    const { client } = await setup();
    await client.appendNote({ uuid: B, content: "more", position: "append" });
    decryptNoteSpy.mockClear();
    await client.sync();
    expect(decryptNoteSpy).toHaveBeenCalledTimes(1);
    expect((await client.getNote(B))?.text).toBe("b\n\nmore");
    expect((await client.getNote(A))?.text).toBe("a");
  });

  it("still drops notes deleted elsewhere", async () => {
    const { client, vault } = await setup();
    vault.deleteRemotely(C);
    await client.sync();
    expect(await client.getNote(C)).toBeNull();
    expect((await client.getNote(A))?.text).toBe("a");
  });

  it("decrypts everything again when an items key changes", async () => {
    const { client, responses } = await setup();
    const key = responses[0]!.retrieved_items.find((i) => i.content_type === "SN|ItemsKey")!;
    syncMock.mockImplementationOnce(async () => ({
      retrieved_items: [key],
      saved_items: [],
      conflicts: [],
      sync_token: "t2",
    }));
    decryptNoteSpy.mockClear();
    await client.sync();
    expect(decryptNoteSpy).toHaveBeenCalledTimes(3);
  });
});
