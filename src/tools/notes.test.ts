import { describe, expect, it, vi } from "vitest";
import type { SnClient } from "../sn/client.js";
import type { Note, NoteSummary } from "../sn/types.js";
import { createInput, createToolInput, registerNoteHandlers } from "./notes.js";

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
      preview: true,
    });
  });

  it("notes_list can drop previews for a bulk listing", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_list({ limit: 150, preview: false });
    expect(c.listNotes).toHaveBeenCalledWith(expect.objectContaining({ limit: 150, preview: false }));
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
      preview: true,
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

  it("notes_create opens the new note in a plugin editor, without a follow-up update", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    const res = await h.notes_create({ title: "t", text: "body", editor: "frontmatter-md-editor" });
    expect(c.createNote).toHaveBeenCalledWith({
      title: "t",
      text: "body",
      editor: "frontmatter-md-editor",
    });
    expect(res).toMatchObject({ editor: "frontmatter-md-editor" });
    expect(c.updateNote).not.toHaveBeenCalled();
  });

  it("notes_create refuses editor with noteType, with rows, or a bad identifier", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await expect(
      h.notes_create({ title: "t", editor: "frontmatter-md-editor", noteType: "markdown" }),
    ).rejects.toThrow(/noteType .* or editor/);
    await expect(
      h.notes_create({ title: "t", editor: "frontmatter-md-editor", rows: [["x"]] }),
    ).rejects.toThrow(/spreadsheet/);
    await expect(h.notes_create({ title: "t", editor: "not an id" })).rejects.toThrow(/editor identifier/);
    expect(c.createNote).not.toHaveBeenCalled();
  });

  it("notes_create passes each editor through in a batch, and can't mix the list with one", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_create({
      notes: [
        { title: "A", editor: "frontmatter-md-editor" },
        { title: "B", noteType: "markdown" },
      ],
    });
    const inputs = (c.createNotesBatch as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(inputs[0]).toMatchObject({ title: "A", editor: "frontmatter-md-editor" });
    expect(inputs[1]).toMatchObject({ title: "B", noteType: "markdown" });
    await expect(
      h.notes_create({ editor: "frontmatter-md-editor", notes: [{ title: "C" }] }),
    ).rejects.toMatchObject({ reason: "invalid_input" });
  });

  it("notes_search forwards titleOnly and exactTitle", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_search({ query: "Journal 2026-12-09", titleOnly: true, exactTitle: true });
    expect(c.searchNotes).toHaveBeenCalledWith(
      expect.objectContaining({ query: "Journal 2026-12-09", titleOnly: true, exactTitle: true }),
    );
  });

  it("notes_search asks for a single snippet unless told otherwise", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_search({ query: "x" });
    expect(c.searchNotes).toHaveBeenCalledWith(expect.objectContaining({ maxMatchesPerHit: 1 }));
    await h.notes_search({ query: "x", maxMatchesPerHit: 5 });
    expect(c.searchNotes).toHaveBeenLastCalledWith(expect.objectContaining({ maxMatchesPerHit: 5 }));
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

  it("notes_update accepts a tags-only replace when replaceTags=true", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_update({
      uuid: "11111111-1111-4111-8111-111111111111",
      tags: [],
      replaceTags: true,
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
describe("notes_frontmatter", () => {
  const uuid = "11111111-1111-4111-8111-111111111111";
  const uuid2 = "22222222-2222-4222-8222-222222222222";
  const uuid3 = "33333333-3333-4333-8333-333333333333";

  /** Notes whose text is the given frontmatter block; null = missing note. */
  function withNotes(texts: Record<string, string | null>, failing: string[] = []) {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockImplementation(async (id: string) => {
      const text = texts[id];
      if (text === null || text === undefined) return null;
      return fullNote({ uuid: id, title: id, text });
    });
    const updateFrontmatter = vi.fn(async ({ uuid: id }: { uuid: string }) => {
      if (failing.includes(id)) throw new Error("boom");
      return { previousSizeInBytes: 1, currentSizeInBytes: 1, frontmatter: { status: "done" } };
    });
    (c as unknown as Record<string, unknown>).updateFrontmatter = updateFrontmatter;
    return { c, updateFrontmatter };
  }

  const doc = "---\nstatus: draft\n---\n\nbody";

  it("sets the same key and value on several notes in one call", async () => {
    const { c, updateFrontmatter } = withNotes({ [uuid]: doc, [uuid2]: doc });
    const h = registerNoteHandlers(c);
    const res = (await h.notes_frontmatter({
      uuids: [uuid, uuid2],
      operation: "set",
      key: "status",
      value: "done",
    })) as { ok: boolean; count: number; results: Array<{ uuid: string; ok: boolean }> };
    expect(updateFrontmatter).toHaveBeenCalledTimes(2);
    expect(updateFrontmatter).toHaveBeenCalledWith({ uuid, operation: "set", key: "status", value: "done" });
    expect(c.sync).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    expect(res.count).toBe(2);
    expect(res.results.map((r) => r.ok)).toEqual([true, true]);
  });

  it("reports a failing note without stopping the rest", async () => {
    const { c, updateFrontmatter } = withNotes({ [uuid]: doc, [uuid2]: doc, [uuid3]: doc }, [uuid3]);
    const res = (await registerNoteHandlers(c).notes_frontmatter({
      uuids: [uuid, uuid3, uuid2],
      operation: "set",
      key: "focus",
      value: "deep work",
    })) as { ok: boolean; results: Array<{ uuid: string; ok: boolean; error?: string }> };
    expect(updateFrontmatter).toHaveBeenCalledTimes(3);
    expect(res.ok).toBe(false);
    expect(res.results).toEqual([
      { uuid, ok: true },
      { uuid: uuid3, ok: false, error: "boom" },
      { uuid: uuid2, ok: true },
    ]);
  });

  it("treats a missing note as one failed entry", async () => {
    const { c } = withNotes({ [uuid]: doc, [uuid2]: null });
    const res = (await registerNoteHandlers(c).notes_frontmatter({
      uuids: [uuid, uuid2],
      operation: "delete",
      key: "status",
    })) as { ok: boolean; results: Array<{ ok: boolean; error?: string }> };
    expect(res.ok).toBe(false);
    expect(res.results[0]).toEqual({ uuid, ok: true });
    expect(res.results[1]?.error).toMatch(/not found/);
  });

  it("reads one key from several notes without syncing", async () => {
    const { c, updateFrontmatter } = withNotes({ [uuid]: doc, [uuid2]: "---\nstatus: active\n---\n\nx" });
    const res = (await registerNoteHandlers(c).notes_frontmatter({
      uuids: [uuid, uuid2],
      operation: "get",
      key: "status",
    })) as { ok: boolean; results: Array<{ uuid: string; value: unknown; exists: boolean }> };
    expect(res.ok).toBe(true);
    expect(res.results.map((r) => r.value)).toEqual(["draft", "active"]);
    expect(res.results.map((r) => r.exists)).toEqual([true, true]);
    expect(updateFrontmatter).not.toHaveBeenCalled();
    expect(c.sync).not.toHaveBeenCalled();
  });

  it("keeps the single-note shapes unchanged", async () => {
    const { c } = withNotes({ [uuid]: doc });
    const h = registerNoteHandlers(c);
    await expect(
      h.notes_frontmatter({ uuid, operation: "get", key: "status" }),
    ).resolves.toEqual({ uuid, key: "status", exists: true, value: "draft" });
    await expect(h.notes_frontmatter({ uuid, operation: "get" })).resolves.toEqual({
      uuid,
      frontmatter: { status: "draft" },
    });
    await expect(
      h.notes_frontmatter({ uuid, operation: "set", key: "status", value: "done" }),
    ).resolves.toMatchObject({ ok: true, uuid, key: "status" });
  });

  it("refuses a list mixed with one note, and needs a note at all", async () => {
    const { c } = withNotes({ [uuid]: doc });
    const h = registerNoteHandlers(c);
    await expect(
      h.notes_frontmatter({ uuid, uuids: [uuid2], operation: "get" }),
    ).rejects.toMatchObject({ reason: "invalid_input" });
    await expect(h.notes_frontmatter({ operation: "get" })).rejects.toThrow(/uuid/);
    await expect(h.notes_frontmatter({ uuids: [], operation: "get" })).rejects.toThrow();
  });
});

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

const decline = async () => ({ proceed: false as const, result: { ok: false, cancelled: true } });
const accept = async () => ({ proceed: true as const });

describe("delete confirmation (SN_DELETE_CONFIRM)", () => {
  const uuid = "11111111-1111-4111-8111-111111111111";

  it("cancels the delete when confirmation is declined", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote());
    const h = registerNoteHandlers(c, { guardDelete: decline });
    const res = await h.notes_delete({ uuid });
    expect(res).toEqual({ ok: false, cancelled: true });
    expect(c.deleteNote).not.toHaveBeenCalled();
  });

  it("deletes when confirmation is accepted", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote());
    const guardDelete = vi.fn(accept);
    const h = registerNoteHandlers(c, { guardDelete });
    const res = await h.notes_delete({ uuid, confirmToken: "tok" });
    expect(guardDelete).toHaveBeenCalledWith(
      { tool: "notes_delete", notes: [{ uuid, title: fullNote().title }], permanent: false },
      "tok",
    );
    expect(c.deleteNote).toHaveBeenCalledWith(uuid, false);
    expect(res).toMatchObject({ ok: true });
  });

  it("trashing through notes_update asks too, and stops when declined", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote());
    const h = registerNoteHandlers(c, { guardDelete: decline });
    expect(await h.notes_update({ uuid, trashed: true })).toEqual({ ok: false, cancelled: true });
    expect(c.updateNote).not.toHaveBeenCalled();
  });

  it("restoring from trash or other updates don't ask", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote());
    const guardDelete = vi.fn(decline);
    const h = registerNoteHandlers(c, { guardDelete });
    await h.notes_update({ uuid, trashed: false });
    await h.notes_update({ uuid, pinned: true });
    expect(guardDelete).not.toHaveBeenCalled();
    expect(c.updateNote).toHaveBeenCalledTimes(2);
  });

  it("notes_update_many asks once for the notes it would trash", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote());
    const guardDelete = vi.fn(decline);
    const h = registerNoteHandlers(c, { guardDelete });
    const res = await h.notes_update_many({ updates: [{ uuid, trashed: true }, { uuid, pinned: true }] });
    expect(res).toEqual({ ok: false, cancelled: true });
    expect(guardDelete).toHaveBeenCalledTimes(1);
    expect(c.updateNotesBatch).not.toHaveBeenCalled();
  });

  it("without a guard (SN_DELETE_CONFIRM=off), delete stays immediate", async () => {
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
    const h = registerNoteHandlers(c, { guardDelete: decline });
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
    const guardDelete = vi.fn(accept);
    const h = registerNoteHandlers(c, { guardDelete });
    const res = await h.notes_delete_many({
      uuids: [uuid, "22222222-2222-4222-8222-222222222222"],
    });
    // The AI is told to call the merged tool again, not the old batch name.
    expect(guardDelete.mock.calls[0]![0]).toMatchObject({ tool: "notes_delete", permanent: false });
    expect(guardDelete.mock.calls[0]![0].notes).toHaveLength(2);
    expect(res).toMatchObject({
      ok: false,
      deleted: [uuid],
      failed: [{ uuid: "22222222-2222-4222-8222-222222222222", error: "not found" }],
    });
  });
});

