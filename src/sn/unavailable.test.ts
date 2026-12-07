import { describe, expect, it } from "vitest";
import { isUnavailable, SnApiError } from "./http.js";

describe("isUnavailable", () => {
  it("counts server errors, timeouts and network failures", () => {
    expect(isUnavailable(new SnApiError("upstream connect error", undefined, 503, undefined))).toBe(true);
    expect(isUnavailable(new SnApiError("bad gateway", undefined, 502, undefined))).toBe(true);
    expect(isUnavailable(Object.assign(new Error("timed out"), { name: "TimeoutError" }))).toBe(true);
    expect(isUnavailable(new TypeError("fetch failed"))).toBe(true);
  });

  it("doesn't count refusals or other errors, which waiting won't fix", () => {
    expect(isUnavailable(new SnApiError("Invalid login", "invalid-auth", 401, undefined))).toBe(false);
    expect(isUnavailable(new SnApiError("Rate limited", "rate-limited", 429, undefined))).toBe(false);
    expect(isUnavailable(new SnApiError("Bad request", undefined, 400, undefined))).toBe(false);
    expect(isUnavailable(new Error("No items_key decrypted"))).toBe(false);
    expect(isUnavailable(new TypeError("x is not a function"))).toBe(false);
    expect(isUnavailable("503")).toBe(false);
  });
});
