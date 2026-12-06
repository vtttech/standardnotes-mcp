import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import { NOTE_TYPES, type Note, type NoteSummary, type NoteType } from "../sn/types.js";
import { decideNoteType, noticeOnce } from "../sn/entitlement.js";
import { ToolError } from "../security/errors.js";
import { parseDateInput, resolveTimeZone } from "../sn/dates.js";
import { parseFrontmatter } from "../sn/frontmatter.js";
import type { DeleteGuard } from "../confirmDelete.js";

const MAX_TEXT_BYTES = 10 * 1024 * 1024;

export const uuidSchema = z.string().uuid();

export const noteTypeSchema = z.enum(NOTE_TYPES);

export const listInput = z.object({
  limit: z.number().int().min(1).max(200).default(25),
  offset: z.number().int().min(0).default(0),
  includeTrashed: z.boolean().default(false),
  tag: z
    .string()
    .min(1)
    .max(256)
    .optional()
    .describe("Filter by tag UUID or title (case-insensitive)"),
  includeDescendants: z
    .boolean()
    .default(false)
    .describe(
      "Also include notes under child tags",
    ),
});

export const statsInput = z.object({});

export const searchInput = z.object({
  query: z
    .string()
    .min(1)
    .max(500)
    .describe(
      'Words (text mode) or one regular expression (regex mode)',
    ),
  mode: z.enum(["text", "regex"]).default("text"),
  sort: z
    .enum(["relevance", "updated"])
    .optional()
    .describe('Default: relevance (text mode), updated (regex mode)'),
  fuzzy: z
    .boolean()
    .default(true)
    .describe("false = exact words only"),
  limit: z.number().int().min(1).max(100).default(20),
  cursor: z
    .string()
    .optional()
    .describe("nextCursor value from a previous search call, for paging"),
  contextLength: z
    .number()
    .int()
    .min(20)
    .max(500)
    .default(100)
    .describe("Approximate characters of context around each match snippet"),
  maxMatchesPerHit: z.number().int().min(1).max(50).default(3),
  tag: z
    .string()
    .min(1)
    .max(256)
    .optional()
    .describe("Restrict to notes filed under this tag (UUID or title)"),
  includeDescendants: z.boolean().default(false),
  noteType: noteTypeSchema.optional(),
  updatedAfter: z
    .string()
    .optional()
    .describe(
      'YYYY-MM-DD (user\'s timezone) or ISO datetime',
    ),
  updatedBefore: z.string().optional(),
  includeTrashed: z.boolean().default(false),
});

export const getInput = z.object({
  uuid: uuidSchema,
  format: z
    .enum(["content", "full", "outline", "section"])
    .default("content")
    .describe(
      "See tool description",
    ),
  section: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe('Heading path for format=section, e.g. "Projects::Alpha"'),
});

const tagsArraySchema = z.array(uuidSchema).max(64);

export const createInput = z.object({
  title: z.string().max(500),
  text: z
    .string()
    .max(MAX_TEXT_BYTES)
    .refine((s) => Buffer.byteLength(s, "utf8") <= MAX_TEXT_BYTES, {
      message: "text exceeds 10MB",
    }),
  noteType: noteTypeSchema.optional(),
  tags: tagsArraySchema.optional(),
});

export const createManyInput = z.object({
  notes: z.array(createInput).min(1).max(50),
});

const confirmTokenSchema = z
  .string()
  .max(64)
  .optional()
  .describe("Only after the user said yes to a delete: the confirmToken from the previous call");

const editorIdSchema = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/, "an editor identifier, like com.example.editor");

