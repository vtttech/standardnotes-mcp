import { describe, expect, it } from "vitest";
import { parseDateInput, resolveTimeZone } from "./dates.js";
import { ToolError } from "../security/errors.js";

describe("parseDateInput", () => {
  it("interprets date-only values as midnight in the given timezone", () => {
    // America/Los_Angeles is UTC-8 in winter: midnight local = 08:00 UTC.
    const ms = parseDateInput("2026-01-15", "America/Los_Angeles", false);
    expect(new Date(ms).toISOString()).toBe("2026-01-15T08:00:00.000Z");
  });

  it("endOfDay maps to 23:59:59.999 local", () => {
    const ms = parseDateInput("2026-01-15", "America/Los_Angeles", true);
    // Jan 15 23:59:59.999 in LA (UTC-8) is Jan 16 07:59:59.999 UTC.
    expect(new Date(ms).toISOString()).toBe("2026-01-16T07:59:59.999Z");
  });

  it("handles DST: summer midnight is UTC-7", () => {
    const ms = parseDateInput("2026-07-15", "America/Los_Angeles", false);
    expect(new Date(ms).toISOString()).toBe("2026-07-15T07:00:00.000Z");
  });

  it("passes full ISO datetimes through unchanged", () => {
    const ms = parseDateInput("2026-01-15T12:30:00Z", "America/Los_Angeles", false);
    expect(ms).toBe(Date.parse("2026-01-15T12:30:00Z"));
  });

  it("rejects garbage", () => {
    try {
      parseDateInput("not-a-date", "America/Los_Angeles", false);
      expect.unreachable();
    } catch (err) {
      expect((err as ToolError).reason).toBe("date_invalid");
    }
  });
});

describe("resolveTimeZone", () => {
  it("defaults to America/Los_Angeles", () => {
    delete process.env.SN_TIMEZONE;
    expect(resolveTimeZone()).toBe("America/Los_Angeles");
  });

  it("accepts a valid IANA name from SN_TIMEZONE", () => {
    process.env.SN_TIMEZONE = "Europe/Paris";
    expect(resolveTimeZone()).toBe("Europe/Paris");
    delete process.env.SN_TIMEZONE;
  });

  it("rejects an invalid name", () => {
    process.env.SN_TIMEZONE = "Mars/Olympus_Mons";
    try {
      resolveTimeZone();
      expect.unreachable();
    } catch (err) {
      expect((err as ToolError).reason).toBe("timezone_invalid");
    } finally {
      delete process.env.SN_TIMEZONE;
    }
  });
});
