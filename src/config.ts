import { logger } from "./security/logger.js";
import type { TagScopeConfig } from "./sn/scope.js";
import type { DeleteConfirmMode } from "./confirmDelete.js";
import { PERIODIC_TITLE_PLACEHOLDERS, unknownTitlePlaceholders } from "./sn/dates.js";
import { selectTools, type ToolSelection } from "./toolSets.js";

/**
 * Startup configuration from environment variables.
 *
 *   SN_READ_ONLY=true        write tools are not registered at all
 *   SN_READ_TAGS=a,b         only notes under these tags (and their subtree)
 *                            are readable; comma-separated titles or uuids
 *   SN_DENY_TAGS=secret      notes under these tags (and their subtree) are
 *                            withheld from reads; deny wins over read
 *   SN_DELETE_CONFIRM=auto   deletes (and trashing) need the user's OK: the
 *                            app's prompt when it has one, otherwise the AI
 *                            asks in chat (default). prompt: app prompt only,
 *                            refuse without one. off: no confirmation.
 *                            SN_DELETE_ELICITATION=true (older name) = prompt.
 *   SN_TEMPLATES_TAG=Templates  tag holding template notes (default "Templates")
 *   SN_SHARED_TEMPLATES=true  this client may use every template with that
 *                            tag, even outside SN_READ_TAGS: read-only,
 *                            through the template tools only
 *   SN_PERIODIC_TAG=Journal  optional tag new daily/weekly/monthly notes get
 *   SN_PERIODIC_TITLE="Today - {weekdayShort} {monthShort} {day}"  title
 *                            format for the daily journal note, if the vault
 *                            doesn't use "Journal YYYY-MM-DD"
 *   SN_NEW_NOTE_EDITOR=frontmatter-md-editor  editor new notes open
 *                            in when no type is asked for (paid plans)
 *   SN_TOOLS=history,periodic  tool groups (or single tools) added to the
 *                            core set; all = every tool. See toolSets.ts
 */
export interface ServerConfig {
  readOnly: boolean;
  scope: TagScopeConfig;
  /** How deletes are confirmed; see DeleteConfirmMode. */
  deleteConfirm: DeleteConfirmMode;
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
  /** Tag (title or uuid) whose notes are templates. */
  templatesTag: string;
  /**
   * SN_SHARED_TEMPLATES: templates in templatesTag are usable even when they
   * sit outside SN_READ_TAGS. They stay reachable only through templates_list
   * and notes_create_from_template, are never writable, and denied tags
   * and `ai: no-access` still hide them. Off by default.
   */
  sharedTemplates: boolean;
  /** Optional tag new periodic (daily/weekly/monthly) notes get. */
  periodicTag: string | null;
  /**
   * SN_PERIODIC_TITLE: title template for the daily journal note, e.g.
   * "Today - {weekdayShort} {monthShort} {day}". null keeps the built-in
   * "Journal {label}". Placeholders: see PERIODIC_TITLE_PLACEHOLDERS.
   */
  periodicTitle: string | null;
  /** SN_NEW_NOTE_EDITOR: editor identifier for new notes, or null for the type's default. */
  newNoteEditor: string | null;
  /** SN_TOOLS: which tools are registered. */
  tools: ToolSelection;
}

function trimmedOrNull(raw: string | undefined): string | null {
  return raw !== undefined && raw.trim() !== "" ? raw.trim() : null;
}

function parseBool(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const v = raw.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
}

function parseDeleteConfirm(env: NodeJS.ProcessEnv): DeleteConfirmMode {
  const raw = (env.SN_DELETE_CONFIRM ?? "").trim().toLowerCase();
  if (["off", "false", "0", "no", "none"].includes(raw)) return "off";
  if (raw === "prompt") return "prompt";
  if (raw === "" && parseBool(env.SN_DELETE_ELICITATION)) return "prompt";
  if (raw !== "" && raw !== "auto" && !["on", "true", "1", "yes"].includes(raw)) {
    logger.warn(`SN_DELETE_CONFIRM "${raw}" not recognised; using auto (auto, prompt or off)`);
  }
  return "auto";
}

/** An editor identifier like frontmatter-md-editor or com.example.editor; anything else is ignored with a warning. */
function parseEditorId(raw: string | undefined): string | null {
  const v = trimmedOrNull(raw);
  if (v === null) return null;
  if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*$/.test(v)) {
    logger.warn(`SN_NEW_NOTE_EDITOR "${v}" is not an editor identifier (letters, digits, dashes and dots, like frontmatter-md-editor); ignored`);
    return null;
  }
  return v;
}

function parseTagList(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === "") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** A title template using only known placeholders; a typo is reported and ignored. */
function parsePeriodicTitle(raw: string | undefined): string | null {
  const v = trimmedOrNull(raw);
  if (v === null) return null;
  const unknown = unknownTitlePlaceholders(v);
  if (unknown.length > 0) {
    logger.warn(
      `SN_PERIODIC_TITLE has unknown placeholder(s) ${unknown.map((p) => `{${p}}`).join(", ")}; ` +
        `available: ${PERIODIC_TITLE_PLACEHOLDERS.map((p) => `{${p}}`).join(", ")}. ` +
        "Keeping the default daily title (Journal {label})",
    );
    return null;
  }
  return v;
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
    deleteConfirm: parseDeleteConfirm(env),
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
    periodicTitle: parsePeriodicTitle(env.SN_PERIODIC_TITLE),
    newNoteEditor: parseEditorId(env.SN_NEW_NOTE_EDITOR),
    tools: selectTools(env.SN_TOOLS),
  };
  if (config.tools.unknown.length > 0) {
    logger.warn(`SN_TOOLS: no tool group or tool named ${config.tools.unknown.join(", ")}; ignored`);
  }
  const scoped = config.scope.readTags !== null || config.scope.denyTags.length > 0;
  logger.info("Server policy", {
    readOnly: config.readOnly,
    tagScope: scoped
      ? {
          readTags: config.scope.readTags,
          denyTags: config.scope.denyTags,
        }
      : "none",
    deleteConfirm: config.deleteConfirm,
    governance: config.governance,
    allowExport: config.allowExport,
    exportDir: config.exportDir,
    clientName: config.clientName,
    templatesTag: config.templatesTag,
    sharedTemplates: config.sharedTemplates,
    periodicTag: config.periodicTag,
    periodicTitle: config.periodicTitle,
    newNoteEditor: config.newNoteEditor,
    tools: config.tools.enabled === null ? "all" : [...config.tools.enabled],
  });
  return config;
}
