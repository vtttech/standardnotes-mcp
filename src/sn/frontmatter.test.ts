import { describe, expect, it } from "vitest";
import {
  deleteFrontmatterKey,
  parseFrontmatter,
  setFrontmatterKey,
} from "./frontmatter.js";
import { aiPolicyOf } from "./governance.js";

const DOC = [
  "---",
  "status: draft",
  "review-by: 2026-03-01",
  "tags: [a, b]",
  "nested:",
  "  inner: value",
  "list:",
  "  - one",
  "  - two",
  "---",
  "",
  "# Body",
  "",
  "text here",
].join("\n");

describe("parseFrontmatter", () => {
  it("parses top-level scalars, inline arrays, and dash lists", () => {
    const { data } = parseFrontmatter(DOC);
    expect(data.status).toBe("draft");
    expect(data["review-by"]).toBe("2026-03-01");
    expect(data.tags).toEqual(["a", "b"]);
    expect(data.list).toEqual(["one", "two"]);
    expect(typeof data.nested).toBe("string"); // nested map → raw string
  });

  it("returns empty data when no block exists", () => {
    const { data, blockStart } = parseFrontmatter("# Just a note\n\nbody");
    expect(data).toEqual({});
    expect(blockStart).toBeNull();
  });

  it("parses booleans and numbers", () => {
    const { data } = parseFrontmatter("---\ndone: true\ncount: 42\n---\n");
    expect(data.done).toBe(true);
    expect(data.count).toBe(42);
  });
});

describe("setFrontmatterKey", () => {
  it("replaces an existing key in place", () => {
    const out = setFrontmatterKey(DOC, "status", "final");
    const { data } = parseFrontmatter(out);
    expect(data.status).toBe("final");
    // Other lines preserved
    expect(out).toContain("  inner: value");
    expect(out).toContain("# Body");
  });

  it("adds a new key before the closing fence", () => {
    const out = setFrontmatterKey(DOC, "ai", "read-only");
    expect(parseFrontmatter(out).data.ai).toBe("read-only");
  });

  it("creates a block when none exists", () => {
    const out = setFrontmatterKey("# Note\n\nbody", "status", "draft");
    expect(out.startsWith("---\nstatus: draft\n---")).toBe(true);
    expect(parseFrontmatter(out).data.status).toBe("draft");
  });

  it("quotes strings that need it", () => {
    const out = setFrontmatterKey(DOC, "note", "has: colon");
    expect(out).toContain('note: "has: colon"');
    expect(parseFrontmatter(out).data.note).toBe("has: colon");
  });

  it("serializes arrays inline", () => {
    const out = setFrontmatterKey(DOC, "tags", ["x", "y"]);
    expect(parseFrontmatter(out).data.tags).toEqual(["x", "y"]);
  });
});

describe("deleteFrontmatterKey", () => {
  it("removes a key and its continuation lines", () => {
    const out = deleteFrontmatterKey(DOC, "list");
    const { data } = parseFrontmatter(out);
    expect(data.list).toBeUndefined();
    expect(data.status).toBe("draft");
  });

  it("removes the whole block when the last key is deleted", () => {
    const doc = "---\nonly: one\n---\n\nbody";
    const out = deleteFrontmatterKey(doc, "only");
    expect(out).toBe("body");
  });

  it("is a no-op for a missing key", () => {
    expect(deleteFrontmatterKey(DOC, "nope")).toBe(DOC);
  });
});

describe("aiPolicyOf", () => {
  it("defaults to ok", () => {
    expect(aiPolicyOf("# no frontmatter")).toBe("ok");
    expect(aiPolicyOf("---\nstatus: draft\n---\nbody")).toBe("ok");
  });

  it("recognizes read-only spellings", () => {
    expect(aiPolicyOf("---\nai: read-only\n---\n")).toBe("read-only");
    expect(aiPolicyOf("---\nai: ReadOnly\n---\n")).toBe("read-only");
  });

  it("recognizes no-access spellings", () => {
    expect(aiPolicyOf("---\nai: no-access\n---\n")).toBe("no-access");
    expect(aiPolicyOf("---\nai: private\n---\n")).toBe("no-access");
  });

  it("applies per-client keys only to matching clients", () => {
    const doc = "---\nai-claude: no-access\n---\nbody";
    expect(aiPolicyOf(doc, "claude-desktop")).toBe("no-access");
    expect(aiPolicyOf(doc, "Claude Code")).toBe("no-access");
    expect(aiPolicyOf(doc, "lumo")).toBe("ok");
    expect(aiPolicyOf(doc)).toBe("ok"); // unknown caller → global default
  });

  it("per-client key overrides the global key", () => {
    const doc = "---\nai: read-only\nai-kimi: ok\n---\nbody";
    expect(aiPolicyOf(doc, "kimi-cli")).toBe("ok");
    expect(aiPolicyOf(doc, "claude-desktop")).toBe("read-only");
  });

  it("per-client read-only is enforced for the matching client", () => {
    const doc = "---\nai-kimi: read-only\n---\nbody";
    expect(aiPolicyOf(doc, "Kimi Code")).toBe("read-only");
    expect(aiPolicyOf(doc, "lumo")).toBe("ok");
  });

  it("ignores too-short suffixes to avoid accidental matches", () => {
    const doc = "---\nai-x: no-access\n---\nbody";
    expect(aiPolicyOf(doc, "x-client")).toBe("ok");
  });
});
