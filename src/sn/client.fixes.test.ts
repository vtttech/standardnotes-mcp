import { beforeEach, describe, expect, it, vi } from "vitest";

// Same harness as client.privacy.test.ts: a real client over an in-memory
// encrypted fixture vault, with only the HTTP sync and keychain mocked.
const { syncMock, loadSessionMock } = vi.hoisted(() => ({
  syncMock: vi.fn(),
  loadSessionMock: vi.fn(),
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

import { createClientFromSession, type SnClientConfig } from "./client.js";
import { buildVault, uuid, type FixtureNote, type FixtureTag } from "./__fixtures__/vault.js";

async function clientFor(
  notes: FixtureNote[],
  tags: FixtureTag[] = [],
  config: Partial<SnClientConfig> = {},
  roles?: string[],
) {
  const vault = await buildVault({ notes, tags, roles });
  syncMock.mockImplementation(vault.sync);
  loadSessionMock.mockResolvedValue(vault.session);
  const client = await createClientFromSession({
    serverUrl: "https://example.test",
    email: "a@b.co",
    ...config,
  });
  return { client, vault };
}

beforeEach(() => {
  syncMock.mockReset();
  loadSessionMock.mockReset();
});

describe("whole-note append onto a trailing table", () => {
  const N = uuid(40);

  it("joins appended rows to the table instead of splitting it", async () => {
    for (const text of ["| a |\n|---|\n| 1 |", "| a |\n|---|\n| 1 |\n", "| a |\n|---|\n| 1 |\n\n"]) {
      const { client } = await clientFor([{ uuid: N, title: "t", text }]);
      await client.appendNote({ uuid: N, content: "| 2 |", position: "append" });
      expect((await client.getNote(N))?.text).toBe("| a |\n|---|\n| 1 |\n| 2 |");
    }
  });

  it("still puts a blank line before ordinary text", async () => {
    const { client } = await clientFor([{ uuid: N, title: "t", text: "| a |\n|---|\n| 1 |" }]);
    await client.appendNote({ uuid: N, content: "after", position: "append" });
    expect((await client.getNote(N))?.text).toBe("| a |\n|---|\n| 1 |\n\nafter");
  });
});

describe("templates under a scoped free account (Templates folder outside SN_READ_TAGS)", () => {
  const WORK = uuid(50);
  const TEMPLATES = uuid(51);
  const PRIVATE = uuid(52);
  const T_VISIBLE = uuid(60); // Work + Templates
  const T_UNSCOPED = uuid(61); // Templates only: not visible to this client
  const T_DENIED = uuid(62); // Work + Templates + denied folder
  const T_NOACCESS = uuid(63); // Work + Templates, but ai: no-access
  const PLAIN = uuid(64); // Work only, not a template
  const notes: FixtureNote[] = [
    { uuid: T_VISIBLE, title: "Standup", text: "# {{date}}" },
    { uuid: T_UNSCOPED, title: "Personal template", text: "x" },
    { uuid: T_DENIED, title: "Denied template", text: "x" },
    { uuid: T_NOACCESS, title: "Locked template", text: "---\nai: no-access\n\n---\nx" },
    { uuid: PLAIN, title: "Plain Work note", text: "x" },
  ];
  const tags: FixtureTag[] = [
    { uuid: WORK, title: "Work", notes: [T_VISIBLE, T_DENIED, T_NOACCESS, PLAIN] },
    { uuid: TEMPLATES, title: "Templates", notes: [T_VISIBLE, T_UNSCOPED, T_DENIED, T_NOACCESS] },
    { uuid: PRIVATE, title: "Private", notes: [T_DENIED] },
  ];
  const scope = { scope: { readTags: ["Work"], denyTags: ["Private"] } };

  it("lists only templates this client can already see", async () => {
    const { client } = await clientFor(notes, tags, scope, ["CORE_USER"]);
    const list = await client.listTemplateNotes("templates");
    expect(list?.map((n) => n.uuid)).toEqual([T_VISIBLE]);
  });

  it("the ordinary tag filter still refuses the out-of-scope folder", async () => {
    const { client } = await clientFor(notes, tags, scope, ["CORE_USER"]);
    await expect(
      client.listNotes({ tag: "Templates", limit: 10, offset: 0 }),
    ).rejects.toThrow(/Tag not found/);
  });

  it("returns null when no folder has that name", async () => {
    const { client } = await clientFor(notes, tags, scope, ["CORE_USER"]);
    expect(await client.listTemplateNotes("Nope")).toBeNull();
  });

  it("never matches a denied folder", async () => {
    const { client } = await clientFor(notes, tags, scope, ["CORE_USER"]);
    expect(await client.listTemplateNotes("Private")).toBeNull();
  });

  it("does not expose the out-of-scope Templates folder as a tag", async () => {
    const { client } = await clientFor(notes, tags, scope, ["CORE_USER"]);
    expect((await client.listTags()).map((t) => t.uuid)).not.toContain(TEMPLATES);
    // So a note created from the template is filed in Work, not Templates.
    expect(await client.getNoteTagUuids(T_VISIBLE)).toEqual([WORK]);
  });

  it("lists tags as uuid, title, noteCount and parent only (no timestamps)", async () => {
    const { client } = await clientFor(notes, tags, {}, ["PRO_USER"]);
    const list = await client.listTags();
    expect(list.length).toBeGreaterThan(0);
    for (const tag of list) {
      expect(Object.keys(tag).sort()).toEqual(["noteCount", "parentUuid", "title", "uuid"]);
    }
  });

  it("summarises a note with a body preview, frontmatter fields and its read-only flag", async () => {
    const N = uuid(70);
    const { client } = await clientFor([
      {
        uuid: N,
        title: "Today - Thu Dec 10",
        text: [
          "---",
          "org: wsd",
          "type: daily",
          "client: wsd",
          "ai: read-only",
          "---",
          "",
          "Wrote the release notes.",
        ].join("\n"),
      },
    ]);
    const [n] = await client.listNotes({ limit: 10, offset: 0, includeTrashed: false });
    expect(n?.preview).toBe("Wrote the release notes.");
    expect(n?.preview).not.toContain("---");
    // Governance keys are operator rules, not note metadata...
    expect(n?.frontmatter).toEqual({ org: "wsd", type: "daily", client: "wsd" });
    // ...but their effect is reported, so a listing shows why an edit would fail.
    expect(n?.readOnly).toBe(true);
    expect(n?.noteType).toBe("plain-text");
    expect(n).not.toHaveProperty("frontmatterMore");
  });

  it("leaves noteType out for custom-editor notes, and counts the keys the budget dropped", async () => {
    const CUSTOM = uuid(73);
    const MANY = uuid(74);
    const { client } = await clientFor([
      {
        uuid: CUSTOM,
        title: "custom editor",
        text: "---\nstatus: active\n---\n\nbody",
        noteType: "unknown" as const,
        editorIdentifier: "frontmatter-md-editor",
      },
      {
        uuid: MANY,
        title: "many keys",
        text: `---\n${Array.from({ length: 20 }, (_, i) => `k${i}: value-${i}`).join("\n")}\n---\n\nbody`,
      },
    ]);
    const rows = await client.listNotes({ limit: 10, offset: 0, includeTrashed: false });
    const custom = rows.find((r) => r.uuid === CUSTOM);
    const many = rows.find((r) => r.uuid === MANY);
    // "unknown" says nothing a listing can use: the editor is reported by notes_get.
    expect(custom).not.toHaveProperty("noteType");
    expect(custom?.frontmatter).toEqual({ status: "active" });
    // Keys that didn't fit are counted so the caller knows to ask for them.
    expect(many?.frontmatterMore).toBeGreaterThan(0);
  });

  it("leaves the frontmatter field out and drops previews when asked", async () => {
    const WITH = uuid(71);
    const WITHOUT = uuid(72);
    const { client } = await clientFor([
      { uuid: WITH, title: "with", text: "---\nstatus: active\n---\n\nbody text" },
      { uuid: WITHOUT, title: "without", text: "no frontmatter here" },
    ]);
    const rows = await client.listNotes({ limit: 10, offset: 0, includeTrashed: false, preview: false });
    const withFm = rows.find((r) => r.uuid === WITH);
    const withoutFm = rows.find((r) => r.uuid === WITHOUT);
    expect(withFm?.frontmatter).toEqual({ status: "active" });
    expect(withFm).not.toHaveProperty("preview");
    expect(withoutFm).not.toHaveProperty("frontmatter");
    expect(withoutFm).not.toHaveProperty("preview");
    expect(withoutFm?.readOnly).toBeUndefined();
  });

  it("an unscoped client sees every non-hidden template", async () => {
    const { client } = await clientFor(notes, tags, {}, ["CORE_USER"]);
    const list = await client.listTemplateNotes("Templates");
    expect(list?.map((n) => n.uuid).sort()).toEqual([T_VISIBLE, T_UNSCOPED, T_DENIED].sort());
  });
});

describe("SN_SHARED_TEMPLATES: templates outside the folder scope", () => {
  const WORK = uuid(80);
  const TEMPLATES = uuid(81);
  const PRIVATE = uuid(82);
  const PERSONAL = uuid(83);
  const SHARED = uuid(90); // Templates only: outside the Work scope
  const IN_SCOPE = uuid(91); // Templates + Work
  const DENIED = uuid(92); // Templates + denied folder
  const LOCKED = uuid(93); // Templates, ai: no-access
  const LOCKED_FOR_CLAUDE = uuid(94); // Templates, ai-claude: no-access
  const PERSONAL_NOTE = uuid(95); // Personal only: not a template, never visible
  const notes: FixtureNote[] = [
    { uuid: SHARED, title: "Meeting", text: "# Meeting {{date}}\n\nAttendees: {{who}}" },
    { uuid: IN_SCOPE, title: "Standup", text: "x" },
    { uuid: DENIED, title: "Denied template", text: "x" },
    { uuid: LOCKED, title: "Locked template", text: "---\nai: no-access\n\n---\nx" },
    { uuid: LOCKED_FOR_CLAUDE, title: "Not for Claude", text: "---\nai-claude: no-access\n\n---\nx" },
    { uuid: PERSONAL_NOTE, title: "Diary", text: "private" },
  ];
  const tags: FixtureTag[] = [
    { uuid: WORK, title: "Work", notes: [IN_SCOPE] },
    { uuid: TEMPLATES, title: "Templates", notes: [SHARED, IN_SCOPE, DENIED, LOCKED, LOCKED_FOR_CLAUDE] },
    { uuid: PRIVATE, title: "Private", notes: [DENIED] },
    { uuid: PERSONAL, title: "Personal", notes: [SHARED, PERSONAL_NOTE] },
  ];
  const config: Partial<SnClientConfig> = {
    scope: { readTags: ["Work"], denyTags: ["Private"] },
    clientName: () => "claude",
  };

  it("off (default): only templates already in scope", async () => {
    const { client } = await clientFor(notes, tags, config, ["CORE_USER"]);
    expect((await client.listTemplateNotes("Templates"))?.map((n) => n.uuid)).toEqual([IN_SCOPE]);
    expect(await client.getTemplate("Templates", SHARED)).toBeNull();
  });

  it("on: adds out-of-scope templates, but never denied or no-access ones", async () => {
    const { client } = await clientFor(notes, tags, config, ["CORE_USER"]);
    const list = await client.listTemplateNotes("Templates", { shared: true });
    expect(list?.map((n) => n.uuid).sort()).toEqual([SHARED, IN_SCOPE].sort());
  });

  it("on: the template is readable only through the template path", async () => {
    const { client } = await clientFor(notes, tags, config, ["CORE_USER"]);
    const t = await client.getTemplate("Templates", SHARED, { shared: true });
    expect(t?.text).toContain("Attendees");
    // No folder of this template is visible: neither Templates nor Personal.
    expect(t?.visibleTagUuids).toEqual([]);
    // Every other tool still treats it as out of scope.
    expect(await client.getNote(SHARED)).toBeNull();
    const all = await client.listNotes({ limit: 100, offset: 0 });
    expect(all.map((n) => n.uuid)).not.toContain(SHARED);
    expect(JSON.stringify(await client.searchNotes({ query: "Attendees", limit: 10, offset: 0 }))).not.toContain(SHARED);
  });

  it("on: the template can't be written through any write tool", async () => {
    const { client } = await clientFor(notes, tags, config, ["CORE_USER"]);
    await expect(
      client.appendNote({ uuid: SHARED, content: "x", position: "append" }),
    ).rejects.toThrow(/not found/i);
    await expect(client.updateNote({ uuid: SHARED, text: "x" })).rejects.toThrow(/not found/i);
  });

  it("on: getTemplate refuses notes that aren't templates", async () => {
    const { client } = await clientFor(notes, tags, config, ["CORE_USER"]);
    expect(await client.getTemplate("Templates", PERSONAL_NOTE, { shared: true })).toBeNull();
    expect(await client.getTemplate("Templates", DENIED, { shared: true })).toBeNull();
    expect(await client.getTemplate("Templates", LOCKED_FOR_CLAUDE, { shared: true })).toBeNull();
  });

  it("notes_create_from_template files the new note in the scope folder", async () => {
    const { client } = await clientFor(notes, tags, config, ["CORE_USER"]);
    const { registerTemplateHandlers } = await import("../tools/templates.js");
    const h = registerTemplateHandlers(client, { templatesTag: "Templates", shared: true });
    const res = await h.notes_create_from_template({ template: "Meeting", vars: { who: "Ana" } });
    const created = await client.getNote(res.uuid);
    expect(created?.text).toContain("Attendees: Ana");
    expect(await client.getNoteTagUuids(res.uuid)).toEqual([WORK]);
  });

  it("with several scope folders and no usable folder, asks for one", async () => {
    const { client } = await clientFor(
      notes,
      [...tags, { uuid: uuid(84), title: "Clients", notes: [] }],
      { ...config, scope: { readTags: ["Work", "Clients"], denyTags: ["Private"] } },
      ["CORE_USER"],
    );
    const { registerTemplateHandlers } = await import("../tools/templates.js");
    const h = registerTemplateHandlers(client, { templatesTag: "Templates", shared: true });
    await expect(h.notes_create_from_template({ template: "Meeting" })).rejects.toMatchObject({
      reason: "tag_required",
    });
    const res = await h.notes_create_from_template({ template: "Meeting", tags: [uuid(84)] });
    expect(await client.getNoteTagUuids(res.uuid)).toEqual([uuid(84)]);
  });
});

describe("scopeReport through the client (issue #18)", () => {
  it("flags a read entry that matches no tag", async () => {
    const A = uuid(70);
    const WORK = uuid(71);
    const { client } = await clientFor(
      [{ uuid: A, title: "a", text: "x" }],
      [{ uuid: WORK, title: "work", notes: [A] }],
      { scope: { readTags: ["Work", "Clients"], denyTags: [] } },
    );
    const r = client.scopeReport();
    expect(r?.readTags).toEqual([
      { entry: "Work", matched: true },
      { entry: "Clients", matched: false },
    ]);
    expect(r?.warnings).toEqual(["SN_READ_TAGS entries that match no tag are ignored: Clients."]);
  });
});

describe("replacing tags under a tag scope", () => {
  const NOTE = uuid(60);
  const WORK_TAG = uuid(61);
  const CLIENTS = uuid(62);
  const PERSONAL = uuid(63);

  it("leaves tags outside the scope on the note", async () => {
    const { client, vault } = await clientFor(
      [{ uuid: NOTE, title: "n", text: "x" }],
      [
        { uuid: WORK_TAG, title: "Work", notes: [NOTE] },
        { uuid: CLIENTS, title: "Clients", notes: [] },
        { uuid: PERSONAL, title: "Personal", notes: [NOTE] },
      ],
      { scope: { readTags: ["Work", "Clients"], denyTags: [] } },
    );
    await client.updateNote({ uuid: NOTE, tags: [CLIENTS] });
    const pushedTags = vault.pushed.filter((i) => i.content_type === "Tag").map((i) => i.uuid);
    expect(pushedTags).toContain(CLIENTS); // attached
    expect(pushedTags).toContain(WORK_TAG); // detached: visible, not in the new list
    expect(pushedTags).not.toContain(PERSONAL); // outside the scope: untouched
  });
});

describe("a note keeps its editor", () => {
  const PLUGIN = uuid(70);
  const VISUAL = uuid(71);
  const MD = uuid(72);
  const notes = [
    { uuid: PLUGIN, title: "p", text: "x", noteType: "unknown" as const, editorIdentifier: "frontmatter-md-editor" },
    { uuid: VISUAL, title: "v", text: "x", noteType: "markdown" as const, editorIdentifier: "com.sncommunity.markdown-visual" },
    { uuid: MD, title: "m", text: "x", noteType: "markdown" as const, editorIdentifier: "org.standardnotes.advanced-markdown-editor" },
  ];

  async function lastPushed(vault: { pushed: Array<Record<string, unknown>>; decryptPushed: (i: Record<string, unknown>) => Promise<{ noteType: string; extra: Record<string, unknown> }> }, id: string) {
    const item = [...vault.pushed].reverse().find((i) => i.uuid === id);
    if (!item) throw new Error(`nothing pushed for ${id}`);
    return vault.decryptPushed(item);
  }

  it("when the AI edits a note in a custom editor or Markdown Visual", async () => {
    const { client, vault } = await clientFor(notes, [], {}, ["PRO_USER"]);
    await client.appendNote({ uuid: PLUGIN, content: "more", position: "append" });
    await client.updateNote({ uuid: VISUAL, title: "renamed" });
    const p = await lastPushed(vault, PLUGIN);
    expect(p.noteType).toBe("unknown");
    expect(p.extra.editorIdentifier).toBe("frontmatter-md-editor");
    expect((await lastPushed(vault, VISUAL)).extra.editorIdentifier).toBe("com.sncommunity.markdown-visual");
  });

  it("but changes it when the note type is changed on purpose", async () => {
    const { client, vault } = await clientFor(notes, [], {}, ["PRO_USER"]);
    await client.updateNote({ uuid: PLUGIN, noteType: "markdown" });
    await client.updateNote({ uuid: MD, noteType: "plain-text" });
    const p = await lastPushed(vault, PLUGIN);
    expect(p.noteType).toBe("markdown");
    expect(p.extra.editorIdentifier).toBe("org.standardnotes.advanced-markdown-editor");
    const m = await lastPushed(vault, MD);
    expect(m.noteType).toBe("plain-text");
    expect(m.extra.editorIdentifier).toBeUndefined();
  });
});

describe("moving a note to a plugin editor (editor)", () => {
  const EDITOR = "frontmatter-md-editor";
  const MD = uuid(80);
  const MD2 = uuid(81);
  const SUPER = uuid(82);
  const notes = [
    { uuid: MD, title: "m", text: "---\nai: ok\n\n---\n\n# Hi", noteType: "markdown" as const, editorIdentifier: "org.standardnotes.advanced-markdown-editor" },
    { uuid: MD2, title: "m2", text: "y", noteType: "markdown" as const },
    { uuid: SUPER, title: "s", text: "{\"root\":{}}", noteType: "super" as const },
  ];

  async function pushed(vault: { pushed: Array<Record<string, unknown>>; decryptPushed: (i: Record<string, unknown>) => Promise<{ noteType: string; text: string; extra: Record<string, unknown> }> }, id: string) {
    const item = [...vault.pushed].reverse().find((i) => i.uuid === id);
    if (!item) throw new Error(`nothing pushed for ${id}`);
    return vault.decryptPushed(item);
  }

  it("sets the plugin editor and leaves the text alone", async () => {
    const { client, vault } = await clientFor(notes, [], {}, ["PRO_USER"]);
    await client.updateNote({ uuid: MD, editor: EDITOR });
    const p = await pushed(vault, MD);
    expect(p.noteType).toBe("unknown");
    expect(p.extra.editorIdentifier).toBe(EDITOR);
    expect(p.text).toBe(notes[0].text);
    expect((await client.getNote(MD))?.editor).toBe(EDITOR);
  });

  it("works in a batch", async () => {
    const { client, vault } = await clientFor(notes, [], {}, ["PRO_USER"]);
    const res = await client.updateNotesBatch([{ uuid: MD, editor: EDITOR }, { uuid: MD2, editor: EDITOR }]);
    expect(res.failed).toEqual([]);
    expect((await pushed(vault, MD2)).extra.editorIdentifier).toBe(EDITOR);
  });

  it("refuses Super notes and free accounts", async () => {
    const paid = await clientFor(notes, [], {}, ["PRO_USER"]);
    const res = await paid.client.updateNotesBatch([{ uuid: SUPER, editor: EDITOR }, { uuid: MD, editor: EDITOR }]);
    expect(res.failed.map((f) => f.uuid)).toEqual([SUPER]);
    const free = await clientFor(notes, [], {}, ["CORE_USER"]);
    await expect(free.client.updateNote({ uuid: MD, editor: EDITOR })).rejects.toThrow();
  });

  it("reports a note's editor when reading it", async () => {
    const { client } = await clientFor(notes, [], {}, ["PRO_USER"]);
    expect((await client.getNote(MD))?.editor).toBe("org.standardnotes.advanced-markdown-editor");
  });
});

describe("creating a note in a plugin editor (editor)", () => {
  const EDITOR = "frontmatter-md-editor";

  it("sets the plugin editor on the new note and keeps its text", async () => {
    const { client, vault } = await clientFor([], [], {}, ["PRO_USER"]);
    const text = "---\nai: ok\n\n---\n\n# Hi";
    const id = await client.createNote({ title: "new", text, editor: EDITOR });
    const n = await vault.decryptPushed(vault.pushed.find((i) => i.uuid === id)!);
    expect(n.noteType).toBe("unknown");
    expect(n.extra.editorIdentifier).toBe(EDITOR);
    expect(n.text).toBe(text);
    expect((await client.getNote(id))?.editor).toBe(EDITOR);
  });

  it("works in a batch, and beats SN_NEW_NOTE_EDITOR when both apply", async () => {
    const { client, vault } = await clientFor([], [], { newNoteEditor: "other-editor" }, ["PRO_USER"]);
    const created = await client.createNotesBatch([
      { title: "a", text: "x", editor: EDITOR },
      { title: "b", text: "y" },
    ]);
    const pushed = async (id: string) => vault.decryptPushed(vault.pushed.find((i) => i.uuid === id)!);
    expect((await pushed(created[0]!.uuid)).extra.editorIdentifier).toBe(EDITOR);
    expect((await pushed(created[1]!.uuid)).extra.editorIdentifier).toBe("other-editor");
  });

  it("refuses on free accounts, which can't install plugins", async () => {
    const { client } = await clientFor([], [], {}, ["CORE_USER"]);
    await expect(client.createNote({ title: "new", text: "x", editor: EDITOR })).rejects.toThrow();
    await expect(
      client.createNotesBatch([{ title: "new", text: "x", editor: EDITOR }]),
    ).rejects.toThrow();
  });
});

describe("SN_NEW_NOTE_EDITOR", () => {
  const EDITOR = "frontmatter-md-editor";

  async function created(roles: string[], noteType?: "plain-text") {
    const { client, vault } = await clientFor([], [], { newNoteEditor: EDITOR }, roles);
    const id = await client.createNote({ title: "new", text: "x", ...(noteType ? { noteType } : {}) });
    const item = vault.pushed.find((i) => i.uuid === id)!;
    return vault.decryptPushed(item);
  }

  it("opens new notes in that editor on paid accounts", async () => {
    const n = await created(["PRO_USER"]);
    expect(n.noteType).toBe("unknown");
    expect(n.extra.editorIdentifier).toBe(EDITOR);
  });

  it("an explicit noteType still wins", async () => {
    const n = await created(["PRO_USER"], "plain-text");
    expect(n.noteType).toBe("plain-text");
    expect(n.extra.editorIdentifier).toBeUndefined();
  });

  it("free accounts keep plain text (they can't install custom plugins)", async () => {
    const n = await created(["CORE_USER"]);
    expect(n.noteType).toBe("plain-text");
    expect(n.extra.editorIdentifier).toBeUndefined();
  });
});

describe("notes_create_from_template and the template's editor", () => {
  const EDITOR = "frontmatter-md-editor";
  const TEMPLATES = uuid(97);
  const T_EDITOR = uuid(98);
  const T_PLAIN = uuid(99);

  const fixture: FixtureNote[] = [
    {
      uuid: T_EDITOR,
      title: "Editor template",
      text: "# {{date}}",
      noteType: "unknown" as const,
      editorIdentifier: EDITOR,
    },
    { uuid: T_PLAIN, title: "Plain template", text: "# {{date}}" },
  ];
  const folders: FixtureTag[] = [
    { uuid: TEMPLATES, title: "Templates", notes: [T_EDITOR, T_PLAIN] },
  ];

  async function createWith(config: Partial<SnClientConfig>, roles: string[], template: string) {
    const { client, vault } = await clientFor(fixture, folders, config, roles);
    const { registerTemplateHandlers } = await import("../tools/templates.js");
    const h = registerTemplateHandlers(client, { templatesTag: "Templates" });
    const res = await h.notes_create_from_template({ template });
    const item = vault.pushed.find((i) => i.uuid === res.uuid)!;
    return { res, note: await vault.decryptPushed(item) };
  }

  it("getTemplate reports the template's plugin editor", async () => {
    const { client } = await clientFor(fixture, folders, {}, ["PRO_USER"]);
    const t = await client.getTemplate("Templates", T_EDITOR);
    expect(t?.noteType).toBe("unknown");
    expect(t?.editor).toBe(EDITOR);
    expect((await client.getTemplate("Templates", T_PLAIN))?.editor).toBeUndefined();
  });

  it("copies the template's editor onto the new note", async () => {
    const { res, note } = await createWith({}, ["PRO_USER"], "Editor template");
    expect(note.noteType).toBe("unknown");
    expect(note.extra.editorIdentifier).toBe(EDITOR);
    expect(note.text).not.toContain("{{");
    expect(res.editor).toBe(EDITOR);
  });

  it('a plain template follows SN_NEW_NOTE_EDITOR instead of a bare "unknown"', async () => {
    const { res, note } = await createWith({ newNoteEditor: EDITOR }, ["PRO_USER"], "Plain template");
    expect(note.noteType).toBe("unknown");
    expect(note.extra.editorIdentifier).toBe(EDITOR);
    // Like notes_create, `editor` is echoed only when this handler set it.
    expect(res.editor).toBeUndefined();
  });

  it("free accounts keep the text as plain text and explain the editor", async () => {
    const { res, note } = await createWith({}, ["CORE_USER"], "Editor template");
    expect(note.noteType).toBe("plain-text");
    expect(note.extra.editorIdentifier).toBeUndefined();
    expect(note.text).not.toContain("{{");
    expect(res.editor).toBeUndefined();
    expect(res.notices).toHaveLength(1);
    expect(res.notices?.[0]).toContain(EDITOR);
  });
});

describe("spreadsheet notes can't be edited as text", () => {
  const SHEET = uuid(90);
  const notes = [{ uuid: SHEET, title: "s", text: "{\"sheets\":[]}", noteType: "spreadsheet" as const }];

  it("append and replace are refused, nothing is pushed", async () => {
    const { client, vault } = await clientFor(notes, [], {}, ["PRO_USER"]);
    await expect(client.appendNote({ uuid: SHEET, content: "x", position: "append" })).rejects.toThrow(/spreadsheet/);
    await expect(
      client.replaceInNote({ uuid: SHEET, replacements: [{ find: "sheets", replace: "x", useRegex: false, caseSensitive: true, replaceAll: true }] }),
    ).rejects.toThrow(/spreadsheet/);
    expect(vault.pushed.filter((i) => i.uuid === SHEET)).toEqual([]);
  });
});

// Issue #40: a write that changes nothing used to push the note anyway and
// answer a bare ok. Now it is not written at all and the result says
// changed=false, so a caller can tell a real edit from a no-op.
describe("edits that change nothing write nothing and say so", () => {
  const N = uuid(120);

  const replace = (find: string, replace: string) => ({
    uuid: N,
    replacements: [{ find, replace, useRegex: false, caseSensitive: true, replaceAll: true }],
  });

  it("a replacement rule that matches nothing", async () => {
    const { client, vault } = await clientFor([{ uuid: N, title: "t", text: "hello world" }]);
    await client.getNote(N);
    const before = vault.pushed.length;
    const res = await client.replaceInNote(replace("zzz", "y"));
    expect(res).toMatchObject({ changed: false, totalReplacements: 0 });
    expect(vault.pushed.length).toBe(before);
    expect((await client.getNote(N))?.text).toBe("hello world");
  });

  it("a replacement that does change the text still writes, and says changed=true", async () => {
    const { client, vault } = await clientFor([{ uuid: N, title: "t", text: "hello world" }]);
    await client.getNote(N);
    const before = vault.pushed.length;
    const res = await client.replaceInNote(replace("world", "there"));
    expect(res).toMatchObject({ changed: true, totalReplacements: 1 });
    expect(vault.pushed.length).toBeGreaterThan(before);
    expect((await client.getNote(N))?.text).toBe("hello there");
  });

  it("frontmatter set to the value the note already has", async () => {
    const { client, vault } = await clientFor([{ uuid: N, title: "t", text: "---\nstatus: draft\n\n---\n\nbody" }]);
    await client.getNote(N);
    const before = vault.pushed.length;
    const res = await client.updateFrontmatter({ uuid: N, operation: "set", key: "status", value: "draft" });
    expect(res.changed).toBe(false);
    expect(vault.pushed.length).toBe(before);
  });

  it("notes_update sent the values the note already has", async () => {
    const { client, vault } = await clientFor([{ uuid: N, title: "t", text: "body" }]);
    await client.getNote(N);
    const before = vault.pushed.length;
    const res = await client.updateNote({ uuid: N, title: "t", text: "body" });
    expect(res.changed).toBe(false);
    expect(vault.pushed.length).toBe(before);
  });

  it("notes_update with a real change still writes", async () => {
    const { client, vault } = await clientFor([{ uuid: N, title: "t", text: "body" }]);
    await client.getNote(N);
    const before = vault.pushed.length;
    const res = await client.updateNote({ uuid: N, title: "renamed" });
    expect(res.changed).toBe(true);
    expect(vault.pushed.length).toBeGreaterThan(before);
  });
});