describe("merged tools: one note or several", () => {
  const uuid = "11111111-1111-4111-8111-111111111111";
  const uuid2 = "22222222-2222-4222-8222-222222222222";

  it("notes_create with `notes` creates them in one batch", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_create({ notes: [{ title: "A", text: "a" }, { title: "B" }] });
    expect(c.createNotesBatch).toHaveBeenCalledTimes(1);
    expect((c.createNotesBatch as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toHaveLength(2);
    expect(c.createNote).not.toHaveBeenCalled();
  });

  it("notes_create without `notes` creates one note, and needs a title", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_create({ title: "A", text: "a" });
    expect(c.createNote).toHaveBeenCalledTimes(1);
    await expect(h.notes_create({ text: "no title" })).rejects.toThrow();
  });

  it("notes_update with `updates` runs the batch", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    const res = await h.notes_update({ updates: [{ uuid, archived: true }, { uuid: uuid2, pinned: true }] });
    expect(c.updateNotesBatch).toHaveBeenCalledWith([
      { uuid, archived: true },
      { uuid: uuid2, pinned: true },
    ]);
    expect(res).toMatchObject({ ok: true });
  });

  it("notes_delete with `uuids` runs the batch, asking once", async () => {
    const c = fakeClient();
    const guardDelete = vi.fn(accept);
    const h = registerNoteHandlers(c, { guardDelete });
    await h.notes_delete({ uuids: [uuid, uuid2] });
    expect(guardDelete).toHaveBeenCalledTimes(1);
    expect(c.deleteNotesBatch).toHaveBeenCalledWith([uuid, uuid2], false);
    expect(c.deleteNote).not.toHaveBeenCalled();
  });

  it("still validates every list entry in full (the tool list only describes them briefly)", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await expect(h.notes_create({ notes: [{ title: "A", noteType: "bogus" }] })).rejects.toThrow();
    await expect(h.notes_create({ notes: [{ text: "no title" }] })).rejects.toThrow();
    await expect(h.notes_update({ updates: [{ uuid }] })).rejects.toThrow();
    await expect(h.notes_update({ updates: [{ uuid, tags: [uuid2] }] })).rejects.toThrow(/replaceTags/);
    expect(c.createNotesBatch).not.toHaveBeenCalled();
    expect(c.updateNotesBatch).not.toHaveBeenCalled();
  });

  it("refuses a list mixed with one note's fields, so nothing is silently ignored", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await expect(h.notes_create({ title: "A", notes: [{ title: "B" }] })).rejects.toMatchObject({ reason: "invalid_input" });
    await expect(h.notes_update({ uuid, archived: true, updates: [{ uuid: uuid2, pinned: true }] })).rejects.toMatchObject({
      reason: "invalid_input",
    });
    await expect(h.notes_delete({ uuid, uuids: [uuid2] })).rejects.toMatchObject({ reason: "invalid_input" });
    expect(c.createNote).not.toHaveBeenCalled();
    expect(c.createNotesBatch).not.toHaveBeenCalled();
    expect(c.updateNotesBatch).not.toHaveBeenCalled();
    expect(c.deleteNotesBatch).not.toHaveBeenCalled();
  });
});

