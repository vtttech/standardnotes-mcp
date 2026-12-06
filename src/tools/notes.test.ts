import { describe, expect, it, vi } from "vitest";
import type { SnClient } from "../sn/client.js";
import type { Note, NoteSummary } from "../sn/types.js";
import { registerNoteHandlers } from "./notes.js";

function summary(over: Partial<NoteSummary> = {}): NoteSummary {
  return {
    uuid: "11111111-1111-4111-8111-111111111111",
    title: "t",
    updatedAt: "2026-04-15T00:00:00Z",
    preview: "preview text",
    trashed: false,
    protected: false,
    locked: false,
    noteType: "plain-text",
    ...over,
  };
}

function fullNote(over: Partial<Note> = {}): Note {
  return {
    uuid: "11111111-1111-4111-8111-111111111111",
    title: "t",
    text: "body",
    createdAt: "2026-04-14T00:00:00Z",
    updatedAt: "2026-04-15T00:00:00Z",
    trashed: false,
    protected: false,
    locked: false,
    tags: [],
    noteType: "plain-text",
    ...over,
  };
}

function fakeClient(): SnClient {
  return {
    entitlement: vi.fn(() => ({ plan: "paid" as const, roles: ["PRO_USER"] })),
    listNotes: vi.fn(async () => []),
    searchNotes: vi.fn(async () => ({ hits: [], totalCount: 0, nextCursor: null })),
    getNote: vi.fn(async () => null),
    createNote: vi.fn(async () => "11111111-1111-4111-8111-111111111111"),
    createNotesBatch: vi.fn(async () => [
      {
        uuid: "11111111-1111-4111-8111-111111111111",
        title: "t",
      },
    ]),
    updateNotesBatch: vi.fn(async () => ({
      updated: ["11111111-1111-4111-8111-111111111111"],
      failed: [],
    })),
    deleteNotesBatch: vi.fn(async () => ({
      deleted: ["11111111-1111-4111-8111-111111111111"],
      failed: [],
    })),
    updateNote: vi.fn(async () => ({
      previousSizeInBytes: 4,
      currentSizeInBytes: 8,
    })),
    appendNote: vi.fn(async () => ({
      previousSizeInBytes: 4,
      currentSizeInBytes: 12,
    })),
    replaceInNote: vi.fn(async () => ({
      previousSizeInBytes: 4,
      currentSizeInBytes: 6,
      totalReplacements: 2,
      perReplacement: [{ find: "a", count: 2 }],
    })),
    getSection: vi.fn(async () => "section body"),
    getOutline: vi.fn(async () => [
      { level: 1, title: "H", path: ["H"] },
    ]),
    deleteNote: vi.fn(async () => undefined),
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
    listTags: vi.fn(async () => []),
    getTag: vi.fn(async () => null),
    createTag: vi.fn(async () => "22222222-2222-4222-8222-222222222222"),
    updateTag: vi.fn(async () => undefined),
    deleteTag: vi.fn(async () => undefined),
    attachTag: vi.fn(async () => undefined),
    detachTag: vi.fn(async () => undefined),
    sync: vi.fn(async () => ({
      notes: 0,
      tags: 0,
      syncedAt: "2026-04-15T00:00:00Z",
    })),
  };
}

