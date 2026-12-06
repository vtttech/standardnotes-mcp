/**
 * Folder-scope answers in setup: turning what the user typed into the
 * SN_READ_TAGS value written to an AI client's config. Kept free of I/O so
 * it can be tested on its own.
 */

export type FolderAnswer =
  /** Use these folders (canonical titles from the vault when known). */
  | { kind: "folders"; folders: string[] }
  /** Whole vault: no SN_READ_TAGS. */
  | { kind: "all" }
  /** Keep the client's current setting unchanged. */
  | { kind: "keep" }
  /** Some names match no folder; ask again. */
  | { kind: "unknown"; names: string[] };

/**
 * @param input    what the user typed
 * @param known    folder titles in the vault, or null when they couldn't
 *                 be read (then names are accepted as typed)
 * @param hasCurrent whether the client already has a folder scope, which
 *                 makes Enter mean "keep it" instead of "whole vault"
 */
export function parseFolderAnswer(
  input: string,
  known: string[] | null,
  hasCurrent: boolean,
): FolderAnswer {
  const trimmed = input.trim();
  if (trimmed === "") return hasCurrent ? { kind: "keep" } : { kind: "all" };
  if (trimmed.toLowerCase() === "all") return { kind: "all" };
  const names = trimmed
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  if (names.length === 0) return hasCurrent ? { kind: "keep" } : { kind: "all" };
  if (known === null) return { kind: "folders", folders: dedupe(names) };
  const unknown: string[] = [];
  const folders: string[] = [];
  for (const name of names) {
    // Same rule the server uses: case-insensitive title match.
    const match = known.find((k) => k.toLowerCase() === name.toLowerCase());
    if (match === undefined) unknown.push(name);
    else folders.push(match);
  }
  if (unknown.length > 0) return { kind: "unknown", names: unknown };
  return { kind: "folders", folders: dedupe(folders) };
}

function dedupe(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((n) => {
    const k = n.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Folder titles to show as a hint, sorted and de-duplicated; titles with a
 * comma are left out because SN_READ_TAGS is comma-separated and can't
 * hold them. Long lists are cut to `max` with a count of the rest.
 */
export function folderHint(known: string[], max = 40): string {
  const titles = [...new Set(known.filter((t) => t.trim() !== "" && !t.includes(",")))].sort(
    (a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
  if (titles.length === 0) return "(no tags yet)";
  const shown = titles.slice(0, max).join(", ");
  return titles.length > max ? `${shown} (+${titles.length - max} more)` : shown;
}
