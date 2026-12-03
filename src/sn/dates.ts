import { ToolError } from "../security/errors.js";

/**
 * Timezone-aware date parsing for search filters and prompts.
 * `toISOString()` and `Date.parse("2026-12-01")` both mean UTC, which is
 * wrong for a Pacific-Time user asking for "notes from Dec 1" — their Dec 1
 * starts at 08:00 UTC. Date-only values are therefore interpreted as
 * midnight (or end-of-day) in SN_TIMEZONE; full ISO datetimes pass through.
 */

export const DEFAULT_TIMEZONE = "America/Los_Angeles";

export function resolveTimeZone(): string {
  const raw = process.env.SN_TIMEZONE;
  if (raw === undefined || raw === "") return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw });
    return raw;
  } catch {
    throw new ToolError(
      "timezone_invalid",
      `SN_TIMEZONE "${raw}" is not a valid IANA timezone name.`,
      'Use a name like "America/Los_Angeles" or "Europe/Paris".',
    );
  }
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function tzOffsetMs(instant: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, number> = {};
  for (const p of dtf.formatToParts(instant)) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  const asUtc = Date.UTC(
    parts.year ?? 0,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    (parts.hour ?? 0) % 24,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  // formatToParts has second resolution — compare against the instant
  // truncated to whole seconds so sub-second remainders don't skew the offset.
  const wholeSeconds = Math.floor(instant.getTime() / 1000) * 1000;
  return asUtc - wholeSeconds;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Today's date as YYYY-MM-DD in the given timezone (en-CA formats ISO-style). */
export function todayInZone(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * Parse a filter date to epoch ms. `endOfDay: true` maps a date-only value
 * to 23:59:59.999 local instead of 00:00:00.000 (for `updatedBefore`).
 * Two-pass offset lookup keeps DST boundary days correct.
 */
export function parseDateInput(
  value: string,
  timeZone: string,
  endOfDay: boolean,
): number {
  const m = DATE_ONLY.exec(value.trim());
  if (!m) {
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) {
      throw new ToolError(
        "date_invalid",
        `Cannot parse date "${value}".`,
        'Use "YYYY-MM-DD" (interpreted in your timezone) or a full ISO datetime.',
      );
    }
    return parsed;
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const localMs = Date.UTC(y, mo - 1, d) + (endOfDay ? 86_399_999 : 0);
  const guess = new Date(localMs);
  const offset1 = tzOffsetMs(guess, timeZone);
  const corrected = new Date(localMs - offset1);
  const offset2 = tzOffsetMs(corrected, timeZone);
  return localMs - offset2;
}
