import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import type { NoteSummary } from "../sn/types.js";
import { ToolError, isToolError } from "../security/errors.js";
import { isoWeek, resolveTimeZone, timeInZone, todayInZone } from "../sn/dates.js";
import { renderTemplate } from "../sn/templates.js";
import { decideNoteType } from "../sn/entitlement.js";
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
    .describe("Title for the new note; may use placeholders like {{date}}. Defaults to the template's title, rendered."),
  vars: z
    .record(z.string().regex(/^[A-Za-z0-9_-]+$/), z.string().max(10_000))
    .optional()
    .describe('Values for custom placeholders, e.g. {"client": "Acme"} fills {{client}}'),
  tags: z
    .array(uuidSchema)
    .max(20)
    .optional()
    .describe("Extra tag uuids to file the new note under (in addition to the template's own folders)"),
});

const BUILTINS = "{{date}}, {{time}}, {{datetime}}, {{title}}, {{week}}, {{month}}, {{year}}";

export function registerTemplateHandlers(client: SnClient, templatesTag: string) {
  /** Notes under the templates folder (and its subfolders) this client can see. */
  const listTemplates = async (): Promise<NoteSummary[] | null> => {
    try {
      return await client.listNotes({
        tag: templatesTag,
        includeDescendants: true,
        includeTrashed: false,
        limit: 200,
        offset: 0,
      });
    } catch (err) {
      // No such folder, or it's outside this client's scope: no templates.
      if (isToolError(err) && err.reason === "tag_not_found") return null;
      throw err;
    }
  };

  const noTemplatesNotice = `No "${templatesTag}" folder is visible. Create a top-level "${templatesTag}" folder in Standard Notes and put template notes in it (placeholders: ${BUILTINS}, or any {{name}} you pass in vars).`;

  return {
    templates_list: async (raw: unknown) => {
      templatesListInput.parse(raw ?? {});
      const templates = await listTemplates();
      if (templates === null) return { folder: templatesTag, templates: [], notice: noTemplatesNotice };
      return {
        folder: templatesTag,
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
          `No template "${args.template}" in the "${templatesTag}" folder.`,
          "Run templates_list to see the available templates.",
        );
      }
      const template = await client.getNote(summary.uuid);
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

      // Folders: the template's own, minus the templates folder subtree,
      // plus any requested. createNote enforces scope on all of them.
      const templateFolders = new Set(
        (await listTemplateFolderUuids(client, templatesTag)) ?? [],
      );
      const ownTags = (await client.getNoteTagUuids(template.uuid)).filter(
        (t) => !templateFolders.has(t),
      );
      const tags = [...new Set([...ownTags, ...(args.tags ?? [])])];

      // Same plan rules as notes_create: a super template is refused on a
      // free account, other paid editor types become plain text.
      const decision = decideNoteType(template.noteType, client.entitlement());
      const uuid = await client.createNote({
        title: renderedTitle.text,
        text: body.text,
        noteType: template.noteType,
        tags,
      });
      await client.sync();
      const unfilled = [...new Set([...renderedTitle.unfilled, ...body.unfilled])];
      return {
        uuid,
        title: renderedTitle.text,
        template: { uuid: template.uuid, title: template.title },
        // {{date}}/{{time}} were filled in this zone (SN_TIMEZONE, else the computer's).
        timezone: tz,
        ...(unfilled.length > 0 ? { unfilled } : {}),
        ...(decision.notice ? { notices: [decision.notice] } : {}),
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