describe("tool input validation", () => {
  it("notes_list applies defaults", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_list({});
    expect(c.listNotes).toHaveBeenCalledWith({
      limit: 25,
      offset: 0,
      includeTrashed: false,
      includeDescendants: false,
    });
  });

  it("notes_list rejects limit > 200", async () => {
    const h = registerNoteHandlers(fakeClient());
    await expect(h.notes_list({ limit: 500 })).rejects.toThrow();
  });

  it("notes_list forwards includeDescendants to the client", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_list({ tag: "Knowledge Base", includeDescendants: true });
    expect(c.listNotes).toHaveBeenCalledWith({
      limit: 25,
      offset: 0,
      includeTrashed: false,
      tag: "Knowledge Base",
      includeDescendants: true,
    });
  });

  it("notes_list rejects a non-boolean includeDescendants", async () => {
    const h = registerNoteHandlers(fakeClient());
    await expect(
      h.notes_list({ includeDescendants: "yes" as unknown as boolean }),
    ).rejects.toThrow();
  });

  it("notes_get rejects non-uuid", async () => {
    const h = registerNoteHandlers(fakeClient());
    await expect(h.notes_get({ uuid: "nope" })).rejects.toThrow();
  });

  it("notes_update requires at least one field", async () => {
    const h = registerNoteHandlers(fakeClient());
    await expect(
      h.notes_update({ uuid: "11111111-1111-4111-8111-111111111111" }),
    ).rejects.toThrow();
  });

  it("notes_delete defaults permanent=false", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_delete({ uuid: "11111111-1111-4111-8111-111111111111" });
    expect(c.deleteNote).toHaveBeenCalledWith(
      "11111111-1111-4111-8111-111111111111",
      false,
    );
  });

  it("notes_create syncs after create", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_create({ title: "t", text: "body" });
    expect(c.sync).toHaveBeenCalled();
  });

  it("notes_create forwards tags", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    const tagUuid = "22222222-2222-4222-8222-222222222222";
    await h.notes_create({ title: "t", text: "body", tags: [tagUuid] });
    expect(c.createNote).toHaveBeenCalledWith({
      title: "t",
      text: "body",
      tags: [tagUuid],
    });
  });

  it("notes_create rejects malformed tag uuid", async () => {
    const h = registerNoteHandlers(fakeClient());
    await expect(
      h.notes_create({ title: "t", text: "body", tags: ["nope"] }),
    ).rejects.toThrow();
  });

  it("notes_list forwards tag filter", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_list({ tag: "Recettes" });
    expect(c.listNotes).toHaveBeenCalledWith(
      expect.objectContaining({ tag: "Recettes" }),
    );
  });

  it("notes_create_many rejects empty array", async () => {
    const h = registerNoteHandlers(fakeClient());
    await expect(h.notes_create_many({ notes: [] })).rejects.toThrow();
  });

  it("notes_create_many forwards inputs", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    const res = await h.notes_create_many({
      notes: [
        { title: "a", text: "A" },
        { title: "b", text: "B" },
      ],
    });
    expect(c.createNotesBatch).toHaveBeenCalled();
    expect(res).toEqual({
      created: [
        {
          uuid: "11111111-1111-4111-8111-111111111111",
          title: "t",
        },
      ],
    });
  });

  it("notes_stats calls client.stats", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    const res = await h.notes_stats({});
    expect(c.stats).toHaveBeenCalled();
    expect(res).toMatchObject({ notes: { total: 0 } });
  });

  it("notes_update accepts tags-only change", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_update({
      uuid: "11111111-1111-4111-8111-111111111111",
      tags: [],
    });
    expect(c.updateNote).toHaveBeenCalled();
  });
});

