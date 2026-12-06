import { randomBytes } from "node:crypto";
import { ToolError } from "./security/errors.js";

/** The slice of the MCP SDK's low-level Server that confirmation needs. */
export interface ElicitingServer {
  getClientCapabilities(): { elicitation?: unknown } | undefined;
  elicitInput(params: {
    message: string;
    requestedSchema: { type: "object"; properties: Record<string, never> };
  }): Promise<{ action: string }>;
}

/**
 * How deletes are confirmed (SN_DELETE_CONFIRM):
 * - auto (default): the AI app's confirmation prompt when it has one;
 *   otherwise the AI must ask the user in chat (see below).
 * - prompt: only the app's prompt; apps without one can't delete
 *   (SN_DELETE_CONFIRM=prompt, or the older SN_DELETE_ELICITATION=true).
 * - off: no confirmation.
 */
export type DeleteConfirmMode = "auto" | "prompt" | "off";

/** One delete about to happen. Trashing counts (it removes the note from view). */
export interface DeleteRequest {
  /** The tool the AI called, named in the chat instructions. */
  tool: string;
  notes: Array<{ uuid: string; title: string }>;
  permanent: boolean;
}

export type DeleteDecision =
  | { proceed: true }
  | { proceed: false; result: Record<string, unknown> };

export type DeleteGuard = (req: DeleteRequest, confirmToken?: string) => Promise<DeleteDecision>;

const TOKEN_TTL_MS = 10 * 60 * 1000;

function describe(req: DeleteRequest): string {
  const where = req.permanent ? "PERMANENTLY (cannot be undone)" : "to the trash";
  if (req.notes.length === 1) {
    const n = req.notes[0]!;
    return `Delete note "${n.title}" ${where}?`;
  }
  const titles = req.notes.slice(0, 10).map((n) => `"${n.title}"`).join(", ");
  const more = req.notes.length > 10 ? ` and ${req.notes.length - 10} more` : "";
  return `Delete ${req.notes.length} notes ${where}: ${titles}${more}?`;
}

function keyOf(req: DeleteRequest): string {
  return `${req.permanent ? "P" : "T"}:${req.notes.map((n) => n.uuid).sort().join(",")}`;
}

/**
 * Builds the delete guard. A delete goes ahead only after the user agrees:
 *
 * - App prompt (MCP elicitation): shown when the app supports it. Accept
 *   deletes; decline or dismiss cancels.
 * - Chat confirmation (auto mode, apps without a prompt such as Lumo): the
 *   first call deletes nothing and returns a one-time `confirmToken` with the
 *   question to ask. The AI must ask the user, and only on a clear yes call
 *   again with the same arguments plus the token. A token is bound to exactly
 *   those notes and that trash/permanent choice, works once, and expires
 *   after 10 minutes.
 * - prompt mode refuses (confirmation_unavailable) when the app can't show a
 *   prompt, rather than deleting unasked.
 */
export function makeDeleteGuard(
  server: ElicitingServer,
  mode: DeleteConfirmMode,
  now: () => number = Date.now,
): DeleteGuard {
  const pending = new Map<string, { key: string; expires: number }>();

  const cannotConfirm = (): ToolError =>
    new ToolError(
      "confirmation_unavailable",
      "Deletes need the user's confirmation in the app's prompt (SN_DELETE_CONFIRM=prompt), but this AI app can't show one, so nothing was deleted.",
      "Tell the user to delete the note in Standard Notes, or to remove SN_DELETE_CONFIRM=prompt (or SN_DELETE_ELICITATION) for this app so the AI can ask in chat instead.",
    );

  const askInChat = (req: DeleteRequest, token: string | undefined): DeleteDecision => {
    const t = now();
    for (const [k, v] of pending) if (v.expires <= t) pending.delete(k);
    const key = keyOf(req);
    if (token !== undefined) {
      const entry = pending.get(token);
      if (entry && entry.key === key) {
        pending.delete(token);
        return { proceed: true };
      }
    }
    const fresh = randomBytes(9).toString("hex");
    pending.set(fresh, { key, expires: t + TOKEN_TTL_MS });
    const question = describe(req);
    return {
      proceed: false,
      result: {
        ok: false,
        confirmationRequired: true,
        ...(token !== undefined
          ? { tokenProblem: "That confirmToken was expired, already used, or for different notes. Ask the user again." }
          : {}),
        question,
        confirmToken: fresh,
        instructions: `Nothing was deleted. Ask the user exactly: ${question} Only if they clearly say yes, call ${req.tool} again with the same arguments plus confirmToken "${fresh}". If they say no or don't answer, don't call it again.`,
      },
    };
  };

  return async (req, token) => {
    if (mode === "off" || req.notes.length === 0) return { proceed: true };
    if (server.getClientCapabilities()?.elicitation) {
      try {
        const res = await server.elicitInput({
          message: `${describe(req)}${req.permanent ? "" : " Trash can be restored."}`,
          requestedSchema: { type: "object", properties: {} },
        });
        return res.action === "accept"
          ? { proceed: true }
          : { proceed: false, result: { ok: false, cancelled: true } };
      } catch {
        if (mode === "prompt") throw cannotConfirm();
        return askInChat(req, token);
      }
    }
    if (mode === "prompt") throw cannotConfirm();
    return askInChat(req, token);
  };
}
