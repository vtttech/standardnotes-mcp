import { ToolError } from "../security/errors.js";

/**
 * YAML frontmatter management for markdown note bodies — the Obsidian MCP's
 * `manage_frontmatter` equivalent. Deliberately NOT a general YAML library:
 * reads understand top-level `key: scalar` pairs (plus `- item` string
 * lists), and writes do line surgery — only the target key's lines are
 * replaced/removed/inserted, every other byte of the block is preserved.
 * That makes corruption of hand-written YAML structurally impossible.
 */

export interface ParsedFrontmatter {
  /** Top-level keys. Complex (nested) values are returned as raw strings. */
  data: Record<string, unknown>;
  /** Line index of the opening --- fence, or null when no block exists. */
  blockStart: number | null;
  /** Line index of the closing --- fence. */
  blockEnd: number | null;
  eol: string;
  lines: string[];
}

const FENCE = /^---\s*$/;
const KEY_LINE = /^([A-Za-z0-9_-]+):(.*)$/;

/**
 * The note's text without its YAML frontmatter block. Full-text search uses
 * this so a query matches what the note says, not its metadata: `org: wsd`,
 * `type: daily` and `ai:` rules would otherwise flood results and snippets.
 * Frontmatter stays reachable through notes_query (`frontmatter.<key>`) and
 * notes_frontmatter.
 */
export function stripFrontmatter(text: string): string {
  const fm = parseFrontmatter(text);
  if (fm.blockStart === null || fm.blockEnd === null) return text;
  return fm.lines
    .slice(fm.blockEnd + 1)
    .join(fm.eol)
    .replace(/^(?:\r?\n)+/, "");
}

/**
 * Keys a listing is read for: they are placed first and are never dropped for
 * budget, so a long `jira`/`series` value can't hide `status` or `focus`.
 */
export const FRONTMATTER_PRIORITY_KEYS: readonly string[] = [
  "status",
  "focus",
  "type",
  "client",
  "date",
];

function displayValue(raw: unknown, max: number): string {
  if (Array.isArray(raw)) {
    const items = raw.map((v) => String(v).trim()).filter((v) => v !== "");
    if (items.length === 0) return "";
    if (items.length <= 2) return items.join(", ");
    // A long list reads as its first two entries plus a count:
    // "SMARTMEET, PINE369 +8" instead of 60 characters of comma-separated keys.
    return `${items.slice(0, 2).join(", ")} +${items.length - 2}`;
  }
  const text =
    typeof raw === "object" && raw !== null ? JSON.stringify(raw) : String(raw);
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

export interface CompactFrontmatter {
  fields: Record<string, string>;
  /** Keys left out by the key/size budget. Read them with notes_frontmatter. */
  more: number;
}

/**
 * Frontmatter as short displayable fields ({"type": "daily", "client": "wsd"})
 * for list and search summaries: a raw YAML block is wasted preview space, the
 * values are not. Returns null when the note has no frontmatter block at all
 * (so a caller can tell "no frontmatter" from "frontmatter with nothing
 * displayable", which comes back as empty `fields`).
 *
 * `ai` / `ai-<client>` keys are policy, not metadata: they are never listed
 * and are not counted in `more` either. `ai: ok` is the default and says
 * nothing; `ai: read-only` shows as `readOnly: true`; `no-access` notes are
 * hidden from listings altogether.
 *
 * Ordering and budget: FRONTMATTER_PRIORITY_KEYS first, then the rest in
 * document order. Values are one line, scalars cut at 60 characters (with a
 * trailing "…") and lists shown as "first, second +N". At most 10 keys / ~160
 * characters come back; every key that doesn't fit is counted in `more`, so a
 * caller can say "+2 more" instead of silently hiding it. Everything is still
 * available through notes_frontmatter, and notes_query filters on
 * `frontmatter.<key>`.
 */
export function compactFrontmatter(
  text: string,
  opts: { maxKeys?: number; maxValueChars?: number; budget?: number } = {},
): CompactFrontmatter | null {
  const { maxKeys = 10, maxValueChars = 60, budget = 160 } = opts;
  const fm = parseFrontmatter(text);
  if (fm.blockStart === null || fm.blockEnd === null) return null;
  const rank = (key: string): number => {
    const i = FRONTMATTER_PRIORITY_KEYS.indexOf(key.toLowerCase());
    return i === -1 ? FRONTMATTER_PRIORITY_KEYS.length : i;
  };
  // Array.prototype.sort is stable, so keys of equal rank keep document order.
  const entries = Object.entries(fm.data)
    // Policy keys: deliberately absent, and deliberately not counted in `more`.
    .filter(([key]) => !/^ai(-|$)/i.test(key))
    .sort((a, b) => rank(a[0]) - rank(b[0]));
  const fields: Record<string, string> = {};
  let used = 0;
  let more = 0;
  for (const [key, raw] of entries) {
    const value = displayValue(raw, maxValueChars);
    if (value === "") continue;
    const cost = key.length + value.length + 4;
    const essential = rank(key) < FRONTMATTER_PRIORITY_KEYS.length;
    if (Object.keys(fields).length >= maxKeys || (used + cost > budget && !essential)) {
      more++;
      continue;
    }
    fields[key] = value;
    used += cost;
  }
  return { fields, more };
}

export function parseFrontmatter(text: string): ParsedFrontmatter {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const empty: ParsedFrontmatter = {
    data: {},
    blockStart: null,
    blockEnd: null,
    eol,
    lines,
  };
  if (lines.length === 0 || !FENCE.test(lines[0] ?? "")) return empty;
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (FENCE.test(lines[i] ?? "")) {
      end = i;
      break;
    }
  }
  if (end === -1) return empty;

  const data: Record<string, unknown> = {};
  for (let i = 1; i < end; i++) {
    const line = lines[i] ?? "";
    if (/^\s/.test(line) || line.trim() === "" || line.trim().startsWith("#")) {
      continue; // continuation / comment — handled via its parent key
    }
    const m = KEY_LINE.exec(line);
    if (!m) continue;
    const key = m[1] ?? "";
    const raw = (m[2] ?? "").trim();
    if (raw !== "") {
      data[key] = parseScalar(raw);
      continue;
    }
    // Empty after the colon: gather the indented continuation block.
    const block: string[] = [];
    let j = i + 1;
    while (j < end && (/^\s+/.test(lines[j] ?? "") || (lines[j] ?? "") === "")) {
      if ((lines[j] ?? "") !== "") block.push(lines[j] ?? "");
      j++;
    }
    const items = block
      .map((l) => /^\s+-\s+(.*)$/.exec(l))
      .filter((x): x is RegExpExecArray => x !== null)
      .map((x) => parseScalar((x[1] ?? "").trim()));
    if (block.length > 0 && items.length === block.length) {
      data[key] = items; // "- item" list
    } else if (block.length > 0) {
      data[key] = block.map((l) => l.trim()).join("\n"); // nested map → raw
    } else {
      data[key] = null;
    }
    i = j - 1;
  }
  return { data, blockStart: 0, blockEnd: end, eol, lines };
}

