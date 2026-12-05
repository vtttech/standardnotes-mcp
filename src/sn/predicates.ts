import { ToolError } from "../security/errors.js";
import { assertSafeRegex } from "../security/regex.js";
import type { DecryptedNote } from "./protocol004.js";
import { parseFrontmatter } from "./frontmatter.js";

/**
 * Evaluator for Standard Notes Smart View predicates. SN stores a saved
 * search as a JSON tree of { keypath, operator, value } leaves combined
 * with "and"/"or" compounds (and a "not" negation whose value is a single
 * sub-predicate). See standardnotes/app packages/models .../Runtime/
 * Predicate. This is a compatible subset: comparisons on numbers and
 * strings, startsWith/includes/matches for text, and `in` for arrays.
 * Unknown keypaths resolve to undefined, which only ever satisfies `!=`.
 */

export interface PredicateJson {
  keypath?: string;
  operator: string;
  value: unknown;
}

export function isPredicateJson(v: unknown): v is PredicateJson {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as { operator?: unknown }).operator === "string"
  );
}

function leafValue(target: Record<string, unknown>, keypath: string): unknown {
  let cur: unknown = target;
  for (const part of keypath.split(".")) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function compare(
  operator: string,
  value: unknown,
  targetValue: unknown,
): boolean {
  // SN coerces the strings "true"/"false" to booleans at predicate-build time.
  if (targetValue === "true") targetValue = true;
  if (targetValue === "false") targetValue = false;

  switch (operator) {
    case "=":
      return value === targetValue;
    case "!=":
      return value !== targetValue;
    case "<":
    case ">":
    case "<=":
    case ">=": {
      const a = Number(value);
      const b = Number(targetValue);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      if (operator === "<") return a < b;
      if (operator === ">") return a > b;
      if (operator === "<=") return a <= b;
      return a >= b;
    }
    case "startsWith":
      return (
        typeof value === "string" &&
        typeof targetValue === "string" &&
        value.toLowerCase().startsWith(targetValue.toLowerCase())
      );
    case "includes":
      if (Array.isArray(value)) return value.includes(targetValue);
      return (
        typeof value === "string" &&
        typeof targetValue === "string" &&
        value.toLowerCase().includes(targetValue.toLowerCase())
      );
    case "matches": {
      if (typeof value !== "string" || typeof targetValue !== "string") {
        return false;
      }
      assertSafeRegex(targetValue);
      return new RegExp(targetValue, "i").test(value);
    }
    case "in":
      return Array.isArray(targetValue) && targetValue.includes(value);
    default:
      throw new ToolError(
        "predicate_operator_unknown",
        `Unknown predicate operator "${operator}".`,
        'Supported: =, !=, <, >, <=, >=, startsWith, includes, matches, in, not, and, or.',
      );
  }
}

export function evaluatePredicate(
  predicate: PredicateJson,
  target: Record<string, unknown>,
): boolean {
  const { operator, value } = predicate;
  if (operator === "and" || operator === "or") {
    if (!Array.isArray(value) || value.length === 0) return false;
    const subs = value.filter(isPredicateJson);
    if (operator === "and") {
      return subs.every((p) => evaluatePredicate(p, target));
    }
    return subs.some((p) => evaluatePredicate(p, target));
  }
  if (operator === "not") {
    if (!isPredicateJson(value)) return false;
    return !evaluatePredicate(value, target);
  }
  if (predicate.keypath === undefined) return false;
  return compare(operator, leafValue(target, predicate.keypath), value);
}

/**
 * Flatten a note (+ computed fields) into the record predicates run
 * against. Key names mirror SN's note model so predicates created in the
 * app evaluate identically here. `tagsCount` is computed by the caller
 * from the tag cache, matching SN's ItemWithTags wrapper.
 *
 * `frontmatter` exposes the note's top-level YAML frontmatter keys (an
 * extension of this server, not an SN keypath), so `frontmatter.status`
 * or `frontmatter.tags` work as keypaths. Values keep their YAML types:
 * numbers, booleans, strings, and string lists (use `includes` on lists).
 * Super notes have no frontmatter. Callers only ever pass notes the client
 * is allowed to read, so this can't be used to probe hidden notes.
 */
export function notePredicateTarget(
  n: DecryptedNote,
  tagsCount: number,
): Record<string, unknown> {
  return {
    uuid: n.uuid,
    content_type: "Note",
    title: n.title,
    text: n.text,
    trashed: n.trashed,
    archived: n.archived,
    pinned: n.pinned,
    protected: n.protected,
    locked: n.locked,
    noteType: n.noteType,
    tagsCount,
    created_at_timestamp: n.created_at_timestamp,
    updated_at_timestamp: n.updated_at_timestamp,
    frontmatter: n.noteType === "super" ? {} : parseFrontmatter(n.text).data,
  };
}

/** One-line human summary of a predicate tree, for smartviews_list. */
export function summarizePredicate(predicate: unknown): string {
  if (!isPredicateJson(predicate)) return "(no predicate)";
  const { operator, value, keypath } = predicate;
  if (operator === "and" || operator === "or") {
    const parts = Array.isArray(value)
      ? value.map((p) => summarizePredicate(p))
      : [];
    return parts.join(` ${operator.toUpperCase()} `);
  }
  if (operator === "not") {
    return `NOT (${summarizePredicate(value)})`;
  }
  return `${keypath ?? "?"} ${operator} ${JSON.stringify(value)}`;
}
