/**
 * SN_TOOLS: which tools an AI app gets. Every tool's name and description is
 * sent to the AI with every message, so a shorter list leaves more of its
 * context for the user's notes, and small (local) models pick the right
 * tool more reliably from fewer.
 *
 * The core set is always on. SN_TOOLS adds groups or single tools to it,
 * comma-separated (`SN_TOOLS=history,templates,notes_link`), or `all` for
 * every tool. vault_export is separate: it needs SN_ALLOW_EXPORT=true.
 */

export const CORE_TOOLS = [
  "notes_search",
  "notes_list",
  "notes_get",
  "notes_create",
  "notes_update",
  "notes_append",
  "notes_replace_in",
  "notes_tasks",
  "notes_task_toggle",
  "tags_list",
  "server_status",
] as const;

/** Optional groups, with what each is for (shown to the AI so it can tell the user what to turn on). */
export const TOOL_GROUPS: Record<string, { tools: readonly string[]; purpose: string }> = {
  delete: { tools: ["notes_delete"], purpose: "permanent deletes (trashing works without it, through notes_update)" },
  tags: {
    tools: ["tags_get", "tags_create", "tags_update", "tags_delete", "tags_attach", "tags_detach"],
    purpose: "creating, renaming, moving and deleting tags",
  },
  frontmatter: { tools: ["notes_frontmatter"], purpose: "reading and setting frontmatter keys" },
  query: {
    tools: ["notes_query", "smartviews_list", "smartviews_notes"],
    purpose: "Smart Views and filters by note properties or frontmatter",
  },
  periodic: { tools: ["periodic_list", "periodic_append"], purpose: "daily journal, weekly and monthly notes" },
  history: {
    tools: ["notes_history", "notes_revision_get", "notes_revision_restore"],
    purpose: "past versions of a note, and undo",
  },
  links: { tools: ["notes_links", "notes_link"], purpose: "backlinks and linking notes" },
  templates: { tools: ["templates_list", "notes_create_from_template"], purpose: "notes from templates" },
  vault: { tools: ["notes_stats", "sync"], purpose: "vault statistics and forcing a re-sync" },
};

export interface ToolSelection {
  /** Tools to register; null means every tool. */
  enabled: ReadonlySet<string> | null;
  /** Groups that are off, for the AI's instructions. Empty when every tool is on. */
  offGroups: string[];
  /** SN_TOOLS entries that name no group or tool. */
  unknown: string[];
}

const ALL_TOOLS = new Set<string>([...CORE_TOOLS, ...Object.values(TOOL_GROUPS).flatMap((g) => g.tools)]);

export function selectTools(raw: string | undefined): ToolSelection {
  const entries = (raw ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s !== "");
  if (entries.includes("all")) return { enabled: null, offGroups: [], unknown: [] };
  const enabled = new Set<string>(CORE_TOOLS);
  const unknown: string[] = [];
  for (const e of entries) {
    if (e === "core") continue;
    const group = TOOL_GROUPS[e];
    if (group) group.tools.forEach((t) => enabled.add(t));
    else if (ALL_TOOLS.has(e)) enabled.add(e);
    else unknown.push(e);
  }
  const offGroups = Object.entries(TOOL_GROUPS)
    .filter(([, g]) => g.tools.some((t) => !enabled.has(t)))
    .map(([name]) => name);
  return { enabled, offGroups, unknown };
}

/** Whether a tool is registered under this selection. */
export function toolEnabled(selection: ToolSelection, name: string): boolean {
  return selection.enabled === null || selection.enabled.has(name);
}

/** Every tool name SN_TOOLS can name (for tests and docs). */
export function knownTools(): ReadonlySet<string> {
  return ALL_TOOLS;
}
