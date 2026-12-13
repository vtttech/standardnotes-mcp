import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import {
  isoWeek,
  monthRange,
  parseDateInput,
  periodicTitleValues,
  renderTitleTemplate,
  resolveTimeZone,
  todayInZone,
  weekRange,
} from "../sn/dates.js";
import { ToolError } from "../security/errors.js";

/**
 * Periodic notes: daily, weekly and monthly. Each period has one note with
 * a fixed title — "Journal 2026-12-05", "Week 2026-W49", "Month 2026-12" —
 * found among the notes created during that period, or created on demand
 * for the current period. These are ordinary notes, so they work on every
 * Standard Notes plan (the SN app's Daily Notebook view is a paid feature
 * and is never switched on by this server).
 *
 * Creation dates can't be backdated, so a past period can only be appended
 * to when its note already exists.
 */

const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
  .optional()
  .describe("YYYY-MM-DD, any day in the period; default today");

const PERIOD = z
  .enum(["day", "week", "month"])
  .default("day")
  .describe("day = daily journal, week = ISO week (Mon–Sun), month = calendar month");

export const periodicGetInput = z.object({ period: PERIOD, date: DATE });

export const periodicListInput = z.object({ period: PERIOD, date: DATE });
export const periodicAppendInput = z.object({
  period: PERIOD,
  content: z
    .string()
    .min(1)
    .max(1024 * 1024)
    .describe("The text to add (this field is `content`, not `text`)"),
  date: DATE,
});

type Period = "day" | "week" | "month";

interface PeriodInfo {
  period: Period;
  /** Label used in the title and response, e.g. 2026-12-05 / 2026-W49 / 2026-12. */
  label: string;
  title: string;
  startDay: string;
  endDay: string;
}

export function periodInfo(
  period: Period,
  day: string,
  titleTemplate: string | null = null,
): PeriodInfo {
  if (period === "week") {
    const { start, end } = weekRange(day);
    const label = isoWeek(day).label;
    return { period, label, title: titleFor(period, day, label, titleTemplate), startDay: start, endDay: end };
  }
  if (period === "month") {
    const { start, end, label } = monthRange(day);
    return { period, label, title: titleFor(period, day, label, titleTemplate), startDay: start, endDay: end };
  }
  return { period, label: day, title: titleFor(period, day, day, titleTemplate), startDay: day, endDay: day };
}

/**
 * The period's title. SN_PERIODIC_TITLE (`{date}`, `{weekdayShort}`,
 * `{monthShort}`, `{day}`, ... see sn/dates.ts) replaces the daily journal's
 * default "Journal YYYY-MM-DD" naming, so a vault that calls its daily note
 * "Today - Thu Dec 10" is still found. Reads and creates use the same
 * template, so they can't drift apart. Weekly and monthly notes keep their
 * Week/Month titles: a day-style format would clash with the daily note.
 */
function titleFor(
  period: Period,
  day: string,
  label: string,
  titleTemplate: string | null,
): string {
  const fallback =
    period === "week"
      ? `Week ${label}`
      : period === "month"
        ? `Month ${label}`
        : `Journal ${label}`;
  if (titleTemplate === null || period !== "day") return fallback;
  const rendered = renderTitleTemplate(
    titleTemplate,
    periodicTitleValues(day, label),
  );
  return rendered !== "" ? rendered : fallback;
}

