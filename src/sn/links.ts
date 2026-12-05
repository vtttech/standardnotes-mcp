/**
 * Note-to-note links, from two sources:
 *
 *  - `[[Title]]` / `[[Title|alias]]` / `[[Title#Heading]]` wikilinks in
 *    plain-text and markdown note text. Standard Notes has no wikilinks;
 *    this server resolves them itself, so they work on every SN plan.
 *  - Native SN links: `NoteToNote` references on the note (made in the app,
 *    a paid SN feature) and `snbubble` nodes inside Super note JSON.
 *
 * Pure functions only — visibility (scope + governance) is applied by the
 * client, which must treat a hidden target exactly like a missing one.
 */
import type { TagReference } from "./protocol004.js";

export interface Wikilink {
  /** Link target as written, trimmed (heading anchor stripped). */
  target: string;
  /** Display alias after `|`, when present. */
  alias?: string;
}

const WIKILINK = /\[\[([^[\]|#\r\n]+)(?:#[^[\]|\r\n]*)?(?:\|([^[\]\r\n]+))?\]\]/g;

/** Remove fenced and inline code so `[[x]]` in code isn't a link. */
function stripCode(text: string): string {
  return text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "")
    .replace(/`[^`\n]*`/g, "");
}

export function parseWikilinks(text: string): Wikilink[] {
  const out: Wikilink[] = [];
  const seen = new Set<string>();
  for (const m of stripCode(text).matchAll(WIKILINK)) {
    const target = (m[1] ?? "").trim();
    if (target === "") continue;
    const key = target.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const alias = m[2]?.trim();
    out.push(alias ? { target, alias } : { target });
  }
  return out;
}

/** uuids referenced by `snbubble` nodes in a Super note's Lexical JSON. */
export function superBubbleUuids(text: string): string[] {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return [];
  }
  const out = new Set<string>();
  const stack: unknown[] = [root];
  let guard = 0;
  while (stack.length > 0 && guard++ < 100_000) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    if (typeof node !== "object" || node === null) continue;
    const rec = node as Record<string, unknown>;
    if (rec.type === "snbubble" && typeof rec.itemUuid === "string") {
      out.add(rec.itemUuid);
    }
    for (const v of Object.values(rec)) {
      if (typeof v === "object" && v !== null) stack.push(v);
    }
  }
  return [...out];
}

/** uuids of notes this note links to natively (references + Super bubbles). */
export function nativeLinkUuids(note: {
  noteType: string;
  text: string;
  references: TagReference[];
}): string[] {
  const out = new Set<string>();
  for (const r of note.references) {
    if (r.content_type === "Note" && r.reference_type === "NoteToNote") {
      out.add(r.uuid);
    }
  }
  if (note.noteType === "super") {
    for (const u of superBubbleUuids(note.text)) out.add(u);
  }
  return [...out];
}

/** Normalised key for title matching. */
export function titleKey(title: string): string {
  return title.trim().toLowerCase();
}

/** Whether `text` already contains a wikilink to `title`. */
export function hasWikilinkTo(text: string, title: string): boolean {
  const key = titleKey(title);
  return parseWikilinks(text).some((l) => titleKey(l.target) === key);
}
