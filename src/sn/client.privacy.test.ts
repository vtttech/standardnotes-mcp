import { beforeEach, describe, expect, it, vi } from "vitest";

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

const VISIBLE = uuid(1);
const HIDDEN = uuid(2);
const OUTSIDE = uuid(3);
const WORK = uuid(10);
const OTHER = uuid(11);

const NOTES: FixtureNote[] = [
  { uuid: VISIBLE, title: "Visible note", text: "hello world" },
  {
    uuid: HIDDEN,
    title: "Hidden secret title",
    text: "---\nai: no-access\n---\n" + "x".repeat(5000),
  },
  { uuid: OUTSIDE, title: "Outside scope", text: "y".repeat(9000) },
];
const TAGS: FixtureTag[] = [
  { uuid: WORK, title: "work", notes: [VISIBLE, HIDDEN] },
  { uuid: OTHER, title: "other", notes: [OUTSIDE] },
];

beforeEach(() => {
  syncMock.mockReset();
  loadSessionMock.mockReset();
});

describe("notes_stats never describes hidden notes", () => {
  it("excludes ai: no-access notes from counts and largest/oldest/newest", async () => {
    const { client } = await clientFor(NOTES.slice(0, 2), TAGS.slice(0, 1));
    const s = await client.stats();
    expect(s.notes.total).toBe(1);
    expect(JSON.stringify(s)).not.toContain("Hidden secret title");
    expect(s.largest?.uuid).toBe(VISIBLE);
  });

  it("scoped clients see only their tag count and no vault-wide diagnostics", async () => {
    const { client } = await clientFor(NOTES, TAGS, {
      scope: { readTags: ["work"], denyTags: [] },
    });
    const s = await client.stats();
    expect(s.tags).toBe(1);
    expect(s.notes.total).toBe(1);
    expect(JSON.stringify(s)).not.toContain("Outside scope");
    expect(s.decryptFailures).toEqual({ notes: 0, tags: 0 });
  });
});

describe("Standard Notes plan gating (never unlock paid features)", () => {
  const NOTE = uuid(20);
  const PARENT = uuid(21);
  const base: FixtureNote[] = [{ uuid: NOTE, title: "n", text: "t" }];
  const tags: FixtureTag[] = [{ uuid: PARENT, title: "top", notes: [NOTE] }];

  it("reads the plan from the roles SN reports", async () => {
    const free = await clientFor(base, tags, {}, ["CORE_USER"]);
    expect(free.client.entitlement().plan).toBe("free");
    const paid = await clientFor(base, tags, {}, ["CORE_USER", "PLUS_USER"]);
    expect(paid.client.entitlement().plan).toBe("paid");
  });

  it("free: new notes default to plain-text and paid editor types are saved as plain-text", async () => {
    const { client } = await clientFor(base, tags, {}, ["CORE_USER"]);
    const a = await client.createNote({ title: "a", text: "# hi" });
    const b = await client.createNote({ title: "b", text: "# hi", noteType: "markdown" });
    expect((await client.getNote(a))?.noteType).toBe("plain-text");
    expect((await client.getNote(b))?.noteType).toBe("plain-text");
    expect((await client.getNote(b))?.text).toBe("# hi");
  });

  it("free: super notes and nested folders are refused with reason paid_feature", async () => {
    const { client, vault } = await clientFor(base, tags, {}, ["CORE_USER"]);
    await expect(
      client.createNote({ title: "s", text: "x", noteType: "super" }),
    ).rejects.toMatchObject({ reason: "paid_feature" });
    await expect(
      client.createTag({ title: "child", parent: PARENT }),
    ).rejects.toMatchObject({ reason: "paid_feature" });
    await expect(
      client.updateNote({ uuid: NOTE, noteType: "super" }),
    ).rejects.toMatchObject({ reason: "paid_feature" });
    expect(vault.pushed).toHaveLength(0);
    // Top-level folders are a free feature.
    await expect(client.createTag({ title: "also-top" })).resolves.toBeTypeOf("string");
  });

  it("free: editing an existing note keeps its type when no type is requested", async () => {
    const md = uuid(22);
    const { client } = await clientFor(
      [{ uuid: md, title: "legacy", text: "old", noteType: "markdown" }],
      [],
      {},
      ["CORE_USER"],
    );
    await client.updateNote({ uuid: md, text: "new" });
    expect((await client.getNote(md))?.noteType).toBe("markdown");
  });

  it("paid: markdown default, super and nesting allowed", async () => {
    const { client } = await clientFor(base, tags, {}, ["PRO_USER"]);
    const a = await client.createNote({ title: "a", text: "x" });
    expect((await client.getNote(a))?.noteType).toBe("markdown");
    await expect(
      client.createTag({ title: "child", parent: PARENT }),
    ).resolves.toBeTypeOf("string");
  });
});

