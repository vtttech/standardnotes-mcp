import { parseFrontmatter } from "./frontmatter.js";

/**
 * Frontmatter-based AI governance, with optional per-client rules. A note
 * declares how the AI may treat it via frontmatter keys:
 *
 *   ai: ok | read-only | no-access          — applies to every AI client
 *   ai-claude: no-access                    — applies only to a client whose
 *   ai-kimi: read-only                        identity matches "claude"/"kimi"
 *
 * The caller's identity comes from SN_CLIENT_NAME (set by the operator in
 * each MCP client's config — the trust anchor) or, failing that, the name
 * the client reports in the MCP initialize handshake. Matching is
 * case-insensitive substring: identity "claude-desktop" matches `ai-claude`.
 * A matching per-client key overrides the global `ai` key.
 *
 * Enforcement lives in the client (not just tool descriptions), so it
 * holds no matter what the agent is instructed to do — the refused content
 * never enters the model's context. Disable with SN_GOVERNANCE=off.
 */
export type AiPolicy = "ok" | "read-only" | "no-access";

function toPolicy(raw: unknown): AiPolicy | null {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (v === "") return null;
  if (v === "no-access" || v === "none" || v === "private" || v === "deny") {
    return "no-access";
  }
  if (v === "read-only" || v === "readonly" || v === "ro" || v === "locked") {
    return "read-only";
  }
  if (v === "ok" || v === "allowed" || v === "allow" || v === "yes") {
    return "ok";
  }
  return null;
}

function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

export function aiPolicyOf(
  text: string,
  clientName?: string | null,
): AiPolicy {
  const { data } = parseFrontmatter(text);
  // Per-client key wins when the caller's identity matches its suffix.
  if (clientName !== undefined && clientName !== null && clientName !== "") {
    const identity = normalize(clientName);
    for (const [key, value] of Object.entries(data)) {
      if (!key.toLowerCase().startsWith("ai-")) continue;
      const suffix = normalize(key.slice(3));
      if (suffix.length < 2) continue;
      if (identity === suffix || identity.includes(suffix)) {
        const p = toPolicy(value);
        if (p !== null) return p;
      }
    }
  }
  return toPolicy(data.ai) ?? "ok";
}
