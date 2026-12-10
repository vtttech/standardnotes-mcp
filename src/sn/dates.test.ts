import { describe, expect, it, vi } from "vitest";
import {
  parseDateInput,
  periodicTitleValues,
  renderTitleTemplate,
  resolveTimeZone,
  systemTimeZone,
  unknownTitlePlaceholders,
} from "./dates.js";
import { ToolError } from "../security/errors.js";

describe("periodic note title templates", () => {
  const values = periodicTitleValues("2026-12-10", "2026-12-10");

  it("renders a vault's own daily-note format", () => {
    expect(renderTitleTemplate("Today - {weekdayShort} {monthShort} {day}", values)).toBe(
      "Today - Thu Dec 10",
    );
    expect(renderTitleTemplate("Journal {date}", values)).toBe("Journal 2026-12-10");
    expect(renderTitleTemplate("{weekdayLong}, {monthLong} {day}, {year}", values)).toBe(
      "Thursday, December 10, 2026",
    );
  });

  it("keeps the period label and ISO week available", () => {
    expect(renderTitleTemplate("Week {isoWeek} ({label})", periodicTitleValues("2026-12-10", "2026-W50"))).toBe(
      "Week 2026-W50 (2026-W50)",
    );
    expect(renderTitleTemplate("Month {label}", periodicTitleValues("2026-12-10", "2026-12"))).toBe(
      "Month 2026-12",
    );
    expect(renderTitleTemplate("{week}", values)).toBe("50");
  });

  it("pads the month but not the day", () => {
    const jan5 = periodicTitleValues("2026-01-05", "2026-01-05");
    expect(jan5.month).toBe("01");
    expect(jan5.day).toBe("5");
    expect(renderTitleTemplate("{monthShort} {day}", jan5)).toBe("Jan 5");
  });

  it("reports unknown placeholders and leaves literal text alone", () => {
    expect(unknownTitlePlaceholders("Today - {weekdayShort} {day}")).toEqual([]);
    expect(unknownTitlePlaceholders("{bogus} {date}")).toEqual(["bogus"]);
    expect(renderTitleTemplate("{bogus} note", values)).toBe("{bogus} note");
  });
});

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
  it("defaults to the computer's own timezone, not a fixed zone", () => {
    delete process.env.SN_TIMEZONE;
    expect(resolveTimeZone()).toBe(systemTimeZone());
    expect(systemTimeZone()).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    );
  });

  it("falls back to UTC when the runtime reports no timezone", () => {
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ timeZone: "" } as Intl.ResolvedDateTimeFormatOptions);
    try {
      expect(systemTimeZone()).toBe("UTC");
    } finally {
      spy.mockRestore();
    }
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

describe("calendar helpers", () => {
  it("computes ISO weeks, including year boundaries", async () => {
    const { isoWeek } = await import("./dates.js");
    expect(isoWeek("2026-12-05").label).toBe("2026-W49");
    expect(isoWeek("2027-01-01").label).toBe("2026-W53");
    expect(isoWeek("2024-12-30").label).toBe("2025-W01");
  });
  it("computes week and month ranges", async () => {
    const { weekRange, monthRange, addDays } = await import("./dates.js");
    expect(weekRange("2026-12-05")).toEqual({ start: "2026-11-30", end: "2026-12-06" });
    expect(weekRange("2026-11-30")).toEqual({ start: "2026-11-30", end: "2026-12-06" });
    expect(monthRange("2028-02-10")).toEqual({ start: "2028-02-01", end: "2028-02-29", label: "2028-02" });
    expect(addDays("2026-03-07", 2)).toBe("2026-03-09"); // across the US DST switch
  });
});
