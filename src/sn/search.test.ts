import { describe, expect, it } from "vitest";
import {
  editDistance,
  searchDecryptedNotes,
  titleSimilarity,
  type SearchCoreOptions,
} from "./search.js";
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
    archived: false,
    pinned: false,
    references: [],
    extra: {},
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

describe("relevance ranking and fuzzy matching", () => {
  it("ranks title matches and denser matches above passing mentions", () => {
    const passing = note({ title: "Groceries", text: "also remember the budget", updated_at_timestamp: 3 });
    const dense = note({ title: "Notes", text: "budget budget budget plan", updated_at_timestamp: 2 });
    const titled = note({ title: "Budget 2026", text: "numbers", updated_at_timestamp: 1 });
    const r = searchDecryptedNotes([passing, dense, titled], opts({ query: "budget" }));
    expect(r.hits[0]?.note.uuid).toBe(titled.uuid);
    expect(r.hits[2]?.note.uuid).toBe(passing.uuid);
    const byDate = searchDecryptedNotes([passing, dense, titled], opts({ query: "budget", sort: "updated" }));
    expect(byDate.hits.map((h) => h.note.uuid)).toEqual([passing.uuid, dense.uuid, titled.uuid]);
  });

  it("tolerates typos in body words and marks the hit fuzzy", () => {
    const n = note({ title: "Trip", text: "booked the restaurant downtown" });
    const r = searchDecryptedNotes([n], opts({ query: "resturant" }));
    expect(r.totalCount).toBe(1);
    expect(r.hits[0]?.fuzzy).toBe(true);
    expect(r.hits[0]?.matches[0]?.snippet).toContain("restaurant");
    expect(searchDecryptedNotes([n], opts({ query: "resturant", fuzzy: false })).totalCount).toBe(0);
  });

  it("finds a note by a misspelled title", () => {
    const n = note({ title: "Meeting Notes", text: "agenda" });
    const r = searchDecryptedNotes([n, note({ title: "Other", text: "x" })], opts({ query: "meeting notse" }));
    expect(r.hits[0]?.note.uuid).toBe(n.uuid);
  });

  it("does not fuzz short words", () => {
    const n = note({ text: "the cat sat" });
    expect(searchDecryptedNotes([n], opts({ query: "cut" })).totalCount).toBe(0);
  });

  it("hidden notes never influence ranking", () => {
    const a = note({ title: "A", text: "alpha beta", updated_at_timestamp: 1 });
    const b = note({ title: "B", text: "alpha alpha gamma", updated_at_timestamp: 2 });
    const hidden = Array.from({ length: 20 }, () => note({ text: "alpha alpha alpha" }));
    const allowed = new Set([a.uuid, b.uuid]);
    const withHidden = searchDecryptedNotes([a, b, ...hidden], opts({ query: "alpha beta", isAllowed: (u) => allowed.has(u) }));
    const without = searchDecryptedNotes([a, b], opts({ query: "alpha beta" }));
    expect(withHidden.hits.map((h) => h.note.uuid)).toEqual(without.hits.map((h) => h.note.uuid));
    expect(withHidden.totalCount).toBe(without.totalCount);
  });
});

describe("fuzzy helpers", () => {
  it("editDistance exits early beyond max", () => {
    expect(editDistance("kitten", "sitting", 3)).toBe(3);
    expect(editDistance("kitten", "sitting", 1)).toBe(2);
    expect(editDistance("abc", "abcdefgh", 2)).toBe(3);
  });
  it("titleSimilarity is 1 for identical and low for unrelated", () => {
    expect(titleSimilarity("Weekly Review", "weekly review")).toBe(1);
    expect(titleSimilarity("Weekly Review", "Tax documents")).toBeLessThan(0.2);
  });
});