describe("merged-tool schema hygiene", () => {
  it("the create tool must not carry a text default, or a batch call looks mixed", () => {
    // The SDK parses arguments with the tool shape and applies defaults before
    // the handler, so a default here became `text: ""` on every batch call and
    // was reported as "also got text".
    expect(createToolInput.shape.text.parse(undefined)).toBeUndefined();
    // The single-note and batch paths parse with createInput, which still does.
    expect(createInput.shape.text.parse(undefined)).toBe("");
  });

  it("treats an undefined text as absent when `notes` is given", async () => {
    const c = fakeClient();
    await registerNoteHandlers(c).notes_create({ notes: [{ title: "A" }], text: undefined });
    expect(c.createNotesBatch).toHaveBeenCalledTimes(1);
    expect(c.createNote).not.toHaveBeenCalled();
  });
});

describe("notes_update tags", () => {
  const uuid = "11111111-1111-4111-8111-111111111111";
  const tagA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const tagB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  function withTagMocks(): SnClient {
    const c = fakeClient();
    (c as unknown as Record<string, unknown>).attachTag = vi.fn(async () => undefined);
    (c as unknown as Record<string, unknown>).detachTag = vi.fn(async () => undefined);
    return c;
  }

  it("addTags and removeTags change only those tags, without rewriting the note", async () => {
    const c = withTagMocks();
    const h = registerNoteHandlers(c);
    const res = await h.notes_update({ uuid, addTags: [tagA], removeTags: [tagB] });
    expect(c.attachTag).toHaveBeenCalledWith(uuid, tagA);
    expect(c.detachTag).toHaveBeenCalledWith(uuid, tagB);
    expect(c.updateNote).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: true, addedTags: [tagA], removedTags: [tagB] });
  });

  it("tags (replace all) is refused without replaceTags=true", async () => {
    const c = withTagMocks();
    const h = registerNoteHandlers(c);
    await expect(h.notes_update({ uuid, tags: [tagA] })).rejects.toThrow(/replaceTags=true/);
    expect(c.updateNote).not.toHaveBeenCalled();
  });

  it("tags with replaceTags=true replaces, as before", async () => {
    const c = withTagMocks();
    const h = registerNoteHandlers(c);
    await h.notes_update({ uuid, tags: [tagA], replaceTags: true });
    expect(c.updateNote).toHaveBeenCalledWith(expect.objectContaining({ uuid, tags: [tagA] }));
  });

  it("can't mix tags with addTags / removeTags", async () => {
    const h = registerNoteHandlers(withTagMocks());
    await expect(
      h.notes_update({ uuid, tags: [tagA], replaceTags: true, addTags: [tagB] }),
    ).rejects.toThrow(/not both/);
  });

  it("editor is passed through, and can't be combined with noteType or be a bad identifier", async () => {
    const c = withTagMocks();
    const h = registerNoteHandlers(c);
    await h.notes_update({ uuid, editor: "frontmatter-md-editor" });
    expect(c.updateNote).toHaveBeenCalledWith(
      expect.objectContaining({ uuid, editor: "frontmatter-md-editor" }),
    );
    await expect(
      h.notes_update({ uuid, editor: "frontmatter-md-editor", noteType: "markdown" }),
    ).rejects.toThrow(/noteType .* or editor/);
    await expect(h.notes_update({ uuid, editor: "not an id" })).rejects.toThrow(/editor identifier/);
  });

  it("notes_update_many applies addTags per note and reports failures per note", async () => {
    const c = withTagMocks();
    (c.detachTag as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("scope_orphan"));
    const h = registerNoteHandlers(c);
    const other = "22222222-2222-4222-8222-222222222222";
    const res = await h.notes_update_many({
      updates: [
        { uuid, addTags: [tagA] },
        { uuid: other, removeTags: [tagB] },
      ],
    });
    expect(c.updateNotesBatch).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: false, updated: [uuid], failed: [{ uuid: other, error: "scope_orphan" }] });
  });
});