const updateFields = z.object({
  uuid: uuidSchema,
  title: z.string().max(500).optional(),
  text: z.string().max(MAX_TEXT_BYTES).optional(),
  noteType: noteTypeSchema.optional(),
  editor: editorIdSchema
    .optional()
    .describe("Open the note in this plugin editor (its identifier, e.g. com.vtttech.frontmatter-editor); the text is unchanged. Not with noteType"),
  addTags: tagsArraySchema.optional().describe("Tag uuids to add; other tags stay"),
  removeTags: tagsArraySchema.optional().describe("Tag uuids to remove; other tags stay"),
  tags: tagsArraySchema
    .optional()
    .describe("Replaces ALL the note's tags; needs replaceTags=true. To add or remove one, use addTags / removeTags"),
  replaceTags: z.boolean().optional().describe("Must be true when `tags` is given"),
  trashed: z
    .boolean()
    .optional()
    .describe("Set true to trash the note (asks the user first), false to restore from trash"),
  archived: z.boolean().optional().describe("Archive / unarchive the note"),
  pinned: z.boolean().optional().describe("Pin / unpin the note"),
});

type UpdateFields = z.infer<typeof updateFields>;

function onlyTagChanges(v: UpdateFields): boolean {
  return (
    v.title === undefined &&
    v.text === undefined &&
    v.noteType === undefined &&
    v.editor === undefined &&
    v.tags === undefined &&
    v.trashed === undefined &&
    v.archived === undefined &&
    v.pinned === undefined
  );
}

function checkUpdate(v: UpdateFields, ctx: z.RefinementCtx): void {
  const adds = (v.addTags?.length ?? 0) > 0 || (v.removeTags?.length ?? 0) > 0;
  if (onlyTagChanges(v) && !adds) {
    ctx.addIssue({
      code: "custom",
      message:
        "provide at least one of title, text, noteType, editor, addTags, removeTags, tags, trashed, archived, or pinned",
    });
  }
  if (v.editor !== undefined && v.noteType !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["editor"],
      message: "give either noteType (a built-in editor) or editor (a plugin editor), not both",
    });
  }
  if (v.tags !== undefined && v.replaceTags !== true) {
    ctx.addIssue({
      code: "custom",
      path: ["replaceTags"],
      message:
        "`tags` replaces ALL of the note's tags, so it needs replaceTags=true. To add or remove a tag, use addTags / removeTags instead",
    });
  }
  if (v.tags !== undefined && adds) {
    ctx.addIssue({
      code: "custom",
      path: ["tags"],
      message: "use either tags (replace all) or addTags / removeTags, not both",
    });
  }
}

const updateItem = updateFields.superRefine(checkUpdate);

export const updateInput = updateFields
  .extend({ confirmToken: confirmTokenSchema })
  .superRefine(checkUpdate);

export const appendInput = z.object({
  uuid: uuidSchema,
  content: z
    .string()
    .min(1)
    .max(MAX_TEXT_BYTES)
    .describe("The text to add (this field is `content`, not `text`)"),
  position: z.enum(["append", "prepend"]).default("append"),
  section: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe(
      'Heading or "Parent::Child"; omit for the whole note',
    ),
});

export const replaceInInput = z.object({
  uuid: uuidSchema,
  replacements: z
    .array(
      z.object({
        find: z.string().min(1).max(1024),
        replace: z.string().max(MAX_TEXT_BYTES),
        useRegex: z.boolean().default(false),
        caseSensitive: z.boolean().default(true),
        replaceAll: z.boolean().default(true),
      }),
    )
    .min(1)
    .max(20)
    .describe("Replacements run in order, each over the previous result"),
});

export const deleteInput = z.object({
  uuid: uuidSchema,
  permanent: z.boolean().default(false),
  confirmToken: confirmTokenSchema,
});

export const updateManyInput = z.object({
  updates: z
    .array(updateItem)
    .min(1)
    .max(50)
    .describe("One patch object per note, same fields as notes_update"),
  confirmToken: confirmTokenSchema,
});

export const deleteManyInput = z.object({
  uuids: z.array(uuidSchema).min(1).max(50),
  permanent: z.boolean().default(false),
  confirmToken: confirmTokenSchema,
});

export const frontmatterInput = z
  .object({
    uuid: uuidSchema,
    operation: z.enum(["get", "set", "delete"]),
    key: z
      .string()
      .min(1)
      .max(128)
      .optional()
      .describe("Omit with get for all keys"),
    value: z
      .unknown()
      .optional()
      .describe("For set: string, number, boolean, or array of strings"),
  })
  .refine((v) => v.operation === "get" || v.key !== undefined, {
    message: "set and delete require `key`",
  })
  .refine((v) => v.operation !== "set" || v.value !== undefined, {
    message: "set requires `value`",
  });

