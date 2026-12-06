import { ToolError } from "../security/errors.js";

/**
 * Minimal ATX-heading parser for section-targeted edits on markdown and
 * plain-text notes. Hand-rolled on purpose: the only features needed are
 * heading discovery (skipping fenced code blocks), `Parent::Child` path
 * resolution, and section extraction/insertion. Headings inside fenced
 * code blocks (``` / ~~~) are ignored; setext headings (=== / ---) are
 * not recognized — ATX (#) covers how these notes are actually written.
 * CRLF input is normalized for parsing and preserved on reassembly.
 */

export interface HeadingInfo {
  level: number;
  title: string;
  /** Line index (0-based) of the heading within the note. */
  line: number;
  /** Ancestor titles from the top level down to and including this heading. */
  path: string[];
}

/** True for a markdown table line ("| a | b |" or "|---|---|"). */
function isTableRow(line: string | undefined): boolean {
  return line !== undefined && line.trimStart().startsWith("|");
}

/**
 * Whether appended content continues the block that ends on `prevLine`
 * and so must NOT be separated from it by a blank line. Today that means
 * table rows: a blank line in the middle of a table splits it in two.
 */
export function continuesBlock(
  prevLine: string | undefined,
  content: string,
): boolean {
  return isTableRow(prevLine) && isTableRow(content.split(/\r?\n/)[0]);
}

interface Parsed {
  lines: string[];
  eol: string;
  headings: HeadingInfo[];
}

function parse(text: string): Parsed {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const headings: HeadingInfo[] = [];
  // Stack of currently-open headings; index = level - 1.
  const stack: HeadingInfo[] = [];
  let fence: { char: string; length: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? "";
      if (fence === null) {
        fence = { char: marker.charAt(0), length: marker.length };
      } else if (
        marker.charAt(0) === fence.char &&
        marker.length >= fence.length
      ) {
        fence = null;
      }
      continue;
    }
    if (fence !== null) continue;
    const h = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    const hashes = h[1] ?? "";
    const title = h[2] ?? "";
    const level = hashes.length;
    while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= level) {
      stack.pop();
    }
    const info: HeadingInfo = {
      level,
      title,
      line: i,
      path: [...stack.map((s) => s.title), title],
    };
    stack.push(info);
    headings.push(info);
  }
  return { lines, eol, headings };
}

/** Document map: every heading with its level and full `::` path. */
export function outline(text: string): HeadingInfo[] {
  return parse(text).headings;
}

function resolveHeading(parsed: Parsed, sectionPath: string): HeadingInfo {
  const segments = sectionPath
    .split("::")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new ToolError(
      "section_invalid",
      "Empty section path.",
      'Pass a heading title like "Log" or a path like "Projects::Alpha".',
    );
  }
  const wanted = segments.map((s) => s.toLowerCase());
  const matches = parsed.headings.filter((h) => {
    if (h.path.length < wanted.length) return false;
    const tail = h.path
      .slice(h.path.length - wanted.length)
      .map((t) => t.toLowerCase());
    return tail.every((t, i) => t === wanted[i]);
  });
  if (matches.length === 0) {
    const available = parsed.headings
      .slice(0, 10)
      .map((h) => h.path.join("::"))
      .join(", ");
    throw new ToolError(
      "section_not_found",
      `No heading matches "${sectionPath}" in this note.` +
        (available ? ` Headings present: ${available}.` : " The note has no headings."),
      "Use notes_get with format=outline to see the note's heading structure.",
    );
  }
  if (matches.length > 1) {
    const candidates = matches.map((h) => h.path.join("::")).join('", "');
    throw new ToolError(
      "ambiguous_section",
      `"${sectionPath}" matches ${matches.length} headings. Candidates: "${candidates}".`,
      "Pass the full path (Parent::Child) of the section you mean.",
    );
  }
  const first = matches[0];
  if (!first) {
    throw new ToolError("section_not_found", `No heading matches "${sectionPath}".`);
  }
  return first;
}

/** Line index just past the end of a section's body. */
function sectionEnd(parsed: Parsed, heading: HeadingInfo): number {
  for (const h of parsed.headings) {
    if (h.line > heading.line && h.level <= heading.level) return h.line;
  }
  return parsed.lines.length;
}

/** Body text of one section (heading line excluded). */
export function getSectionBody(text: string, sectionPath: string): string {
  const parsed = parse(text);
  const heading = resolveHeading(parsed, sectionPath);
  const end = sectionEnd(parsed, heading);
  return parsed.lines.slice(heading.line + 1, end).join(parsed.eol);
}

/**
 * Insert `content` into a section. "append" lands at the end of the
 * section body (before any trailing blank lines, so following headings
 * keep their spacing); "prepend" lands directly under the heading line.
 * Blank-line separation is added on both sides as needed.
 */
export function insertIntoSection(
  text: string,
  sectionPath: string,
  content: string,
  position: "append" | "prepend",
): string {
  const parsed = parse(text);
  const heading = resolveHeading(parsed, sectionPath);
  const end = sectionEnd(parsed, heading);
  const contentLines = content.split(/\r?\n/);
  const lines = [...parsed.lines];

  if (position === "prepend") {
    const insertAt = heading.line + 1;
    const insertion: string[] = [];
    if (lines[insertAt] !== "") insertion.push("");
    insertion.push(...contentLines);
    if (insertAt < lines.length && lines[insertAt] !== "") insertion.push("");
    lines.splice(insertAt, 0, ...insertion);
  } else {
    let insertAt = end;
    while (insertAt - 1 > heading.line && lines[insertAt - 1] === "") {
      insertAt--;
    }
    const insertion: string[] = [];
    if (continuesBlock(lines[insertAt - 1], content) && insertAt - 1 > heading.line) {
      // Appending rows to a table that ends the section: no separator.
    } else if (insertAt - 1 >= heading.line + 1 && lines[insertAt - 1] !== "") {
      insertion.push("");
    } else if (insertAt - 1 === heading.line) {
      insertion.push("");
    }
    insertion.push(...contentLines);
    // Keep a blank line before whatever follows the section.
    if (insertAt < lines.length && lines[insertAt] !== "") insertion.push("");
    lines.splice(insertAt, 0, ...insertion);
  }
  return lines.join(parsed.eol);
}
