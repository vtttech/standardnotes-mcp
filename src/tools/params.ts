import type { z } from "zod";
import { ToolError } from "../security/errors.js";

/**
 * Unknown-parameter detection (issue #40).
 *
 * Tool arguments are validated with zod, and a zod object silently drops the
 * keys it doesn't declare. A misspelled parameter was therefore treated as an
 * omitted one: `notes_create({ content: "..." })` - the field is `text`, and
 * `content` is notes_append's - created an EMPTY note and answered ok, because
 * `text` defaults to "". Every tool now checks its arguments against its own
 * shape first and refuses the keys it doesn't take, naming the ones it does.
 */

/** Longest parameter list spelled out in a message; the rest are counted. */
const MAX_LISTED_PARAMS = 14;

/** Keys in `args` that `shape` doesn't declare, in the order they were given. */
export function unknownParamNames(shape: z.ZodRawShape, args: unknown): string[] {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return [];
  const known = new Set(Object.keys(shape));
  return Object.keys(args as Record<string, unknown>).filter((key) => !known.has(key));
}

/** Levenshtein distance, for suggesting the parameter a typo was aiming at. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current.push(
        Math.min(
          (previous[j] ?? 0) + 1,
          (current[j - 1] ?? 0) + 1,
          (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
        ),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/**
 * The declared parameter `name` most likely meant (a typo), or null when
 * nothing is close. Short names allow one edit (`tile` -> `title`); longer
 * names a third of their length (`replacments` -> `replacements`).
 */
export function closestParam(name: string, declared: readonly string[]): string | null {
  const lower = name.toLowerCase();
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const candidate of declared) {
    const distance = editDistance(lower, candidate.toLowerCase());
    const limit = candidate.length <= 4 ? 1 : Math.floor(candidate.length / 3);
    if (distance <= limit && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * A ToolError for the unknown keys in a call, or null when every key is one
 * the tool declares. `path` names a nested object (`notes[0]`) so a bad field
 * inside a batch entry is reported like one at the top level.
 */
export function unknownParamsError(
  tool: string,
  shape: z.ZodRawShape,
  args: unknown,
  path = "",
): ToolError | null {
  const unknown = unknownParamNames(shape, args);
  if (unknown.length === 0) return null;
  const declared = Object.keys(shape);
  const where = path === "" ? tool : `${tool} (${path})`;
  const suggestion = closestParam(unknown[0] ?? "", declared);
  const listed = declared.slice(0, MAX_LISTED_PARAMS).map((key) => `\`${key}\``);
  const rest = declared.length - listed.length;
  const takes = listed.join(", ") + (rest > 0 ? `, and ${rest} more` : "");
  return new ToolError(
    "invalid_input",
    `${where} does not take ${unknown.map((key) => `\`${key}\``).join(", ")}.${
      suggestion !== null ? ` Did you mean \`${suggestion}\`?` : ""
    }`,
    `${where} takes: ${takes}. A parameter that is not in that list is refused, never ignored.`,
  );
}
