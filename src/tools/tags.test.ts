import { describe, expect, it, vi } from "vitest";
import type { SnClient } from "../sn/client.js";
import { registerTagHandlers } from "./tags.js";

const UUIDS = {
  note: "11111111-1111-4111-8111-111111111111",
  tag: "22222222-2222-4222-8222-222222222222",
  child: "33333333-3333-4333-8333-333333333333",
  target: "44444444-4444-4444-8444-444444444444",
  parent: "55555555-5555-4555-8555-555555555555",
};

function fakeClient(): SnClient {
  return {
    entitlement: vi.fn(() => ({ plan: "paid" as const, roles: ["PRO_USER"] })),
    listNotes: vi.fn(async () => []),
    stats: vi.fn(async () => ({
      notes: { total: 0, active: 0, trashed: 0 },
      tags: 0,
      byNoteType: {},
      totalTextBytes: 0,
      averageTextBytes: 0,
      largest: null,
      oldest: null,
      newest: null,
    })),
    searchNotes: vi.fn(async () => []),
    getNote: vi.fn(async () => null),
    createNote: vi.fn(async () => UUIDS.note),
    createNotesBatch: vi.fn(async () => []),
    updateNote: vi.fn(async () => undefined),
    deleteNote: vi.fn(async () => undefined),
    listTags: vi.fn(async () => []),
    getTag: vi.fn(async () => null),
    createTag: vi.fn(async () => UUIDS.tag),
    updateTag: vi.fn(async () => undefined),
    deleteTag: vi.fn(async () => undefined),
    attachTag: vi.fn(async () => undefined),
    detachTag: vi.fn(async () => undefined),
    sync: vi.fn(async () => ({ notes: 3, tags: 2, syncedAt: "2026-04-15T00:00:00Z" })),
  };
}

describe("tag tool input validation", () => {
  it("rejects an empty title on create", async () => {
    await expect(registerTagHandlers(fakeClient()).tags_create({ title: "" })).rejects.toThrow();
  });

  it("rejects a title longer than 256 chars on create", async () => {
    await expect(
      registerTagHandlers(fakeClient()).tags_create({ title: "x".repeat(257) }),
    ).rejects.toThrow();
  });

  it("rejects a malformed uuid on update", async () => {
    await expect(
      registerTagHandlers(fakeClient()).tags_update({ uuid: "not-a-uuid", title: "x" }),
    ).rejects.toThrow();
  });

  it("rejects a malformed parent uuid on create", async () => {
    await expect(
      registerTagHandlers(fakeClient()).tags_create({ title: "child", parent: "not-a-uuid" }),
    ).rejects.toThrow();
  });

  it("requires at least one of title or parent on update", async () => {
    await expect(
      registerTagHandlers(fakeClient()).tags_update({ uuid: UUIDS.target }),
    ).rejects.toThrow(/at least one of title or parent/);
  });
});

describe("tag tool behaviour", () => {
  it("triggers a post-create sync", async () => {
    const client = fakeClient();
    await registerTagHandlers(client).tags_create({ title: "work" });
    expect(client.sync).toHaveBeenCalled();
  });

  it("sync reports the client's counts", async () => {
    const client = fakeClient();
    const result = await registerTagHandlers(client).sync({});
    expect(result).toEqual({ notes: 3, tags: 2, syncedAt: "2026-04-15T00:00:00Z" });
  });

  it("forwards an optional parent uuid to createTag", async () => {
    const client = fakeClient();
    await registerTagHandlers(client).tags_create({ title: "child", parent: UUIDS.parent });
    expect(client.createTag).toHaveBeenCalledWith({ title: "child", parent: UUIDS.parent });
  });

  it("re-parents with parent alone (no rename)", async () => {
    const client = fakeClient();
    await registerTagHandlers(client).tags_update({ uuid: UUIDS.target, parent: UUIDS.parent });
    expect(client.updateTag).toHaveBeenCalledWith({ uuid: UUIDS.target, parent: UUIDS.parent });
  });

  it("detaches to the top level with parent: null", async () => {
    const client = fakeClient();
    await registerTagHandlers(client).tags_update({ uuid: UUIDS.target, parent: null });
    expect(client.updateTag).toHaveBeenCalledWith({ uuid: UUIDS.target, parent: null });
  });
});
