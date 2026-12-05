import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import {
  isoWeek,
  monthRange,
  parseDateInput,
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
  .describe("Any day inside the period; defaults to today in SN_TIMEZONE (or the computer's timezone)");

const PERIOD = z
  .enum(["day", "week", "month"])
  .default("day")
  .describe("day = daily journal, week = ISO week (Mon–Sun), month = calendar month");

export const dailyListInput = z.object({ date: DATE });
export const dailyAppendInput = z.object({
  content: z.string().min(1).max(1024 * 1024),
  date: DATE,
});
export const periodicListInput = z.object({ period: PERIOD, date: DATE });
export const periodicAppendInput = z.object({
  period: PERIOD,
  content: z.string().min(1).max(1024 * 1024),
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

export function periodInfo(period: Period, day: string): PeriodInfo {
  if (period === "week") {
    const { start, end } = weekRange(day);
    const label = isoWeek(day).label;
    return { period, label, title: `Week ${label}`, startDay: start, endDay: end };
  }
  if (period === "month") {
    const { start, end, label } = monthRange(day);
    return { period, label, title: `Month ${label}`, startDay: start, endDay: end };
  }
  return { period, label: day, title: `Journal ${day}`, startDay: day, endDay: day };
}

export function registerDailyHandlers(client: SnClient, periodicTag: string | null = null) {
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

  const list = async (period: Period, date: string | undefined) => {
    const tz = resolveTimeZone();
    const p = periodInfo(period, date ?? todayInZone(tz));
    const { start, end } = bounds(p, tz);
    const notes = await client.listNotesCreatedBetween(start, end);
    return { period, label: p.label, from: p.startDay, to: p.endDay, timezone: tz, count: notes.length, notes };
  };

  const append = async (period: Period, content: string, date: string | undefined) => {
    const tz = resolveTimeZone();
    const today = todayInZone(tz);
    const p = periodInfo(period, date ?? today);
    const { start, end } = bounds(p, tz);
    const created = await client.listNotesCreatedBetween(start, end);
    const wanted = p.title.toLowerCase();
    const existing = created.find((n) => n.title.toLowerCase() === wanted);
    if (existing) {
      const delta = await client.appendNote({ uuid: existing.uuid, content, position: "append" });
      await client.sync();
      return { ok: true, period, label: p.label, title: p.title, uuid: existing.uuid, created: false, ...delta };
    }
    if (periodInfo(period, today).label !== p.label) {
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
        ? { notices: [`Folder "${periodicTag}" (SN_PERIODIC_TAG) isn't visible, so the note was not filed under it.`] }
        : {}),
    };
  };

  return {
    // Back-compat aliases with the original response shape keys.
    daily_list: async (raw: unknown) => {
      const { date } = dailyListInput.parse(raw ?? {});
      const r = await list("day", date);
      return { date: r.label, timezone: r.timezone, count: r.count, notes: r.notes };
    },
    daily_append: async (raw: unknown) => {
      const { content, date } = dailyAppendInput.parse(raw);
      const r = await append("day", content, date);
      return { ...r, date: r.label };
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
