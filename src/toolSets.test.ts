import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CORE_TOOLS, TOOL_GROUPS, knownTools, selectTools, toolEnabled } from "./toolSets.js";

describe("SN_TOOLS", () => {
  it("defaults to the core set, with every group off", () => {
    const s = selectTools(undefined);
    expect([...(s.enabled ?? [])].sort()).toEqual([...CORE_TOOLS].sort());
    expect(s.offGroups).toEqual(Object.keys(TOOL_GROUPS));
    expect(toolEnabled(s, "notes_search")).toBe(true);
    expect(toolEnabled(s, "notes_revisions")).toBe(false);
  });

  it("adds groups and single tools to the core set", () => {
    const s = selectTools(" History ");
    expect(toolEnabled(s, "notes_revisions")).toBe(true);
    expect(toolEnabled(s, "sync")).toBe(false);
    expect(toolEnabled(s, "notes_get")).toBe(true);
    expect(s.offGroups).not.toContain("history");
    expect(s.offGroups).toContain("vault");
    // A single tool name works too, and turns on just that one.
    const single = selectTools(" sync ");
    expect(toolEnabled(single, "sync")).toBe(true);
    expect(toolEnabled(single, "notes_revisions")).toBe(false);
  });

  it("all turns on every tool", () => {
    const s = selectTools("core,all");
    expect(s.enabled).toBeNull();
    expect(s.offGroups).toEqual([]);
    expect(toolEnabled(s, "sync")).toBe(true);
  });

  it("reports entries that name nothing", () => {
    expect(selectTools("history,histroy,notes_create_many").unknown).toEqual(["histroy", "notes_create_many"]);
  });

  it("no longer offers Smart View tools (notes_query covers ad-hoc filters)", () => {
    expect([...knownTools()].filter((t) => t.startsWith("smartviews_"))).toEqual([]);
    expect(CORE_TOOLS).not.toContain("smartviews_list");
    expect(CORE_TOOLS).not.toContain("smartviews_notes");
    expect(toolEnabled(selectTools(undefined), "notes_query")).toBe(true);
  });

  it("every tool the server registers is in the core set or a group (vault_export has its own switch)", () => {
    const source = readFileSync(fileURLToPath(new URL("./server.ts", import.meta.url)), "utf8");
    const registered = [...source.matchAll(/registerTool\(\s*"([a-z_]+)"/g)].map((m) => m[1]!);
    expect(registered.length).toBeGreaterThan(20);
    expect(registered.filter((t) => t !== "vault_export" && !knownTools().has(t))).toEqual([]);
    expect([...knownTools()].filter((t) => !registered.includes(t))).toEqual([]);
  });

  it("every group tool is known, and no tool is in two places", () => {
    const all = [...CORE_TOOLS, ...Object.values(TOOL_GROUPS).flatMap((g) => g.tools)];
    expect(new Set(all).size).toBe(all.length);
    expect(knownTools().size).toBe(all.length);
  });
});
