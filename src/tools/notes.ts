import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import { NOTE_TYPES, type Note, type NoteSummary, type NoteType } from "../sn/types.js";
import { decideNoteType, isPaid, noticeOnce } from "../sn/entitlement.js";
import {
  buildSpreadsheet,
  gridFromText,
  isSpreadsheetDocument,
  readSpreadsheet,
  toMarkdownTable,
} from "../sn/spreadsheet.js";
import { ToolError } from "../security/errors.js";
import { parseDateInput, resolveTimeZone } from "../sn/dates.js";
import { parseFrontmatter } from "../sn/frontmatter.js";
import type { DeleteGuard } from "../confirmDelete.js";

const MAX_TEXT_BYTES = 10 * 1024 * 1024;

export const uuidSchema = z.string().uuid();

export const noteTypeSchema = z.enum(NOTE_TYPES);

/** A plugin editor's identifier, e.g. frontmatter-md-editor. */
const editorIdSchema = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*$/, "an editor identifier: letters, digits, dashes and dots, like frontmatter-md-editor");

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
  preview: z
    .boolean()
    .default(true)
    .describe(
      "false = leave out each note's body preview (smaller result when scanning many notes)",
    ),
});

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
  titleOnly: z
    .boolean()
    .default(false)
    .describe("Match the words in titles only; the note body is ignored"),
  exactTitle: z
    .boolean()
    .default(false)
    .describe(
      'Keep only notes whose title IS the query, ignoring case and extra spaces ("Journal 2026-12-09"). Text mode only',
    ),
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
  maxMatchesPerHit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(1)
    .describe("Snippets per hit; raise it only when you need several spots in one note"),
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
  preview: z
    .boolean()
    .default(true)
    .describe(
      "false = leave out each hit's body preview (smaller result when scanning many hits)",
    ),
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

const cellSchema = z.union([z.string().max(32_000), z.number(), z.boolean(), z.null()]);
const rowsSchema = z
  .array(z.array(cellSchema).max(256))
  .max(10_000)
  .describe("Spreadsheet cells, one array per row (first row usually headers). Instead of rows you can give CSV in text");

/** `rows` belongs to spreadsheets, and replaces `text`. */
function checkRows(v: { rows?: unknown; noteType?: NoteType; text?: string }, ctx: z.RefinementCtx, textGiven: boolean): void {
  if (v.rows === undefined) return;
  if (v.noteType !== undefined && v.noteType !== "spreadsheet") {
    ctx.addIssue({ code: "custom", path: ["rows"], message: "rows is only for spreadsheet notes (noteType=spreadsheet)" });
  }
  if (textGiven) {
    ctx.addIssue({ code: "custom", path: ["rows"], message: "give the cells as rows or as CSV in text, not both" });
  }
}

/** `editor` picks a plugin editor, so it rules out a note type and spreadsheet cells. */
function checkCreate(
  v: { editor?: string; noteType?: NoteType; rows?: unknown; text?: string },
  ctx: z.RefinementCtx,
): void {
  checkRows(v, ctx, v.text !== undefined && v.text !== "");
  if (v.editor !== undefined && v.noteType !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["editor"],
      message: "give either noteType (a built-in editor) or editor (a plugin editor), not both",
    });
  }
  if (v.editor !== undefined && v.rows !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["editor"],
      message: "editor opens a plugin editor and rows fill the spreadsheet editor: give one or the other",
    });
  }
}

export const createInput = z
  .object({
    title: z.string().max(500),
    text: z
      .string()
      .max(MAX_TEXT_BYTES)
      .refine((s) => Buffer.byteLength(s, "utf8") <= MAX_TEXT_BYTES, {
        message: "text exceeds 10MB",
      })
      .default(""),
    noteType: noteTypeSchema.optional(),
    editor: editorIdSchema
      .optional()
      .describe(
        "Open the new note in this plugin editor (its identifier, e.g. frontmatter-md-editor); the text is unchanged. Paid plans only. Not with noteType",
      ),
    rows: rowsSchema.optional(),
    tags: tagsArraySchema.optional(),
  })
  .superRefine(checkCreate);

export const createManyInput = z.object({
  notes: z.array(createInput).min(1).max(50),
});

const confirmTokenSchema = z
  .string()
  .max(64)
  .optional()
  .describe("Only after the user said yes to a delete: the confirmToken from the previous call");

