import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { logger } from "./security/logger.js";
import { isToolError } from "./security/errors.js";
import { makeDeleteGuard } from "./confirmDelete.js";
import { compactResult, installSlimToolList } from "./slimTools.js";
import { loadConfig } from "./config.js";
import { VERSION } from "./version.js";
import { TOOL_GROUPS, toolEnabled } from "./toolSets.js";
import { createClientFromSession } from "./sn/client.js";
import { degradedFeatures } from "./sn/entitlement.js";
import {
  appendInput,
  createToolInput,
  deleteToolInput,
  frontmatterInput,
  getInput,
  listInput,
  registerNoteHandlers,
  replaceInInput,
  searchInput,
  statsInput,
  updateToolInput,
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
  periodicAppendInput,
  periodicGetInput,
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
    newNoteEditor: config.newNoteEditor,
  });

  const scoped =
    config.scope.readTags !== null || config.scope.denyTags.length > 0;
  const plan = client.entitlement().plan;
  const instructions = [
    "Standard Notes MCP: end-to-end encrypted vault. All content is decrypted locally; the server only ever sees ciphertext.",
    "How to work: (1) find the note with notes_search (or notes_list for a tag) to get its uuid; (2) read it with notes_get (format=outline first for long notes); (3) edit with notes_append to add text or notes_replace_in to change text, and use notes_update only to replace the whole note. Tools take uuids, not titles: get tag uuids from tags_list. Deletes go to trash unless the user explicitly asks for permanent deletion.",
    "Note flags (trashed, archived, pinned, locked, protected) appear in results only when true.",
    client.ready()
      ? null
      : "Standard Notes wasn't reachable when this server started; it keeps retrying. If a tool fails with sn_unavailable, tell the user Standard Notes isn't responding and to try again shortly.",
    config.readOnly
      ? "READ-ONLY mode is active: write tools are not available."
      : null,
    config.tools.offGroups.length > 0
      ? `Only some tools are turned on. If the user asks for something they can't do, tell them which group to add to SN_TOOLS in this app's MCP settings (or SN_TOOLS=all), then restart the app: ${config.tools.offGroups.map((g) => `${g} (${TOOL_GROUPS[g]?.purpose ?? ""})`).join("; ")}.`
      : null,
    scoped
      ? "A tag-based read scope is active: notes and tags outside the scope are hidden and appear as not found."
      : null,
    config.deleteConfirm === "off"
      ? null
      : config.deleteConfirm === "prompt"
        ? "Deleting or trashing a note asks the user in the app's confirmation prompt; if the app can't show one, deletes are refused with reason confirmation_unavailable."
        : "Deleting or trashing a note needs the user's OK. If a delete returns confirmationRequired, nothing was deleted: ask the user the question it gives, and only if they clearly say yes, repeat the call with its confirmToken. Never pass a confirmToken the user hasn't agreed to.",
    // Surface scope entries that match no tag (issue #18): otherwise a
    // misspelled SN_READ_TAGS silently leaves the AI looking at nothing.
    ...(client.scopeReport()?.warnings ?? []).map(
      (w) => `Scope configuration problem: ${w} Tell the user if they ask why notes are missing.`,
    ),
    config.governance
      ? 'Frontmatter AI governance is enforced: notes with "ai: read-only" cannot be modified, "ai: no-access" notes are hidden entirely, and per-client keys like "ai-claude: no-access" apply to matching clients only.'
      : null,
    plan === "paid"
      ? null
      : "This account is on the free Standard Notes plan (or its plan couldn't be confirmed), and the tools adapt: new notes are plain text, tags stay top-level, and links are [[wikilinks]] in the text. These are normal; don't suggest upgrading or bring up paid plans unless the user asks. If a tool refuses with reason paid_feature, use the alternative it gives.",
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

  // Every delete and trash asks the user first unless SN_DELETE_CONFIRM=off;
  // see makeDeleteGuard.
  const guardDelete =
    config.deleteConfirm === "off" ? undefined : makeDeleteGuard(server.server, config.deleteConfirm);

  const h = registerNoteHandlers(client, { guardDelete });
  const t = registerTagHandlers(client);
  const sv = registerSmartViewHandlers(client);
  const d = registerDailyHandlers(client, config.periodicTag);
  const tk = registerTaskHandlers(client);
  const hist = registerHistoryHandlers(client);
  const lk = registerLinkHandlers(client);
  const tpl = registerTemplateHandlers(client, {
    templatesTag: config.templatesTag,
    shared: config.sharedTemplates,
  });

  // In read-only mode, write tools are not registered at all — they don't
  // appear in tools/list, so the agent never tries them.
  const WRITE_TOOLS = new Set([
    "notes_create",
    "notes_update",
    "notes_append",
    "notes_replace_in",
    "notes_delete",
    "notes_frontmatter",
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
    // SN_TOOLS: only the core set and the groups the user added. vault_export
    // has its own opt-in (SN_ALLOW_EXPORT).
    if (name !== "vault_export" && !toolEnabled(config.tools, name)) return;
    (server.tool as ToolRegistrar)(name, description, shape, handler);
  };

  const wrap =
    <T>(fn: (raw: T) => Promise<unknown>) =>
    async (args: T) => {
      try {
        const result = await fn(args);
        return {
          content: [{ type: "text" as const, text: compactResult(result) }],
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
    "Browse notes, newest first (\"what notes do I have\", \"show my work notes\"). Returns uuid, title, updatedAt, preview. `tag` (uuid or title) shows one tag's notes; includeDescendants adds child tags. To find notes by words in them, use notes_search instead.",
    listInput.shape,
    wrap(h.notes_list),
  );
  registerTool(
    "notes_stats",
    "Counts and size of the vault (\"how many notes do I have\"), note types, and sync health (cache age, decrypt failures).",
    statsInput.shape,
    wrap(h.notes_stats),
  );
  registerTool(
    "notes_search",
    "Find notes by words in them (\"find my notes about X\", \"which note mentions Y\"). Usually the first step before reading or editing: it returns each note's uuid. mode=text (default): every word must appear in the title or body; small typos are tolerated (fuzzy=false for exact words); best matches first (sort=updated for newest first). When you know the title, exactTitle=true keeps only notes whose title is exactly the query (\"Journal 2026-12-09\") and titleOnly=true searches titles alone, so a title search doesn't return every note that mentions the words. mode=regex: one regular expression. Filters: tag, noteType, updatedAfter/updatedBefore (YYYY-MM-DD), includeTrashed. Returns snippets, totalCount and nextCursor (pass back as `cursor` for more). To list a tag's notes, use notes_list.",
    searchInput.shape,
    wrap(h.notes_search),
  );
  registerTool(
    "notes_get",
    "Read one note (\"open my meeting notes\"). Needs the uuid: get it from notes_search or notes_list first. format: content (default: title, text, type, and `editor` when the note names one; spreadsheets return `sheets` as rows of cells instead of text), full (adds tags, timestamps, flags), outline (headings only; use first on long notes before a section edit), section (one heading's body; needs `section`, e.g. \"Projects::Alpha\").",
    getInput.shape,
    wrap(h.notes_get),
  );
  registerTool(
    "notes_create",
    "Create a note (\"make a note about X\"): title and text (spreadsheets: noteType=spreadsheet with `rows`, or CSV / a markdown table in text). noteType defaults to markdown on paid plans and plain-text on free ones (free: other types are saved as plain text, super is refused). `editor` opens the new note straight in a plugin editor by identifier (e.g. frontmatter-md-editor; paid plans), so no follow-up notes_update is needed. `tags` takes tag uuids from tags_list, not tag names. Several notes at once (up to 50): put each in `notes` instead.",
    createToolInput.shape,
    wrap(h.notes_create),
  );
  registerTool(
    "notes_update",
    "Replace a whole note: body (`text`), `title`, type, or its tags; `editor` moves it to a plugin editor by identifier, text unchanged (notes_get shows a note's `editor`); spreadsheets: `rows` replaces all the cells (text is read as CSV); also archive, pin, trash (asks the user first), or restore from trash (trashed=false). Tags: addTags / removeTags add or remove some and leave the rest; `tags` replaces ALL of them and needs replaceTags=true. To add a line or fix a word, use notes_append or notes_replace_in instead of resending the whole body. Several notes at once (\"archive all of these\", up to 50): one patch per note in `updates`, each with its uuid; failures are reported per note.",
    updateToolInput.shape,
    wrap(h.notes_update),
  );
  registerTool(
    "notes_append",
    "Add text to an existing note without rewriting it (\"add X to my log\", \"append this to the meeting notes\"). Needs the note uuid; the text to add goes in `content` (not `text`). `section` adds it under a heading (\"Log\", or \"Parent::Child\" for a sub-heading); position=append (default) adds at the end, prepend at the top (right under the heading). Plain-text and markdown notes only. To change existing text, use notes_replace_in.",
    appendInput.shape,
    wrap(h.notes_append),
  );
  registerTool(
    "notes_replace_in",
    "Change or fix existing text in one note (\"fix the typo\", \"rename X to Y in that note\"). Needs the note uuid. Each rule finds text and replaces it; rules run in order. Literal text by default; useRegex=true for patterns; caseSensitive and replaceAll per rule. Reports how many replacements each rule made. Plain-text and markdown notes only. To add new text, use notes_append.",
    replaceInInput.shape,
    wrap(h.notes_replace_in),
  );
  registerTool(
    "notes_delete",
    "Delete a note (\"delete that note\"), or several with `uuids` (up to 50). Moves to trash by default (restore with notes_update trashed=false); permanent=true deletes forever and only when the user explicitly asks for permanent deletion. The user must agree first: the app may show a prompt, or the call returns confirmationRequired with a question; ask it, and only on a clear yes call again with its confirmToken. To take a note out of a tag without deleting it, use notes_update removeTags.",
    deleteToolInput.shape,
    wrap(h.notes_delete),
  );
  registerTool(
    "tags_list",
    "List all tags (users may call them folders): uuid, title, noteCount, parentUuid. Use it to find a tag's uuid, which other tools need.",
    tagsListInput.shape,
    wrap(t.tags_list),
  );
  registerTool(
    "tags_get",
    "One tag's details: title, parent, and the uuids of the notes that have it.",
    tagsGetInput.shape,
    wrap(t.tags_get),
  );
  registerTool(
    "tags_create",
    "Create a new tag (\"make a folder for X\"). `parent` (tag uuid) nests it under another tag, on paid plans only. It doesn't add the tag to any note; use tags_attach for that.",
    tagsCreateInput.shape,
    wrap(t.tags_create),
  );
  registerTool(
    "tags_update",
    "Rename a tag, or move it: `parent` = another tag's uuid (paid plans only), or null for the top level. Omit `parent` to leave it where it is.",
    tagsUpdateInput.shape,
    wrap(t.tags_update),
  );
  registerTool(
    "tags_delete",
    "Delete a tag permanently (tags have no trash). Only when the user explicitly asks to delete the tag. Its notes are not deleted.",
    tagsDeleteInput.shape,
    wrap(t.tags_delete),
  );
  registerTool(
    "tags_attach",
    "Add a tag to a note (\"tag this as work\", \"file this under Projects\"). Needs the note uuid (notes_search) and the tag uuid (tags_list).",
    tagsAttachInput.shape,
    wrap(t.tags_attach),
  );
  registerTool(
    "tags_detach",
    "Remove a tag from a note (\"take this out of Projects\"). The note itself is kept.",
    tagsDetachInput.shape,
    wrap(t.tags_detach),
  );
  registerTool(
    "sync",
    "Force a full re-sync when results look out of date, e.g. the user just edited notes in the Standard Notes app. Usually not needed: writes sync first.",
    syncInput.shape,
    wrap(t.sync),
  );
  registerTool(
    "notes_frontmatter",
    "Read or change a note's YAML frontmatter (the block between --- lines at the top). operation=get (all keys, or one `key`), set (`key` + `value`: text, number, true/false, or a list of text), delete (`key`). Only that key's lines change. The keys `ai: read-only` and `ai: no-access` control what AIs may do with the note.",
    frontmatterInput.shape,
    wrap(h.notes_frontmatter),
  );
  registerTool(
    "smartviews_list",
    "List the user's Smart Views (saved searches, \"what views do I have\") with a summary of each filter. Free accounts usually have none. For a one-off filter, use notes_query.",
    smartviewsListInput.shape,
    wrap(sv.smartviews_list),
  );
  registerTool(
    "smartviews_notes",
    "Notes in one Smart View (\"show my Action items view\"). `view`: uuid or title. Returns notes and totalCount; page with limit/offset.",
    smartviewsNotesInput.shape,
    wrap(sv.smartviews_notes),
  );
  registerTool(
    "notes_query",
    "Filter notes by properties notes_search can't express: \"archived markdown notes\", \"untagged notes from this month\", \"notes where frontmatter status is active\". Takes a Standard Notes predicate (syntax under `predicate`). Not for finding words in notes: use notes_search.",
    notesQueryInput.shape,
    wrap(sv.notes_query),
  );
  registerTool(
    "periodic_get",
    "Read the period's note by date without guessing its title (\"read today's journal\", \"what did I write on Monday\"). period: day (default: \"Journal YYYY-MM-DD\"), week (\"Week 2026-W49\") or month (\"Month 2026-12\"); `date` is any day in the period, default today. Returns found + uuid, title, text; found=false when the note doesn't exist yet, and periodic_append creates it.",
    periodicGetInput.shape,
    wrap(d.periodic_get),
  );
  registerTool(
    "periodic_list",
    "Notes created in a day, ISO week (Monday to Sunday) or calendar month (\"what did I write today\", \"my journal for Monday\", \"what did I write this week\"). period: day (default), week or month; `date` is any day in the period, default today.",
    periodicListInput.shape,
    wrap(d.periodic_list),
  );
  registerTool(
    "periodic_append",
    "Add to the journal, weekly or monthly note (\"add this to my journal\", \"journal about X\", \"add this to my weekly note\", \"monthly goals\"). period=day (default): today's \"Journal YYYY-MM-DD\"; week: \"Week 2026-W49\"; month: \"Month 2026-12\". The text to add goes in `content` (not `text`). Creates the note for the current period if needed; a past `date` works only if its note exists.",
    periodicAppendInput.shape,
    wrap(d.periodic_append),
  );
  registerTool(
    "notes_history",
    "List a note's past versions, newest first (\"what did this say last week\", \"undo my last edit\"). Free plans keep recent versions only.",
    historyInput.shape,
    wrap(hist.notes_history),
  );
  registerTool(
    "notes_revision_get",
    "Read one past version of a note (revisionUuid from notes_history). Read-only; to bring it back, use notes_revision_restore.",
    revisionGetInput.shape,
    wrap(hist.notes_revision_get),
  );
  registerTool(
    "notes_revision_restore",
    "Restore a note to a past version (revisionUuid from notes_history). The current text is saved as a version first, so this can be undone.",
    revisionRestoreInput.shape,
    wrap(hist.notes_revision_restore),
  );
  registerTool(
    "notes_tasks",
    "Find to-do checkboxes (- [ ] and - [x]) across notes (\"what's on my task list\"). Open tasks only unless includeDone. Each task has its note uuid and line number: pass both to notes_task_toggle to check it off.",
    tasksInput.shape,
    wrap(tk.notes_tasks),
  );
  registerTool(
    "notes_task_toggle",
    "Check off or uncheck one task from notes_tasks, using its uuid and line. If it fails with task_not_found, run notes_tasks again: the note changed.",
    taskToggleInput.shape,
    wrap(tk.notes_task_toggle),
  );

  registerTool(
    "notes_links",
    "How a note connects to others (\"what links to this note\"): outgoing links, backlinks, [[wikilinks]] with no matching note or several matches, and native Standard Notes links.",
    linksInput.shape,
    wrap(lk.notes_links),
  );
  registerTool(
    "notes_link",
    "Link one note to another (\"link this to my Project X note\"): adds a [[Target Title]] wikilink to the source note (at the end, or under `section`), plus a native link on paid plans. Needs both uuids. Skips links that already exist.",
    linkInput.shape,
    wrap(lk.notes_link),
  );

  registerTool(
    "templates_list",
    `List the user's templates ("what templates do I have"): notes tagged "${config.templatesTag}"${config.sharedTemplates ? ", including ones outside this client's tag scope (read-only)" : ""}. Then use notes_create_from_template.`,
    templatesListInput.shape,
    wrap(tpl.templates_list),
  );
  registerTool(
    "notes_create_from_template",
    `Create a new note from a template ("start today's standup from my template"). \`template\`: uuid or title from templates_list. Fills {{date}} {{time}} {{datetime}} {{title}} {{week}} {{month}} {{year}}, and any {{name}} from \`vars\` (e.g. {"client": "Acme"}); unfilled placeholders are listed. The note gets the template's visible tags (not "${config.templatesTag}") plus \`tags\`; with a tag scope and none of those, the scope tag.`,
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
      // Which scope entries actually matched a tag, plus warnings for the
      // ones that didn't (issue #18). Resolved per call, so renaming a
      // folder in Standard Notes shows up here after the next sync.
      tagScopeStatus: client.scopeReport(),
      deleteConfirm: config.deleteConfirm,
      sharedTemplates: config.sharedTemplates,
      // SN_TOOLS: null means every tool.
      tools: {
        offGroups: config.tools.offGroups,
        unknownEntries: config.tools.unknown,
      },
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
    "Server and account status (\"am I on the free plan\", \"why can't you see my notes\"): plan and its limits, read-only mode, tag scope and whether each entry matched a tag, sync health. Same as sn://status.",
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
    { description: "Every tag with its note count — uncapped snapshot of the tag structure" },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(await client.listTags()),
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
          text: JSON.stringify(await statusPayload()),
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
            text: JSON.stringify(note),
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
    "Find untagged notes and suggest which existing tags they belong in.",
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

  // Smaller tool list for the model's context window; see slimTools.ts.
  if (!installSlimToolList(server)) {
    logger.warn("Could not slim the tool list (MCP SDK internals changed); sending it unmodified");
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info("MCP StandardNotes ready on stdio");
}
