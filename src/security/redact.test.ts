import { describe, expect, it } from "vitest";
import { redact, redactString } from "./redact.js";

const MASK = "[REDACTED]";

describe("log redaction", () => {
  const maskedFields: Array<[string, string]> = [
    ["password", "hunter2"],
    ["RootKey", "abc"],
    ["Session", "def"],
    ["refreshToken", "ghi"],
  ];

  for (const [field, value] of maskedFields) {
    it(`masks the ${field} field`, () => {
      const input: Record<string, unknown> = { [field]: value, plain: 1 };
      expect(redact(input)).toEqual({ [field]: MASK, plain: 1 });
    });
  }

  it("keeps ordinary fields readable", () => {
    expect(redact({ safe: "value", label: "keep" })).toEqual({
      safe: "value",
      label: "keep",
    });
  });

  it("masks token-like runs inside a string", () => {
    const blob = "Q0".repeat(20);
    expect(redact(`a ${blob} b`)).toBe(`a ${MASK} b`);
  });

  it("descends into arrays and nested objects", () => {
    const out = redact({ rows: [{ authKey: "x", name: "row" }] });
    expect(out).toEqual({ rows: [{ authKey: MASK, name: "row" }] });
  });

  it("returns primitives unchanged", () => {
    expect(redact(7)).toBe(7);
    expect(redact(true)).toBe(true);
    expect(redact(null)).toBe(null);
    expect(redact(undefined)).toBe(undefined);
  });

  it("stops at the nesting cap instead of overflowing", () => {
    const top: Record<string, unknown> = {};
    let node = top;
    for (let i = 0; i < 25; i++) {
      const child: Record<string, unknown> = {};
      node.next = child;
      node = child;
    }
    let cur: unknown = redact(top);
    for (let i = 0; i < 9 && typeof cur === "object" && cur !== null; i++) {
      cur = (cur as Record<string, unknown>).next;
    }
    expect(cur).toBe("[depth-limit]");
  });
});

describe("redactString", () => {
  it("leaves short text untouched", () => {
    expect(redactString("plain sentence")).toBe("plain sentence");
  });

  it("masks a long token", () => {
    expect(redactString(`pre ${"Z".repeat(44)} post`)).toBe(`pre ${MASK} post`);
  });
});