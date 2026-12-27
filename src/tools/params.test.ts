import { describe, expect, it } from "vitest";
import { isToolError } from "../security/errors.js";
import { appendInput, createToolInput } from "./notes.js";
import { closestParam, unknownParamNames, unknownParamsError } from "./params.js";

// Issue #40: a misspelled parameter was dropped by zod and the call ran
// without it (notes_create with `content` created an empty note).

describe("unknown tool parameters", () => {
  it("names the keys a tool does not declare", () => {
    expect(unknownParamNames(createToolInput.shape, { title: "t", content: "x" })).toEqual(["content"]);
    expect(unknownParamNames(createToolInput.shape, { title: "t", text: "x" })).toEqual([]);
    expect(unknownParamNames(createToolInput.shape, null)).toEqual([]);
    expect(unknownParamNames(createToolInput.shape, ["title"])).toEqual([]);
  });

  it("refuses notes_create's `content` and lists the parameters it takes", () => {
    const error = unknownParamsError("notes_create", createToolInput.shape, { content: "hello" });
    expect(error).not.toBeNull();
    expect(isToolError(error)).toBe(true);
    expect(error?.reason).toBe("invalid_input");
    expect(error?.message).toBe("notes_create does not take `content`.");
    expect(error?.recoveryHint).toContain("`text`");
    expect(error?.recoveryHint).toContain("refused, never ignored");
  });

  it("names every unknown key in one message", () => {
    const error = unknownParamsError("notes_append", appendInput.shape, { uuid: "x", body: "y" });
    expect(error?.message).toBe("notes_append does not take `body`.");
  });

  it("suggests the parameter a typo was aiming for", () => {
    const declared = Object.keys(createToolInput.shape);
    expect(closestParam("tile", declared)).toBe("title");
    expect(closestParam("tag", declared)).toBe("tags");
    expect(closestParam("content", declared)).toBeNull();
  });

  it("reports a bad field inside a batch entry by its path", () => {
    const error = unknownParamsError("notes_create", createToolInput.shape, { content: "x" }, "notes[0]");
    expect(error?.message).toBe("notes_create (notes[0]) does not take `content`.");
  });

  it("is quiet when every key is one the tool declares", () => {
    expect(
      unknownParamsError("notes_append", appendInput.shape, {
        uuid: "00000000-0000-4000-8000-000000000001",
        content: "x",
      }),
    ).toBeNull();
  });
});