const updateFields = z.object({
  uuid: uuidSchema,
  title: z.string().max(500).optional(),
  text: z.string().max(MAX_TEXT_BYTES).optional(),
  noteType: noteTypeSchema.optional(),
  rows: rowsSchema.optional().describe("Spreadsheet notes: replaces all the cells of the active sheet (one array per row)"),
  editor: editorIdSchema
    .optional()
    .describe("Open the note in this plugin editor (its identifier, e.g. frontmatter-md-editor); the text is unchanged. Not with noteType"),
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
    v.rows === undefined &&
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
        "provide at least one of title, text, rows, noteType, editor, addTags, removeTags, tags, trashed, archived, or pinned",
    });
  }
  checkRows(v, ctx, v.text !== undefined);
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

/**
 * The merged tools. notes_create, notes_update and notes_delete each take
 * one note's fields, or a list for several notes at once (the batch tools
 * they replace). The batch handlers stay, under the old names, behind them.
 */
// The list entries are described as "the same fields as above" instead of
// repeating every field: the tool list is sent to the AI with every message,
// and repeating them roughly doubled these two tools. The handlers still
// validate every entry against the full schema (createManyInput,
// updateManyInput) before anything is written.
const sameFields = <T extends z.ZodRawShape>(shape: T) => z.object(shape).catchall(z.unknown());

export const createToolInput = z.object({
  ...createInput.shape,
  title: z.string().max(500).optional().describe("Needed for one note"),
  // No `.default("")` here, unlike createInput. The MCP SDK parses the
  // arguments with this shape and hands the already-parsed object to the
  // handler, so a default arrived as `text: ""` on every call - and the batch
  // check reads any of these keys being present as "one note's fields were
  // given too" (the spurious "also got text"). createInput, which the single
  // and batch paths actually parse with, still defaults text to "".
  text: z.string().max(MAX_TEXT_BYTES).optional(),
  notes: z
    .array(sameFields({ title: z.string().max(500) }))
    .min(1)
    .max(50)
    .optional()
    .describe("Several notes at once (up to 50), each with the same fields as above. Instead of the fields above"),
});

export const updateToolInput = z.object({
  ...updateFields.shape,
  uuid: uuidSchema.optional().describe("The note to change"),
  updates: z
    .array(sameFields({ uuid: uuidSchema }))
    .min(1)
    .max(50)
    .optional()
    .describe("Several notes at once (up to 50): one patch per note, each with its uuid and the same fields. Instead of uuid and the fields above"),
  confirmToken: confirmTokenSchema,
});

export const deleteToolInput = z.object({
  uuid: uuidSchema.optional().describe("The note to delete"),
  uuids: z.array(uuidSchema).min(1).max(50).optional().describe("Several notes at once (up to 50). Instead of uuid"),
  permanent: z.boolean().default(false),
  confirmToken: confirmTokenSchema,
});

/**
 * Whether a merged-tool call is for several notes (`listKey` given). Mixing
 * the list with one note's fields is refused, so nothing is silently ignored.
 */
// NOTE: the SDK validates arguments against the tool's shape *before* the
// handler runs and applies zod defaults, so a merged tool's top-level fields
// must not carry defaults: they would look like fields the caller sent.
function isBatch(raw: unknown, listKey: string, singleKeys: readonly string[]): boolean {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r[listKey] === undefined) return false;
  const mixed = singleKeys.filter((k) => r[k] !== undefined);
  if (mixed.length > 0) {
    throw new ToolError(
      "invalid_input",
      `Give either \`${listKey}\` (several notes) or one note's fields, not both (also got ${mixed.join(", ")}).`,
      `Put each note's fields inside \`${listKey}\`.`,
    );
  }
  return true;
}

const CREATE_FIELDS = ["title", "text", "noteType", "editor", "rows", "tags"] as const;
const UPDATE_FIELDS = Object.keys(updateFields.shape);

