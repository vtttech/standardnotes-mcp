import { describe, expect, it } from "vitest";
import { searchDecryptedNotes, type SearchCoreOptions } from "./search.js";
import type { DecryptedNote } from "./protocol004.js";

function note(over: Partial<DecryptedNote> = {}): DecryptedNote {
  return {
    uuid: crypto.randomUUID(),
    title: "t",
    text: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    trashed: false,
    protected: false,
    locked: false,
    noteType: "markdown",
    updated_at_timestamp: Date.parse("2026-01-01T00:00:00Z"),
    created_at_timestamp: Date.parse("2026-01-01T00:00:00Z"),
    ...over,
  };
}

function opts(over: Partial<SearchCoreOptions> = {}): SearchCoreOptions {
  return {
    query: "x",
    mode: "text",
    contextLength: 40,
    maxMatchesPerHit: 10,
    includeTrashed: false,
    ...over,
  };
}

describe("searchDecryptedNotes text mode", () => {
  it("requires every token to match", () => {
    const a = note({ title: "groceries", text: "milk and eggs" });
    const b = note({ title: "groceries", text: "only milk" });
    const { hits, totalCount } = searchDecryptedNotes([a, b], opts({ query: "milk eggs" }));
    expect(totalCount).toBe(1);
    expect(hits[0]?.note.uuid).toBe(a.uuid);
  });

  it("matches case-insensitively across title and body", () => {
    const a = note({ title: "Dentist", text: "appointment FRIDAY" });
    const { totalCount } = searchDecryptedNotes([a], opts({ query: "dentist friday" }));
    expect(totalCount).toBe(1);
  });

  it("returns snippet windows around matches", () => {
    const long = "x".repeat(200) + " NEEDLE " + "y".repeat(200);
    const a = note({ text: long });
    const { hits } = searchDecryptedNotes([a], opts({ query: "needle", contextLength: 20 }));
    expect(hits[0]?.matches).toHaveLength(1);
    const snippet = hits[0]?.matches[0]?.snippet ?? "";
    expect(snippet).toContain("NEEDLE");
    expect(snippet.length).toBeLessThan(60);
    expect(snippet.startsWith("…")).toBe(true);
  });

  it("caps matches per hit and reports truncation", () => {
    const a = note({ text: "a ".repeat(50) });
    const { hits } = searchDecryptedNotes(
      [a],
      opts({ query: "a", maxMatchesPerHit: 3 }),
    );
    expect(hits[0]?.matches).toHaveLength(3);
    expect(hits[0]?.totalMatches).toBe(50);
    expect(hits[0]?.truncated).toBe(true);
  });
});

describe("searchDecryptedNotes regex mode", () => {
  it("matches a regex pattern", () => {
    const a = note({ text: "call mom at 555-1234" });
    const b = note({ text: "no numbers here" });
    const { hits, totalCount } = searchDecryptedNotes(
      [a, b],
      opts({ query: "\\d{3}-\\d{4}", mode: "regex" }),
    );
    expect(totalCount).toBe(1);
    expect(hits[0]?.note.uuid).toBe(a.uuid);
  });

  it("rejects unsafe regex", () => {
    expect(() =>
      searchDecryptedNotes([], opts({ query: "(a+)+", mode: "regex" })),
    ).toThrowError(/backtracking|unsafe/i);
  });
});

describe("searchDecryptedNotes filters", () => {
  const old = note({
    title: "old",
    updated_at_timestamp: Date.parse("2025-01-01T00:00:00Z"),
  });
  const fresh = note({
    title: "fresh",
    updated_at_timestamp: Date.parse("2026-06-01T00:00:00Z"),
  });
  const trashed = note({ title: "gone", trashed: true });
  const tagged = note({ title: "tagged" });
  const all = [old, fresh, trashed, tagged].map((n) => ({
    ...n,
    text: "common",
  }));

  it("excludes trashed notes unless includeTrashed", () => {
    expect(searchDecryptedNotes(all, opts({ query: "common" })).totalCount).toBe(3);
    expect(
      searchDecryptedNotes(all, opts({ query: "common", includeTrashed: true }))
        .totalCount,
    ).toBe(4);
  });

  it("filters by updatedAfter/updatedBefore", () => {
    const after = searchDecryptedNotes(
      all,
      opts({ query: "common", updatedAfter: Date.parse("2026-01-01T00:00:00Z") }),
    );
    expect(after.hits.map((h) => h.note.title)).toEqual(["fresh", "tagged"]);
    expect(after.totalCount).toBe(2);
    const before = searchDecryptedNotes(
      all,
      opts({ query: "common", updatedBefore: Date.parse("2025-12-31T00:00:00Z") }),
    );
    expect(before.totalCount).toBe(1);
    expect(before.hits[0]?.note.title).toBe("old");
  });

  it("filters by isAllowed predicate (tag filter / read scope)", () => {
    const { totalCount, hits } = searchDecryptedNotes(
      all,
      opts({ query: "common", isAllowed: (id) => id === tagged.uuid }),
    );
    expect(totalCount).toBe(1);
    expect(hits[0]?.note.uuid).toBe(tagged.uuid);
  });

  it("sorts hits by updated descending", () => {
    const { hits } = searchDecryptedNotes(all, opts({ query: "common" }));
    expect(hits[0]?.note.title).toBe("fresh");
  });
});
