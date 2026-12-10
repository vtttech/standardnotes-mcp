import type { DecryptedNote } from "./protocol004.js";
import { ToolError } from "../security/errors.js";
import { assertSafeRegex } from "../security/regex.js";
import { snTimestampToMs } from "./dates.js";
import { stripFrontmatter } from "./frontmatter.js";

/**
 * Pure full-text search over decrypted notes. Extracted from the client so
 * the matching/snippeting/ranking logic is unit-testable without the
 * crypto+http stack.
 *
 * Text mode ranks by relevance (BM25 over title and body, plus a fuzzy
 * title-similarity boost and a strong boost when a title IS the query) and
 * tolerates typos: a query word also matches a note word within a small edit
 * distance. `titleOnly` and `exactTitle` narrow that down for the common
 * "I know the title" case, where word-matching returns too much. Everything
 * runs locally on the already-decrypted notes; no model, no index on disk.
 *
 * Privacy: ranking statistics (document frequencies, average lengths) are
 * computed ONLY over the notes that pass `isAllowed` and the filters — the
 * notes this client may see. Hidden notes never influence a score, so
 * scores and ordering cannot leak anything about them.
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
  /** Result order. Default: relevance in text mode, updated in regex mode. */
  sort?: "relevance" | "updated";
  /** Typo-tolerant matching in text mode. Default true. */
  fuzzy?: boolean;
  /** Match against note titles only; the body is ignored. */
  titleOnly?: boolean;
  /** Keep only notes whose title IS the query (see normalizeTitle). Text mode. */
  exactTitle?: boolean;
}

export interface RawSearchHit {
  note: DecryptedNote;
  /** Body snippets around the match (title and frontmatter never snippet). */
  matches: Array<{ snippet: string; index: number }>;
  /** True when the note only matched via typo tolerance / title similarity. */
  fuzzy: boolean;
}

function updatedTs(n: DecryptedNote): number {
  if (n.updated_at_timestamp > 0) return snTimestampToMs(n.updated_at_timestamp);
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
): { matches: Array<{ snippet: string; index: number }>; count: number } {
  const matches: Array<{ snippet: string; index: number }> = [];
  let count = 0;
  matcher.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = matcher.exec(text)) !== null) {
    // Zero-width matches would loop forever; nudge lastIndex forward.
    if (m[0].length === 0) {
      matcher.lastIndex++;
      continue;
    }
    count++;
    if (matches.length < maxMatches) {
      matches.push({
        snippet: snippetAround(text, m.index, m[0].length, contextLength),
        index: m.index,
      });
    }
  }
  return { matches, count };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---------- fuzzy helpers ----------

const WORD = /[\p{L}\p{N}]+/gu;

export function words(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

/** Allowed edit distance for a query word: none below 4 chars, 1 up to 7, 2 beyond. */
export function maxEditDistance(len: number): number {
  if (len < 4) return 0;
  if (len < 8) return 1;
  return 2;
}

/** Levenshtein distance with an early exit once it exceeds `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

function trigrams(s: string): Set<string> {
  const t = `  ${s.toLowerCase().replace(/\s+/g, " ").trim()} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3));
  return out;
}

/** Jaccard similarity of character trigrams, 0..1. */
export function titleSimilarity(a: string, b: string): number {
  const A = trigrams(a);
  const B = trigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Title similarity at or above this counts as a match on its own (fuzzy mode). */
const TITLE_MATCH_THRESHOLD = 0.45;

/**
 * A title that IS the query (ignoring case and extra whitespace) is what the
 * user meant, so it outranks every other hit — a note that merely reuses the
 * words many times in its body no longer comes close.
 */
const EXACT_TITLE_BONUS = 10;

/** Case- and whitespace-insensitive title, for exact-title matching. */
export function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    count++;
    i = haystack.indexOf(needle, i + needle.length);
  }
  return count;
}

const K1 = 1.2;
const B = 0.75;

