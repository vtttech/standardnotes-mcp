import { describe, expect, it } from "vitest";
import {
  getSectionBody,
  insertIntoSection,
  outline,
} from "./markdownSections.js";
import { ToolError } from "../security/errors.js";

const DOC = [
  "# Projects",
  "",
  "Intro line.",
  "",
  "## Alpha",
  "",
  "- first task",
  "",
  "### Notes",
  "",
  "alpha notes body",
  "",
  "## Beta",
  "",
  "beta body",
  "",
  "# Log",
  "",
  "2026-01-01 started",
].join("\n");

describe("outline", () => {
  it("lists headings with levels and full paths", () => {
    const o = outline(DOC);
    expect(o.map((h) => [h.level, h.title])).toEqual([
      [1, "Projects"],
      [2, "Alpha"],
      [3, "Notes"],
      [2, "Beta"],
      [1, "Log"],
    ]);
    expect(o[2]?.path).toEqual(["Projects", "Alpha", "Notes"]);
  });

  it("ignores headings inside fenced code blocks", () => {
    const doc = "# Real\n\n```\n# fake heading\n```\n\n# Also real\n";
    const o = outline(doc);
    expect(o.map((h) => h.title)).toEqual(["Real", "Also real"]);
  });

  it("parses CRLF documents", () => {
    const doc = "# A\r\n\r\nbody\r\n\r\n## B\r\n\r\nsub body";
    expect(outline(doc).map((h) => h.title)).toEqual(["A", "B"]);
    expect(getSectionBody(doc, "A::B")).toContain("sub body");
  });

  it("ignores setext-style underlines and # inside words", () => {
    const doc = "Title\n=====\n\nvalue #hashtag inline\n\n# Real\n";
    expect(outline(doc).map((h) => h.title)).toEqual(["Real"]);
  });
});

describe("getSectionBody", () => {
  it("returns the body of a leaf section", () => {
    expect(getSectionBody(DOC, "Beta").trim()).toBe("beta body");
  });

  it("includes nested subsections in a parent section", () => {
    const body = getSectionBody(DOC, "Alpha");
    expect(body).toContain("- first task");
    expect(body).toContain("alpha notes body");
    expect(body).not.toContain("beta body");
  });

  it("resolves Parent::Child paths and rejects ambiguous bare names", () => {
    const doc = "# A\n\n## Dup\n\nfirst\n\n# B\n\n## Dup\n\nsecond\n";
    expect(() => getSectionBody(doc, "Dup")).toThrowError(ToolError);
    expect(getSectionBody(doc, "A::Dup").trim()).toBe("first");
    expect(getSectionBody(doc, "B::Dup").trim()).toBe("second");
  });

  it("throws section_not_found with available headings in the message", () => {
    try {
      getSectionBody(DOC, "Nope");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ToolError);
      const e = err as ToolError;
      expect(e.reason).toBe("section_not_found");
      expect(e.message).toContain("Projects");
    }
  });
});

describe("insertIntoSection", () => {
  it("appends at the end of a section, before the next heading", () => {
    const out = insertIntoSection(DOC, "Beta", "appended line", "append");
    const beta = getSectionBody(out, "Beta");
    expect(beta).toContain("beta body");
    expect(beta).toContain("appended line");
    expect(getSectionBody(out, "Log")).not.toContain("appended line");
    expect(outline(out).map((h) => h.title)).toEqual([
      "Projects",
      "Alpha",
      "Notes",
      "Beta",
      "Log",
    ]);
  });

  it("prepends directly under the heading", () => {
    const out = insertIntoSection(DOC, "Log", "newest first", "prepend");
    const body = getSectionBody(out, "Log");
    expect(body.indexOf("newest first")).toBeLessThan(
      body.indexOf("2026-01-01 started"),
    );
  });

  it("appends into an empty section", () => {
    const doc = "# Empty\n\n# Next\n\nbody\n";
    const out = insertIntoSection(doc, "Empty", "filled", "append");
    expect(getSectionBody(out, "Empty").trim()).toBe("filled");
    expect(getSectionBody(out, "Next").trim()).toBe("body");
  });

  it("preserves CRLF line endings", () => {
    const doc = "# A\r\n\r\nbody\r\n";
    const out = insertIntoSection(doc, "A", "more", "append");
    expect(out).toContain("\r\n");
    expect(out.replace(/\r\n/g, "")).not.toContain("\r");
    expect(getSectionBody(out, "A")).toContain("more");
  });
});