// The user-facing protection policy. The protocol layer reports flags
// faithfully — these tests pin the *behavior* the tool layer must enforce:
// protected = invisible (dropped from listings, "not found" everywhere, no
// placeholder that confirms it exists), locked = edit-lock only (reads pass
// through, writes refused). The client already hides protected notes; these
// pin the tool layer's second line of defence.
describe("protected/locked enforcement", () => {
  const uuid = "11111111-1111-4111-8111-111111111111";

  it("notes_list drops protected notes entirely and leaves locked notes intact", async () => {
    const c = fakeClient();
    (c.listNotes as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      summary({ uuid, title: "Secret", preview: "very sensitive", protected: true }),
      summary({
        uuid: "22222222-2222-4222-8222-222222222222",
        title: "Recipe",
        preview: "flour, eggs",
        locked: true,
      }),
    ]);
    const h = registerNoteHandlers(c);
    const result = await h.notes_list({}) as NoteSummary[];
    expect(result).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain(uuid);
    expect(result[0]).toMatchObject({
      title: "Recipe",
      preview: "flour, eggs",
      locked: true,
    });
  });

  it("notes_search drops protected hits the same way notes_list does", async () => {
    const c = fakeClient();
    (c.searchNotes as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      hits: [
        {
          ...summary({
            uuid,
            title: "Secret",
            preview: "very sensitive",
            protected: true,
          }),
          matches: [{ snippet: "very sensitive context", index: 0 }],
          totalMatches: 1,
          truncated: false,
        },
      ],
      totalCount: 1,
      nextCursor: null,
    });
    const h = registerNoteHandlers(c);
    const result = (await h.notes_search({ query: "x" })) as {
      hits: Array<NoteSummary & { matches: unknown[] }>;
    };
    expect(result.hits).toHaveLength(0);
    expect(JSON.stringify(result)).not.toMatch(/Secret|sensitive/);
  });

  it("notes_get refuses to surface the body of a protected note", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      fullNote({ protected: true }),
    );
    const h = registerNoteHandlers(c);
    await expect(h.notes_get({ uuid })).rejects.toThrow(/not found/i);
  });

  it("notes_get returns the body of a locked note (locked = read-only, not hidden)", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      fullNote({ locked: true, text: "recipe body" }),
    );
    const h = registerNoteHandlers(c);
    const result = await h.notes_get({ uuid, format: "full" }) as Note;
    expect(result.text).toBe("recipe body");
    expect(result.locked).toBe(true);
  });

  it("notes_update refuses to write a protected note (without calling updateNote)", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      fullNote({ protected: true }),
    );
    const h = registerNoteHandlers(c);
    await expect(
      h.notes_update({ uuid, text: "tampered" }),
    ).rejects.toThrow(/not found/i);
    expect(c.updateNote).not.toHaveBeenCalled();
  });

  it("notes_update refuses to write a locked note (without calling updateNote)", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      fullNote({ locked: true }),
    );
    const h = registerNoteHandlers(c);
    await expect(
      h.notes_update({ uuid, text: "tampered" }),
    ).rejects.toThrow(/edit-locked/i);
    expect(c.updateNote).not.toHaveBeenCalled();
  });

  it("notes_delete refuses to delete a protected note (without calling deleteNote)", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      fullNote({ protected: true }),
    );
    const h = registerNoteHandlers(c);
    await expect(h.notes_delete({ uuid })).rejects.toThrow(/not found/i);
    expect(c.deleteNote).not.toHaveBeenCalled();
  });

  it("notes_delete refuses to delete a locked note (without calling deleteNote)", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      fullNote({ locked: true }),
    );
    const h = registerNoteHandlers(c);
    await expect(h.notes_delete({ uuid })).rejects.toThrow(/edit-locked/i);
    expect(c.deleteNote).not.toHaveBeenCalled();
  });
});

describe("surgical edit tools", () => {
  const uuid = "11111111-1111-4111-8111-111111111111";

  it("notes_append passes args through and returns size deltas", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(fullNote());
    const h = registerNoteHandlers(c);
    const res = await h.notes_append({
      uuid,
      content: "new line",
      position: "append",
      section: "Log",
    });
    expect(c.appendNote).toHaveBeenCalledWith({
      uuid,
      content: "new line",
      position: "append",
      section: "Log",
    });
    expect(res).toEqual({
      ok: true,
      previousSizeInBytes: 4,
      currentSizeInBytes: 12,
    });
    expect(c.sync).toHaveBeenCalled();
  });

  it("notes_append defaults position to append", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(fullNote());
    const h = registerNoteHandlers(c);
    await h.notes_append({ uuid, content: "x" });
    expect(c.appendNote).toHaveBeenCalledWith(
      expect.objectContaining({ position: "append" }),
    );
  });

  it("notes_append refuses a locked note", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      fullNote({ locked: true }),
    );
    const h = registerNoteHandlers(c);
    await expect(h.notes_append({ uuid, content: "x" })).rejects.toThrow(
      /edit-locked/i,
    );
    expect(c.appendNote).not.toHaveBeenCalled();
  });

  it("notes_replace_in returns per-rule counts", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(fullNote());
    const h = registerNoteHandlers(c);
    const res = await h.notes_replace_in({
      uuid,
      replacements: [{ find: "a", replace: "b" }],
    });
    expect(c.replaceInNote).toHaveBeenCalledWith({
      uuid,
      replacements: [
        {
          find: "a",
          replace: "b",
          useRegex: false,
          caseSensitive: true,
          replaceAll: true,
        },
      ],
    });
    expect(res).toMatchObject({
      ok: true,
      totalReplacements: 2,
      perReplacement: [{ find: "a", count: 2 }],
    });
  });

  it("notes_update accepts trashed=false (restore) and returns size deltas", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      fullNote({ trashed: true }),
    );
    const h = registerNoteHandlers(c);
    const res = await h.notes_update({ uuid, trashed: false });
    expect(c.updateNote).toHaveBeenCalledWith(
      expect.objectContaining({ uuid, trashed: false }),
    );
    expect(res).toEqual({
      ok: true,
      previousSizeInBytes: 4,
      currentSizeInBytes: 8,
    });
  });

  it("notes_update still rejects an empty patch", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await expect(h.notes_update({ uuid })).rejects.toThrow();
    expect(c.updateNote).not.toHaveBeenCalled();
  });
});

