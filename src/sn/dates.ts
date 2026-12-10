import { ToolError } from "../security/errors.js";

/**
 * Timezone-aware date parsing for search filters and prompts.
 * `toISOString()` and `Date.parse("2026-12-01")` both mean UTC, which is
 * wrong for a Pacific-Time user asking for "notes from Dec 1" — their Dec 1
 * starts at 08:00 UTC. Date-only values are therefore interpreted as
 * midnight (or end-of-day) in SN_TIMEZONE; full ISO datetimes pass through.
 */

/**
 * The computer's own timezone (the server runs locally, so this is the
 * user's). Falls back to UTC when the runtime can't tell — e.g. a minimal
 * container without timezone data.
 */
export function systemTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    }
  } catch {
    // fall through
  }
  return "UTC";
}

/** SN_TIMEZONE when set, otherwise the computer's timezone. */
export function resolveTimeZone(): string {
  const raw = process.env.SN_TIMEZONE;
  if (raw === undefined || raw === "") return systemTimeZone();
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

// ---------- calendar helpers (pure, on YYYY-MM-DD strings) ----------

function ymd(day: string): { y: number; m: number; d: number } {
  const match = DATE_ONLY.exec(day.trim());
  if (!match) {
    throw new ToolError(
      "date_invalid",
      `Cannot parse date "${day}".`,
      'Use "YYYY-MM-DD".',
    );
  }
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function fmt(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

/** Add `days` to a YYYY-MM-DD date. */
export function addDays(day: string, days: number): string {
  const { y, m, d } = ymd(day);
  return fmt(Date.UTC(y, m - 1, d) + days * 86_400_000);
}

/** ISO-8601 week of a date: e.g. { year: 2026, week: 49, label: "2026-W49" }. */
export function isoWeek(day: string): { year: number; week: number; label: string } {
  const { y, m, d } = ymd(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = date.getUTCDay() || 7; // Mon=1 … Sun=7
  date.setUTCDate(date.getUTCDate() + 4 - dow); // Thursday of this week
  const year = date.getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const week = Math.ceil(((date.getTime() - jan1) / 86_400_000 + 1) / 7);
  return { year, week, label: `${year}-W${String(week).padStart(2, "0")}` };
}

/** Monday..Sunday (YYYY-MM-DD) of the ISO week containing `day`. */
export function weekRange(day: string): { start: string; end: string } {
  const { y, m, d } = ymd(day);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
  const start = addDays(day, 1 - dow);
  return { start, end: addDays(start, 6) };
}

/** First..last day (YYYY-MM-DD) of the month containing `day`. */
export function monthRange(day: string): { start: string; end: string; label: string } {
  const { y, m } = ymd(day);
  const start = fmt(Date.UTC(y, m - 1, 1));
  const end = fmt(Date.UTC(y, m, 0));
  return { start, end, label: start.slice(0, 7) };
}

/** Current local time HH:MM (24h) in the given timezone. */
export function timeInZone(timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
}

/**
 * Standard Notes item timestamps (`created_at_timestamp`,
 * `updated_at_timestamp`) are MICROseconds since the epoch. Anything that
 * compares them with JS millisecond times must convert first. Values that
 * already look like milliseconds (< 1e14, i.e. before year 5138 in ms) are
 * passed through, so locally-synthesised timestamps keep working.
 */
export function snTimestampToMs(ts: number): number {
  return ts > 1e14 ? Math.floor(ts / 1000) : ts;
}

// ---------- periodic note title templates (SN_PERIODIC_TITLE) ----------

/**
 * Placeholders a periodic note title may use, e.g.
 * "Today - {weekdayShort} {monthShort} {day}". English names, so a title
 * doesn't change with the machine's locale.
 */
export const PERIODIC_TITLE_PLACEHOLDERS = [
  "label",
  "date",
  "year",
  "month",
  "monthShort",
  "monthLong",
  "day",
  "weekdayShort",
  "weekdayLong",
  "isoWeek",
  "week",
] as const;

const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
/** Indexed by Date.getUTCDay(): 0 = Sunday. */
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_LONG = [
  "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
];

/**
 * Values a title template can use for `day` (YYYY-MM-DD) and the period's
 * `label` (2026-12-10 day, 2026-W50 week, 2026-12 month).
 */
export function periodicTitleValues(
  day: string,
  label: string,
): Record<string, string> {
  const { y, m, d } = ymd(day);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const week = isoWeek(day);
  return {
    label,
    date: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    year: String(y),
    month: String(m).padStart(2, "0"),
    monthShort: MONTH_SHORT[m - 1] ?? "",
    monthLong: MONTH_LONG[m - 1] ?? "",
    day: String(d),
    weekdayShort: WEEKDAY_SHORT[dow] ?? "",
    weekdayLong: WEEKDAY_LONG[dow] ?? "",
    isoWeek: week.label,
    week: String(week.week).padStart(2, "0"),
  };
}

/** Placeholders in `template` that aren't in PERIODIC_TITLE_PLACEHOLDERS. */
export function unknownTitlePlaceholders(template: string): string[] {
  const known = new Set<string>(PERIODIC_TITLE_PLACEHOLDERS);
  const found = [...template.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]!);
  return [...new Set(found)].filter((p) => !known.has(p));
}

/**
 * Fill a title template. Unknown placeholders and literal text are kept
 * as written, so a typo shows up in the title instead of vanishing; config
 * load warns about them.
 */
export function renderTitleTemplate(
  template: string,
  values: Record<string, string>,
): string {
  return template
    .replace(/\{([A-Za-z0-9_]+)\}/g, (whole, name: string) => values[name] ?? whole)
    .trim();
}

