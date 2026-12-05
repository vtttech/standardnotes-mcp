import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { logger } from "./security/logger.js";
import { isToolError } from "./security/errors.js";
import { loadConfig } from "./config.js";
import { VERSION } from "./version.js";
import { createClientFromSession } from "./sn/client.js";
import { degradedFeatures } from "./sn/entitlement.js";
import {
  appendInput,
  createInput,
  createManyInput,
  deleteInput,
  deleteManyInput,
  frontmatterInput,
  getInput,
  listInput,
  registerNoteHandlers,
  replaceInInput,
  searchInput,
  statsInput,
  updateInput,
  updateManyInput,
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
import {
  notesQueryInput,
  registerSmartViewHandlers,
  smartviewsListInput,
  smartviewsNotesInput,
} from "./tools/smartviews.js";
import {
  dailyAppendInput,
  dailyListInput,
  periodicAppendInput,
  periodicListInput,
  registerDailyHandlers,
} from "./tools/daily.js";
import {
  registerTaskHandlers,
  tasksInput,
  taskToggleInput,
} from "./tools/tasks.js";
import { exportInput, registerExportHandlers } from "./tools/export.js";
import {
  historyInput,
  registerHistoryHandlers,
  revisionGetInput,
  revisionRestoreInput,
} from "./tools/history.js";
import { linkInput, linksInput, registerLinkHandlers } from "./tools/links.js";
import {
  createFromTemplateInput,
  registerTemplateHandlers,
  templatesListInput,
} from "./tools/templates.js";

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
    governance: config.governance,
    // Per-client governance identity: SN_CLIENT_NAME (operator-set, trusted)
    // wins; otherwise fall back to the name the client reports at initialize.
    // Read lazily — the handshake name only exists after connect.
    clientName: () =>
      config.clientName ?? server.server.getClientVersion()?.name ?? null,
  });

  const scoped =
    config.scope.readTags !== null || config.scope.denyTags.length > 0;
  const plan = client.entitlement().plan;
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
    config.governance
      ? 'Frontmatter AI governance is enforced: notes with "ai: read-only" cannot be modified, "ai: no-access" notes are hidden entirely, and per-client keys like "ai-claude: no-access" apply to matching clients only.'
      : null,
    plan === "paid"
      ? null
      : "This account is on the free Standard Notes plan (or its plan could not be confirmed). Paid Standard Notes features are not created on its behalf: new notes are plain text, folders stay top-level, and [[wikilinks]] stand in for native note links. A tool refusing with reason paid_feature means exactly that; tell the user it is a paid Standard Notes feature and offer the suggested alternative.",
  ]
    .filter((s): s is string => s !== null)
    .join(" ");

  const server = new McpServer(
    {
      name: "StandardNotes-MCP",
      version: VERSION,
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

  const confirmBatchDelete = config.deleteElicitation
    ? async (count: number, permanent: boolean): Promise<boolean> => {
        try {
          const res = await server.server.elicitInput({
            message: `Delete ${count} note(s)${permanent ? " PERMANENTLY (irreversible)" : " (to trash)"}?`,
            requestedSchema: { type: "object", properties: {} },
          });
          return res.action === "accept";
        } catch {
          return true;
        }
      }
    : undefined;

  const h = registerNoteHandlers(client, { confirmDelete, confirmBatchDelete });
  const t = registerTagHandlers(client);
  const sv = registerSmartViewHandlers(client);
  const d = registerDailyHandlers(client, config.periodicTag);
  const tk = registerTaskHandlers(client);
  const hist = registerHistoryHandlers(client);
  const lk = registerLinkHandlers(client);
  const tpl = registerTemplateHandlers(client, config.templatesTag);

  // In read-only mode, write tools are not registered at all — they don't
  // appear in tools/list, so the agent never tries them.
  const WRITE_TOOLS = new Set([
    "notes_create",
    "notes_create_many",
    "notes_update",
    "notes_update_many",
    "notes_append",
    "notes_replace_in",
    "notes_delete",
    "notes_delete_many",
    "notes_frontmatter",
    "daily_append",
    "periodic_append",
    "notes_task_toggle",
    "notes_revision_restore",
    "notes_link",
    "notes_create_from_template",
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
    "Use this when the user asks what's in their notes, wants to browse a folder, or you need note uuids. Returns uuid/title/updatedAt/preview, most recently updated first. `tag` (UUID or title, e.g. \"work\") filters by folder; add includeDescendants=true to include child folders (SN sidebar behavior). Do NOT use to find notes by content — use notes_search.",
    listInput.shape,
    wrap(h.notes_list),
  );
  registerTool(
    "notes_stats",
    "Use this for \"how many notes do I have\", vault size, note-type breakdown, or sync-health questions (cache age, decrypt failures). Read-only.",
    statsInput.shape,
    wrap(h.notes_stats),
  );
  registerTool(
    "notes_search",
    "Use this whenever the user wants to FIND notes by content or keywords (\"find my notes about X\"). mode=text (default): every space-separated word must match title or body, small typos and similar titles are tolerated (fuzzy=false for exact words), best matches first (sort=updated for newest first); hits marked fuzzy matched only approximately; mode=regex: a single pattern, e.g. \"\\\\d{3}-\\\\d{4}\". Filters: tag, noteType, updatedAfter/updatedBefore (\"YYYY-MM-DD\" is interpreted in the user's timezone), includeTrashed. Returns snippet windows around each match, totalCount, and nextCursor — pass nextCursor back as `cursor` to page. Do NOT use to browse a folder — use notes_list with `tag`.",
    searchInput.shape,
    wrap(h.notes_search),
  );
  registerTool(
    "notes_get",
    "Use this when the user wants to READ a specific note. Find the uuid first with notes_search or notes_list. format=content (default): uuid/title/text/noteType. format=full: adds tags, timestamps, flags. format=outline: heading map without the body — use before section edits on long notes. format=section: one heading's body (requires `section`, e.g. \"Projects::Alpha\").",
    getInput.shape,
    wrap(h.notes_get),
  );
  registerTool(
    "notes_create",
    "Use this to create ONE new note (\"make a note about X\"). `title` and `text` required; `noteType` defaults to markdown on paid Standard Notes plans and plain-text on free ones (free accounts: other editor types are saved as plain text, super is refused); `tags` takes tag UUIDs from tags_list. Do NOT use for bulk import — use notes_create_many.",
    createInput.shape,
    wrap(h.notes_create),
  );
  registerTool(
    "notes_create_many",
    "Use this to create several notes in a single sync push (bulk import, up to 50). Same fields as notes_create per entry. Returns created uuid+title pairs.",
    createManyInput.shape,
    wrap(h.notes_create_many),
  );
  registerTool(
    "notes_update",
    "Use this to replace a note's whole body, rename it (`title`), change its type, replace its tag set (`tags`), archive/pin it, or restore it from trash (`trashed: false`). For small targeted edits — adding a line, fixing one string — do NOT resend the whole body; use notes_append or notes_replace_in instead. For the same change across many notes, use notes_update_many.",
    updateInput.shape,
    wrap(h.notes_update),
  );
  registerTool(
    "notes_update_many",
    "Use this to apply patches to up to 50 notes in one sync push (\"archive all of these\", \"tag these 20 notes as done\"). Each entry is a notes_update-style patch with a uuid. Per-note failures are reported without aborting the rest.",
    updateManyInput.shape,
    wrap(h.notes_update_many),
  );
  registerTool(
    "notes_delete_many",
    "Use this when the user asks to delete/trash several notes at once. Default moves to trash; permanent=true purges irreversibly — only when explicitly requested. Per-note failures reported without aborting the rest.",
    deleteManyInput.shape,
    wrap(h.notes_delete_many),
  );
  registerTool(
    "notes_append",
    "Use this whenever the user wants to ADD text to an existing note (\"add X to my log\", \"append this to the meeting notes\") without rewriting it. Optional `section` targets a markdown heading (\"Log\" or \"Parent::Child\"): position=append (default) lands at the end of the section, position=prepend right under the heading. Without `section`, inserts at the end/start of the note. Plain-text/markdown notes only.",
    appendInput.shape,
    wrap(h.notes_append),
  );
  registerTool(
    "notes_replace_in",
    "Use this to CHANGE or FIX existing text inside one note (\"fix the typo\", \"rename X to Y everywhere in that note\"). Literal match by default; useRegex=true for patterns; per-rule caseSensitive/replaceAll. Rules run in order and each reports its replacement count. Plain-text/markdown notes only. Do NOT use to add new content — use notes_append.",
    replaceInInput.shape,
    wrap(h.notes_replace_in),
  );
  registerTool(
    "notes_delete",
    "Use this when the user asks to delete or trash a note. Default moves to trash (recoverable via notes_update trashed=false). permanent=true purges irreversibly — only when the user explicitly asks for permanent deletion. Do NOT use to remove a note from a folder — use tags_detach.",
    deleteInput.shape,
    wrap(h.notes_delete),
  );
  registerTool(
    "tags_list",
    "Use this to see the folder/tag structure (\"what folders do I have\") or to find a tag's uuid. Returns uuid/title/noteCount/parentUuid for every tag.",
    tagsListInput.shape,
    wrap(t.tags_list),
  );
  registerTool(
    "tags_get",
    "Use this to inspect one tag or folder: its title, parent folder, and the uuids of the notes filed under it.",
    tagsGetInput.shape,
    wrap(t.tags_get),
  );
  registerTool(
    "tags_create",
    "Use this to create a folder/tag (\"make a folder for X\"). Pass `parent` (tag UUID) to nest it under another folder — nesting is a paid Standard Notes feature, refused on free accounts. Creating a tag does not file any notes — use tags_attach for that.",
    tagsCreateInput.shape,
    wrap(t.tags_create),
  );
  registerTool(
    "tags_update",
    "Use this to rename a tag or move it in the folder hierarchy. `parent`: tag UUID to re-parent under (paid Standard Notes feature), null to move to the top level, omit to leave unchanged.",
    tagsUpdateInput.shape,
    wrap(t.tags_update),
  );
  registerTool(
    "tags_delete",
    "Use this ONLY when the user explicitly asks to delete a tag/folder. PERMANENT — tags have no trash state. The notes filed under it are not deleted.",
    tagsDeleteInput.shape,
    wrap(t.tags_delete),
  );
  registerTool(
    "tags_attach",
    "Use this to file a note under a tag/folder (\"tag this note as work\"). Needs both uuids — find them with notes_search and tags_list.",
    tagsAttachInput.shape,
    wrap(t.tags_attach),
  );
  registerTool(
    "tags_detach",
    "Use this to remove a note from a tag/folder. The note itself is not deleted.",
    tagsDetachInput.shape,
    wrap(t.tags_detach),
  );
  registerTool(
    "sync",
    "Use this when results look stale — e.g. the user just edited notes in the Standard Notes app and doesn't see the changes — to force a full re-sync. Normally unnecessary: every write already syncs first.",
    syncInput.shape,
    wrap(t.sync),
  );
  registerTool(
    "notes_frontmatter",
    "Use this to read or change a note's YAML frontmatter (the --- block at the top of markdown notes) — the structured metadata used for AI governance and organization. operation=get (all keys, or one `key`), set (`key` + `value`: string/number/boolean/string array), delete (`key`). Writes touch only the target key's lines; the rest of the block is preserved byte-for-byte. Note: `ai: read-only` / `ai: no-access` frontmatter governs what the AI may do with a note.",
    frontmatterInput.shape,
    wrap(h.notes_frontmatter),
  );
  registerTool(
    "smartviews_list",
    "Use this when the user asks about their Smart Views / saved searches (\"what views do I have\"). Returns uuid/title plus a readable summary of each view's filter. Smart Views are a paid Standard Notes feature; free accounts only have views from a past subscription — use notes_query for ad-hoc filters.",
    smartviewsListInput.shape,
    wrap(sv.smartviews_list),
  );
  registerTool(
    "smartviews_notes",
    "Use this when the user wants the notes inside one of their Smart Views (\"show me my Action items view\"). `view` takes the view's uuid or title. The saved filter is evaluated locally against the decrypted vault. Returns matching note summaries with totalCount; page with limit/offset.",
    smartviewsNotesInput.shape,
    wrap(sv.smartviews_notes),
  );
  registerTool(
    "notes_query",
    "Use this for structured filtering that notes_search can't express — e.g. \"archived markdown notes\", \"untagged notes updated this month\", \"notes pinned or with 0 tags\". `predicate` is Standard Notes' Smart View predicate JSON: leaf {\"keypath\",\"operator\",\"value\"} or compound {\"operator\":\"and\"|\"or\",\"value\":[...]}. Keypaths: title, text, trashed, archived, pinned, noteType, tagsCount, plus frontmatter.<key> for YAML frontmatter properties (e.g. notes where frontmatter.status = \"active\", or frontmatter.tags includes \"client\"). Do NOT use for keyword search — use notes_search.",
    notesQueryInput.shape,
    wrap(sv.notes_query),
  );
  registerTool(
    "daily_list",
    "Use this for \"what did I write/journal on <date>\". Returns the notes created on that date (defaults to today in the user's timezone), grouped by creation date.",
    dailyListInput.shape,
    wrap(d.daily_list),
  );
  registerTool(
    "daily_append",
    "Use this whenever the user says \"add this to my journal\" or \"journal about X\". Appends to today's \"Journal YYYY-MM-DD\" note, creating it if needed. Works on every plan as a normal note (the SN app's Daily Notebook view itself is a paid Standard Notes feature). `date` targets a past day, but only if a journal note already exists for it.",
    dailyAppendInput.shape,
    wrap(d.daily_append),
  );
  registerTool(
    "periodic_list",
    "Use this for \"what did I write this week / this month\". Lists the notes created during the day, ISO week (Mon-Sun) or calendar month containing `date` (default today).",
    periodicListInput.shape,
    wrap(d.periodic_list),
  );
  registerTool(
    "periodic_append",
    "Use this for weekly or monthly notes (\"add this to my weekly note\", \"monthly goals\"). Appends to the period's note — \"Week 2026-W49\" or \"Month 2026-12\" (period=day gives the daily \"Journal YYYY-MM-DD\") — creating it for the current period if needed. A past period works only if its note already exists.",
    periodicAppendInput.shape,
    wrap(d.periodic_append),
  );
  registerTool(
    "notes_history",
    "Use this when the user asks about a note's history or past versions (\"what did this note say last week\", \"undo my last edit\"). Lists the server-kept revisions of one note that the account's Standard Notes plan may view, newest first (free plans see recent revisions only).",
    historyInput.shape,
    wrap(hist.notes_history),
  );
  registerTool(
    "notes_revision_get",
    "Use this to READ one past version of a note (from notes_history). Returns the decrypted title/text as of that revision. Read-only — to make it current again use notes_revision_restore.",
    revisionGetInput.shape,
    wrap(hist.notes_revision_get),
  );
  registerTool(
    "notes_revision_restore",
    "Use this to RESTORE a note to a past version (from notes_history). Replaces the current content with the revision's content; the current state is itself kept as a revision, so this is undoable.",
    revisionRestoreInput.shape,
    wrap(hist.notes_revision_restore),
  );
  registerTool(
    "notes_tasks",
    "Use this when the user asks about their to-dos (\"what's on my task list\", \"open tasks in the work folder\"). Finds markdown checkbox items (- [ ] / - [x]) across the vault, open tasks only by default. Each task carries its note uuid and line number — feed those to notes_task_toggle to check it off.",
    tasksInput.shape,
    wrap(tk.notes_tasks),
  );
  registerTool(
    "notes_task_toggle",
    "Use this to check off or uncheck a task found by notes_tasks. `uuid` and `line` come from the notes_tasks result. If it fails with task_not_found, re-run notes_tasks — the note changed since the listing.",
    taskToggleInput.shape,
    wrap(tk.notes_task_toggle),
  );

  registerTool(
    "notes_links",
    "Use this to see how a note connects to others (\"what links to this note\", \"related notes\", \"what does this note reference\"). Returns outgoing links, backlinks (notes linking here), unresolved [[wikilinks]] (no matching note) and ambiguous ones (several notes share the title). Covers [[Title]] wikilinks in plain-text/markdown notes (every plan) and native Standard Notes links made in the app.",
    linksInput.shape,
    wrap(lk.notes_links),
  );
  registerTool(
    "notes_link",
    "Use this to link one note to another (\"link this to my Project X note\"). Adds a [[Target Title]] wikilink to the source note (at the end, or under `section`), and on paid Standard Notes plans also a native note link that shows in the app's linked items. Both uuids required; skips links that already exist.",
    linkInput.shape,
    wrap(lk.notes_link),
  );

  registerTool(
    "templates_list",
    `Use this when the user mentions templates ("what templates do I have", "use my meeting template"). Lists the notes in the "${config.templatesTag}" folder, which act as templates.`,
    templatesListInput.shape,
    wrap(tpl.templates_list),
  );
  registerTool(
    "notes_create_from_template",
    `Use this to create a note from a template ("start today's standup from my template"). Fills {{date}}, {{time}}, {{datetime}}, {{title}}, {{week}}, {{month}}, {{year}} and any {{name}} given in \`vars\`; the note is filed in the template's folders (except "${config.templatesTag}") plus \`tags\`. Placeholders without a value are left as-is and listed in \`unfilled\`.`,
    createFromTemplateInput.shape,
    wrap(tpl.notes_create_from_template),
  );

  /** Shared by the server_status tool and the sn://status resource. */
  const statusPayload = async () => {
    const stats = await client.stats();
    const policy = {
      clientIdentity:
        config.clientName ??
        server.server.getClientVersion()?.name ??
        null,
      readOnly: config.readOnly,
      tagScope:
        config.scope.readTags !== null || config.scope.denyTags.length > 0
          ? config.scope
          : null,
      deleteElicitation: config.deleteElicitation,
    };
    const ent = client.entitlement();
    return {
      serverVersion: VERSION,
      ...stats,
      policy,
      plan: {
        standardNotes: ent.plan,
        degradedFeatures: degradedFeatures(ent),
      },
    };
  };

  // Many clients (Lumo, for one) expose tools but not resources, so the
  // sn://status data is also available as a tool.
  registerTool(
    "server_status",
    "Use this when the user asks which Standard Notes plan they are on (free or paid), which features are limited on their plan, whether the server is read-only or scoped to some folders, or about sync health. No arguments. Same data as the sn://status resource.",
    {},
    wrap(async () => statusPayload()),
  );

  // vault_export writes DECRYPTED notes to disk — only registered when the
  // operator opted in with SN_ALLOW_EXPORT.
  if (config.allowExport) {
    const x = registerExportHandlers(client, config.exportDir);
    registerTool(
      "vault_export",
      "Use this when the user asks for a backup or export of their notes as files. Writes decrypted notes as markdown files (plus index.json) into an absolute directory; `tag` limits it to one folder subtree. Protected notes are skipped. This writes PLAINTEXT to disk — confirm the destination with the user first.",
      exportInput.shape,
      wrap(x.vault_export),
    );
  }

  server.resource(
    "tags",
    "sn://tags",
    { description: "Every tag with its note count — uncapped snapshot of the folder structure" },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(await client.listTags(), null, 2),
        },
      ],
    }),
  );

  server.resource(
    "status",
    "sn://status",
    { description: "Sync state, cache age, decrypt failures, and the active server policy" },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(await statusPayload(), null, 2),
        },
      ],
    }),
  );

  server.resource(
    "note",
    new ResourceTemplate("sn://notes/{uuid}", { list: undefined }),
    { description: "Full note by uuid (same shape as notes_get format=full)" },
    async (uri, variables) => {
      const uuid = String(variables.uuid);
      const note = await client.getNote(uuid);
      if (!note) throw new Error(`Note ${uuid} not found`);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(note, null, 2),
          },
        ],
      };
    },
  );

  server.prompt(
    "summarize-note",
    "Summarize one note concisely, main points and action items first. Arg: uuid of the note.",
    { uuid: z.string().uuid() },
    ({ uuid }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: `Use the notes_get tool (format=full) to read the note with uuid ${uuid}, then give me a concise summary: main points first, then any action items it contains. Do not modify the note.`,
          },
        },
      ],
    }),
  );

  server.prompt(
    "weekly-review",
    "Review the notes changed in the last 7 days and draft a weekly summary note.",
    {},
    async () => {
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const recent = (
        await client.listNotes({
          limit: 200,
          offset: 0,
          includeTrashed: false,
        })
      ).filter((n) => Date.parse(n.updatedAt) >= cutoff);
      const listing =
        recent
          .map((n) => `- ${n.title} (${n.uuid}, updated ${n.updatedAt})`)
          .join("\n") || "(no notes changed in the last 7 days)";
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: `These notes changed in the last 7 days:\n${listing}\n\nRead each one with notes_get, then create a new note titled "Weekly review — ${new Date().toISOString().slice(0, 10)}" summarizing the week, grouped by theme, referencing each source note by title.`,
            },
          },
        ],
      };
    },
  );

  server.prompt(
    "inbox-triage",
    "Find untagged notes and suggest which existing tags (folders) they belong in.",
    {},
    async () => {
      const [notes, tags] = await Promise.all([
        client.listNotes({ limit: 200, offset: 0, includeTrashed: false }),
        client.listTags(),
      ]);
      const tagged = new Set<string>();
      for (const t of tags) {
        const full = await client.getTag(t.uuid);
        for (const id of full?.noteUuids ?? []) tagged.add(id);
      }
      const untagged = notes.filter((n) => !tagged.has(n.uuid));
      const listing =
        untagged
          .map((n) => `- ${n.title} (${n.uuid}): ${n.preview.slice(0, 80)}`)
          .join("\n") || "(every note is tagged)";
      const tagNames = tags.map((t) => t.title).join(", ") || "(none yet)";
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: `Untagged notes:\n${listing}\n\nExisting tags: ${tagNames}.\n\nFor each untagged note, suggest which existing tag(s) fit — or propose a new tag name when none do. Show me the proposed mapping and wait for my confirmation before calling tags_attach for anything.`,
            },
          },
        ],
      };
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info("MCP StandardNotes ready on stdio");
}
