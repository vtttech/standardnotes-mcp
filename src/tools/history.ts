import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import { uuidSchema } from "./notes.js";
import { isPaid } from "../sn/entitlement.js";

export const historyInput = z.object({
  uuid: uuidSchema.describe("The note whose revision history to list"),
});

export const revisionGetInput = z.object({
  uuid: uuidSchema,
  revisionUuid: uuidSchema.describe("From notes_history"),
});

export const revisionRestoreInput = z.object({
  uuid: uuidSchema,
  revisionUuid: uuidSchema.describe("From notes_history"),
});

export function registerHistoryHandlers(client: SnClient) {
  return {
    notes_history: async (raw: unknown) => {
      const { uuid } = historyInput.parse(raw);
      const revisions = await client.listNoteRevisions(uuid);
      return isPaid(client.entitlement())
        ? { uuid, count: revisions.length, revisions }
        : {
            uuid,
            count: revisions.length,
            revisions,
            notice:
              "Free Standard Notes plans show recent revisions only; longer note history is a paid Standard Notes feature.",
          };
    },
    notes_revision_get: async (raw: unknown) => {
      const { uuid, revisionUuid } = revisionGetInput.parse(raw);
      return client.getNoteRevision(uuid, revisionUuid);
    },
    notes_revision_restore: async (raw: unknown) => {
      const { uuid, revisionUuid } = revisionRestoreInput.parse(raw);
      const delta = await client.restoreNoteRevision(uuid, revisionUuid);
      await client.sync();
      return { ok: true, uuid, revisionUuid, ...delta };
    },
  };
}

export type HistoryHandlers = ReturnType<typeof registerHistoryHandlers>;