export function registerDailyHandlers(
  client: SnClient,
  periodicTag: string | null = null,
  titleTemplate: string | null = null,
) {
  const bounds = (p: PeriodInfo, tz: string) => ({
    start: parseDateInput(p.startDay, tz, false),
    end: parseDateInput(p.endDay, tz, true),
  });

  /** uuid of the configured periodic folder, if set and visible. */
  const periodicTagUuid = async (): Promise<string | null> => {
    if (periodicTag === null) return null;
    const tags = await client.listTags();
    const hit =
      tags.find((t) => t.uuid === periodicTag) ??
      tags.find((t) => t.title.toLowerCase() === periodicTag.toLowerCase());
    return hit?.uuid ?? null;
  };

  /** The period's own note (fixed title), found exactly as periodic_append finds it. */
  const findPeriodicNote = async (period: Period, date: string | undefined) => {
    const tz = resolveTimeZone();
    const today = todayInZone(tz);
    const p = periodInfo(period, date ?? today, titleTemplate);
    const { start, end } = bounds(p, tz);
    const created = await client.listNotesCreatedBetween(start, end);
    const wanted = p.title.toLowerCase();
    const note = created.find((n) => n.title.toLowerCase() === wanted) ?? null;
    return { tz, today, p, note };
  };

  const list = async (period: Period, date: string | undefined) => {
    const tz = resolveTimeZone();
    const p = periodInfo(period, date ?? todayInZone(tz), titleTemplate);
    const { start, end } = bounds(p, tz);
    const notes = await client.listNotesCreatedBetween(start, end);
    return { period, label: p.label, from: p.startDay, to: p.endDay, timezone: tz, count: notes.length, notes };
  };

  /**
   * The period's own note, by date — no title pattern needed. Reports
   * `found: false` (with what to do next) instead of creating anything, so
   * reading a day that was never journaled leaves the vault untouched.
   */
  const get = async (period: Period, date: string | undefined) => {
    const { tz, today, p, note } = await findPeriodicNote(period, date);
    const current = periodInfo(period, today, titleTemplate).label === p.label;
    const base = {
      period,
      label: p.label,
      title: p.title,
      from: p.startDay,
      to: p.endDay,
      timezone: tz,
      current,
    };
    if (note !== null) {
      const full = await client.getNote(note.uuid);
      if (full) {
        return {
          found: true,
          ...base,
          uuid: full.uuid,
          noteType: full.noteType,
          updatedAt: full.updatedAt,
          text: full.text,
        };
      }
    }
    return {
      found: false,
      ...base,
      hint: current
        ? `There's no "${p.title}" note yet. periodic_append creates it; periodic_list shows every note created in the period.`
        : `No "${p.title}" note exists, and a note can't be created with a past creation date. periodic_list shows every note created in the period.`,
    };
  };

  const append = async (period: Period, content: string, date: string | undefined) => {
    const { today, p, note: existing } = await findPeriodicNote(period, date);
    if (existing) {
      const delta = await client.appendNote({ uuid: existing.uuid, content, position: "append" });
      await client.sync();
      return { ok: true, period, label: p.label, title: p.title, uuid: existing.uuid, created: false, ...delta };
    }
    if (periodInfo(period, today, titleTemplate).label !== p.label) {
      throw new ToolError(
        "periodic_note_not_found",
        `No "${p.title}" note exists, and notes can't be created with a past creation date.`,
        "Omit `date` to use the current period, or use notes_create with a title of your choice.",
      );
    }
    const tagUuid = await periodicTagUuid();
    const uuid = await client.createNote({
      title: p.title,
      text: content,
      // No explicit type: plan default (markdown on paid, plain-text on free).
      ...(tagUuid !== null ? { tags: [tagUuid] } : {}),
    });
    await client.sync();
    return {
      ok: true,
      period,
      label: p.label,
      title: p.title,
      uuid,
      created: true,
      ...(periodicTag !== null && tagUuid === null
        ? { notices: [`Tag "${periodicTag}" (SN_PERIODIC_TAG) isn't visible, so the note wasn't given it.`] }
        : {}),
    };
  };

  return {
    periodic_get: async (raw: unknown) => {
      const { period, date } = periodicGetInput.parse(raw ?? {});
      return get(period, date);
    },
    periodic_list: async (raw: unknown) => {
      const { period, date } = periodicListInput.parse(raw ?? {});
      return list(period, date);
    },
    periodic_append: async (raw: unknown) => {
      const { period, content, date } = periodicAppendInput.parse(raw);
      return append(period, content, date);
    },
  };
}

export type DailyHandlers = ReturnType<typeof registerDailyHandlers>;