describe("frontmatter queries cannot probe hidden notes", () => {
  it("a predicate matching only a no-access note returns nothing", async () => {
    const secret = uuid(30);
    const { client } = await clientFor([
      { uuid: secret, title: "s", text: "---\nai: no-access\nproject: atlas\n---\nx" },
      { uuid: uuid(31), title: "v", text: "---\nproject: other\n---\nx" },
    ]);
    const r = await client.runPredicateQuery(
      { keypath: "frontmatter.project", operator: "=", value: "atlas" },
      { limit: 10, offset: 0 },
    );
    expect(r.totalCount).toBe(0);
  });
});

describe("links and backlinks never reveal hidden notes", () => {
  const A = uuid(40);
  const B = uuid(41);
  const SECRET = uuid(42);
  const OUT = uuid(43);
  const T = uuid(44);
  const notes: FixtureNote[] = [
    { uuid: A, title: "Alpha", text: "links to [[Beta]], [[Secret Plan]], [[Nowhere]] and [[Outside]]" },
    { uuid: B, title: "Beta", text: "back to [[alpha]]" },
    { uuid: SECRET, title: "Secret Plan", text: "---\nai: no-access\n---\n[[Alpha]]" },
    { uuid: OUT, title: "Outside", text: "[[Alpha]]" },
  ];
  const tags: FixtureTag[] = [{ uuid: T, title: "work", notes: [A, B, SECRET] }];

  it("resolves visible links and backlinks; hidden targets look exactly like missing ones", async () => {
    const { client } = await clientFor(notes, tags, {
      scope: { readTags: ["work"], denyTags: [] },
    });
    const l = await client.getLinks(A);
    expect(l.outgoing.map((n) => n.uuid)).toEqual([B]);
    expect(l.backlinks.map((n) => n.uuid)).toEqual([B]);
    // Secret (no-access) and Outside (out of scope) are reported the same
    // way as a note that does not exist at all.
    expect(l.unresolved.sort()).toEqual(["Nowhere", "Outside", "Secret Plan"]);
    expect(JSON.stringify(l)).not.toContain(SECRET);
    expect(JSON.stringify(l)).not.toContain(OUT);
  });

  it("refuses links to or from hidden notes as not found", async () => {
    const { client } = await clientFor(notes, tags, {
      scope: { readTags: ["work"], denyTags: [] },
    });
    await expect(client.linkNotes({ uuid: A, target: SECRET })).rejects.toMatchObject({
      reason: "note_not_found",
    });
    await expect(client.linkNotes({ uuid: A, target: uuid(99) })).rejects.toMatchObject({
      reason: "note_not_found",
    });
    await expect(client.getLinks(SECRET)).rejects.toMatchObject({ reason: "note_not_found" });
  });

  it("free: writes a wikilink only; paid: also a native reference", async () => {
    const free = await clientFor(
      [
        { uuid: A, title: "Alpha", text: "body" },
        { uuid: B, title: "Beta", text: "x" },
      ],
      [],
      {},
      ["CORE_USER"],
    );
    const r1 = await free.client.linkNotes({ uuid: A, target: B });
    expect(r1).toMatchObject({ wikilinkAdded: true, nativeLinkAdded: false });
    expect((await free.client.getNote(A))?.text).toContain("[[Beta]]");
    const again = await free.client.linkNotes({ uuid: A, target: B });
    expect(again).toMatchObject({ wikilinkAdded: false, nativeLinkAdded: false });

    const paid = await clientFor(
      [
        { uuid: A, title: "Alpha", text: "body" },
        { uuid: B, title: "Beta", text: "x" },
      ],
      [],
      {},
      ["PRO_USER"],
    );
    const r2 = await paid.client.linkNotes({ uuid: A, target: B });
    expect(r2).toMatchObject({ wikilinkAdded: true, nativeLinkAdded: true });
    const l = await paid.client.getLinks(A);
    expect(l.outgoing[0]?.via.sort()).toEqual(["native", "wikilink"]);
  });
});

