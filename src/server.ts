import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { logger } from "./security/logger.js";
import { isToolError } from "./security/errors.js";
import { loadConfig } from "./config.js";
import { createClientFromSession } from "./sn/client.js";
import {
  appendInput,
  createInput,
  createManyInput,
  deleteInput,
  getInput,
  listInput,
  registerNoteHandlers,
  replaceInInput,
  searchInput,
  statsInput,
  updateInput,
} from "./tools/notes.js";
import {
  registerTagHandlers,
  syncInput,
  tagsAttachInput,
  tagsCreateInput,
  tagsDeleteInput,
  tagsDetachInput,
  tagsGetInput,
  tagsListInput,
  tagsUpdateInput,
} from "./tools/tags.js";

function requiredEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

export async function startServer(): Promise<void> {
  const serverUrl =
    process.env.SN_SERVER_URL ?? "https://api.standardnotes.com";
  const email = requiredEnv("SN_EMAIL");
  const config = loadConfig();

  const client = await createClientFromSession({
    serverUrl,
    email,
    scope: config.scope,
  });

  const scoped =
    config.scope.readTags !== null || config.scope.denyTags.length > 0;
  const instructions = [
    "Standard Notes MCP: end-to-end encrypted vault. All content is decrypted locally; the server only ever sees ciphertext.",
    "Prefer notes_search to find notes before reading or editing; prefer notes_append / notes_replace_in over notes_update for targeted edits.",
    config.readOnly
      ? "READ-ONLY mode is active: write tools are not available."
      : null,
    scoped
      ? "A tag-based read scope is active: notes and tags outside the scope are hidden and appear as not found."
      : null,
    config.deleteElicitation
      ? "Deletions require user confirmation via elicitation."
      : null,
  ]
    .filter((s): s is string => s !== null)
    .join(" ");

  const server = new McpServer(
    {
      name: "mcp-standardnotes",
      version: "0.1.0",
    },
    { instructions },
  );

  const confirmDelete = config.deleteElicitation
    ? async (note: { uuid: string; title: string }): Promise<boolean> => {
        try {
          const res = await server.server.elicitInput({
            message: `Delete note "${note.title}" (${note.uuid})? Trash is recoverable; permanent delete is not.`,
            requestedSchema: { type: "object", properties: {} },
          });
          return res.action === "accept";
        } catch {
          // Client without elicitation support: fall back to immediate
          // delete (documented behavior).
          return true;
        }
      }
    : undefined;

  const h = registerNoteHandlers(client, { confirmDelete });
  const t = registerTagHandlers(client);

  // In read-only mode, write tools are not registered at all — they don't
  // appear in tools/list, so the agent never tries them.
  const WRITE_TOOLS = new Set([
    "notes_create",
    "notes_create_many",
    "notes_update",
    "notes_append",
    "notes_replace_in",
    "notes_delete",
    "tags_create",
    "tags_update",
    "tags_delete",
    "tags_attach",
    "tags_detach",
  ]);
  type ToolRegistrar = (
    name: string,
    description: string,
    shape: z.ZodRawShape,
    handler: (args: unknown) => Promise<unknown>,
  ) => void;
  const registerTool: ToolRegistrar = (name, description, shape, handler) => {
    if (config.readOnly && WRITE_TOOLS.has(name)) return;
    (server.tool as ToolRegistrar)(name, description, shape, handler);
  };

  const wrap =
    <T>(fn: (raw: T) => Promise<unknown>) =>
    async (args: T) => {
      try {
        const result = await fn(args);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        // ToolErrors carry a machine-readable reason + recovery hint so the
        // agent can self-correct instead of retrying the same call blindly.
        if (isToolError(err)) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    reason: err.reason,
                    message: err.message,
                    recoveryHint: err.recoveryHint,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }
        throw err;
      }
    };

  registerTool(
    "notes_list",
    "List notes (decrypted locally). Returns uuid/title/updatedAt/preview. Optional `tag` filters by tag UUID or title; set `includeDescendants: true` to also include notes filed under any child/grandchild tag (SN folder behavior).",
    listInput.shape,
    wrap(h.notes_list),
  );
  registerTool(
    "notes_stats",
    "Vault statistics: counts (total/active/trashed), tags, byNoteType, sizes, oldest/newest/largest note.",
    statsInput.shape,
    wrap(h.notes_stats),
  );
  registerTool(
    "notes_search",
    "Full-text search across decrypted notes. mode=text: every space-separated token must match; mode=regex: single pattern. Filters: tag (with includeDescendants for folder behavior), noteType, updatedAfter/updatedBefore, includeTrashed. Returns snippet windows around each match plus totalCount and a nextCursor for paging.",
    searchInput.shape,
    wrap(h.notes_search),
  );
  registerTool(
    "notes_get",
    "Fetch one note by UUID. format=content (default): uuid/title/text/noteType; format=full: adds tags/timestamps/flags; format=outline: heading map without the body; format=section: one heading's body (needs `section`).",
    getInput.shape,
    wrap(h.notes_get),
  );
  registerTool(
    "notes_create",
    "Create a new note.",
    createInput.shape,
    wrap(h.notes_create),
  );
  registerTool(
    "notes_create_many",
    "Create up to 50 notes in a single sync push. Returns the list of created uuid+title.",
    createManyInput.shape,
    wrap(h.notes_create_many),
  );
  registerTool(
    "notes_update",
    "Update an existing note by UUID. Sets any of title/text/noteType/tags; set trashed=false to restore a trashed note. For targeted edits (append a line, fix one string) prefer notes_append or notes_replace_in over resending the whole body.",
    updateInput.shape,
    wrap(h.notes_update),
  );
  registerTool(
    "notes_append",
    "Insert text into a note without resending its body. Optional `section` targets a markdown heading (\"Heading\" or \"Parent::Child\"); position append (end of section/note) or prepend (right under the heading/start). Plain-text/markdown notes only.",
    appendInput.shape,
    wrap(h.notes_append),
  );
  registerTool(
    "notes_replace_in",
    "Find-and-replace inside one note's body: literal or regex, case sensitivity and replace-all per rule, rules applied in order. Returns per-rule replacement counts. Plain-text/markdown notes only.",
    replaceInInput.shape,
    wrap(h.notes_replace_in),
  );
  registerTool(
    "notes_delete",
    "Trash a note (permanent=true purges irreversibly).",
    deleteInput.shape,
    wrap(h.notes_delete),
  );
  registerTool(
    "tags_list",
    "List all tags (uuid, title, updatedAt, noteCount, parentUuid).",
    tagsListInput.shape,
    wrap(t.tags_list),
  );
  registerTool(
    "tags_get",
    "Fetch a single tag (title, linked note UUIDs, parentUuid) by UUID.",
    tagsGetInput.shape,
    wrap(t.tags_get),
  );
  registerTool(
    "tags_create",
    "Create a new tag. Pass `parent` (tag UUID) to nest it under a folder.",
    tagsCreateInput.shape,
    wrap(t.tags_create),
  );
  registerTool(
    "tags_update",
    "Rename a tag and/or move it in the folder hierarchy. `parent`: tag UUID to re-parent, null to detach, omit to leave unchanged.",
    tagsUpdateInput.shape,
    wrap(t.tags_update),
  );
  registerTool(
    "tags_delete",
    "Delete a tag (permanent — tags have no trash state).",
    tagsDeleteInput.shape,
    wrap(t.tags_delete),
  );
  registerTool(
    "tags_attach",
    "Attach an existing tag to a note.",
    tagsAttachInput.shape,
    wrap(t.tags_attach),
  );
  registerTool(
    "tags_detach",
    "Remove a tag from a note.",
    tagsDetachInput.shape,
    wrap(t.tags_detach),
  );
  registerTool(
    "sync",
    "Force a full sync with the server. Returns decrypted note/tag counts.",
    syncInput.shape,
    wrap(t.sync),
  );

  // Silence zod unused warning on strict builds
  void z;

  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info("MCP StandardNotes ready on stdio");
}