export const frontmatterInput = z
  .object({
    uuid: uuidSchema.optional().describe("The note to read or change (one note)"),
    uuids: z
      .array(uuidSchema)
      .min(1)
      .max(50)
      .optional()
      .describe(
        "Several notes at once (up to 50): the same key and value applied to every one. Instead of uuid",
      ),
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
  .refine((v) => v.uuid !== undefined || v.uuids !== undefined, {
    message: "give `uuid` (one note) or `uuids` (several notes)",
    path: ["uuid"],
  })
  .refine((v) => v.operation === "get" || v.key !== undefined, {
    message: "set and delete require `key`",
    path: ["key"],
  })
  .refine((v) => v.operation !== "set" || v.value !== undefined, {
    message: "set requires `value`",
    path: ["value"],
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

const SHEET_FREE_NOTICE =
  "Saved as a plain-text note with the cells as a markdown table (this account uses the plain-text editor).";

type CreateArgs = z.infer<typeof createInput>;

/**
 * The note to create. Spreadsheets get the editor's JSON document built from
 * `rows` or from CSV / a markdown table in `text`; on accounts without the
 * spreadsheet editor the cells become a markdown table in a plain-text note.
 */
function prepareCreate(
  client: SnClient,
  a: CreateArgs,
): { input: Parameters<SnClient["createNote"]>[0]; sheetNotice?: string; sheet: boolean } {
  const { rows, ...rest } = a;
  if (a.noteType !== "spreadsheet" && rows === undefined) return { input: rest, sheet: false };
  if (isPaid(client.entitlement())) {
    const text =
      rows === undefined && isSpreadsheetDocument(a.text) ? a.text : buildSpreadsheet(rows ?? gridFromText(a.text));
    return { input: { ...rest, noteType: "spreadsheet", text }, sheet: true };
  }
  return {
    input: { ...rest, noteType: "plain-text", text: toMarkdownTable(rows ?? gridFromText(a.text)) },
    sheetNotice: noticeOnce(client, SHEET_FREE_NOTICE),
    sheet: true,
  };
}

/**
 * The patch to apply, with spreadsheet cells turned into the editor's
 * document. A spreadsheet's `text` is read as CSV or a markdown table; its
 * other sheets and settings are kept. A spreadsheet changed to another type
 * keeps its cells as a markdown table.
 */
async function prepareUpdate(
  client: SnClient,
  patch: UpdateFields,
): Promise<{ patch: UpdateFields; notice?: string }> {
  if (patch.rows === undefined && patch.noteType === undefined && patch.text === undefined) {
    return { patch };
  }
  const { rows, ...rest } = patch;
  const existing = await client.getNote(patch.uuid);
  // Not found: the client reports it.
  if (!existing) return { patch: rest };
  const wasSheet = existing.noteType === "spreadsheet";
  const staysSheet = wasSheet && (patch.noteType === undefined || patch.noteType === "spreadsheet");
  const becomesSheet = !wasSheet && patch.noteType === "spreadsheet" && isPaid(client.entitlement());
  if (staysSheet || becomesSheet) {
    if (rows === undefined && patch.text === undefined) {
      return becomesSheet
        ? { patch: { ...rest, text: buildSpreadsheet(gridFromText(existing.text)) } }
        : { patch: rest };
    }
    const text =
      rows === undefined && isSpreadsheetDocument(patch.text ?? "")
        ? patch.text
        : buildSpreadsheet(rows ?? gridFromText(patch.text ?? ""), wasSheet ? existing.text : undefined);
    return { patch: { ...rest, text } };
  }
  if (patch.noteType === "spreadsheet") {
    const grid = rows ?? gridFromText(patch.text ?? existing.text);
    return {
      patch: { ...rest, noteType: "plain-text", text: toMarkdownTable(grid) },
      notice: noticeOnce(client, SHEET_FREE_NOTICE),
    };
  }
  if (rows !== undefined) {
    throw new ToolError(
      "not_a_spreadsheet",
      `Note ${patch.uuid} is not a spreadsheet; rows only applies to spreadsheet notes.`,
      "Pass noteType=spreadsheet to turn it into one, or send text instead.",
    );
  }
  if (wasSheet && patch.text === undefined) {
    return { patch: { ...rest, text: toMarkdownTable(gridFromText(existing.text)) } };
  }
  return { patch: rest };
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
  const handlers = {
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
        titleOnly: args.titleOnly,
        exactTitle: args.exactTitle,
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
        preview: args.preview,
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
      if (note.noteType === "spreadsheet") {
        const sheet = readSpreadsheet(note.text);
        if (sheet) return { uuid: note.uuid, title: note.title, noteType: note.noteType, ...sheet };
      }
      return {
        uuid: note.uuid,
        title: note.title,
        text: note.text,
        noteType: note.noteType,
        ...(note.editor ? { editor: note.editor } : {}),
      };
    },
    notes_create: async (raw: unknown): Promise<unknown> => {
      if (isBatch(raw, "notes", CREATE_FIELDS)) return handlers.notes_create_many(raw);
      const args = createInput.parse(raw);
      const p = prepareCreate(client, args);
      const uuid = await client.createNote(p.input);
      await client.sync();
      return withNotices(
        { uuid, ...(args.editor !== undefined ? { editor: args.editor } : {}) },
        [p.sheet ? p.sheetNotice : noteTypeNotice(client, args.noteType)],
      );
    },
    notes_create_many: async (raw: unknown) => {
      const { notes } = createManyInput.parse(raw);
      const prepared = notes.map((n) => prepareCreate(client, n));
      const created = await client.createNotesBatch(prepared.map((p) => p.input));
      await client.sync();
      return withNotices(
        { created },
        prepared.map((p, i) => (p.sheet ? p.sheetNotice : noteTypeNotice(client, notes[i]?.noteType))),
      );
    },
    notes_update: async (raw: unknown): Promise<unknown> => {
      if (isBatch(raw, "updates", UPDATE_FIELDS)) return handlers.notes_update_many(raw);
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
      const { patch, notice } = await prepareUpdate(client, args);
      const delta = onlyTagChanges(patch) ? {} : await client.updateNote(clientPatch(patch));
      const tagged = await applyTagChanges(client, args.uuid, args.addTags, args.removeTags);
      await client.sync();
      return withNotices({ ok: true, ...delta, ...tagged }, [
        notice,
        patch.noteType !== undefined && patch.noteType !== existing?.noteType
          ? noteTypeNotice(client, patch.noteType)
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
          { tool: "notes_update", notes: trashing, permanent: false },
          confirmToken,
        );
        if (!decision.proceed) return decision.result;
      }
      const ready: UpdateFields[] = [];
      const refused: Array<{ uuid: string; error: string }> = [];
      const sheetNotices: Array<string | undefined> = [];
      for (const u of updates) {
        try {
          const r = await prepareUpdate(client, u);
          ready.push(r.patch);
          sheetNotices.push(r.notice);
        } catch (err) {
          refused.push({ uuid: u.uuid, error: err instanceof Error ? err.message : String(err) });
        }
      }
      const patches = ready.filter((u) => !onlyTagChanges(u)).map(clientPatch);
      const result =
        patches.length > 0
          ? await client.updateNotesBatch(patches)
          : { updated: [] as string[], failed: [] as Array<{ uuid: string; error: string }> };
      result.failed.push(...refused);
      for (const u of ready) {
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
        [...sheetNotices, ...ready.map((u) => noteTypeNotice(client, u.noteType))],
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
        const decision = await opts.guardDelete({ tool: "notes_delete", notes, permanent }, confirmToken);
        if (!decision.proceed) return decision.result;
      }
      const result = await client.deleteNotesBatch(uuids, permanent);
      await client.sync();
      return { ok: result.failed.length === 0, permanent, ...result };
    },
    notes_delete: async (raw: unknown): Promise<unknown> => {
      if (isBatch(raw, "uuids", ["uuid"])) return handlers.notes_delete_many(raw);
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
    notes_frontmatter: async (raw: unknown): Promise<unknown> => {
      if (isBatch(raw, "uuids", ["uuid"])) return handlers.notes_frontmatter_many(raw);
      const { uuid, operation, key, value } = frontmatterInput.parse(raw);
      if (uuid === undefined) throw new ToolError("invalid_input", "No note given.", "Pass `uuid`.");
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
    /**
     * The same key/value applied to several notes — a day's status updates or
     * focus markers in one call. One bad note doesn't abort the rest: each
     * result carries its own `ok`, and the batch syncs once at the end.
     */
    notes_frontmatter_many: async (raw: unknown) => {
      const { uuids, operation, key, value } = frontmatterInput.parse(raw);
      const list = uuids ?? [];
      const results: Array<{
        uuid: string;
        ok: boolean;
        error?: string;
        exists?: boolean;
        value?: unknown;
        frontmatter?: Record<string, unknown>;
      }> = [];
      for (const uuid of list) {
        try {
          const note = await client.getNote(uuid);
          if (!note) throw noteNotFoundError(uuid);
          if (note.protected) refuseRead(note);
          if (operation === "get") {
            const { data } = parseFrontmatter(note.text);
            results.push(
              key !== undefined
                ? {
                    uuid,
                    ok: true,
                    exists: Object.prototype.hasOwnProperty.call(data, key),
                    value: data[key] ?? null,
                  }
                : { uuid, ok: true, frontmatter: data },
            );
            continue;
          }
          if (note.locked) refuseWrite(note, "edit frontmatter of");
          await client.updateFrontmatter({
            uuid,
            operation,
            key: key as string,
            value,
          });
          results.push({ uuid, ok: true });
        } catch (err) {
          results.push({
            uuid,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      if (operation !== "get") await client.sync();
      return {
        ok: results.every((r) => r.ok),
        operation,
        ...(key !== undefined ? { key } : {}),
        count: results.length,
        results,
      };
    },
  };
  return handlers;
}

export type NoteHandlers = ReturnType<typeof registerNoteHandlers>;