// `protected` (SN top-level content flag) = the user has marked the note as
// requiring re-auth to view. Such notes are invisible to the AI: the client
// already treats them as nonexistent, and these checks are a second line of
// defence that answers exactly like a missing note — no title, no
// "[Protected]" placeholder, no "this note is protected" error, nothing that
// confirms the note exists.
// `locked` (SN appData edit-lock) = read-only. Content stays visible, only
// writes are refused.
export function notProtected<T extends { protected: boolean }>(n: T): boolean {
  return !n.protected;
}

export function noteNotFoundError(uuid: string): ToolError {
  return new ToolError(
    "note_not_found",
    `Note ${uuid} not found`,
    "Run notes_search or notes_list to find the note's uuid.",
  );
}

function refuseRead(note: Note | NoteSummary): never {
  throw noteNotFoundError(note.uuid);
}

export function refuseWrite(note: Note | NoteSummary, op: string): never {
  if (note.protected) throw noteNotFoundError(note.uuid);
  const reason = "edit-locked";
  throw new Error(
    `Note ${note.uuid} is ${reason} — cannot ${op} via MCP. ` +
      `Unlock it in the Standard Notes app first.`,
  );
}

export interface NoteHandlerOptions {
  /**
   * Asks the user before deleting or trashing (see makeDeleteGuard). When
   * absent, deletes go ahead unasked (SN_DELETE_CONFIRM=off, and tests).
   */
  guardDelete?: DeleteGuard;
}

/** Adds, then removes, tags one at a time through the scope-checked attach/detach. */
async function applyTagChanges(
  client: SnClient,
  uuid: string,
  add: string[] | undefined,
  remove: string[] | undefined,
): Promise<{ addedTags?: string[]; removedTags?: string[] }> {
  for (const t of add ?? []) await client.attachTag(uuid, t);
  for (const t of remove ?? []) await client.detachTag(uuid, t);
  return {
    ...(add && add.length > 0 ? { addedTags: add } : {}),
    ...(remove && remove.length > 0 ? { removedTags: remove } : {}),
  };
}

/** The fields client.updateNote understands. */
function clientPatch(v: UpdateFields & { confirmToken?: string }): Parameters<SnClient["updateNote"]>[0] {
  return {
    uuid: v.uuid,
    title: v.title,
    text: v.text,
    noteType: v.noteType,
    editor: v.editor,
    tags: v.tags,
    trashed: v.trashed,
    archived: v.archived,
    pinned: v.pinned,
  };
}


/**
 * Explains a paid-editor note type being saved as plain text on a free
 * account (see decideNoteType). `super` never reaches here — the client
 * refuses it before writing.
 */
function noteTypeNotice(
  client: SnClient,
  requested: NoteType | undefined,
): string | undefined {
  if (requested === undefined || requested === "super") return undefined;
  return noticeOnce(client, decideNoteType(requested, client.entitlement()).notice);
}

function withNotices<T extends object>(
  result: T,
  notices: Array<string | undefined>,
): T & { notices?: string[] } {
  const unique = [...new Set(notices.filter((n): n is string => !!n))];
  return unique.length > 0 ? { ...result, notices: unique } : result;
}

