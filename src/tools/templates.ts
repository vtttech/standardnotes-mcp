import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import type { NoteSummary } from "../sn/types.js";
import { ToolError } from "../security/errors.js";
import { isoWeek, resolveTimeZone, timeInZone, todayInZone } from "../sn/dates.js";
import { renderTemplate } from "../sn/templates.js";
import { decideNoteType, isPaid, noticeOnce } from "../sn/entitlement.js";
import { uuidSchema } from "./notes.js";

export const templatesListInput = z.object({});

export const createFromTemplateInput = z.object({
  template: z
    .string()
    .min(1)
    .max(256)
    .describe("Template note uuid or title (from templates_list)"),
  title: z
    .string()
    .max(500)
    .optional()
    .describe("May use placeholders; default: the template's title"),
  vars: z
    .record(z.string().regex(/^[A-Za-z0-9_-]+$/), z.string().max(10_000))
    .optional()
    .describe('e.g. {"client": "Acme"} fills {{client}}'),
  tags: z
    .array(uuidSchema)
    .max(20)
    .optional()
    .describe("Extra tag uuids"),
});

const BUILTINS = "{{date}}, {{time}}, {{datetime}}, {{title}}, {{week}}, {{month}}, {{year}}";

export interface TemplateOptions {
  /** Folder (tag title or uuid) whose notes are templates. */
  templatesTag: string;
  /**
   * SN_SHARED_TEMPLATES: offer every template in that folder, even outside
   * SN_READ_TAGS. Templates stay read-only and reachable only here.
   */
  shared?: boolean;
}

