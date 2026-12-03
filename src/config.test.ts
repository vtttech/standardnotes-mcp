import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

const KEYS = [
  "SN_READ_ONLY",
  "SN_READ_TAGS",
  "SN_DENY_TAGS",
  "SN_DELETE_ELICITATION",
];

describe("loadConfig", () => {
  afterEach(() => {
    for (const k of KEYS) delete process.env[k];
  });

  it("defaults to fully permissive", () => {
    const c = loadConfig({});
    expect(c.readOnly).toBe(false);
    expect(c.scope.readTags).toBeNull();
    expect(c.scope.denyTags).toEqual([]);
    expect(c.deleteElicitation).toBe(false);
  });

  it("parses booleans liberally", () => {
    expect(loadConfig({ SN_READ_ONLY: "true" }).readOnly).toBe(true);
    expect(loadConfig({ SN_READ_ONLY: "1" }).readOnly).toBe(true);
    expect(loadConfig({ SN_READ_ONLY: "yes" }).readOnly).toBe(true);
    expect(loadConfig({ SN_READ_ONLY: "false" }).readOnly).toBe(false);
    expect(loadConfig({ SN_DELETE_ELICITATION: "on" }).deleteElicitation).toBe(
      true,
    );
  });

  it("parses comma-separated tag lists with trimming", () => {
    const c = loadConfig({
      SN_READ_TAGS: " work , personal ",
      SN_DENY_TAGS: "secret,, finance ",
    });
    expect(c.scope.readTags).toEqual(["work", "personal"]);
    expect(c.scope.denyTags).toEqual(["secret", "finance"]);
  });

  it("empty SN_READ_TAGS means unrestricted", () => {
    expect(loadConfig({ SN_READ_TAGS: "  " }).scope.readTags).toBeNull();
  });
});
