import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/**
 * Shrinks the tool list sent to AI clients. Every tool definition is sent on
 * every request in most clients, so its size comes straight out of the
 * model's context window (it matters most for smaller windows, like Lumo's).
 *
 * Only what the model doesn't need is removed. Input validation is unchanged:
 * the server still validates every call against the full zod schema.
 *   - `$schema` on every input schema (the draft URL; clients don't need it)
 *   - the ~180-character `pattern` zod emits next to `format: "uuid"`
 *     (32 copies across the tools); `format: "uuid"` stays
 *   - `execution: { taskSupport: "forbidden" }`, which is the default when
 *     absent
 */
export function slimSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(slimSchema);
  if (node === null || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  const obj = node as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (k === "$schema") continue;
    if (k === "pattern" && obj.format === "uuid") continue;
    out[k] = slimSchema(v);
  }
  return out;
}

export function slimTool(tool: Record<string, unknown>): Record<string, unknown> {
  const { execution, inputSchema, outputSchema, ...rest } = tool;
  const out: Record<string, unknown> = { ...rest };
  if (inputSchema !== undefined) out.inputSchema = slimSchema(inputSchema);
  if (outputSchema !== undefined) out.outputSchema = slimSchema(outputSchema);
  const taskSupport = (execution as { taskSupport?: string } | undefined)?.taskSupport;
  if (execution !== undefined && taskSupport !== "forbidden") out.execution = execution;
  return out;
}

/**
 * Note flags that are almost always false. Left out of tool results when
 * false (a missing flag means false), which saves ~70 characters per note
 * in every list and search result. Only these names: other false values,
 * like `ok` or `matched`, are kept.
 */
const OMIT_WHEN_FALSE = new Set(["trashed", "protected", "locked", "archived", "pinned"]);

/** Tool results as compact JSON (no indentation), without false note flags. */
export function compactResult(value: unknown): string {
  return JSON.stringify(value, (key, v) =>
    v === false && OMIT_WHEN_FALSE.has(key) ? undefined : v,
  );
}

type Handler =(request: unknown, extra: unknown) => Promise<unknown>;

/**
 * Wraps the SDK's tools/list handler with slimTool. Call after the tools are
 * registered (the SDK installs the handler on the first registration). The
 * handler map is SDK-internal, so this checks its shape and leaves the
 * default list in place if a future SDK changes it. Returns whether it
 * applied.
 */
export function installSlimToolList(server: McpServer): boolean {
  const handlers = (server.server as unknown as { _requestHandlers?: unknown })._requestHandlers;
  if (!(handlers instanceof Map)) return false;
  const original = handlers.get("tools/list") as Handler | undefined;
  if (typeof original !== "function") return false;
  handlers.set("tools/list", async (request: unknown, extra: unknown) => {
    const res = (await original(request, extra)) as { tools?: unknown };
    if (!res || !Array.isArray(res.tools)) return res;
    return {
      ...res,
      tools: res.tools.map((t) =>
        t !== null && typeof t === "object" ? slimTool(t as Record<string, unknown>) : t,
      ),
    };
  });
  return true;
}
