import { ToolError } from "../security/errors.js";

/**
 * Regex safety guard for user-supplied patterns in notes_replace_in.
 * Two failure modes are rejected before the pattern ever runs:
 *   - oversized patterns (cap 1024 chars, same as the Obsidian MCP)
 *   - nested quantifiers like (a+)+ or (x*)* — catastrophic backtracking
 *     that can pin the event loop for minutes on a long note
 * The nested-quantifier check is a heuristic (group containing a quantifier,
 * itself quantified), not a full ReDoS analysis — conservative by design.
 */
const MAX_REGEX_LENGTH = 1024;
const NESTED_QUANTIFIER =
  /\((?:[^()\\]|\\.)*[*+](?:[^()\\]|\\.)*\)\s*[*+{]|\)[*+]\s*[*+]|(?:^|[^\\])[*+]\s*[*+{]/;

export function assertSafeRegex(pattern: string): void {
  if (pattern.length > MAX_REGEX_LENGTH) {
    throw new ToolError(
      "regex_too_long",
      `Regex is ${pattern.length} chars; the limit is ${MAX_REGEX_LENGTH}.`,
      "Shorten the pattern or split the replacement into several simpler ones.",
    );
  }
  if (NESTED_QUANTIFIER.test(pattern)) {
    throw new ToolError(
      "regex_unsafe",
      `Regex "${pattern}" contains nested quantifiers, which can hang the server (catastrophic backtracking).`,
      "Rewrite the pattern without a quantified group that itself contains + or *.",
    );
  }
  try {
    new RegExp(pattern);
  } catch (err) {
    throw new ToolError(
      "regex_invalid",
      `Invalid regex: ${err instanceof Error ? err.message : String(err)}`,
      "Fix the pattern syntax and retry.",
    );
  }
}