export function registerNoteHandlers(
  client: SnClient,
  opts: NoteHandlerOptions = {},
) {
  return {
    notes_list: async (raw: unknown) => {
      const args = listInput.parse(raw);
      const notes = await client.listNotes(args);
      return notes.filter(notProtected);
    },
    notes_search: async (raw: unknown) => {
      const args = searchInput.parse(raw);
      const tz = resolveTimeZone();
      const result = await client.searchNotes({
        query: args.query,
        mode: args.mode,
        sort: args.sort,
        fuzzy: args.fuzzy,
        limit: args.limit,
        cursor: args.cursor,
        contextLength: args.contextLength,
        maxMatchesPerHit: args.maxMatchesPerHit,
        tag: args.tag,
        includeDescendants: args.includeDescendants,
        noteType: args.noteType,
        updatedAfter:
          args.updatedAfter !== undefined
            ? parseDateInput(args.updatedAfter, tz, false)
            : undefined,
        updatedBefore:
          args.updatedBefore !== undefined
            ? parseDateInput(args.updatedBefore, tz, true)
            : undefined,
        includeTrashed: args.includeTrashed,
      });
      return {
        ...result,
        // Second line of defence: the client never returns protected notes.
        hits: result.hits.filter(notProtected),
      };
    },
    notes_get: async (raw: unknown) => {
      const { uuid, format, section } = getInput.parse(raw);
      const note = await client.getNote(uuid);
      if (!note) {
        throw new ToolError(
          "note_not_found",
          `Note ${uuid} not found`,
          "Run notes_search or notes_list to find the note's uuid.",
        );
      }
      if (note.protected) refuseRead(note);
      if (format === "full") return note;
      if (format === "outline") {
        const headings = await client.getOutline(uuid);
        return { uuid: note.uuid, title: note.title, headings };
      }
      if (format === "section") {
        if (section === undefined || section === "") {
          throw new ToolError(
            "section_required",
            "format=section requires the `section` parameter.",
            'Pass a heading like "Log" or "Projects::Alpha". Use format=outline to list headings.',
          );
        }
        const body = await client.getSection(uuid, section);
        return { uuid: note.uuid, title: note.title, section, body };
      }
      return {
        uuid: note.uuid,
        title: note.title,
        text: note.text,
        noteType: note.noteType,
        ...(note.editor ? { editor: note.editor } : {}),
      };
    },
    notes_create: async (raw: unknown) => {
      const args = createInput.parse(raw);
      const uuid = await client.createNote(args);
      await client.sync();
      return withNotices({ uuid }, [noteTypeNotice(client, args.noteType)]);
    },
    notes_create_many: async (raw: unknown) => {
      const { notes } = createManyInput.parse(raw);
      const created = await client.createNotesBatch(notes);
      await client.sync();
      return withNotices(
        { created },
        notes.map((n) => noteTypeNotice(client, n.noteType)),
      );
    },
    notes_update: async (raw: unknown) => {
      const args = updateInput.parse(raw);
      const existing = await client.getNote(args.uuid);
      if (existing && (existing.protected || existing.locked)) {
        refuseWrite(existing, "update");
      }
      if (opts.guardDelete && existing && args.trashed === true && !existing.trashed) {
        const decision = await opts.guardDelete(
          { tool: "notes_update", notes: [{ uuid: existing.uuid, title: existing.title }], permanent: false },
          args.confirmToken,
        );
        if (!decision.proceed) return decision.result;
      }
      const delta = onlyTagChanges(args) ? {} : await client.updateNote(clientPatch(args));
      const tagged = await applyTagChanges(client, args.uuid, args.addTags, args.removeTags);
      await client.sync();
      return withNotices({ ok: true, ...delta, ...tagged }, [
        args.noteType !== undefined && args.noteType !== existing?.noteType
          ? noteTypeNotice(client, args.noteType)
          : undefined,
      ]);
    },
    notes_append: async (raw: unknown) => {
      const args = appendInput.parse(raw);
      const existing = await client.getNote(args.uuid);
      if (existing && (existing.protected || existing.locked)) {
        refuseWrite(existing, "append to");
      }
      const delta = await client.appendNote(args);
      await client.sync();
      return { ok: true, ...delta };
    },
    notes_replace_in: async (raw: unknown) => {
      const args = replaceInInput.parse(raw);
      const existing = await client.getNote(args.uuid);
      if (existing && (existing.protected || existing.locked)) {
        refuseWrite(existing, "edit");
      }
      const result = await client.replaceInNote(args);
      await client.sync();
      return { ok: true, ...result };
    },
    notes_update_many: async (raw: unknown) => {
      const { updates, confirmToken } = updateManyInput.parse(raw);
      if (opts.guardDelete) {
        const trashing: Array<{ uuid: string; title: string }> = [];
        for (const u of updates.filter((x) => x.trashed === true)) {
          const n = await client.getNote(u.uuid);
          if (n && !n.trashed) trashing.push({ uuid: n.uuid, title: n.title });
        }
        const decision = await opts.guardDelete(
          { tool: "notes_update_many", notes: trashing, permanent: false },
          confirmToken,
        );
        if (!decision.proceed) return decision.result;
      }
      const patches = updates.filter((u) => !onlyTagChanges(u)).map(clientPatch);
      const result =
        patches.length > 0
          ? await client.updateNotesBatch(patches)
          : { updated: [] as string[], failed: [] as Array<{ uuid: string; error: string }> };
      for (const u of updates) {
        if ((u.addTags?.length ?? 0) === 0 && (u.removeTags?.length ?? 0) === 0) continue;
        if (result.failed.some((f) => f.uuid === u.uuid)) continue;
        try {
          await applyTagChanges(client, u.uuid, u.addTags, u.removeTags);
          if (!result.updated.includes(u.uuid)) result.updated.push(u.uuid);
        } catch (err) {
          result.failed.push({ uuid: u.uuid, error: err instanceof Error ? err.message : String(err) });
        }
      }
      await client.sync();
      return withNotices(
        { ok: result.failed.length === 0, ...result },
        updates.map((u) => noteTypeNotice(client, u.noteType)),
      );
    },
    notes_delete_many: async (raw: unknown) => {
      const { uuids, permanent, confirmToken } = deleteManyInput.parse(raw);
      if (opts.guardDelete) {
        const notes: Array<{ uuid: string; title: string }> = [];
        for (const u of uuids) {
          const n = await client.getNote(u);
          notes.push({ uuid: u, title: n?.title ?? "(not found)" });
        }
        const decision = await opts.guardDelete({ tool: "notes_delete_many", notes, permanent }, confirmToken);
        if (!decision.proceed) return decision.result;
      }
      const result = await client.deleteNotesBatch(uuids, permanent);
      await client.sync();
      return { ok: result.failed.length === 0, permanent, ...result };
    },
    notes_delete: async (raw: unknown) => {
      const { uuid, permanent, confirmToken } = deleteInput.parse(raw);
      const existing = await client.getNote(uuid);
      if (existing && (existing.protected || existing.locked)) {
        refuseWrite(existing, "delete");
      }
      if (opts.guardDelete && existing) {
        const decision = await opts.guardDelete(
          { tool: "notes_delete", notes: [{ uuid, title: existing.title }], permanent },
          confirmToken,
        );
        if (!decision.proceed) return decision.result;
      }
      await client.deleteNote(uuid, permanent);
      await client.sync();
      return { ok: true, permanent };
    },
    notes_stats: async (raw: unknown) => {
      statsInput.parse(raw ?? {});
      return client.stats();
    },
    notes_frontmatter: async (raw: unknown) => {
      const { uuid, operation, key, value } = frontmatterInput.parse(raw);
      const note = await client.getNote(uuid);
      if (!note) {
        throw new ToolError(
          "note_not_found",
          `Note ${uuid} not found`,
          "Run notes_search or notes_list to find the note's uuid.",
        );
      }
      if (note.protected) refuseRead(note);
      if (operation === "get") {
        const { data } = parseFrontmatter(note.text);
        if (key !== undefined) {
          return {
            uuid,
            key,
            exists: Object.prototype.hasOwnProperty.call(data, key),
            value: data[key] ?? null,
          };
        }
        return { uuid, frontmatter: data };
      }
      if (note.locked) refuseWrite(note, "edit frontmatter of");
      const result = await client.updateFrontmatter({
        uuid,
        operation,
        key: key as string,
        value,
      });
      await client.sync();
      return { ok: true, uuid, key, ...result };
    },
  };
}

export type NoteHandlers = ReturnType<typeof registerNoteHandlers>;
