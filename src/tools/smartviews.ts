import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import type { NoteSummary } from "../sn/types.js";

export const smartviewsListInput = z.object({});

export const smartviewsNotesInput = z.object({
  view: z
    .string()
    .min(1)
    .max(256)
    .describe("Smart view UUID or title (case-insensitive), e.g. \"Action items\""),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});

// Predicate trees are validated structurally in the client (isPredicateJson);
// zod just guarantees "some JSON object".
export const notesQueryInput = z.object({
  predicate: z
    .record(z.string(), z.unknown())
    .describe(
      'SN predicate JSON. Leaf: {"keypath":"title","operator":"startsWith","value":"Weekly"}. Compound: {"operator":"and","value":[<leaf>, ...]}. Operators: =, !=, <, >, <=, >=, startsWith, includes, matches (regex), in, not, and, or. Keypaths: title, text, trashed, archived, pinned, protected, noteType, tagsCount, created_at_timestamp, updated_at_timestamp.',
    ),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});

function maskProtected<T extends NoteSummary>(n: T): T {
  return n.protected ? { ...n, title: "[Protected]", preview: "" } : n;
}

export function registerSmartViewHandlers(client: SnClient) {
  return {
    smartviews_list: async (raw: unknown) => {
      smartviewsListInput.parse(raw ?? {});
      return client.listSmartViews();
    },
    smartviews_notes: async (raw: unknown) => {
      const { view, limit, offset } = smartviewsNotesInput.parse(raw);
      const result = await client.runSmartView(view, { limit, offset });
      return { ...result, notes: result.notes.map(maskProtected) };
    },
    notes_query: async (raw: unknown) => {
      const { predicate, limit, offset } = notesQueryInput.parse(raw);
      const result = await client.runPredicateQuery(predicate, {
        limit,
        offset,
      });
      return { ...result, notes: result.notes.map(maskProtected) };
    },
  };
}

export type SmartViewHandlers = ReturnType<typeof registerSmartViewHandlers>;
