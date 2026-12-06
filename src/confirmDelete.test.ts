import { describe, expect, it, vi } from "vitest";
import { makeDeleteGuard, type DeleteRequest, type ElicitingServer } from "./confirmDelete.js";
import { isToolError } from "./security/errors.js";

function server(
  caps: { elicitation?: unknown } | undefined,
  elicit: ElicitingServer["elicitInput"] = vi.fn(async () => ({ action: "accept" })),
): ElicitingServer {
  return { getClientCapabilities: () => caps, elicitInput: elicit };
}

const ONE: DeleteRequest = {
  tool: "notes_delete",
  notes: [{ uuid: "u1", title: "Groceries" }],
  permanent: false,
};

async function reasonOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (err) {
    return isToolError(err) ? err.reason : "not-a-tool-error";
  }
}

describe("delete guard: app prompt", () => {
  it("deletes only when the user accepts", async () => {
    const elicit = vi.fn(async () => ({ action: "accept" }));
    const guard = makeDeleteGuard(server({ elicitation: {} }, elicit), "auto");
    expect(await guard(ONE)).toEqual({ proceed: true });
    expect(elicit.mock.calls[0]![0].message).toContain('"Groceries"');
  });

  it("cancels when the user declines or dismisses, whatever token the AI passes", async () => {
    for (const action of ["decline", "cancel"]) {
      const guard = makeDeleteGuard(server({ elicitation: {} }, async () => ({ action })), "auto");
      expect(await guard(ONE, "anything")).toEqual({
        proceed: false,
        result: { ok: false, cancelled: true },
      });
    }
  });

  it("prompt mode refuses when the app has no prompt or it fails", async () => {
    expect(await reasonOf(makeDeleteGuard(server(undefined), "prompt")(ONE))).toBe(
      "confirmation_unavailable",
    );
    const failing = server({ elicitation: {} }, async () => {
      throw new Error("not supported");
    });
    expect(await reasonOf(makeDeleteGuard(failing, "prompt")(ONE))).toBe("confirmation_unavailable");
  });
});

describe("delete guard: chat confirmation (apps without a prompt)", () => {
  it("first call deletes nothing and returns the question and a token", async () => {
    const guard = makeDeleteGuard(server({}), "auto");
    const d = await guard(ONE);
    expect(d.proceed).toBe(false);
    if (d.proceed) return;
    expect(d.result).toMatchObject({
      ok: false,
      confirmationRequired: true,
      question: 'Delete note "Groceries" to the trash?',
    });
    expect(typeof d.result.confirmToken).toBe("string");
    expect(d.result.instructions).toContain("notes_delete");
  });

  it("the token works once, for exactly the same request", async () => {
    const guard = makeDeleteGuard(server({}), "auto");
    const first = await guard(ONE);
    if (first.proceed) throw new Error("expected a confirmation request");
    const token = first.result.confirmToken as string;

    // Same notes but permanent: not what the user agreed to.
    const other = await guard({ ...ONE, permanent: true }, token);
    expect(other.proceed).toBe(false);
    if (!other.proceed) expect(other.result.tokenProblem).toBeDefined();

    expect(await guard(ONE, token)).toEqual({ proceed: true });
    const again = await guard(ONE, token);
    expect(again.proceed).toBe(false);
  });

  it("a made-up token is refused", async () => {
    const guard = makeDeleteGuard(server({}), "auto");
    const d = await guard(ONE, "deadbeef");
    expect(d.proceed).toBe(false);
  });

  it("tokens expire after 10 minutes", async () => {
    let t = 0;
    const guard = makeDeleteGuard(server({}), "auto", () => t);
    const first = await guard(ONE);
    if (first.proceed) throw new Error("expected a confirmation request");
    t = 10 * 60 * 1000 + 1;
    expect((await guard(ONE, first.result.confirmToken as string)).proceed).toBe(false);
  });

  it("falls back to chat when the app claims a prompt but it fails", async () => {
    const failing = server({ elicitation: {} }, async () => {
      throw new Error("not supported");
    });
    const d = await makeDeleteGuard(failing, "auto")(ONE);
    expect(d.proceed).toBe(false);
    if (!d.proceed) expect(d.result.confirmationRequired).toBe(true);
  });

  it("names several notes and says when it's permanent", async () => {
    const guard = makeDeleteGuard(server({}), "auto");
    const d = await guard({
      tool: "notes_delete_many",
      notes: [
        { uuid: "a", title: "A" },
        { uuid: "b", title: "B" },
      ],
      permanent: true,
    });
    if (d.proceed) throw new Error("expected a confirmation request");
    expect(d.result.question).toBe('Delete 2 notes PERMANENTLY (cannot be undone): "A", "B"?');
  });
});

describe("delete guard: off and empty", () => {
  it("off never asks; nothing to delete never asks", async () => {
    const elicit = vi.fn(async () => ({ action: "decline" }));
    expect(await makeDeleteGuard(server({ elicitation: {} }, elicit), "off")(ONE)).toEqual({ proceed: true });
    expect(await makeDeleteGuard(server({}), "auto")({ ...ONE, notes: [] })).toEqual({ proceed: true });
    expect(elicit).not.toHaveBeenCalled();
  });
});