describe("delete confirmation (SN_DELETE_ELICITATION)", () => {
  const uuid = "11111111-1111-4111-8111-111111111111";

  it("cancels the delete when confirmation is declined", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote());
    const h = registerNoteHandlers(c, {
      confirmDelete: async () => false,
    });
    const res = await h.notes_delete({ uuid });
    expect(res).toEqual({ ok: false, cancelled: true });
    expect(c.deleteNote).not.toHaveBeenCalled();
  });

  it("deletes when confirmation is accepted", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote());
    const confirmDelete = vi.fn(async () => true);
    const h = registerNoteHandlers(c, { confirmDelete });
    const res = await h.notes_delete({ uuid });
    expect(confirmDelete).toHaveBeenCalled();
    expect(c.deleteNote).toHaveBeenCalledWith(uuid, false);
    expect(res).toMatchObject({ ok: true });
  });

  it("without confirmDelete, delete stays immediate", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote());
    const h = registerNoteHandlers(c);
    await h.notes_delete({ uuid });
    expect(c.deleteNote).toHaveBeenCalled();
  });
});

describe("batch tools", () => {
  const uuid = "11111111-1111-4111-8111-111111111111";

  it("notes_update_many passes patches through and reports result", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    const res = await h.notes_update_many({
      updates: [{ uuid, archived: true }],
    });
    expect(c.updateNotesBatch).toHaveBeenCalledWith([{ uuid, archived: true }]);
    expect(res).toMatchObject({ ok: true, updated: [uuid], failed: [] });
    expect(c.sync).toHaveBeenCalled();
  });

  it("notes_update_many rejects an empty patch entry", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await expect(h.notes_update_many({ updates: [{ uuid }] })).rejects.toThrow();
    expect(c.updateNotesBatch).not.toHaveBeenCalled();
  });

  it("notes_delete_many respects batch confirmation decline", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c, {
      confirmBatchDelete: async () => false,
    });
    const res = await h.notes_delete_many({ uuids: [uuid] });
    expect(res).toEqual({ ok: false, cancelled: true });
    expect(c.deleteNotesBatch).not.toHaveBeenCalled();
  });

  it("notes_delete_many runs when confirmed and reports failures", async () => {
    const c = fakeClient();
    (c.deleteNotesBatch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      deleted: [uuid],
      failed: [{ uuid: "22222222-2222-4222-8222-222222222222", error: "not found" }],
    });
    const confirmBatchDelete = vi.fn(async () => true);
    const h = registerNoteHandlers(c, { confirmBatchDelete });
    const res = await h.notes_delete_many({
      uuids: [uuid, "22222222-2222-4222-8222-222222222222"],
    });
    expect(confirmBatchDelete).toHaveBeenCalledWith(2, false);
    expect(res).toMatchObject({
      ok: false,
      deleted: [uuid],
      failed: [{ uuid: "22222222-2222-4222-8222-222222222222", error: "not found" }],
    });
  });
});
