import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

const KEYS = [
  "SN_READ_ONLY",
  "SN_READ_TAGS",
  "SN_DENY_TAGS",
  "SN_DELETE_ELICITATION",
  "SN_DELETE_CONFIRM",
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
    expect(c.deleteConfirm).toBe("auto");
  });

  it("accepts a periodic title template and ignores one with unknown placeholders", () => {
    const good = "Today - {weekdayShort} {monthShort} {day}";
    expect(loadConfig({ SN_PERIODIC_TITLE: good }).periodicTitle).toBe(good);
    expect(loadConfig({ SN_PERIODIC_TITLE: "   " }).periodicTitle).toBeNull();
    expect(loadConfig({ SN_PERIODIC_TITLE: "Today - {bogus}" }).periodicTitle).toBeNull();
  });

  it("parses booleans liberally", () => {
    expect(loadConfig({ SN_READ_ONLY: "true" }).readOnly).toBe(true);
    expect(loadConfig({ SN_READ_ONLY: "1" }).readOnly).toBe(true);
    expect(loadConfig({ SN_READ_ONLY: "yes" }).readOnly).toBe(true);
    expect(loadConfig({ SN_READ_ONLY: "false" }).readOnly).toBe(false);
    expect(loadConfig({ SN_DELETE_ELICITATION: "on" }).deleteConfirm).toBe("prompt");
  });

  it("reads SN_DELETE_CONFIRM, which wins over the older SN_DELETE_ELICITATION", () => {
    expect(loadConfig({ SN_DELETE_CONFIRM: "off" }).deleteConfirm).toBe("off");
    expect(loadConfig({ SN_DELETE_CONFIRM: "false" }).deleteConfirm).toBe("off");
    expect(loadConfig({ SN_DELETE_CONFIRM: "prompt" }).deleteConfirm).toBe("prompt");
    expect(loadConfig({ SN_DELETE_CONFIRM: "auto", SN_DELETE_ELICITATION: "true" }).deleteConfirm).toBe("auto");
    expect(loadConfig({ SN_DELETE_CONFIRM: "off", SN_DELETE_ELICITATION: "true" }).deleteConfirm).toBe("off");
    expect(loadConfig({ SN_DELETE_CONFIRM: "maybe" }).deleteConfirm).toBe("auto");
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
