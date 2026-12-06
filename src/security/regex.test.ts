import { describe, expect, it } from "vitest";
import { assertSafeRegex } from "./regex.js";
import { ToolError } from "./errors.js";

describe("assertSafeRegex", () => {
  it("accepts ordinary patterns", () => {
    expect(() => assertSafeRegex("todo:?\\s+\\w+")).not.toThrow();
    expect(() => assertSafeRegex("^#+\\s*(.*)$")).not.toThrow();
  });

  it("rejects oversized patterns", () => {
    const long = "a".repeat(1025);
    try {
      assertSafeRegex(long);
      expect.unreachable();
    } catch (err) {
      expect((err as ToolError).reason).toBe("regex_too_long");
    }
  });

  it("rejects nested quantifiers", () => {
    for (const bad of ["(a+)+", "(x*)*y", "(ab+)*c", "(\\w+)+$"]) {
      try {
        assertSafeRegex(bad);
        expect.unreachable(`should have rejected ${bad}`);
      } catch (err) {
        expect((err as ToolError).reason).toBe("regex_unsafe");
      }
    }
  });

  it("rejects syntactically invalid patterns", () => {
    try {
      assertSafeRegex("([unclosed");
      expect.unreachable();
    } catch (err) {
      expect((err as ToolError).reason).toBe("regex_invalid");
    }
  });
});