describe("templates", () => {
  const TPL_TAG = uuid(50);
  const WORK_TAG = uuid(51);
  const TPL = uuid(52);
  const notes: FixtureNote[] = [
    { uuid: TPL, title: "Standup {{date}}", text: "# {{title}}\nClient: {{client}}\nMissing: {{nope}}" },
  ];
  const tags: FixtureTag[] = [
    { uuid: TPL_TAG, title: "Templates", notes: [TPL] },
    { uuid: WORK_TAG, title: "work", notes: [TPL] },
  ];

  it("creates a note from a template with variables, keeping its non-template folders", async () => {
    const { registerTemplateHandlers } = await import("../tools/templates.js");
    const { client } = await clientFor(notes, tags, {}, ["CORE_USER"]);
    const h = registerTemplateHandlers(client, { templatesTag: "Templates" });
    const list = await h.templates_list({});
    expect(list.templates.map((t) => t.uuid)).toEqual([TPL]);
    const r = await h.notes_create_from_template({ template: TPL, vars: { client: "Acme" } });
    expect(r.title).toMatch(/^Standup \d{4}-\d{2}-\d{2}$/);
    expect(r.unfilled).toEqual(["nope"]);
    const created = await client.getNote(r.uuid);
    expect(created?.text).toContain("Client: Acme");
    expect(created?.text).toContain(`# ${r.title}`);
    expect(created?.noteType).toBe("plain-text");
    expect(created?.tags).toEqual(["work"]);
  });

  it("templates outside the client's scope are invisible", async () => {
    const { registerTemplateHandlers } = await import("../tools/templates.js");
    const { client } = await clientFor(
      [...notes, { uuid: uuid(53), title: "w", text: "x" }],
      [
        { uuid: TPL_TAG, title: "Templates", notes: [TPL] },
        { uuid: WORK_TAG, title: "work", notes: [uuid(53)] },
      ],
      { scope: { readTags: ["work"], denyTags: [] } },
    );
    const h = registerTemplateHandlers(client, { templatesTag: "Templates" });
    const list = await h.templates_list({});
    expect(list.templates).toEqual([]);
    expect(list.notice).toBeDefined();
    await expect(h.notes_create_from_template({ template: TPL })).rejects.toMatchObject({
      reason: "template_not_found",
    });
  });
});

