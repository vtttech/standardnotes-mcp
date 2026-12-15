import { describe, expect, it } from "vitest";
import {
  compactFrontmatter,
  deleteFrontmatterKey,
  parseFrontmatter,
  setFrontmatterKey,
  stripFrontmatter,
} from "./frontmatter.js";
import { aiPolicyOf } from "./governance.js";

describe("compactFrontmatter", () => {
  const DOC = [
    "---",
    "org: wsd",
    "type: daily",
    "client: wsd",
    "date: 2026-12-10",
    "status: active",
    "tags: [focus, deep]",
    "ai: read-only",
    "ai-claude: no-access",
    "---",
    "",
    "body text",
  ].join("\n");

  it("returns the note's metadata as short fields, without governance keys", () => {
    expect(compactFrontmatter(DOC)).toEqual({
      fields: {
        status: "active",
        type: "daily",
        client: "wsd",
        date: "2026-12-10",
        org: "wsd",
        tags: "focus, deep",
      },
      more: 0,
    });
  });

  it("never shows ai keys and never counts them as left out", () => {
    const fm = compactFrontmatter("---\norg: wsd\nai: ok\n---\n\nbody");
    expect(fm?.fields).toEqual({ org: "wsd" });
    expect(fm?.more).toBe(0);
  });

  it("puts the keys a listing is read for first, whatever the document order", () => {
    const fm = compactFrontmatter(DOC);
    expect(Object.keys(fm?.fields ?? {}).slice(0, 5)).toEqual([
      "status",
      "type",
      "client",
      "date",
      "org",
    ]);
  });

  it("keeps status and focus even when a long jira list would eat the budget", () => {
    const note = [
      "---",
      "jira: [SMARTMEET, PINE369, A, B, C, D, E, F, G, H]",
      `series: ${"x".repeat(120)}`,
      "org: wsd",
      "type: daily",
      "client: wsd",
      "date: 2026-12-10",
      "status: active",
      "focus: deep work",
      "---",
      "",
      "body",
    ].join("\n");
    const fm = compactFrontmatter(note);
    expect(fm?.fields.status).toBe("active");
    expect(fm?.fields.focus).toBe("deep work");
    // long lists read as their first two entries plus a count
    expect(fm?.fields.jira).toBe("SMARTMEET, PINE369 +8");
    // the key that didn't fit is counted, not silently dropped
    expect(fm?.fields.series).toBeUndefined();
    expect(fm?.more).toBeGreaterThan(0);
  });

  it("flattens and cuts long scalar values", () => {
    const fm = compactFrontmatter(`---\nnote: ${"x".repeat(200)}\n---\n\nbody`);
    expect(fm?.fields.note).toHaveLength(60);
    expect(fm?.fields.note?.endsWith("…")).toBe(true);
  });

  it("caps the keys and reports how many were left out", () => {
    const many = `---\n${Array.from({ length: 30 }, (_, i) => `k${i}: value-${i}`).join("\n")}\n---\n\nbody`;
    const fm = compactFrontmatter(many);
    expect(Object.keys(fm?.fields ?? {}).length).toBeLessThanOrEqual(10);
    expect(fm?.more).toBe(30 - Object.keys(fm?.fields ?? {}).length);
  });

  it("is null for a note without frontmatter, empty fields when it has nothing to show", () => {
    expect(compactFrontmatter("just text")).toBeNull();
    expect(compactFrontmatter("---\nai: ok\n---\n\nbody")).toEqual({ fields: {}, more: 0 });
  });
});

describe("stripFrontmatter", () => {
  it("returns the body without the YAML block", () => {
    expect(stripFrontmatter("---\norg: wsd\ntype: daily\n---\n\ncoffee")).toBe("coffee");
  });

  it("handles CRLF notes", () => {
    expect(stripFrontmatter("---\r\norg: wsd\r\n---\r\n\r\ncoffee")).toBe("coffee");
  });

  it("leaves text without a complete block alone", () => {
    expect(stripFrontmatter("just text")).toBe("just text");
    expect(stripFrontmatter("---\nno closing fence")).toBe("---\nno closing fence");
  });
});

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

  it("creates a block when none exists, with a blank line before the closing fence", () => {
    const out = setFrontmatterKey("# Note\n\nbody", "status", "draft");
    expect(out).toBe("---\nstatus: draft\n\n---\n\n# Note\n\nbody");
    expect(parseFrontmatter(out).data.status).toBe("draft");
  });

  describe("blank line before the closing fence (setext-heading guard)", () => {
    const SPACED = "---\nstatus: draft\ndate: 2026-12-04\n\n---\n\n# Body";

    it("keeps it when updating the last key", () => {
      expect(setFrontmatterKey(SPACED, "date", "2026-12-11")).toBe(
        "---\nstatus: draft\ndate: 2026-12-11\n\n---\n\n# Body",
      );
    });

    it("keeps it when updating a middle key", () => {
      expect(setFrontmatterKey(SPACED, "status", "final")).toBe(
        "---\nstatus: final\ndate: 2026-12-04\n\n---\n\n# Body",
      );
    });

    it("adds a new key above it", () => {
      expect(setFrontmatterKey(SPACED, "owner", "V")).toBe(
        "---\nstatus: draft\ndate: 2026-12-04\nowner: V\n\n---\n\n# Body",
      );
    });

    it("keeps CRLF line endings", () => {
      const crlf = SPACED.replace(/\n/g, "\r\n");
      expect(setFrontmatterKey(crlf, "owner", "V")).toBe(
        "---\r\nstatus: draft\r\ndate: 2026-12-04\r\nowner: V\r\n\r\n---\r\n\r\n# Body",
      );
    });

    it("keeps it when deleting a key", () => {
      expect(deleteFrontmatterKey(SPACED, "status")).toBe(
        "---\ndate: 2026-12-04\n\n---\n\n# Body",
      );
    });

    it("still drops the whole block when the last key goes", () => {
      expect(deleteFrontmatterKey("---\nonly: one\n\n---\n\nbody", "only")).toBe("body");
    });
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