describe("free-plan notices", () => {
  it("explains the plain-text fallback once per session, not on every note", async () => {
    const c = fakeClient();
    (c.entitlement as ReturnType<typeof vi.fn>).mockReturnValue({ plan: "free", roles: ["CORE_USER"] });
    const h = registerNoteHandlers(c);
    const first = await h.notes_create({ title: "a", text: "x", noteType: "markdown" });
    const second = await h.notes_create({ title: "b", text: "y", noteType: "markdown" });
    expect(first.notices?.[0]).toMatch(/plain-text note/);
    expect(second.notices).toBeUndefined();
  });
});

describe("spreadsheet notes (#26)", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const free = { plan: "free" as const, roles: ["CORE_USER"] };

  function sheetText(rows: unknown[][]): string {
    return JSON.stringify({
      activeSheet: "Sheet1",
      sheets: [{ name: "Sheet1", frozenRows: 1, rows: rows.map((cells, r) => ({ index: r, cells: cells.map((value, c) => ({ index: c, value })) })) }],
      rows: 75,
      columns: 26,
    });
  }

  function cellsOf(text: string): unknown[][] {
    const doc = JSON.parse(text);
    return doc.sheets[0].rows.map((r: { cells: Array<{ value: unknown }> }) => r.cells.map((c) => c.value));
  }

  it("notes_create builds the spreadsheet document from rows", async () => {
    const c = fakeClient();
    await registerNoteHandlers(c).notes_create({ title: "s", noteType: "spreadsheet", rows: [["Name", "Qty"], ["Bolt", 4]] });
    const input = (c.createNote as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(input.noteType).toBe("spreadsheet");
    expect(cellsOf(input.text)).toEqual([["Name", "Qty"], ["Bolt", 4]]);
  });

  it("notes_create reads CSV in text, and rows alone imply a spreadsheet", async () => {
    const c = fakeClient();
    const h = registerNoteHandlers(c);
    await h.notes_create({ title: "s", noteType: "spreadsheet", text: "a,b\n1,2" });
    await h.notes_create({ title: "s2", rows: [["x"]] });
    const calls = (c.createNote as ReturnType<typeof vi.fn>).mock.calls;
    expect(cellsOf(calls[0][0].text)).toEqual([["a", "b"], [1, 2]]);
    expect(calls[1][0].noteType).toBe("spreadsheet");
  });

  it("free accounts get a markdown table in a plain-text note, explained once", async () => {
    const c = fakeClient();
    (c.entitlement as ReturnType<typeof vi.fn>).mockReturnValue(free);
    const h = registerNoteHandlers(c);
    const first = await h.notes_create({ title: "s", noteType: "spreadsheet", rows: [["A"], ["1"]] });
    const second = await h.notes_create({ title: "s", noteType: "spreadsheet", rows: [["B"]] });
    const input = (c.createNote as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(input.noteType).toBe("plain-text");
    expect(input.text).toBe("| A |\n| --- |\n| 1 |\n");
    expect(first).toHaveProperty("notices");
    expect(second).not.toHaveProperty("notices");
  });

  it("rejects rows on other note types, and rows with text", async () => {
    const h = registerNoteHandlers(fakeClient());
    await expect(h.notes_create({ title: "s", noteType: "markdown", rows: [["x"]] })).rejects.toThrow(/only for spreadsheet/);
    await expect(h.notes_create({ title: "s", text: "a", rows: [["x"]] })).rejects.toThrow(/not both/);
  });

  it("notes_get returns the cells instead of the raw document", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote({ noteType: "spreadsheet", text: sheetText([["a", 1]]) }));
    const res = await registerNoteHandlers(c).notes_get({ uuid: id });
    expect(res).toEqual({ uuid: id, title: "t", noteType: "spreadsheet", activeSheet: "Sheet1", sheets: [{ name: "Sheet1", rows: [["a", 1]] }] });
  });

  it("notes_update rows replaces the cells and keeps the sheet's settings", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote({ noteType: "spreadsheet", text: sheetText([["old"]]) }));
    await registerNoteHandlers(c).notes_update({ uuid: id, rows: [["new", 2]] });
    const patch = (c.updateNote as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(cellsOf(patch.text)).toEqual([["new", 2]]);
    expect(JSON.parse(patch.text).sheets[0].frozenRows).toBe(1);
    expect(patch).not.toHaveProperty("rows");
  });

  it("notes_update text on a spreadsheet is read as CSV", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote({ noteType: "spreadsheet", text: sheetText([["old"]]) }));
    await registerNoteHandlers(c).notes_update({ uuid: id, text: "x,y" });
    expect(cellsOf((c.updateNote as ReturnType<typeof vi.fn>).mock.calls[0][0].text)).toEqual([["x", "y"]]);
  });

  it("a spreadsheet changed to another type keeps its cells as a markdown table", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote({ noteType: "spreadsheet", text: sheetText([["H"], ["v"]]) }));
    await registerNoteHandlers(c).notes_update({ uuid: id, noteType: "markdown" });
    expect((c.updateNote as ReturnType<typeof vi.fn>).mock.calls[0][0].text).toBe("| H |\n| --- |\n| v |\n");
  });

  it("rows on a note that isn't a spreadsheet is refused; in a batch only that note fails", async () => {
    const c = fakeClient();
    (c.getNote as ReturnType<typeof vi.fn>).mockResolvedValue(fullNote({ noteType: "markdown" }));
    const h = registerNoteHandlers(c);
    await expect(h.notes_update({ uuid: id, rows: [["x"]] })).rejects.toThrow(/not a spreadsheet/);
    const res = await h.notes_update_many({ updates: [{ uuid: id, rows: [["x"]] }] });
    expect(res).toMatchObject({ ok: false });
    expect((res as { failed: Array<{ uuid: string }> }).failed.map((f) => f.uuid)).toContain(id);
  });
});
