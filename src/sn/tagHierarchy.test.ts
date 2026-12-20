import { describe, expect, it } from "vitest";
import type { DecryptedTag, TagReference } from "./protocol004.js";
import {
  makeParentRef,
  parentUuidOf,
  stripParentRefs,
  subtreeTagUuids,
  wouldCreateCycle,
} from "./tagHierarchy.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";
const E = "55555555-5555-4555-8555-555555555555";

function parentRef(uuid: string): TagReference {
  return { uuid, content_type: "SN|Tag", reference_type: "TagToParentTag" };
}

function tag(uuid: string, refs: TagReference[] = []): DecryptedTag {
  return {
    uuid,
    title: "",
    references: refs,
    createdAt: "",
    updatedAt: "",
    created_at_timestamp: 0,
    updated_at_timestamp: 0,
  };
}

function treeOf(entries: Array<[string, string | null]>): Map<string, DecryptedTag> {
  const map = new Map<string, DecryptedTag>();
  for (const [child, parent] of entries) {
    map.set(child, tag(child, parent === null ? [] : [parentRef(parent)]));
  }
  return map;
}

describe("parentUuidOf", () => {
  it("is null when the tag has no parent link", () => {
    expect(parentUuidOf(tag(A))).toBeNull();
  });

  it("reads a modern TagToParentTag reference", () => {
    expect(parentUuidOf(tag(A, [parentRef(B)]))).toBe(B);
  });

  it("accepts a legacy SN|Tag reference without reference_type", () => {
    expect(parentUuidOf(tag(A, [{ uuid: B, content_type: "SN|Tag" }]))).toBe(B);
  });

  it("ignores an SN|Tag reference whose reference_type is something else", () => {
    expect(
      parentUuidOf(tag(A, [{ uuid: B, content_type: "SN|Tag", reference_type: "TagToFile" }])),
    ).toBeNull();
  });

  it("finds the parent among other reference kinds", () => {
    expect(
      parentUuidOf(
        tag(A, [
          { uuid: "note-1", content_type: "Note" },
          parentRef(B),
        ]),
      ),
    ).toBe(B);
  });
});

describe("stripParentRefs", () => {
  it("removes modern and legacy parent refs but keeps the rest", () => {
    expect(
      stripParentRefs([
        { uuid: "note-1", content_type: "Note" },
        parentRef(B),
        { uuid: C, content_type: "SN|Tag" },
      ]),
    ).toEqual([{ uuid: "note-1", content_type: "Note" }]);
  });

  it("keeps an SN|Tag reference that is not a parent link", () => {
    const refs = [{ uuid: B, content_type: "SN|Tag", reference_type: "TagToFile" }];
    expect(stripParentRefs(refs)).toEqual(refs);
  });
});

describe("makeParentRef", () => {
  it("emits the on-the-wire parent reference shape", () => {
    expect(makeParentRef(B)).toEqual({
      uuid: B,
      content_type: "SN|Tag",
      reference_type: "TagToParentTag",
    });
  });
});

describe("subtreeTagUuids", () => {
  it("returns only the root for a leaf tag", () => {
    expect(subtreeTagUuids(treeOf([[A, null]]), A)).toEqual(new Set([A]));
  });

  it("returns an empty set for an unknown root", () => {
    expect(subtreeTagUuids(treeOf([[A, null]]), "missing-uuid")).toEqual(new Set());
  });

  it("collects the root and its direct children", () => {
    const t = treeOf([
      [A, null],
      [B, A],
      [C, A],
    ]);
    expect(subtreeTagUuids(t, A)).toEqual(new Set([A, B, C]));
  });

  it("walks deep chains and stays within the chosen subtree", () => {
    const t = treeOf([
      [A, null],
      [B, A],
      [C, B],
      [D, C],
      [E, null],
    ]);
    expect(subtreeTagUuids(t, A)).toEqual(new Set([A, B, C, D]));
    expect(subtreeTagUuids(t, C)).toEqual(new Set([C, D]));
    expect(subtreeTagUuids(t, E)).toEqual(new Set([E]));
  });

  it("terminates on a pre-existing mutual-parent cycle", () => {
    const t = new Map<string, DecryptedTag>([
      [A, tag(A, [parentRef(B)])],
      [B, tag(B, [parentRef(A)])],
    ]);
    const out = subtreeTagUuids(t, A);
    expect(out.size).toBe(2);
    expect(out.has(A)).toBe(true);
    expect(out.has(B)).toBe(true);
  });
});

describe("wouldCreateCycle", () => {
  // A -> B -> C, with C the root (parent references point upward).
  const t = treeOf([
    [A, B],
    [B, C],
    [C, null],
  ]);

  it("refuses making a tag its own parent", () => {
    expect(wouldCreateCycle(t, A, A)).toBe(true);
  });

  it("refuses re-parenting under a direct descendant", () => {
    expect(wouldCreateCycle(t, C, B)).toBe(true);
  });

  it("refuses re-parenting under a transitive descendant", () => {
    expect(wouldCreateCycle(t, C, A)).toBe(true);
  });

  it("allows re-parenting under an unrelated tag", () => {
    expect(wouldCreateCycle(t, A, C)).toBe(false);
  });

  it("allows attaching under a brand-new top-level tag", () => {
    expect(wouldCreateCycle(t, C, "unknown-uuid")).toBe(false);
  });

  it("stays decidable on a pre-existing cycle so the tree can be repaired", () => {
    const corrupt = new Map<string, DecryptedTag>([
      [A, tag(A, [parentRef(B)])],
      [B, tag(B, [parentRef(A)])],
    ]);
    expect(wouldCreateCycle(corrupt, C, A)).toBe(false);
  });
});
