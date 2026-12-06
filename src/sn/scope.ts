import type { DecryptedTag } from "./protocol004.js";
import { subtreeTagUuids } from "./tagHierarchy.js";
import { logger } from "../security/logger.js";

/**
 * Tag-based read scoping — the Standard Notes analog of the Obsidian MCP's
 * path policy. SN's folder hierarchy is tags, so scope entries are tag
 * titles or uuids; a note is "under" a tag when any tag in that tag's
 * subtree references it.
 *
 * Semantics (mirroring cyanheads/obsidian-mcp-server):
 *   - readTags: when set, ONLY notes under these tags are readable
 *   - denyTags: notes under these tags are withheld, overriding readTags
 *   - no restrictions → `null` scope (zero filtering cost)
 * Unknown tag names are skipped with a warning rather than failing every
 * call — a renamed tag shouldn't brick the server.
 */
export interface TagScopeConfig {
  readTags: string[] | null;
  denyTags: string[];
}

export interface ResolvedScope {
  /** null = unrestricted reads; otherwise only these note uuids are readable */
  allow: Set<string> | null;
  /** notes under denied tags — never readable */
  deny: Set<string>;
  /** tag uuids that must be hidden from tag listings (denied subtrees) */
  hiddenTags: Set<string>;
  /**
   * tag uuids inside the read allowlist (subtree-inclusive), or null when no
   * read allowlist is configured. Creates and retags must keep at least one
   * of these when set, so a scoped client cannot mint or orphan notes it
   * would immediately lose sight of.
   */
  allowTags: Set<string> | null;
  /**
   * uuids of the exact tags named in SN_READ_TAGS (the scope roots), or null
   * when no allowlist is configured. Roots cannot be renamed, re-parented,
   * or deleted by the scoped client — that would rewrite V's structure.
   */
  allowRoots: Set<string> | null;
}

function resolveTag(
  tags: Map<string, DecryptedTag>,
  name: string,
): DecryptedTag | null {
  return (
    tags.get(name) ??
    [...tags.values()].find(
      (t) => t.title.toLowerCase() === name.toLowerCase(),
    ) ??
    null
  );
}

function notesUnder(
  tags: Map<string, DecryptedTag>,
  names: string[],
  label: string,
): { notes: Set<string>; tagUuids: Set<string> } {
  const notes = new Set<string>();
  const tagUuids = new Set<string>();
  for (const name of names) {
    const matched = resolveTag(tags, name);
    if (!matched) {
      logger.warn(`Scope entry "${name}" (${label}) matches no tag; skipping`);
      continue;
    }
    for (const uuid of subtreeTagUuids(tags, matched.uuid)) {
      tagUuids.add(uuid);
      const t = tags.get(uuid);
      if (!t) continue;
      for (const r of t.references) {
        if (r.content_type === "Note") notes.add(r.uuid);
      }
    }
  }
  return { notes, tagUuids };
}

/**
 * Resolve the configured scope against the current tag cache. Returns null
 * when no scoping is configured so callers can skip filtering entirely.
 * Re-resolved per call: tag membership changes with every sync.
 */
export function resolveScope(
  tags: Map<string, DecryptedTag>,
  scope: TagScopeConfig,
): ResolvedScope | null {
  if (scope.readTags === null && scope.denyTags.length === 0) return null;
  const read =
    scope.readTags !== null
      ? notesUnder(tags, scope.readTags, "SN_READ_TAGS")
      : null;
  const denied = notesUnder(tags, scope.denyTags, "SN_DENY_TAGS");
  let allowRoots: Set<string> | null = null;
  if (scope.readTags !== null) {
    allowRoots = new Set<string>();
    for (const name of scope.readTags) {
      const matched = resolveTag(tags, name);
      if (matched) allowRoots.add(matched.uuid);
    }
  }
  return {
    allow: read !== null ? read.notes : null,
    deny: denied.notes,
    hiddenTags: denied.tagUuids,
    allowTags: read !== null ? read.tagUuids : null,
    allowRoots,
  };
}

export interface ScopeEntryStatus {
  /** The entry exactly as configured. */
  entry: string;
  /** Whether it matched a tag (by uuid or case-insensitive title). */
  matched: boolean;
}

export interface ScopeReport {
  readTags: ScopeEntryStatus[] | null;
  denyTags: ScopeEntryStatus[];
  /**
   * Plain-language problems an operator should fix — e.g. a read entry that
   * matches no tag. Empty when every entry resolved.
   */
  warnings: string[];
}

/**
 * Per-entry resolution of the configured scope, for server_status and the
 * startup instructions. Unmatched entries are skipped by resolveScope (a
 * renamed tag shouldn't brick the server), which fails closed for reads but
 * is invisible from the AI side: a client whose only read entry is
 * misspelled just sees an empty vault. This makes that diagnosable.
 * Entries come from the operator's config, so echoing them leaks nothing
 * from the vault. null when no scope is configured.
 */
export function scopeReport(
  tags: Map<string, DecryptedTag>,
  scope: TagScopeConfig,
): ScopeReport | null {
  if (scope.readTags === null && scope.denyTags.length === 0) return null;
  const status = (entry: string): ScopeEntryStatus => ({
    entry,
    matched: resolveTag(tags, entry) !== null,
  });
  const readTags = scope.readTags !== null ? scope.readTags.map(status) : null;
  const denyTags = scope.denyTags.map(status);
  const warnings: string[] = [];
  if (readTags !== null) {
    const missing = readTags.filter((s) => !s.matched).map((s) => s.entry);
    if (missing.length > 0 && missing.length === readTags.length) {
      warnings.push(
        `No SN_READ_TAGS entry matches a tag in this vault (${missing.join(", ")}), so no notes are visible. Check the spelling against the tag names in Standard Notes.`,
      );
    } else if (missing.length > 0) {
      warnings.push(
        `SN_READ_TAGS entries that match no tag are ignored: ${missing.join(", ")}.`,
      );
    }
  }
  const missingDeny = denyTags.filter((s) => !s.matched).map((s) => s.entry);
  if (missingDeny.length > 0) {
    warnings.push(
      `SN_DENY_TAGS entries that match no tag hide nothing: ${missingDeny.join(", ")}.`,
    );
  }
  return { readTags, denyTags, warnings };
}

export function scopeAllows(scope: ResolvedScope | null, noteUuid: string): boolean {
  if (scope === null) return true;
  if (scope.deny.has(noteUuid)) return false;
  if (scope.allow !== null && !scope.allow.has(noteUuid)) return false;
  return true;
}
