import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import { uuidSchema } from "./notes.js";
import { isPaid } from "../sn/entitlement.js";
import { ToolError } from "../security/errors.js";

/**
 * Note history in one tool: list a note's past versions, read one, restore
 * one. Three tools with three near-identical shapes became one because the
 * caller always walks them in that order, and the AI had to pick between
 * them on every step.
 */
export const revisionsInput = z
  .object({
    operation: z
      .enum(["list", "get", "restore"])
      .default("list")
      .describe(
        "list = the note's past versions (newest first), get = read one, restore = bring one back",
      ),
    uuid: uuidSchema.describe("The note whose history to look at"),
    revisionUuid: uuidSchema
      .optional()
      .describe("From operation=list; needed for get and restore"),
  })
  .refine((v) => v.operation === "list" || v.revisionUuid !== undefined, {
    message: "operation get and restore need `revisionUuid` (from operation=list)",
    path: ["revisionUuid"],
  });

export interface HistoryHandlerOptions {
  /** Read-only mode: list and get work; restore is refused. */
  readOnly?: boolean;
}

export function registerHistoryHandlers(
  client: SnClient,
  opts: HistoryHandlerOptions = {},
) {
  return {
    notes_revisions: async (raw: unknown) => {
      const { operation, uuid, revisionUuid } = revisionsInput.parse(raw ?? {});
      if (operation === "list") {
        const revisions = await client.listNoteRevisions(uuid);
        return isPaid(client.entitlement())
          ? { operation, uuid, count: revisions.length, revisions }
          : {
              operation,
              uuid,
              count: revisions.length,
              revisions,
              notice: "Only recent revisions are available on this account.",
            };
      }
      if (operation === "get") {
        return {
          operation,
          ...(await client.getNoteRevision(uuid, revisionUuid!)),
        };
      }
      if (opts.readOnly === true) {
        throw new ToolError(
          "read_only",
          "This server is in read-only mode, so a past version can't be restored.",
          "Use operation=get to read the version; restoring needs writes enabled by the user.",
        );
      }
      const delta = await client.restoreNoteRevision(uuid, revisionUuid!);
      await client.sync();
      return { operation, ok: true, uuid, revisionUuid, ...delta };
    },
  };
}

export type HistoryHandlers = ReturnType<typeof registerHistoryHandlers>;
