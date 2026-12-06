import { logger } from "./security/logger.js";
import type { TagScopeConfig } from "./sn/scope.js";

/**
 * Startup configuration from environment variables. Everything here is an
 * opt-in safety rail — with no env vars set, behavior matches previous
 * releases exactly.
 *
 *   SN_READ_ONLY=true        write tools are not registered at all
 *   SN_READ_TAGS=a,b         only notes under these tags (and their subtree)
 *                            are readable; comma-separated titles or uuids
 *   SN_DENY_TAGS=secret      notes under these tags (and their subtree) are
 *                            withheld from reads; deny wins over read
 *   SN_DELETE_ELICITATION=true  notes_delete asks the user to confirm first
 *                            (needs a client with elicitation support; without
 *                            it, deletes are refused)
 *   SN_TEMPLATES_TAG=Templates  folder holding template notes (default "Templates")
 *   SN_SHARED_TEMPLATES=true  this client may use every template in that
 *                            folder, even outside SN_READ_TAGS: read-only,
 *                            through the template tools only
 *   SN_PERIODIC_TAG=Journal  optional folder new daily/weekly/monthly notes are filed under
 */
export interface ServerConfig {
  readOnly: boolean;
  scope: TagScopeConfig;
  deleteElicitation: boolean;
  /** Frontmatter `ai:` governance enforcement. Default true; SN_GOVERNANCE=off disables. */
  governance: boolean;
  /**
   * vault_export writes DECRYPTED notes to disk — off unless SN_ALLOW_EXPORT
   * is set. SN_EXPORT_DIR optionally confines exports to one directory tree.
   */
  allowExport: boolean;
  exportDir: string | null;
  /**
   * Explicit AI client identity for per-client governance keys (ai-<name>).
   * Set per-client in each MCP config; when unset, the client-reported
   * handshake name is used instead.
   */
  clientName: string | null;
  /** Folder (tag title or uuid) whose notes are templates. */
  templatesTag: string;
  /**
   * SN_SHARED_TEMPLATES: templates in templatesTag are usable even when they
   * sit outside SN_READ_TAGS. They stay reachable only through templates_list
   * and notes_create_from_template, are never writable, and denied folders
   * and `ai: no-access` still hide them. Off by default.
   */
  sharedTemplates: boolean;
  /** Optional folder new periodic (daily/weekly/monthly) notes are filed under. */
  periodicTag: string | null;
}

function trimmedOrNull(raw: string | undefined): string | null {
  return raw !== undefined && raw.trim() !== "" ? raw.trim() : null;
}

function parseBool(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const v = raw.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
}

function parseTagList(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === "") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const readTags = parseTagList(env.SN_READ_TAGS);
  const denyTags = parseTagList(env.SN_DENY_TAGS);
  const govRaw = (env.SN_GOVERNANCE ?? "").trim().toLowerCase();
  const config: ServerConfig = {
    readOnly: parseBool(env.SN_READ_ONLY),
    scope: {
      readTags: readTags.length > 0 ? readTags : null,
      denyTags,
    },
    deleteElicitation: parseBool(env.SN_DELETE_ELICITATION),
    governance: !(govRaw === "off" || govRaw === "false" || govRaw === "0"),
    allowExport: parseBool(env.SN_ALLOW_EXPORT),
    exportDir:
      env.SN_EXPORT_DIR !== undefined && env.SN_EXPORT_DIR.trim() !== ""
        ? env.SN_EXPORT_DIR.trim()
        : null,
    clientName:
      env.SN_CLIENT_NAME !== undefined && env.SN_CLIENT_NAME.trim() !== ""
        ? env.SN_CLIENT_NAME.trim()
        : null,
    templatesTag: trimmedOrNull(env.SN_TEMPLATES_TAG) ?? "Templates",
    sharedTemplates: parseBool(env.SN_SHARED_TEMPLATES),
    periodicTag: trimmedOrNull(env.SN_PERIODIC_TAG),
  };
  const scoped = config.scope.readTags !== null || config.scope.denyTags.length > 0;
  logger.info("Server policy", {
    readOnly: config.readOnly,
    tagScope: scoped
      ? {
          readTags: config.scope.readTags,
          denyTags: config.scope.denyTags,
        }
      : "none",
    deleteElicitation: config.deleteElicitation,
    governance: config.governance,
    allowExport: config.allowExport,
    exportDir: config.exportDir,
    clientName: config.clientName,
    templatesTag: config.templatesTag,
    sharedTemplates: config.sharedTemplates,
    periodicTag: config.periodicTag,
  });
  return config;
}
