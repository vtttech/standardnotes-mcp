import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import { NOTE_TYPES, type Note, type NoteSummary, type NoteType } from "../sn/types.js";
import { decideNoteType } from "../sn/entitlement.js";
import { ToolError } from "../security/errors.js";
import { parseDateInput, resolveTimeZone } from "../sn/dates.js";
import { parseFrontmatter } from "../sn/frontmatter.js";

const MAX_TEXT_BYTES = 10 * 1024 * 1024;

export const uuidSchema = z.string().uuid();

export const noteTypeSchema = z.enum(NOTE_TYPES);

export const listInput = z.object({
  limit: z.number().int().min(1).max(200).default(50),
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
      "When `tag` is set, also include notes filed under any descendant tag (SN folder behavior). Off by default.",
    ),
});

export const statsInput = z.object({});

export const searchInput = z.object({
  query: z
    .string()
    .min(1)
    .max(500)
    .describe(
      'mode "text": every space-separated word must match the title or body (small typos tolerated unless fuzzy=false); results ranked by relevance. mode "regex": a single regular expression.',
    ),
  mode: z.enum(["text", "regex"]).default("text"),
  sort: z
    .enum(["relevance", "updated"])
    .optional()
    .describe('Result order. Default: "relevance" in text mode (best matches first), "updated" in regex mode (newest first).'),
  fuzzy: z
    .boolean()
    .default(true)
    .describe("Text mode: also match near-miss spellings and similar titles. false = exact words only."),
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
  maxMatchesPerHit: z.number().int().min(1).max(50).default(10),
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
      'Only notes updated on/after this date. "YYYY-MM-DD" is interpreted in SN_TIMEZONE; full ISO datetimes are taken as-is.',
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
      "content: uuid/title/text/noteType. full: everything incl. tags, timestamps, flags. outline: heading map only, no body. section: one heading's body (requires `section`).",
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

export const updateInput = z
  .object({
    uuid: uuidSchema,
    title: z.string().max(500).optional(),
    text: z.string().max(MAX_TEXT_BYTES).optional(),
    noteType: noteTypeSchema.optional(),
    tags: tagsArraySchema.optional(),
    trashed: z
      .boolean()
      .optional()
      .describe("Set true to trash the note, false to restore from trash"),
    archived: z.boolean().optional().describe("Archive / unarchive the note"),
    pinned: z.boolean().optional().describe("Pin / unpin the note"),
  })
  .refine(
    (v) =>
      v.title !== undefined ||
      v.text !== undefined ||
      v.noteType !== undefined ||
      v.tags !== undefined ||
      v.trashed !== undefined ||
      v.archived !== undefined ||
      v.pinned !== undefined,
    {
      message:
        "provide at least one of title, text, noteType, tags, trashed, archived, or pinned",
    },
  );

export const appendInput = z.object({
  uuid: uuidSchema,
  content: z
    .string()
    .min(1)
    .max(MAX_TEXT_BYTES)
    .describe("Text to insert"),
  position: z.enum(["append", "prepend"]).default("append"),
  section: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe(
      'Markdown heading to target, as "Heading" or a path like "Parent::Child". Omit to insert at the start/end of the whole note.',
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
});

export const updateManyInput = z.object({
  updates: z
    .array(updateInput)
    .min(1)
    .max(50)
    .describe("One patch object per note, same fields as notes_update"),
});

export const deleteManyInput = z.object({
  uuids: z.array(uuidSchema).min(1).max(50),
  permanent: z.boolean().default(false),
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
      .describe("Frontmatter key, e.g. \"status\" or \"ai\". Omit for get to return all keys."),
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
   * When set (SN_DELETE_ELICITATION=true), called before any delete with the
   * note about to be deleted; returning false cancels the delete.
   */
  confirmDelete?: (note: Note) => Promise<boolean>;
  /** Batch variant: called once with the count before a notes_delete_many. */
  confirmBatchDelete?: (count: number, permanent: boolean) => Promise<boolean>;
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
  return decideNoteType(requested, client.entitlement()).notice;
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
      const delta = await client.updateNote(args);
      await client.sync();
      return withNotices({ ok: true, ...delta }, [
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
      const { updates } = updateManyInput.parse(raw);
      const result = await client.updateNotesBatch(updates);
      await client.sync();
      return withNotices(
        { ok: result.failed.length === 0, ...result },
        updates.map((u) => noteTypeNotice(client, u.noteType)),
      );
    },
    notes_delete_many: async (raw: unknown) => {
      const { uuids, permanent } = deleteManyInput.parse(raw);
      if (opts.confirmBatchDelete) {
        const confirmed = await opts.confirmBatchDelete(uuids.length, permanent);
        if (!confirmed) {
          return { ok: false, cancelled: true };
        }
      }
      const result = await client.deleteNotesBatch(uuids, permanent);
      await client.sync();
      return { ok: result.failed.length === 0, permanent, ...result };
    },
    notes_delete: async (raw: unknown) => {
      const { uuid, permanent } = deleteInput.parse(raw);
      const existing = await client.getNote(uuid);
      if (existing && (existing.protected || existing.locked)) {
        refuseWrite(existing, "delete");
      }
      if (opts.confirmDelete && existing) {
        const confirmed = await opts.confirmDelete(existing);
        if (!confirmed) {
          return { ok: false, cancelled: true };
        }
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
