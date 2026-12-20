import type { DecryptedTag, TagReference } from "./protocol004.js";

/**
 * A tag's folder parent is a TagToParentTag reference carried by the child.
 * Older clients omit `reference_type` and only set `content_type: "SN|Tag"`,
 * which historically meant "parent of" and nothing else. Any other
 * `reference_type` on an SN|Tag reference is a different kind of link (for
 * example TagToFile), so presence alone is not enough to call it a parent.
 */
function isParentLink(reference: TagReference): boolean {
  if (reference.reference_type === "TagToParentTag") return true;
  return reference.reference_type === undefined && reference.content_type === "SN|Tag";
}

/** The parent tag's uuid, or null when the tag sits at the top level. */
export function parentUuidOf(tag: DecryptedTag): string | null {
  for (const reference of tag.references) {
    if (isParentLink(reference)) return reference.uuid;
  }
  return null;
}

/** Drop parent references (modern and legacy) while keeping every other kind. */
export function stripParentRefs(references: TagReference[]): TagReference[] {
  return references.filter((reference) => !isParentLink(reference));
}

/** Build a TagToParentTag reference in the shape the official clients write. */
export function makeParentRef(parentUuid: string): TagReference {
  return { uuid: parentUuid, content_type: "SN|Tag", reference_type: "TagToParentTag" };
}

/** Parent -> children adjacency, built in one pass so subtree walks are O(n + edges). */
function childrenByParent(tags: Map<string, DecryptedTag>): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const tag of tags.values()) {
    const parent = parentUuidOf(tag);
    if (parent === null) continue;
    const siblings = index.get(parent);
    if (siblings !== undefined) siblings.push(tag.uuid);
    else index.set(parent, [tag.uuid]);
  }
  return index;
}

/**
 * Every tag uuid in the subtree rooted at `rootUuid`, including the root.
 * Breadth-first; a pre-existing cycle terminates via the visited set. An
 * unknown root yields an empty set, and a leaf yields just its own uuid.
 */
export function subtreeTagUuids(tags: Map<string, DecryptedTag>, rootUuid: string): Set<string> {
  const found = new Set<string>();
  if (!tags.has(rootUuid)) return found;
  const children = childrenByParent(tags);
  const pending: string[] = [rootUuid];
  while (pending.length > 0) {
    const current = pending.shift() as string;
    if (found.has(current)) continue;
    found.add(current);
    const kids = children.get(current);
    if (kids !== undefined) pending.push(...kids);
  }
  return found;
}

/**
 * Would making `childUuid` a child of `newParentUuid` close a loop? Walks the
 * ancestor chain upward from `newParentUuid`; if it reaches `childUuid` the
 * link would cycle. A pre-existing loop (corrupted data) is treated as "not
 * ours" so a legitimate re-parent can still repair a broken tree.
 */
export function wouldCreateCycle(
  tags: Map<string, DecryptedTag>,
  childUuid: string,
  newParentUuid: string,
): boolean {
  if (childUuid === newParentUuid) return true;
  const visited = new Set<string>();
  let cursor: string | null = newParentUuid;
  while (cursor !== null) {
    if (visited.has(cursor)) return false;
    visited.add(cursor);
    if (cursor === childUuid) return true;
    const tag = tags.get(cursor);
    cursor = tag === undefined ? null : parentUuidOf(tag);
  }
  return false;
}