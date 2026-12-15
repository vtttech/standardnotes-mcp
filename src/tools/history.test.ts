import { describe, expect, it, vi } from "vitest";
import type { SnClient } from "../sn/client.js";
import { registerHistoryHandlers } from "./history.js";

const NOTE = "11111111-1111-4111-8111-111111111111";
const REV = "22222222-2222-4222-8222-222222222222";

function fakeClient(free = false) {
  const c = {
    entitlement: vi.fn(() =>
      free
        ? { plan: "free" as const, roles: ["CORE_USER"] }
        : { plan: "paid" as const, roles: ["PRO_USER"] },
    ),
    listNoteRevisions: vi.fn(async () => [
      { uuid: REV, createdAt: "2026-12-09T00:00:00Z", updatedAt: "2026-12-09T00:00:00Z" },
    ]),
    getNoteRevision: vi.fn(async () => ({
      revisionUuid: REV,
      noteUuid: NOTE,
      title: "t",
      text: "old text",
      noteType: "markdown" as const,
      revisionCreatedAt: "2026-12-09T00:00:00Z",
    })),
    restoreNoteRevision: vi.fn(async () => ({
      previousSizeInBytes: 8,
      currentSizeInBytes: 4,
    })),
    sync: vi.fn(async () => ({
      notes: 1,
      tags: 0,
      syncedAt: "2026-12-10T00:00:00Z",
    })),
  };
  return c as unknown as SnClient & typeof c;
}

describe("notes_revisions", () => {
  it("lists a note's versions by default", async () => {
    const c = fakeClient();
    const res = await registerHistoryHandlers(c).notes_revisions({ uuid: NOTE });
    expect(c.listNoteRevisions).toHaveBeenCalledWith(NOTE);
    expect(res).toMatchObject({ operation: "list", uuid: NOTE, count: 1 });
    expect(res.revisions).toHaveLength(1);
    // requiredRole is an entitlement label the server keeps to itself.
    expect(Object.keys(res.revisions[0]!)).toEqual(["uuid", "createdAt", "updatedAt"]);
  });

  it("tells free accounts that only recent versions are kept", async () => {
    const res = await registerHistoryHandlers(fakeClient(true)).notes_revisions({ uuid: NOTE });
    expect(res.notice).toMatch(/recent revisions/);
  });

  it("reads one version with operation=get", async () => {
    const c = fakeClient();
    const res = await registerHistoryHandlers(c).notes_revisions({ operation: "get", uuid: NOTE, revisionUuid: REV });
    expect(c.getNoteRevision).toHaveBeenCalledWith(NOTE, REV);
    expect(res).toMatchObject({ operation: "get", text: "old text" });
  });

  it("needs revisionUuid for get and restore", async () => {
    const h = registerHistoryHandlers(fakeClient());
    await expect(h.notes_revisions({ operation: "get", uuid: NOTE })).rejects.toThrow(/revisionUuid/);
    await expect(h.notes_revisions({ operation: "restore", uuid: NOTE })).rejects.toThrow(/revisionUuid/);
  });

  it("restores with operation=restore, then syncs", async () => {
    const c = fakeClient();
    const res = await registerHistoryHandlers(c).notes_revisions({
      operation: "restore",
      uuid: NOTE,
      revisionUuid: REV,
    });
    expect(c.restoreNoteRevision).toHaveBeenCalledWith(NOTE, REV);
    expect(c.sync).toHaveBeenCalled();
    expect(res).toMatchObject({ operation: "restore", ok: true, revisionUuid: REV });
  });

  it("keeps list and get in read-only mode, but refuses restore", async () => {
    const c = fakeClient();
    const h = registerHistoryHandlers(c, { readOnly: true });
    await expect(h.notes_revisions({ uuid: NOTE })).resolves.toMatchObject({ count: 1 });
    await expect(
      h.notes_revisions({ operation: "get", uuid: NOTE, revisionUuid: REV }),
    ).resolves.toMatchObject({ text: "old text" });
    await expect(
      h.notes_revisions({ operation: "restore", uuid: NOTE, revisionUuid: REV }),
    ).rejects.toMatchObject({ reason: "read_only" });
    expect(c.restoreNoteRevision).not.toHaveBeenCalled();
  });
});
