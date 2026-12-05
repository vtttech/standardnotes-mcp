import { ToolError } from "../security/errors.js";
import type { NoteType } from "./types.js";

/**
 * Standard Notes plan awareness.
 *
 * Several SN paid features (Super notes, the non-plain editors, nested
 * folders, Smart Views, note linking, Daily Notebook) are gated only inside
 * the official apps — the sync server will store whatever a client sends.
 * This server deliberately does NOT use that gap: on a free account it
 * never writes a structure that only paid clients may create. Reading
 * anything the account already holds is always allowed.
 *
 * The plan comes from the account roles SN attaches to every authenticated
 * response (meta.auth.roles). There is intentionally no override.
 */

export type Plan = "free" | "paid" | "unknown";

export interface Entitlement {
  plan: Plan;
  roles: string[];
}

const PAID_ROLES = new Set(["PLUS_USER", "PRO_USER", "INTERNAL_TEAM_USER"]);

export function entitlementFromRoles(roles: string[] | null): Entitlement {
  if (roles === null) return { plan: "unknown", roles: [] };
  return {
    plan: roles.some((r) => PAID_ROLES.has(r)) ? "paid" : "free",
    roles,
  };
}

export function isPaid(e: Entitlement): boolean {
  return e.plan === "paid";
}

const ROLE_RANK: Record<string, number> = {
  CORE_USER: 0,
  PLUS_USER: 1,
  PRO_USER: 2,
  INTERNAL_TEAM_USER: 3,
};

/**
 * Whether the account may view a revision whose metadata says
 * `required_role` (SN labels revisions CORE ≤30 days, PLUS ≤365, PRO
 * beyond). The official app hides revisions above the user's role even
 * though the server may serve them; we follow the app, not the gap.
 * Unknown required roles are treated as not viewable.
 */
export function canViewRevision(requiredRole: string, e: Entitlement): boolean {
  const need = ROLE_RANK[requiredRole];
  if (need === undefined) return false;
  const have = Math.max(0, ...e.roles.map((r) => ROLE_RANK[r] ?? 0));
  return need <= have;
}

/** Note types a free account can create (SN's free editor is plain text). */
const FREE_NOTE_TYPES = new Set<NoteType>(["plain-text"]);

export const PAID_FEATURE_REASON = "paid_feature";

export function paidFeatureError(
  feature: string,
  e: Entitlement,
  alternative?: string,
): ToolError {
  const why =
    e.plan === "unknown"
      ? "this server could not confirm the account's Standard Notes plan"
      : "this account is on the free plan";
  return new ToolError(
    PAID_FEATURE_REASON,
    `${feature} is a paid Standard Notes feature (Productivity or Professional plan), and ${why}.`,
    alternative,
  );
}

export interface NoteTypeDecision {
  /** The type to actually write. */
  noteType: NoteType;
  /** Set when the requested type was changed; explain it to the user. */
  notice?: string;
}

/**
 * Decide the note type for a write that explicitly requests `requested`.
 * - Paid accounts: unchanged.
 * - Free accounts: `super` is refused (its content is an editor document,
 *   not text, so silently converting would corrupt it); every other paid
 *   editor type is saved as plain-text — the text itself (markdown syntax,
 *   code, checklists) is kept as written.
 */
export function decideNoteType(
  requested: NoteType,
  e: Entitlement,
): NoteTypeDecision {
  if (isPaid(e) || FREE_NOTE_TYPES.has(requested)) {
    return { noteType: requested };
  }
  if (requested === "super") {
    throw paidFeatureError(
      "Super notes",
      e,
      "Create a plain-text note instead; markdown syntax works in plain-text notes.",
    );
  }
  return {
    noteType: "plain-text",
    notice: `Saved as a plain-text note: the ${requested} editor is a paid Standard Notes feature. The text is unchanged, so markdown syntax still reads fine.`,
  };
}

/** Human-readable list of what is degraded for this account. */
export function degradedFeatures(e: Entitlement): string[] {
  if (isPaid(e)) return [];
  return [
    "Super and other non-plain editors: new notes are saved as plain text",
    "Nested folders: folders can only be created at the top level",
    "Smart Views: existing views can be read; use notes_query for new filters",
    "Native note links: [[wikilinks]] in note text are used instead",
    "Note history: only recent revisions are available",
  ];
}