describe("periodic notes", () => {
  it("creates the current week's note once, then appends to it", async () => {
    const { registerDailyHandlers } = await import("../tools/daily.js");
    const { client } = await clientFor([{ uuid: uuid(60), title: "x", text: "y" }], [], {}, ["CORE_USER"]);
    const d = registerDailyHandlers(client);
    const first = await d.periodic_append({ period: "week", content: "goal one" });
    expect(first.created).toBe(true);
    expect(first.title).toMatch(/^Week \d{4}-W\d{2}$/);
    const second = await d.periodic_append({ period: "week", content: "goal two" });
    expect(second).toMatchObject({ created: false, uuid: first.uuid });
    const note = await client.getNote(first.uuid);
    expect(note?.text).toContain("goal one");
    expect(note?.text).toContain("goal two");
    expect(note?.noteType).toBe("plain-text");
    const listed = await d.periodic_list({ period: "month" });
    expect(listed.notes.map((n) => n.uuid)).toContain(first.uuid);
  });

  it("refuses to create a note for a past period", async () => {
    const { registerDailyHandlers } = await import("../tools/daily.js");
    const { client } = await clientFor([{ uuid: uuid(61), title: "x", text: "y" }]);
    const d = registerDailyHandlers(client);
    await expect(
      d.periodic_append({ period: "month", content: "x", date: "2020-01-15" }),
    ).rejects.toMatchObject({ reason: "periodic_note_not_found" });
  });

  it("files new periodic notes under SN_PERIODIC_TAG when visible", async () => {
    const { registerDailyHandlers } = await import("../tools/daily.js");
    const J = uuid(62);
    const { client } = await clientFor([{ uuid: uuid(63), title: "x", text: "y" }], [{ uuid: J, title: "Journal" }]);
    const d = registerDailyHandlers(client, "journal");
    const r = await d.periodic_append({ content: "today" });
    expect((await client.getNote(r.uuid))?.tags).toEqual(["Journal"]);
  });

  it("matches notes by creation date using SN's microsecond timestamps", async () => {
    const { registerDailyHandlers } = await import("../tools/daily.js");
    const n = uuid(64);
    const { client } = await clientFor([
      { uuid: n, title: "old entry", text: "x", createdAt: "2026-03-10T18:00:00.000Z" },
    ]);
    const d = registerDailyHandlers(client);
    const r = await d.periodic_list({ date: "2026-03-10" });
    expect(r.notes.map((x) => x.uuid)).toEqual([n]);
  });
});

describe("deletions made in another client", () => {
  it("are applied even when a write's response carries them", async () => {
    const { client, vault } = await clientFor(NOTES.slice(0, 1).concat(NOTES[2]!), TAGS);
    const titles = async () =>
      JSON.stringify(await client.listNotes({ limit: 100, offset: 0, includeTrashed: true }));
    expect(await titles()).toContain("Outside scope");

    // Deleted in the SN app between the write's pre-sync and its push, so
    // only the push response carries the deletions.
    let injected = false;
    syncMock.mockImplementation(async (cfg: unknown, params: { items?: unknown[] }) => {
      if (!injected && (params.items?.length ?? 0) > 0) {
        injected = true;
        vault.deleteRemotely(OUTSIDE);
        vault.deleteRemotely(OTHER);
      }
      return vault.sync(cfg, params);
    });
    await client.appendNote({ uuid: VISIBLE, content: "more", position: "append" });
    await client.sync();

    expect(await titles()).not.toContain("Outside scope");
    expect((await client.listTags()).map((t) => t.uuid)).not.toContain(OTHER);
  });

  it("are applied on a plain resync", async () => {
    const { client, vault } = await clientFor(NOTES.slice(0, 1).concat(NOTES[2]!), TAGS);
    vault.deleteRemotely(OUTSIDE);
    await client.sync();
    const list = await client.listNotes({ limit: 100, offset: 0, includeTrashed: true });
    expect(JSON.stringify(list)).not.toContain("Outside scope");
  });
});

