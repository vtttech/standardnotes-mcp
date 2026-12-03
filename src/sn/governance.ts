import { parseFrontmatter } from "./frontmatter.js";

/**
 * Frontmatter-based AI governance. A note can declare how the AI may treat
 * it via a top-level `ai` frontmatter key:
 *
 *   ai: ok          (or absent)  — full read/write access
 *   ai: read-only   — readable, but no MCP tool may modify it
 *   ai: no-access   — hidden entirely: filtered from list/search/query
 *                     results and reads/writes fail as "not found"
 *
 * Enforcement lives in the client (not just tool descriptions), so it
 * holds no matter what the agent is instructed to do. Disable with
 * SN_GOVERNANCE=off.
 */
export type AiPolicy = "ok" | "read-only" | "no-access";

export function aiPolicyOf(text: string): AiPolicy {
  const raw = parseFrontmatter(text).data.ai;
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (v === "no-access" || v === "none" || v === "private" || v === "deny") {
    return "no-access";
  }
  if (v === "read-only" || v === "readonly" || v === "ro" || v === "locked") {
    return "read-only";
  }
  return "ok";
}
