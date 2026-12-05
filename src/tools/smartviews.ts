import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import type { NoteSummary } from "../sn/types.js";
import { isPaid } from "../sn/entitlement.js";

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
      'SN predicate JSON. Leaf: {"keypath":"title","operator":"startsWith","value":"Weekly"}. Compound: {"operator":"and","value":[<leaf>, ...]}. Operators: =, !=, <, >, <=, >=, startsWith, includes, matches (regex), in, not, and, or. Keypaths: title, text, trashed, archived, pinned, noteType, tagsCount, created_at_timestamp, updated_at_timestamp, and frontmatter.<key> for YAML frontmatter fields (e.g. {"keypath":"frontmatter.status","operator":"=","value":"active"}; use includes for list fields like frontmatter.tags).',
    ),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});

// Second line of defence: the client never returns protected notes.
const notProtected = (n: NoteSummary): boolean => !n.protected;

export function registerSmartViewHandlers(client: SnClient) {
  return {
    smartviews_list: async (raw: unknown) => {
      smartviewsListInput.parse(raw ?? {});
      const smartViews = await client.listSmartViews();
      if (smartViews.length === 0 && !isPaid(client.entitlement())) {
        return {
          smartViews,
          notice:
            "Smart Views are a paid Standard Notes feature, so this account has none. notes_query can run the same kind of filter on demand.",
        };
      }
      return { smartViews };
    },
    smartviews_notes: async (raw: unknown) => {
      const { view, limit, offset } = smartviewsNotesInput.parse(raw);
      const result = await client.runSmartView(view, { limit, offset });
      return { ...result, notes: result.notes.filter(notProtected) };
    },
    notes_query: async (raw: unknown) => {
      const { predicate, limit, offset } = notesQueryInput.parse(raw);
      const result = await client.runPredicateQuery(predicate, {
        limit,
        offset,
      });
      return { ...result, notes: result.notes.filter(notProtected) };
    },
  };
}

export type SmartViewHandlers = ReturnType<typeof registerSmartViewHandlers>;
