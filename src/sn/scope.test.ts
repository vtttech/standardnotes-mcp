import { describe, expect, it } from "vitest";
import { resolveScope, scopeAllows } from "./scope.js";
import type { DecryptedTag } from "./protocol004.js";
import { makeParentRef } from "./tagHierarchy.js";

function tag(
  uuid: string,
  title: string,
  noteUuids: string[] = [],
  parentUuid: string | null = null,
): DecryptedTag {
  return {
    uuid,
    title,
    references: [
      ...noteUuids.map((n) => ({ uuid: n, content_type: "Note" as const })),
      ...(parentUuid ? [makeParentRef(parentUuid)] : []),
    ],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    created_at_timestamp: 0,
    updated_at_timestamp: 0,
  };
}

// work ── projects ── alpha (note-a)
//                 └── beta  (note-b)
// personal (note-c)
// secret (note-s)
function vault(): Map<string, DecryptedTag> {
  return new Map(
    [
      tag("t-work", "work"),
      tag("t-projects", "projects", [], "t-work"),
      tag("t-alpha", "alpha", ["note-a"], "t-projects"),
      tag("t-beta", "beta", ["note-b"], "t-projects"),
      tag("t-personal", "personal", ["note-c"]),
      tag("t-secret", "secret", ["note-s"]),
    ].map((t) => [t.uuid, t]),
  );
}

describe("resolveScope", () => {
  it("returns null when nothing is configured", () => {
    expect(resolveScope(vault(), { readTags: null, denyTags: [] })).toBeNull();
  });

  it("readTags allows only notes under the tag subtree", () => {
    const sc = resolveScope(vault(), { readTags: ["work"], denyTags: [] });
    expect(scopeAllows(sc, "note-a")).toBe(true);
    expect(scopeAllows(sc, "note-b")).toBe(true);
    expect(scopeAllows(sc, "note-c")).toBe(false);
    expect(scopeAllows(sc, "note-s")).toBe(false);
  });

  it("denyTags withholds notes and hides the tag subtree", () => {
    const sc = resolveScope(vault(), { readTags: null, denyTags: ["work"] });
    expect(scopeAllows(sc, "note-a")).toBe(false);
    expect(scopeAllows(sc, "note-b")).toBe(false);
    expect(scopeAllows(sc, "note-c")).toBe(true);
    expect(sc?.hiddenTags.has("t-projects")).toBe(true);
    expect(sc?.hiddenTags.has("t-personal")).toBe(false);
  });

  it("deny wins over read", () => {
    const sc = resolveScope(vault(), {
      readTags: ["work"],
      denyTags: ["beta"],
    });
    expect(scopeAllows(sc, "note-a")).toBe(true);
    expect(scopeAllows(sc, "note-b")).toBe(false);
  });

  it("matches tag titles case-insensitively and by uuid", () => {
    const sc = resolveScope(vault(), { readTags: ["WORK"], denyTags: [] });
    expect(scopeAllows(sc, "note-a")).toBe(true);
    const byUuid = resolveScope(vault(), {
      readTags: ["t-personal"],
      denyTags: [],
    });
    expect(scopeAllows(byUuid, "note-c")).toBe(true);
    expect(scopeAllows(byUuid, "note-a")).toBe(false);
  });

  it("ignores unknown scope entries without throwing", () => {
    const sc = resolveScope(vault(), {
      readTags: null,
      denyTags: ["no-such-tag"],
    });
    expect(scopeAllows(sc, "note-a")).toBe(true);
  });
});

describe("allowTags (create/retag enforcement input)", () => {
  it("is null when no read allowlist is configured", () => {
    const sc = resolveScope(vault(), { readTags: null, denyTags: ["secret"] });
    expect(sc?.allowTags).toBeNull();
  });

  it("contains the allowed tag subtree uuids", () => {
    const sc = resolveScope(vault(), { readTags: ["work"], denyTags: [] });
    expect(sc?.allowTags?.has("t-work")).toBe(true);
    expect(sc?.allowTags?.has("t-projects")).toBe(true);
    expect(sc?.allowTags?.has("t-alpha")).toBe(true);
    expect(sc?.allowTags?.has("t-personal")).toBe(false);
  });
});

describe("allowRoots (scope-root immutability input)", () => {
  it("contains only the exact tags named in readTags", () => {
    const sc = resolveScope(vault(), { readTags: ["work"], denyTags: [] });
    expect(sc?.allowRoots?.has("t-work")).toBe(true);
    expect(sc?.allowRoots?.has("t-projects")).toBe(false);
  });

  it("is null without an allowlist", () => {
    const sc = resolveScope(vault(), { readTags: null, denyTags: [] });
    expect(sc).toBeNull();
  });
});
