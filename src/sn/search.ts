import type { DecryptedNote } from "./protocol004.js";
import { ToolError } from "../security/errors.js";
import { assertSafeRegex } from "../security/regex.js";

/**
 * Pure full-text search over decrypted notes. Extracted from the client so
 * the matching/snippeting logic is unit-testable without the crypto+http
 * stack. The client passes an optional allowedNoteUuids set when a tag
 * filter is active; everything else (modes, filters, snippet windows,
 * truncation accounting) lives here.
 */

export interface SearchCoreOptions {
  query: string;
  mode: "text" | "regex";
  contextLength: number;
  maxMatchesPerHit: number;
  includeTrashed: boolean;
  noteType?: string;
  updatedAfter?: number;
  updatedBefore?: number;
  /** Tag filter and/or read-scope: note is searchable only when this returns true. */
  isAllowed?: (noteUuid: string) => boolean;
}

export interface RawSearchHit {
  note: DecryptedNote;
  matches: Array<{ snippet: string; index: number }>;
  totalMatches: number;
  truncated: boolean;
}

function updatedTs(n: DecryptedNote): number {
  if (n.updated_at_timestamp > 0) return n.updated_at_timestamp;
  const parsed = Date.parse(n.updatedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function snippetAround(text: string, index: number, length: number, context: number): string {
  const start = Math.max(0, index - Math.floor(context / 2));
  const end = Math.min(text.length, index + length + Math.floor(context / 2));
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return prefix + text.slice(start, end).replace(/\s+/g, " ").trim() + suffix;
}

function collectMatches(
  text: string,
  matcher: RegExp,
  contextLength: number,
  maxMatches: number,
): { matches: Array<{ snippet: string; index: number }>; totalMatches: number; truncated: boolean } {
  const matches: Array<{ snippet: string; index: number }> = [];
  let totalMatches = 0;
  matcher.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = matcher.exec(text)) !== null) {
    // Zero-width matches would loop forever; nudge lastIndex forward.
    if (m[0].length === 0) {
      matcher.lastIndex++;
      continue;
    }
    totalMatches++;
    if (matches.length < maxMatches) {
      matches.push({
        snippet: snippetAround(text, m.index, m[0].length, contextLength),
        index: m.index,
      });
    }
  }
  return { matches, totalMatches, truncated: totalMatches > matches.length };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function searchDecryptedNotes(
  notes: Iterable<DecryptedNote>,
  opts: SearchCoreOptions,
): { hits: RawSearchHit[]; totalCount: number } {
  let matcherFor: (text: string) => {
    matches: Array<{ snippet: string; index: number }>;
    totalMatches: number;
    truncated: boolean;
  };
  let tokenPreCheck: ((text: string) => boolean) | null = null;

  if (opts.mode === "regex") {
    assertSafeRegex(opts.query);
    const re = new RegExp(opts.query, "gi");
    matcherFor = (text) =>
      collectMatches(text, re, opts.contextLength, opts.maxMatchesPerHit);
  } else {
    // Text mode: every whitespace-separated token must appear (Obsidian's
    // search semantics). Snippets are collected for each token's hits.
    const tokens = opts.query
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (tokens.length === 0) {
      throw new ToolError(
        "query_empty",
        "Search query has no searchable tokens.",
        "Pass at least one non-whitespace character.",
      );
    }
    const tokenRes = tokens.map((t) => new RegExp(escapeRegExp(t), "gi"));
    matcherFor = (text) => {
      const all: Array<{ snippet: string; index: number }> = [];
      let total = 0;
      for (const re of tokenRes) {
        const r = collectMatches(text, re, opts.contextLength, opts.maxMatchesPerHit);
        all.push(...r.matches);
        total += r.totalMatches;
      }
      all.sort((a, b) => a.index - b.index);
      const matches = all.slice(0, opts.maxMatchesPerHit);
      return { matches, totalMatches: total, truncated: total > matches.length };
    };
    // Pre-check so "every token must match" is decided before snippeting.
    tokenPreCheck = (text: string): boolean =>
      tokenRes.every((re) => {
        re.lastIndex = 0;
        return re.test(text);
      });
  }

  const hits: RawSearchHit[] = [];
  let totalCount = 0;
  for (const n of notes) {
    if (!opts.includeTrashed && n.trashed) continue;
    if (opts.isAllowed && !opts.isAllowed(n.uuid)) continue;
    if (opts.noteType !== undefined && n.noteType !== opts.noteType) continue;
    const ts = updatedTs(n);
    if (opts.updatedAfter !== undefined && ts < opts.updatedAfter) continue;
    if (opts.updatedBefore !== undefined && ts > opts.updatedBefore) continue;

    const haystack = `${n.title}\n${n.text}`;
    if (tokenPreCheck !== null) {
      if (!tokenPreCheck(haystack)) continue;
    } else {
      const probe = new RegExp(opts.query, "i");
      if (!probe.test(haystack)) continue;
    }

    totalCount++;
    const { matches, totalMatches, truncated } = matcherFor(haystack);
    hits.push({ note: n, matches, totalMatches, truncated });
  }

  hits.sort(
    (a, b) => updatedTs(b.note) - updatedTs(a.note),
  );
  return { hits, totalCount };
}
