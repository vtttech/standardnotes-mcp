import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import type { NoteSummary } from "../sn/types.js";

/**
 * Ad-hoc structured note queries. Standard Notes' saved searches (Smart
 * Views) are not exposed: this server only runs a predicate the AI builds
 * for the question at hand, evaluated locally against the notes the client
 * may see.
 */

// Predicate trees are validated structurally in the client (isPredicateJson);
// zod just guarantees "some JSON object".
export const notesQueryInput = z.object({
  predicate: z
    .record(z.string(), z.unknown())
    .describe(
      'Leaf {"keypath","operator","value"} or {"operator":"and"|"or","value":[...]}. Operators: = != < > <= >= startsWith includes matches(regex) in not. Keypaths: title, text, trashed, archived, pinned, noteType, tagsCount, created_at_timestamp, updated_at_timestamp, frontmatter.<key> (includes for list values). E.g. {"keypath":"frontmatter.status","operator":"=","value":"active"}',
    ),
  limit: z.number().int().min(1).max(200).default(25),
  offset: z.number().int().min(0).default(0),
  preview: z
    .boolean()
    .default(true)
    .describe(
      "false = leave out each note's body preview (smaller result when scanning many notes)",
    ),
});

// Second line of defence: the client never returns protected notes.
const notProtected = (n: NoteSummary): boolean => !n.protected;

export function registerQueryHandlers(client: SnClient) {
  return {
    notes_query: async (raw: unknown) => {
      const { predicate, limit, offset, preview } = notesQueryInput.parse(raw);
      const result = await client.runPredicateQuery(predicate, {
        limit,
        offset,
        preview,
      });
      return { ...result, notes: result.notes.filter(notProtected) };
    },
  };
}

export type QueryHandlers = ReturnType<typeof registerQueryHandlers>;