function parseScalar(raw: string): unknown {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "null" || raw === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    try {
      return raw.startsWith('"') ? (JSON.parse(raw) as unknown) : raw.slice(1, -1);
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw.startsWith("[") && raw.endsWith("]")) {
    const inner = raw.slice(1, -1).trim();
    if (inner === "") return [];
    return inner.split(",").map((s) => parseScalar(s.trim()));
  }
  return raw;
}

const NEEDS_QUOTES = /[:#[\]{},&*!|>'"%@`]|^\s|\s$|^$|^[-?]\s/;

function serializeScalar(value: unknown): string {
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  if (value === null) return "null";
  if (Array.isArray(value)) {
    return `[${value.map((v) => serializeScalar(v)).join(", ")}]`;
  }
  const s = String(value);
  return NEEDS_QUOTES.test(s) ? JSON.stringify(s) : s;
}

function validateKey(key: string): void {
  if (!/^[A-Za-z0-9_-]+$/.test(key)) {
    throw new ToolError(
      "frontmatter_key_invalid",
      `Invalid frontmatter key "${key}".`,
      "Use letters, digits, dashes, or underscores.",
    );
  }
}

/** Line range [start, end) of a top-level key inside the block, or null. */
function keyRange(
  parsed: ParsedFrontmatter,
  key: string,
): { start: number; end: number } | null {
  if (parsed.blockStart === null || parsed.blockEnd === null) return null;
  for (let i = parsed.blockStart + 1; i < parsed.blockEnd; i++) {
    const line = parsed.lines[i] ?? "";
    if (/^\s/.test(line)) continue;
    const m = KEY_LINE.exec(line);
    if (!m || m[1] !== key) continue;
    let end = i + 1;
    while (
      end < parsed.blockEnd &&
      (/^\s+/.test(parsed.lines[end] ?? "") ||
        ((parsed.lines[end] ?? "") === "" && end + 1 < parsed.blockEnd && /^\s+/.test(parsed.lines[end + 1] ?? "")))
    ) {
      end++;
    }
    return { start: i, end };
  }
  return null;
}

export function setFrontmatterKey(
  text: string,
  key: string,
  value: unknown,
): string {
  validateKey(key);
  const parsed = parseFrontmatter(text);
  const newLine = `${key}: ${serializeScalar(value)}`;
  if (parsed.blockStart === null || parsed.blockEnd === null) {
    // The blank line before the closing fence matters: without it, editors
    // that render markdown (Standard Notes included) read "key: value"
    // followed by "---" as a setext H2 heading.
    return ["---", newLine, "", "---", "", ...parsed.lines].join(parsed.eol);
  }
  const lines = [...parsed.lines];
  const range = keyRange(parsed, key);
  if (range) {
    lines.splice(range.start, range.end - range.start, newLine);
  } else {
    // Insert above any blank lines that sit just before the closing fence,
    // so a block written with that blank separator keeps it.
    let insertAt = parsed.blockEnd;
    while (
      insertAt - 1 > parsed.blockStart &&
      (lines[insertAt - 1] ?? "").trim() === ""
    ) {
      insertAt--;
    }
    lines.splice(insertAt, 0, newLine);
  }
  return lines.join(parsed.eol);
}

export function deleteFrontmatterKey(text: string, key: string): string {
  validateKey(key);
  const parsed = parseFrontmatter(text);
  if (parsed.blockStart === null || parsed.blockEnd === null) return text;
  const range = keyRange(parsed, key);
  if (!range) return text;
  const lines = [...parsed.lines];
  lines.splice(range.start, range.end - range.start);
  // Drop the block entirely when no keys remain.
  const closingFence = parsed.blockEnd - (range.end - range.start);
  const remaining = lines
    .slice(parsed.blockStart + 1, closingFence)
    .filter((l) => l.trim() !== "");
  if (remaining.length === 0) {
    // Both fences and any blank lines between them, plus the blank
    // separator line after the block if present.
    let removeCount = closingFence - parsed.blockStart + 1;
    if ((lines[closingFence + 1] ?? "") === "") removeCount++;
    lines.splice(parsed.blockStart, removeCount);
  }
  return lines.join(parsed.eol);
}
