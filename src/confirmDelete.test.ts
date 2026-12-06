import { describe, expect, it, vi } from "vitest";
import { makeDeleteConfirmer, type ElicitingServer } from "./confirmDelete.js";
import { isToolError } from "./security/errors.js";

function server(
  caps: { elicitation?: unknown } | undefined,
  elicit: ElicitingServer["elicitInput"] = vi.fn(async () => ({ action: "accept" })),
): ElicitingServer {
  return { getClientCapabilities: () => caps, elicitInput: elicit };
}

async function reasonOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (err) {
    return isToolError(err) ? err.reason : "not-a-tool-error";
  }
}

describe("makeDeleteConfirmer (SN_DELETE_ELICITATION)", () => {
  it("allows the delete only when the user accepts", async () => {
    const ask = makeDeleteConfirmer(server({ elicitation: {} }));
    expect(await ask("Delete?")).toBe(true);
  });

  it("cancels when the user declines or dismisses", async () => {
    for (const action of ["decline", "cancel"]) {
      const ask = makeDeleteConfirmer(server({ elicitation: {} }, async () => ({ action })));
      expect(await ask("Delete?")).toBe(false);
    }
  });

  it("refuses (fails closed) when the client has no elicitation support", async () => {
    const elicit = vi.fn(async () => ({ action: "accept" }));
    const ask = makeDeleteConfirmer(server({}, elicit));
    expect(await reasonOf(ask("Delete?"))).toBe("confirmation_unavailable");
    expect(elicit).not.toHaveBeenCalled();
    expect(await reasonOf(makeDeleteConfirmer(server(undefined))("Delete?"))).toBe(
      "confirmation_unavailable",
    );
  });

  it("refuses (fails closed) when the prompt request fails", async () => {
    const ask = makeDeleteConfirmer(
      server({ elicitation: {} }, async () => {
        throw new Error("timeout");
      }),
    );
    expect(await reasonOf(ask("Delete?"))).toBe("confirmation_unavailable");
  });
});