describe("protected notes are invisible", () => {
  const PROT = uuid(50);
  const SECRET = "Bank PIN 4821";
  const notes: FixtureNote[] = [
    { uuid: VISIBLE, title: "Visible note", text: `hello world, see [[${SECRET}]]` },
    {
      uuid: PROT,
      title: SECRET,
      text: "---\nstatus: active\n---\ntomatoes secret body\n- [ ] call the bank\n[[Visible note]]",
      protected: true,
    },
  ];
  const tags: FixtureTag[] = [{ uuid: WORK, title: "work", notes: [VISIBLE, PROT] }];
  const leaks = (v: unknown) => {
    const s = JSON.stringify(v);
    // The visible note's own text names the protected title in a [[wikilink]];
    // that's the user's visible text, so leaks are judged by uuid and body.
    return s.includes(PROT) || s.includes("tomatoes") || s.includes("call the bank");
  };
  const search = (query: string) => ({
    query, mode: "text" as const, limit: 50, contextLength: 40, maxMatchesPerHit: 3,
    includeDescendants: false, includeTrashed: true,
  });

  it("never appears in any read path", async () => {
    const { client } = await clientFor(notes, tags);
    expect(leaks(await client.listNotes({ limit: 100, offset: 0, includeTrashed: true }))).toBe(false);
    const s = await client.stats();
    expect(s.notes.total).toBe(1);
    expect(leaks(s)).toBe(false);
    expect(JSON.stringify(s)).not.toContain(SECRET);
    for (const q of ["tomatoes", "tomatos", "call the bank"]) {
      const r = await client.searchNotes(search(q));
      expect(r.totalCount).toBe(0);
      expect(leaks(r)).toBe(false);
    }
    // Matches the visible note (its text names the title), never the protected one.
    const byTitle = await client.searchNotes(search("Bank PIN"));
    expect(byTitle.hits.map((h) => h.uuid)).toEqual([VISIBLE]);
    expect(await client.getNote(PROT)).toBeNull();
    const tagList = await client.listTags();
    expect(tagList.find((t) => t.uuid === WORK)?.noteCount).toBe(1);
    expect(leaks(await client.getTag(WORK))).toBe(false);
    const q = await client.runPredicateQuery(
      { keypath: "text", operator: "includes", value: "tomatoes" }, { limit: 50, offset: 0 });
    expect(q.totalCount).toBe(0);
    const fm = await client.runPredicateQuery(
      { keypath: "frontmatter.status", operator: "=", value: "active" }, { limit: 50, offset: 0 });
    expect(fm.totalCount).toBe(0);
    expect(leaks(await client.listTasks({ includeDone: true, limit: 100 }))).toBe(false);
    expect(leaks(await client.listNotesCreatedBetween(0, Date.now() + 1e12))).toBe(false);
    const links = await client.getLinks(VISIBLE);
    expect(links.backlinks).toEqual([]);
    expect(links.outgoing.map((l) => l.uuid)).not.toContain(PROT);
    // Resolves like a note that doesn't exist.
    expect(links.unresolved).toContain(SECRET);
    await expect(client.getLinks(PROT)).rejects.toThrow(/not found/i);
    await expect(client.getNoteTagUuids(PROT)).rejects.toThrow(/not found/i);
  });

  it("every write path answers exactly like a missing note", async () => {
    const { client, vault } = await clientFor(notes, tags);
    const missing = uuid(99);
    for (const id of [PROT, missing]) {
      await expect(client.appendNote({ uuid: id, content: "x", position: "append" })).rejects.toThrow(/not found/i);
      await expect(client.updateNote({ uuid: id, text: "x" })).rejects.toThrow(/not found/i);
      await expect(client.deleteNote(id, false)).rejects.toThrow(/not found/i);
      await expect(client.attachTag(id, WORK)).rejects.toThrow(/not found/i);
    }
    const batch = await client.updateNotesBatch([{ uuid: PROT, text: "x" }]);
    expect(batch.failed).toEqual([{ uuid: PROT, error: "not found" }]);
    const del = await client.deleteNotesBatch([PROT], false);
    expect(del.failed).toEqual([{ uuid: PROT, error: "not found" }]);
    expect(vault.pushed.some((i) => i.uuid === PROT)).toBe(false);
  });
});