function bm25Tf(tf: number, len: number, avgLen: number): number {
  if (tf === 0) return 0;
  const norm = avgLen > 0 ? len / avgLen : 1;
  return (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * norm));
}

// ---------- search ----------

function passesFilters(n: DecryptedNote, opts: SearchCoreOptions): boolean {
  if (!opts.includeTrashed && n.trashed) return false;
  if (opts.isAllowed && !opts.isAllowed(n.uuid)) return false;
  if (opts.exactTitle && normalizeTitle(n.title) !== normalizeTitle(opts.query)) return false;
  if (opts.noteType !== undefined && n.noteType !== opts.noteType) return false;
  const ts = updatedTs(n);
  if (opts.updatedAfter !== undefined && ts < opts.updatedAfter) return false;
  if (opts.updatedBefore !== undefined && ts > opts.updatedBefore) return false;
  return true;
}

function sortHits(
  hits: Array<RawSearchHit & { score: number }>,
  sort: "relevance" | "updated",
): void {
  hits.sort((a, b) =>
    sort === "relevance" && b.score !== a.score
      ? b.score - a.score
      : updatedTs(b.note) - updatedTs(a.note),
  );
}

function searchRegex(
  candidates: DecryptedNote[],
  opts: SearchCoreOptions,
): { hits: RawSearchHit[]; totalCount: number } {
  assertSafeRegex(opts.query);
  const re = new RegExp(opts.query, "gi");
  const probe = new RegExp(opts.query, "i");
  const hits: Array<RawSearchHit & { score: number }> = [];
  for (const n of candidates) {
    // Snippets come from the body (or the title in titleOnly mode): a title
    // match is already the `title` field, and frontmatter is metadata.
    const source =
      opts.titleOnly === true ? n.title : stripFrontmatter(n.text);
    const probeHaystack =
      opts.titleOnly === true ? n.title : `${n.title}\n${source}`;
    if (!probe.test(probeHaystack)) continue;
    const r = collectMatches(source, re, opts.contextLength, opts.maxMatchesPerHit);
    hits.push({ note: n, matches: r.matches, fuzzy: false, score: r.count });
  }
  sortHits(hits, opts.sort ?? "updated");
  return { hits: hits.map(stripScore), totalCount: hits.length };
}

function stripScore(h: RawSearchHit & { score: number }): RawSearchHit {
  const { score: _score, ...rest } = h;
  return rest;
}

