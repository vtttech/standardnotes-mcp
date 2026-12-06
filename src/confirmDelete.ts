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
 * Builds the SN_DELETE_ELICITATION prompt. A delete goes ahead only when the
 * user explicitly accepts. Declining or dismissing returns false (the tool
 * reports `cancelled`). If the client cannot show a prompt at all, because it
 * lacks elicitation support or the request fails, the delete is REFUSED with
 * reason confirmation_unavailable: the operator asked for confirmation, so
 * failing open would defeat the setting.
 */
export function makeDeleteConfirmer(
  server: ElicitingServer,
): (message: string) => Promise<boolean> {
  const cannotConfirm = (): ToolError =>
    new ToolError(
      "confirmation_unavailable",
      "Deletion needs the user's confirmation (SN_DELETE_ELICITATION is on), but this AI client could not show the confirmation prompt, so nothing was deleted.",
      "Tell the user to delete the note in Standard Notes, or to turn off SN_DELETE_ELICITATION for this client.",
    );
  return async (message) => {
    if (!server.getClientCapabilities()?.elicitation) throw cannotConfirm();
    let res: { action: string };
    try {
      res = await server.elicitInput({
        message,
        requestedSchema: { type: "object", properties: {} },
      });
    } catch {
      throw cannotConfirm();
    }
    return res.action === "accept";
  };
}
