import { describe, expect, it, vi } from "vitest";
import type { SnClient } from "../sn/client.js";
import { registerLinkHandlers } from "./links.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const HIDDEN = "33333333-3333-4333-8333-333333333333";

function fakeClient() {
  const c = {
    getLinks: vi.fn(async () => ({
      uuid: A,
      title: "a",
      outgoing: [
        { uuid: B, title: "b", protected: false, via: ["wikilink" as const] },
        { uuid: HIDDEN, title: "", protected: true, via: ["wikilink" as const] },
      ],
      backlinks: [],
      unresolved: [],
      ambiguous: [],
    })),
    getNote: vi.fn(async () => ({
      uuid: A,
      title: "a",
      text: "",
      createdAt: "",
      updatedAt: "",
      trashed: false,
      protected: false,
      locked: false,
      archived: false,
      pinned: false,
      tags: [],
      noteType: "markdown" as const,
    })),
    linkNotes: vi.fn(async () => ({
      previousSizeInBytes: 4,
      currentSizeInBytes: 10,
      wikilinkAdded: true,
      nativeLinkAdded: true,
      changed: true,
    })),
    sync: vi.fn(async () => ({
      notes: 1,
      tags: 0,
      syncedAt: "2026-12-10T00:00:00Z",
    })),
  };
  return c as unknown as SnClient & typeof c;
}

describe("notes_links", () => {
  it("lists links and backlinks by default, dropping protected notes", async () => {
    const c = fakeClient();
    const res = await registerLinkHandlers(c).notes_links({ uuid: A });
    expect(c.getLinks).toHaveBeenCalledWith(A);
    expect(res).toMatchObject({ operation: "list", uuid: A });
    expect(res.outgoing.map((l) => l.uuid)).toEqual([B]);
    expect(c.linkNotes).not.toHaveBeenCalled();
  });

  it("needs target for operation=add", async () => {
    const h = registerLinkHandlers(fakeClient());
    await expect(h.notes_links({ operation: "add", uuid: A })).rejects.toThrow(/target/);
  });

  it("adds a link with operation=add, then syncs", async () => {
    const c = fakeClient();
    const res = await registerLinkHandlers(c).notes_links({
      operation: "add",
      uuid: A,
      target: B,
      section: "Related",
    });
    expect(c.linkNotes).toHaveBeenCalledWith({ uuid: A, target: B, section: "Related" });
    expect(c.sync).toHaveBeenCalled();
    expect(res).toMatchObject({ operation: "add", ok: true, changed: true });
  });

  it("says changed=false when the link was already there (issue #40)", async () => {
    const c = fakeClient();
    (c.linkNotes as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      previousSizeInBytes: 4,
      currentSizeInBytes: 4,
      wikilinkAdded: false,
      nativeLinkAdded: false,
      changed: false,
    });
    const res = await registerLinkHandlers(c).notes_links({ operation: "add", uuid: A, target: B });
    expect(res).toMatchObject({ operation: "add", ok: true, changed: false });
  });

  it("refuses to write a locked note", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ...(await c.getNote()), locked: true });
    await expect(
      registerLinkHandlers(c).notes_links({ operation: "add", uuid: A, target: B }),
    ).rejects.toThrow(/locked/);
    expect(c.linkNotes).not.toHaveBeenCalled();
  });

  it("keeps list in read-only mode, but refuses add", async () => {
    const c = fakeClient();
    const h = registerLinkHandlers(c, { readOnly: true });
    await expect(h.notes_links({ uuid: A })).resolves.toMatchObject({ operation: "list" });
    await expect(
      h.notes_links({ operation: "add", uuid: A, target: B }),
    ).rejects.toMatchObject({ reason: "read_only" });
    expect(c.linkNotes).not.toHaveBeenCalled();
  });
});
