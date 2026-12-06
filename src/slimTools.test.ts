import { describe, expect, it } from "vitest";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { compactResult, installSlimToolList, slimSchema, slimTool } from "./slimTools.js";

describe("slimSchema", () => {
  it("drops $schema and the uuid pattern, keeping format and everything else", () => {
    const input = {
      type: "object",
      $schema: "http://json-schema.org/draft-07/schema#",
      properties: {
        uuid: { type: "string", format: "uuid", pattern: "^x{180}$" },
        code: { type: "string", pattern: "^[a-z]+$" },
        tags: { type: "array", items: { type: "string", format: "uuid", pattern: "^y$" } },
      },
      required: ["uuid"],
    };
    expect(slimSchema(input)).toEqual({
      type: "object",
      properties: {
        uuid: { type: "string", format: "uuid" },
        code: { type: "string", pattern: "^[a-z]+$" },
        tags: { type: "array", items: { type: "string", format: "uuid" } },
      },
      required: ["uuid"],
    });
  });
});

describe("slimTool", () => {
  it("drops the default execution hint but keeps any other", () => {
    expect(slimTool({ name: "a", execution: { taskSupport: "forbidden" } })).toEqual({ name: "a" });
    expect(slimTool({ name: "b", execution: { taskSupport: "optional" } })).toEqual({
      name: "b",
      execution: { taskSupport: "optional" },
    });
  });
});

describe("installSlimToolList", () => {
  it("slims the real SDK tools/list response while validation stays strict", async () => {
    const server = new McpServer({ name: "t", version: "0" });
    server.tool("get", "Get a note", { uuid: z.string().uuid() }, async () => ({ content: [] }));
    expect(installSlimToolList(server)).toBe(true);
    const handlers = (server.server as unknown as { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<unknown>> })._requestHandlers;
    const res = (await handlers.get("tools/list")!({ method: "tools/list", params: {} }, {})) as {
      tools: Array<Record<string, unknown>>;
    };
    const tool = res.tools[0]!;
    expect(tool.execution).toBeUndefined();
    const schema = tool.inputSchema as { $schema?: string; properties: { uuid: Record<string, unknown> } };
    expect(schema.$schema).toBeUndefined();
    expect(schema.properties.uuid).toEqual({ type: "string", format: "uuid" });
    // The zod schema itself is untouched, so bad input is still rejected.
    expect(z.object({ uuid: z.string().uuid() }).safeParse({ uuid: "nope" }).success).toBe(false);
  });

  it("does nothing (and says so) when the SDK has no tools/list handler", () => {
    const server = new McpServer({ name: "t", version: "0" });
    expect(installSlimToolList(server)).toBe(false);
  });
});

describe("compactResult", () => {
  it("is unindented and leaves out false note flags only", () => {
    const out = compactResult({
      ok: false,
      notes: [{ uuid: "u", trashed: false, pinned: true, archived: false, locked: false, protected: false }],
      matched: false,
    });
    expect(out).toBe('{"ok":false,"notes":[{"uuid":"u","pinned":true}],"matched":false}');
  });
});
