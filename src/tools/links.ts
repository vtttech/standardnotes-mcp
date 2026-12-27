import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import type { LinkedNote } from "../sn/types.js";
import { ToolError } from "../security/errors.js";
import { refuseWrite, uuidSchema } from "./notes.js";

/**
 * Links in one tool: list a note's links and backlinks, or add a link to
 * another note. Two tools shared the same subject and the same first
 * argument, so the AI had to choose between them for what is one concept.
 */
export const linksInput = z
  .object({
    operation: z
      .enum(["list", "add"])
      .default("list")
      .describe("list = show a note's links and backlinks, add = link it to another note"),
    uuid: uuidSchema.describe(
      "The note whose links to list, or the note the link is added to (the source)",
    ),
    target: uuidSchema
      .optional()
      .describe("operation=add: the note being linked to"),
    section: z
      .string()
      .max(500)
      .optional()
      .describe('operation=add: heading for the link, e.g. "Related"'),
  })
  .refine((v) => v.operation !== "add" || v.target !== undefined, {
    message: "operation add needs `target` (the note to link to)",
    path: ["target"],
  });

export interface LinkHandlerOptions {
  /** Read-only mode: list works; add is refused. */
  readOnly?: boolean;
}

// Second line of defence: the client never returns protected notes.
const visible = (n: LinkedNote): boolean => !n.protected;

export function registerLinkHandlers(
  client: SnClient,
  opts: LinkHandlerOptions = {},
) {
  return {
    notes_links: async (raw: unknown) => {
      const { operation, uuid, target, section } = linksInput.parse(raw ?? {});
      if (operation === "list") {
        const links = await client.getLinks(uuid);
        return {
          operation,
          ...links,
          outgoing: links.outgoing.filter(visible),
          backlinks: links.backlinks.filter(visible),
          ambiguous: links.ambiguous.map((a) => ({
            ...a,
            candidates: a.candidates.filter(visible),
          })),
        };
      }
      if (opts.readOnly === true) {
        throw new ToolError(
          "read_only",
          "This server is in read-only mode, so no link can be added.",
          "Use operation=list to read links; adding one needs writes enabled by the user.",
        );
      }
      const existing = await client.getNote(uuid);
      if (existing && (existing.protected || existing.locked)) {
        refuseWrite(existing, "link from");
      }
      const result = await client.linkNotes({
        uuid,
        target: target!,
        ...(section !== undefined ? { section } : {}),
      });
      await client.sync();
      // changed=false: the link was already there and nothing was written
      // (issue #40: a bare ok looked the same as a link being added).
      return { operation, ok: true, ...result };
    },
  };
}

export type LinkHandlers = ReturnType<typeof registerLinkHandlers>;