export function registerTemplateHandlers(client: SnClient, opts: TemplateOptions) {
  const { templatesTag } = opts;
  const shared = opts.shared === true;

  /**
   * Notes filed under the templates folder (and its subfolders). The folder
   * may sit outside this client's scope; see listTemplateNotes.
   */
  const listTemplates = (): Promise<NoteSummary[] | null> =>
    client.listTemplateNotes(templatesTag, { shared });

  const scopeHint = shared
    ? ""
    : ` If this client is limited to certain tags (SN_READ_TAGS), also give each template one of those tags, or set SN_SHARED_TEMPLATES=true in this client's config to use every note tagged "${templatesTag}".`;

  const noTemplatesNotice = `No "${templatesTag}" tag found. Create a tag named "${templatesTag}" in Standard Notes and add it to your template notes.${scopeHint} Placeholders: ${BUILTINS}, or any {{name}} you pass in vars.`;

  return {
    templates_list: async (raw: unknown) => {
      templatesListInput.parse(raw ?? {});
      const templates = await listTemplates();
      if (templates === null) return { folder: templatesTag, templates: [], notice: noTemplatesNotice };
      return {
        folder: templatesTag,
        ...(templates.length === 0
          ? { notice: `No notes tagged "${templatesTag}" are templates this client can use.${scopeHint}` }
          : {}),
        templates: templates.map((t) => ({
          uuid: t.uuid,
          title: t.title,
          noteType: t.noteType,
        })),
      };
    },

    notes_create_from_template: async (raw: unknown) => {
      const args = createFromTemplateInput.parse(raw);
      const templates = await listTemplates();
      if (templates === null) {
        throw new ToolError("template_not_found", noTemplatesNotice);
      }
      const wanted = args.template.toLowerCase();
      const summary =
        templates.find((t) => t.uuid === args.template) ??
        templates.find((t) => t.title.toLowerCase() === wanted);
      if (!summary) {
        throw new ToolError(
          "template_not_found",
          `No template "${args.template}" tagged "${templatesTag}".`,
          "Run templates_list to see the available templates.",
        );
      }
      // getTemplate, not getNote: a shared template outside this client's
      // scope is readable here and nowhere else.
      const template = await client.getTemplate(templatesTag, summary.uuid, { shared });
      if (!template) {
        throw new ToolError("template_not_found", `Template ${summary.uuid} not found.`);
      }

      const tz = resolveTimeZone();
      const date = todayInZone(tz);
      const time = timeInZone(tz);
      const base: Record<string, string> = {
        date,
        time,
        datetime: `${date} ${time}`,
        week: isoWeek(date).label,
        month: date.slice(0, 7),
        year: date.slice(0, 4),
        ...(args.vars ?? {}),
      };
      const renderedTitle = renderTemplate(args.title ?? template.title, base);
      const values = { ...base, title: renderedTitle.text };
      const isSuper = template.noteType === "super";
      const body = renderTemplate(template.text, values, isSuper);

      // Folders: the template's own that this client can see, minus the
      // templates folder subtree, plus any requested. createNote enforces
      // scope on all of them.
      const templateFolders = new Set(
        (await listTemplateFolderUuids(client, templatesTag)) ?? [],
      );
      const ownTags = template.visibleTagUuids.filter((t) => !templateFolders.has(t));
      let tags = [...new Set([...ownTags, ...(args.tags ?? [])])];
      // A shared template outside the scope brings no in-scope folder. File
      // the note in the scope folder when there is exactly one; with several,
      // the caller has to choose.
      const roots = client.scopeRootUuids();
      if (tags.length === 0 && roots !== null) {
        if (roots.length === 1) {
          tags = [roots[0] as string];
        } else {
          throw new ToolError(
            "tag_required",
            "This template has no tag this client can use, so the new note needs one.",
            "Run tags_list and pass an in-scope tag's uuid in `tags`.",
          );
        }
      }

      // A template that lives in a plugin editor (frontmatter-md-editor) is
      // copied into that editor: that is what "start from my template" means.
      // A free account must not fail the way an explicit `editor` does, so the
      // copy becomes plain text and a notice explains why. Super is refused on
      // a free account (its content is a document, not text, so converting
      // would corrupt it). Every other template keeps its type only where the
      // type means something (markdown); a bare "unknown" is not passed, so a
      // plain template follows SN_NEW_NOTE_EDITOR exactly like notes_create.
      const entitlement = client.entitlement();
      const decision = decideNoteType(template.noteType, entitlement);
      const editor = template.editor;
      const keepEditor = editor !== undefined && isPaid(entitlement);
      const keepType = template.noteType === "super" || template.noteType === "markdown";
      const uuid = await client.createNote({
        title: renderedTitle.text,
        text: body.text,
        ...(keepEditor ? { editor } : {}),
        ...(keepEditor || !keepType ? {} : { noteType: template.noteType }),
        tags,
      });
      await client.sync();
      const unfilled = [...new Set([...renderedTitle.unfilled, ...body.unfilled])];
      // One notice, not two: when the editor was dropped, that is the reason the
      // type changed too, and decision.notice would repeat it.
      const notice = noticeOnce(
        client,
        editor !== undefined && !keepEditor
          ? `Created as plain text without its plugin editor (${editor}): plugin editors need a paid plan. The text is unchanged.`
          : decision.notice,
      );
      return {
        uuid,
        title: renderedTitle.text,
        template: { uuid: template.uuid, title: template.title },
        // {{date}}/{{time}} were filled in this zone (SN_TIMEZONE, else the computer's).
        timezone: tz,
        ...(keepEditor ? { editor } : {}),
        ...(unfilled.length > 0 ? { unfilled } : {}),
        ...(notice !== undefined ? { notices: [notice] } : {}),
      };
    },
  };
}

/** uuids of the templates folder and its subfolders, or null if not visible. */
async function listTemplateFolderUuids(
  client: SnClient,
  templatesTag: string,
): Promise<string[] | null> {
  const tags = await client.listTags();
  const root =
    tags.find((t) => t.uuid === templatesTag) ??
    tags.find((t) => t.title.toLowerCase() === templatesTag.toLowerCase());
  if (!root) return null;
  const out = new Set([root.uuid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tags) {
      if (t.parentUuid !== null && out.has(t.parentUuid) && !out.has(t.uuid)) {
        out.add(t.uuid);
        grew = true;
      }
    }
  }
  return [...out];
}

export type TemplateHandlers = ReturnType<typeof registerTemplateHandlers>;