export function searchDecryptedNotes(
  notes: Iterable<DecryptedNote>,
  opts: SearchCoreOptions,
): { hits: RawSearchHit[]; totalCount: number } {
  // The candidate set is exactly what this client may see; every statistic
  // below is derived from it alone.
  const candidates: DecryptedNote[] = [];
  for (const n of notes) if (passesFilters(n, opts)) candidates.push(n);

  if (opts.exactTitle && opts.mode === "regex") {
    throw new ToolError(
      "invalid_input",
      "exactTitle keeps only notes whose title is exactly the query, so it can't be combined with mode=regex.",
      "Drop exactTitle, or use titleOnly=true with your regular expression.",
    );
  }
  if (opts.mode === "regex") return searchRegex(candidates, opts);

  const query = opts.query.trim();
  const tokens = [...new Set(
    opts.query
      .split(/\s+/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length > 0),
  )];
  if (tokens.length === 0) {
    throw new ToolError(
      "query_empty",
      "Search query has no searchable tokens.",
      "Pass at least one non-whitespace character.",
    );
  }
  const fuzzy = opts.fuzzy ?? true;
  // exactTitle only ever matches a whole title, so the body is irrelevant too.
  const titleOnly = opts.titleOnly === true || opts.exactTitle === true;

  // Corpus statistics over visible candidates only.
  const N = candidates.length;
  const df = new Map<string, number>();
  let totalBodyLen = 0;
  let totalTitleLen = 0;
  const lowered = candidates.map((n) => {
    const title = n.title.toLowerCase();
    // Frontmatter is metadata, not note content: excluding it keeps `org:`,
    // `type:` and `ai:` lines from matching and from filling snippets.
    const bodyText = stripFrontmatter(n.text);
    const body = bodyText.toLowerCase();
    totalBodyLen += body.length;
    totalTitleLen += title.length;
    for (const t of tokens) {
      if (title.includes(t) || (!titleOnly && body.includes(t))) df.set(t, (df.get(t) ?? 0) + 1);
    }
    return { title, body, bodyText };
  });
  const avgBody = N > 0 ? totalBodyLen / N : 0;
  const avgTitle = N > 0 ? totalTitleLen / N : 0;
  const idf = (t: string): number => {
    const d = df.get(t) ?? 0;
    return Math.log(1 + (N - d + 0.5) / (d + 0.5));
  };

  const hits: Array<RawSearchHit & { score: number }> = [];
  candidates.forEach((n, i) => {
    const { title, body, bodyText } = lowered[i]!;
    let noteWords: Set<string> | null = null;
    const fuzzyWordsFound = new Set<string>();
    let allTokensMatch = true;
    let usedFuzzy = false;
    let score = 0;

    for (const t of tokens) {
      let tfTitle = countOccurrences(title, t);
      let tfBody = titleOnly ? 0 : countOccurrences(body, t);
      if (tfTitle + tfBody === 0 && fuzzy) {
        const max = maxEditDistance(t.length);
        if (max > 0) {
          noteWords ??= new Set(titleOnly ? words(n.title) : [...words(n.title), ...words(n.text)]);
          for (const w of noteWords) {
            if (editDistance(t, w, max) <= max) {
              fuzzyWordsFound.add(w);
              // Fuzzy hits count for half an exact hit.
              tfTitle += countOccurrences(title, w) * 0.5;
              if (!titleOnly) tfBody += countOccurrences(body, w) * 0.5;
            }
          }
          if (tfTitle + tfBody > 0) usedFuzzy = true;
        }
      }
      if (tfTitle + tfBody === 0) allTokensMatch = false;
      const w = idf(t);
      score += w * bm25Tf(tfBody, body.length, avgBody);
      score += 2 * w * bm25Tf(tfTitle, title.length, avgTitle);
    }

    const sim = fuzzy ? titleSimilarity(query, n.title) : 0;
    const titleMatch = sim >= TITLE_MATCH_THRESHOLD;
    if (!allTokensMatch && !titleMatch) return;
    score += 3 * sim;
    if (normalizeTitle(n.title) === normalizeTitle(query)) score += EXACT_TITLE_BONUS;
    if (tokens.length > 1 && `${title}\n${body}`.includes(query.toLowerCase())) {
      score += 1; // exact phrase bonus
    }

    // Snippets come from the body only: the title is already a field of every
    // hit, so repeating it as a snippet just costs the same text twice. The
    // exception is titleOnly, where the title is the only thing searched; and
    // with exactTitle every hit's title *is* the query, so there is nothing to
    // show at all.
    const snippetSource = titleOnly && opts.exactTitle !== true ? n.title : bodyText;
    const needles = [...tokens, ...fuzzyWordsFound];
    const all: Array<{ snippet: string; index: number }> = [];
    for (const needle of needles) {
      const r = collectMatches(
        snippetSource,
        new RegExp(escapeRegExp(needle), "gi"),
        opts.contextLength,
        opts.maxMatchesPerHit,
      );
      all.push(...r.matches);
    }
    all.sort((a, b) => a.index - b.index);
    hits.push({
      note: n,
      matches: all.slice(0, opts.maxMatchesPerHit),
      fuzzy: usedFuzzy || !allTokensMatch,
      score,
    });
  });

  sortHits(hits, opts.sort ?? "relevance");
  return { hits: hits.map(stripScore), totalCount: hits.length };
}
