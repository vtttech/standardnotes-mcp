import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TOOL_ANNOTATIONS, annotationsFor } from "./toolAnnotations.js";

const source = readFileSync(fileURLToPath(new URL("./server.ts", import.meta.url)), "utf8");
const registered = [...source.matchAll(/registerTool\(\s*"([a-z_]+)"/g)].map((m) => m[1]!);
const writeTools = [
  ...(source.match(/const WRITE_TOOLS = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? "").matchAll(
    /"([a-z_]+)"/g,
  ),
].map((m) => m[1]!);

describe("tool annotations", () => {
  it("covers every tool the server registers, with one left over", () => {
    expect(registered.length).toBeGreaterThan(20);
    expect(Object.keys(TOOL_ANNOTATIONS).sort()).toEqual([...registered].sort());
  });

  it("gives every tool a title and both safety hints", () => {
    for (const name of registered) {
      const annotation = annotationsFor(name);
      expect(annotation.title.trim().length, name).toBeGreaterThan(0);
      expect(typeof annotation.readOnlyHint, name).toBe("boolean");
      expect(typeof annotation.destructiveHint, name).toBe("boolean");
      if (annotation.readOnlyHint) {
        expect(annotation.destructiveHint, name).toBe(false);
      }
    }
  });

  it("never marks a write tool read-only", () => {
    expect(writeTools.length).toBeGreaterThan(10);
    for (const name of writeTools) {
      expect(annotationsFor(name).readOnlyHint, name).toBe(false);
    }
  });

  it("marks the known destructive tools", () => {
    for (const name of ["notes_delete", "tags_delete", "notes_update", "notes_frontmatter"]) {
      expect(annotationsFor(name).destructiveHint, name).toBe(true);
    }
  });
});
