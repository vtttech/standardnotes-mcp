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

function displayValue(raw: unknown, max: number): string {
  const text = Array.isArray(raw)
    ? raw.map((v) => String(v)).join(", ")
    : typeof raw === "object" && raw !== null
      ? JSON.stringify(raw)
      : String(raw);
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/**
 * Frontmatter as short displayable fields ({"type": "daily", "client": "wsd"})
 * for list and search summaries: a raw YAML block is wasted preview space, the
 * values are not. Returns null when the note has no frontmatter block at all
 * (so a caller can tell "no frontmatter" from "frontmatter with nothing
 * displayable", which comes back as {}).
 *
 * `ai` / `ai-<client>` keys are operator rules rather than note metadata, so
 * they stay out of the fields: the effect that matters for a listing is the
 * note being read-only, which the client reports as `readOnly: true`. Values
 * are collapsed to one line and cut at 60 characters (with a trailing "…"),
 * and at most 10 keys / ~160 characters come back, so a 150-note list stays
 * affordable. Everything is still available through notes_frontmatter, and
 * notes_query filters on `frontmatter.<key>`.
 */
export function compactFrontmatter(
  text: string,
  opts: { maxKeys?: number; maxValueChars?: number; budget?: number } = {},
): Record<string, string> | null {
  const { maxKeys = 10, maxValueChars = 60, budget = 160 } = opts;
  const fm = parseFrontmatter(text);
  if (fm.blockStart === null || fm.blockEnd === null) return null;
  const out: Record<string, string> = {};
  let used = 0;
  for (const [key, raw] of Object.entries(fm.data)) {
    if (Object.keys(out).length >= maxKeys || used >= budget) break;
    if (/^ai(-|$)/i.test(key)) continue;
    const value = displayValue(raw, maxValueChars);
    if (value === "") continue;
    out[key] = value;
    used += key.length + value.length + 4;
  }
  return out;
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
