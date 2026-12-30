export interface ToolAnnotation {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
}

/**
 * MCP tool annotations for every tool the server registers. Directory review
 * requires a human-readable title and a readOnlyHint or destructiveHint on
 * each tool; destructiveHint marks tools that can delete or overwrite data.
 */
export const TOOL_ANNOTATIONS = {
  notes_list: { title: "List Notes", readOnlyHint: true, destructiveHint: false },
  notes_search: { title: "Search Notes", readOnlyHint: true, destructiveHint: false },
  notes_get: { title: "Read Note", readOnlyHint: true, destructiveHint: false },
  notes_create: { title: "Create Notes", readOnlyHint: false, destructiveHint: false },
  notes_update: { title: "Update Notes", readOnlyHint: false, destructiveHint: true },
  notes_append: { title: "Append to Note", readOnlyHint: false, destructiveHint: false },
  notes_replace_in: { title: "Replace Text in Note", readOnlyHint: false, destructiveHint: true },
  notes_delete: { title: "Delete Notes", readOnlyHint: false, destructiveHint: true },
  tags_list: { title: "List Tags", readOnlyHint: true, destructiveHint: false },
  tags_get: { title: "Get Tag", readOnlyHint: true, destructiveHint: false },
  tags_create: { title: "Create Tag", readOnlyHint: false, destructiveHint: false },
  tags_update: { title: "Rename or Move Tag", readOnlyHint: false, destructiveHint: false },
  tags_delete: { title: "Delete Tag", readOnlyHint: false, destructiveHint: true },
  sync: { title: "Sync Vault", readOnlyHint: true, destructiveHint: false },
  notes_frontmatter: { title: "Read or Edit Frontmatter", readOnlyHint: false, destructiveHint: true },
  notes_query: { title: "Query Notes", readOnlyHint: true, destructiveHint: false },
  periodic_get: { title: "Read Periodic Note", readOnlyHint: true, destructiveHint: false },
  periodic_list: { title: "List Periodic Notes", readOnlyHint: true, destructiveHint: false },
  periodic_append: { title: "Append to Periodic Note", readOnlyHint: false, destructiveHint: false },
  notes_revisions: { title: "List or Restore Note Revisions", readOnlyHint: false, destructiveHint: true },
  notes_tasks: { title: "Find Tasks", readOnlyHint: true, destructiveHint: false },
  notes_task_toggle: { title: "Toggle Task", readOnlyHint: false, destructiveHint: false },
  notes_links: { title: "List or Add Note Links", readOnlyHint: false, destructiveHint: false },
  templates_list: { title: "List Templates", readOnlyHint: true, destructiveHint: false },
  notes_create_from_template: { title: "Create Note from Template", readOnlyHint: false, destructiveHint: false },
  server_status: { title: "Server Status", readOnlyHint: true, destructiveHint: false },
  vault_export: { title: "Export Vault to Disk", readOnlyHint: false, destructiveHint: true },
} satisfies Record<string, ToolAnnotation>;

export function annotationsFor(name: string): ToolAnnotation {
  const annotation = TOOL_ANNOTATIONS[name as keyof typeof TOOL_ANNOTATIONS];
  if (annotation === undefined) {
    throw new Error(`Missing tool annotations for ${name}`);
  }
  return annotation;
}
