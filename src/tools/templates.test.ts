import { describe, expect, it, vi } from "vitest";
import type { SnClient } from "../sn/client.js";
import type { NoteType } from "../sn/types.js";
import { registerTemplateHandlers } from "./templates.js";

const TEMPLATE = "22222222-2222-4222-8222-222222222222";
const NEW_NOTE = "33333333-3333-4333-8333-333333333333";

interface Created {
  title: string;
  text: string;
  noteType?: NoteType;
  editor?: string;
  tags: string[];
}

/** A plain template unless told otherwise, like the real listing/get pair. */
function fakeClient(opts: { noteType?: NoteType; editor?: string; paid?: boolean } = {}) {
  const noteType = opts.noteType ?? "plain-text";
  const paid = opts.paid ?? true;
  const createNote = vi.fn(async (_input: Created) => NEW_NOTE);
  const client = {
    entitlement: vi.fn(() => ({ plan: paid ? "paid" : "free", roles: paid ? ["PRO_USER"] : [] })),
    listTemplateNotes: vi.fn(async () => [
      {
        uuid: TEMPLATE,
        title: "Standup",
        updatedAt: "2026-04-15T00:00:00Z",
        preview: "Standup",
        trashed: false,
        protected: false,
        locked: false,
        // Like the real summaries, "unknown" is left out.
        ...(noteType === "unknown" ? {} : { noteType }),
      },
    ]),
    listTags: vi.fn(async () => []),
    getTemplate: vi.fn(async () => ({
      uuid: TEMPLATE,
      title: "Standup",
      text: "Standup",
      noteType,
      editor: opts.editor,
      visibleTagUuids: [],
    })),
    createNote,
    sync: vi.fn(async () => ({ notes: 0, tags: 0, syncedAt: "" })),
    scopeRootUuids: vi.fn(() => null),
  } as unknown as SnClient;
  return { client, createNote };
}

function createFrom(client: SnClient) {
  return registerTemplateHandlers(client, { templatesTag: "Templates" }).notes_create_from_template({
    template: "Standup",
  });
}

describe("notes_create_from_template and the template's editor", () => {
  it("copies the template's plugin editor instead of its bare type", async () => {
    const { client, createNote } = fakeClient({ noteType: "unknown", editor: "frontmatter-md-editor" });
    const res = await createFrom(client);
    const input = createNote.mock.calls[0]?.[0] as Created;
    expect(input.editor).toBe("frontmatter-md-editor");
    // "unknown" alone is a note with no editor at all: never pass it.
    expect("noteType" in input).toBe(false);
    expect(res).toMatchObject({ uuid: NEW_NOTE, editor: "frontmatter-md-editor", title: "Standup" });
  });

  it("drops the editor on a free account, keeps the text and says why", async () => {
    const { client, createNote } = fakeClient({
      noteType: "unknown",
      editor: "frontmatter-md-editor",
      paid: false,
    });
    const res = await createFrom(client);
    const input = createNote.mock.calls[0]?.[0] as Created;
    expect(input.editor).toBeUndefined();
    // No noteType either: the client decides (free = plain text), just as it
    // would for a notes_create with no noteType.
    expect(input.noteType).toBeUndefined();
    expect(input.text).toBe("Standup");
    expect(res.editor).toBeUndefined();
    expect(res.notices).toHaveLength(1);
    expect(res.notices?.[0]).toContain("frontmatter-md-editor");
    expect(res.notices?.[0]).toContain("paid plan");
  });

  it("leaves a plain template's type to SN_NEW_NOTE_EDITOR", async () => {
    const { client, createNote } = fakeClient({ noteType: "plain-text" });
    const res = await createFrom(client);
    const input = createNote.mock.calls[0]?.[0] as Created;
    expect("noteType" in input).toBe(false);
    expect(input.editor).toBeUndefined();
    expect(res.editor).toBeUndefined();
    expect(res.notices).toBeUndefined();
  });

  it("keeps markdown and super templates in their own type", async () => {
    for (const noteType of ["markdown", "super"] as const) {
      const { client, createNote } = fakeClient({ noteType });
      const res = await createFrom(client);
      const input = createNote.mock.calls[0]?.[0] as Created;
      expect(input.noteType).toBe(noteType);
      expect(input.editor).toBeUndefined();
      expect(res.editor).toBeUndefined();
    }
  });

  it("still refuses a super template on a free account", async () => {
    const { client, createNote } = fakeClient({ noteType: "super", paid: false });
    await expect(createFrom(client)).rejects.toThrow(/Super notes/);
    expect(createNote).not.toHaveBeenCalled();
  });
});
