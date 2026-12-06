import { describe, expect, it } from "vitest";
import {
  evaluatePredicate,
  isPredicateJson,
  notePredicateTarget,
  summarizePredicate,
  type PredicateJson,
} from "./predicates.js";
import type { DecryptedNote } from "./protocol004.js";

const target: Record<string, unknown> = {
  uuid: "n1",
  content_type: "Note",
  title: "Weekly review — 2026-12-01",
  text: "Finished the MCP release. TODO: write docs.",
  trashed: false,
  archived: true,
  pinned: false,
  protected: false,
  noteType: "markdown",
  tagsCount: 0,
  updated_at_timestamp: 100,
};

function leaf(keypath: string, operator: string, value: unknown): PredicateJson {
  return { keypath, operator, value };
}

describe("evaluatePredicate leaves", () => {
  it("equality on booleans, with string coercion", () => {
    expect(evaluatePredicate(leaf("trashed", "=", false), target)).toBe(true);
    expect(evaluatePredicate(leaf("archived", "=", "true"), target)).toBe(true);
    expect(evaluatePredicate(leaf("pinned", "=", true), target)).toBe(false);
  });

  it("inequality", () => {
    expect(evaluatePredicate(leaf("noteType", "!=", "super"), target)).toBe(true);
  });

  it("numeric comparisons", () => {
    expect(evaluatePredicate(leaf("tagsCount", "=", 0), target)).toBe(true);
    expect(evaluatePredicate(leaf("updated_at_timestamp", ">", 50), target)).toBe(true);
    expect(evaluatePredicate(leaf("updated_at_timestamp", "<", 50), target)).toBe(false);
  });

  it("string operators", () => {
    expect(evaluatePredicate(leaf("title", "startsWith", "weekly"), target)).toBe(true);
    expect(evaluatePredicate(leaf("text", "includes", "mcp release"), target)).toBe(true);
    expect(evaluatePredicate(leaf("title", "matches", "review \\u2014 \\d{4}"), target)).toBe(true);
  });

  it("in operator", () => {
    expect(evaluatePredicate(leaf("noteType", "in", ["markdown", "code"]), target)).toBe(true);
    expect(evaluatePredicate(leaf("noteType", "in", ["super"]), target)).toBe(false);
  });

  it("unknown keypath only satisfies !=", () => {
    expect(evaluatePredicate(leaf("nope", "=", 1), target)).toBe(false);
    expect(evaluatePredicate(leaf("nope", "!=", 1), target)).toBe(true);
  });

  it("rejects unsafe regex in matches", () => {
    expect(() => evaluatePredicate(leaf("text", "matches", "(a+)+"), target)).toThrow();
  });
});

describe("evaluatePredicate compounds", () => {
  it("and / or / not", () => {
    const and: PredicateJson = {
      operator: "and",
      value: [leaf("trashed", "=", false), leaf("archived", "=", true)],
    };
    expect(evaluatePredicate(and, target)).toBe(true);
    const or: PredicateJson = {
      operator: "or",
      value: [leaf("pinned", "=", true), leaf("archived", "=", true)],
    };
    expect(evaluatePredicate(or, target)).toBe(true);
    const not: PredicateJson = { operator: "not", value: leaf("pinned", "=", true) };
    expect(evaluatePredicate(not, target)).toBe(true);
  });

  it("nested compounds — the untagged system view shape", () => {
    const untagged: PredicateJson = {
      operator: "and",
      value: [
        leaf("content_type", "=", "Note"),
        leaf("tagsCount", "=", 0),
        { operator: "not", value: leaf("trashed", "=", true) },
      ],
    };
    expect(evaluatePredicate(untagged, target)).toBe(true);
    expect(evaluatePredicate(untagged, { ...target, tagsCount: 2 })).toBe(false);
  });
});

describe("helpers", () => {
  it("isPredicateJson guards", () => {
    expect(isPredicateJson({ operator: "and", value: [] })).toBe(true);
    expect(isPredicateJson(null)).toBe(false);
    expect(isPredicateJson("x")).toBe(false);
  });

  it("notePredicateTarget exposes SN key names", () => {
    const note = {
      uuid: "u",
      title: "t",
      text: "b",
      createdAt: "",
      updatedAt: "",
      trashed: true,
      protected: false,
      locked: false,
      archived: false,
      pinned: true,
      noteType: "markdown",
      updated_at_timestamp: 5,
      created_at_timestamp: 1,
    } as DecryptedNote;
    const t = notePredicateTarget(note, 3);
    expect(t.content_type).toBe("Note");
    expect(t.tagsCount).toBe(3);
    expect(t.trashed).toBe(true);
    expect(t.pinned).toBe(true);
  });

  it("summarizePredicate renders a readable line", () => {
    const s = summarizePredicate({
      operator: "and",
      value: [leaf("trashed", "=", false), leaf("title", "startsWith", "W")],
    });
    expect(s).toBe('trashed = false AND title startsWith "W"');
  });
});

describe("frontmatter keypaths", () => {
  const note = (text: string, noteType = "plain-text") =>
    ({
      uuid: "u",
      title: "t",
      text,
      trashed: false,
      archived: false,
      pinned: false,
      protected: false,
      locked: false,
      noteType,
      created_at_timestamp: 0,
      updated_at_timestamp: 0,
      createdAt: "",
      updatedAt: "",
      references: [],
      extra: {},
    }) as unknown as Parameters<typeof notePredicateTarget>[0];
  const doc = "---\nstatus: active\npriority: 2\ntags:\n  - client\n  - urgent\n---\nbody";

  it("matches scalar, numeric and list frontmatter values", () => {
    const t = notePredicateTarget(note(doc), 0);
    expect(evaluatePredicate({ keypath: "frontmatter.status", operator: "=", value: "active" }, t)).toBe(true);
    expect(evaluatePredicate({ keypath: "frontmatter.priority", operator: ">=", value: 2 }, t)).toBe(true);
    expect(evaluatePredicate({ keypath: "frontmatter.tags", operator: "includes", value: "client" }, t)).toBe(true);
    expect(evaluatePredicate({ keypath: "frontmatter.missing", operator: "=", value: "x" }, t)).toBe(false);
  });

  it("super notes and notes without a block have no frontmatter", () => {
    expect(notePredicateTarget(note(doc, "super"), 0).frontmatter).toEqual({});
    expect(notePredicateTarget(note("plain body"), 0).frontmatter).toEqual({});
  });
});
