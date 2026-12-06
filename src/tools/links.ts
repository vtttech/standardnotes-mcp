import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import type { LinkedNote } from "../sn/types.js";
import { refuseWrite, uuidSchema } from "./notes.js";

export const linksInput = z.object({
  uuid: uuidSchema.describe("The note whose links and backlinks to list"),
});

export const linkInput = z.object({
  uuid: uuidSchema.describe("The note to add the link to (the source)"),
  target: uuidSchema.describe("The note being linked to"),
  section: z
    .string()
    .max(500)
    .optional()
    .describe('Heading for the link, e.g. "Related"'),
});

// Second line of defence: the client never returns protected notes.
const visible = (n: LinkedNote): boolean => !n.protected;

export function registerLinkHandlers(client: SnClient) {
  return {
    notes_links: async (raw: unknown) => {
      const { uuid } = linksInput.parse(raw);
      const links = await client.getLinks(uuid);
      return {
        ...links,
        outgoing: links.outgoing.filter(visible),
        backlinks: links.backlinks.filter(visible),
        ambiguous: links.ambiguous.map((a) => ({
          ...a,
          candidates: a.candidates.filter(visible),
        })),
      };
    },
    notes_link: async (raw: unknown) => {
      const args = linkInput.parse(raw);
      const existing = await client.getNote(args.uuid);
      if (existing && (existing.protected || existing.locked)) {
        refuseWrite(existing, "link from");
      }
      const result = await client.linkNotes(args);
      await client.sync();
      return { ok: true, ...result };
    },
  };
}

export type LinkHandlers = ReturnType<typeof registerLinkHandlers>;
