import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import { parseDateInput, resolveTimeZone, todayInZone } from "../sn/dates.js";
import { ToolError } from "../security/errors.js";

/**
 * Daily journal tools, interoperating with SN's beta Daily view. That view
 * groups notes by CREATION DATE (no title convention), so:
 *   - daily_list(date) = notes created on that date
 *   - daily_append finds today's "Journal YYYY-MM-DD" note (or creates it —
 *     a note created now lands in today's Daily view automatically).
 * Past dates can only append to an existing note created that day, since
 * creation dates can't be backdated.
 */

export const dailyListInput = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional()
    .describe("Defaults to today in SN_TIMEZONE"),
});

export const dailyAppendInput = z.object({
  content: z.string().min(1).max(1024 * 1024),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional()
    .describe("Defaults to today in SN_TIMEZONE"),
});

function journalTitle(date: string): string {
  return `Journal ${date}`;
}

function dayBounds(date: string, tz: string): { start: number; end: number } {
  return {
    start: parseDateInput(date, tz, false),
    end: parseDateInput(date, tz, true),
  };
}

export function registerDailyHandlers(client: SnClient) {
  return {
    daily_list: async (raw: unknown) => {
      const { date } = dailyListInput.parse(raw ?? {});
      const tz = resolveTimeZone();
      const day = date ?? todayInZone(tz);
      const { start, end } = dayBounds(day, tz);
      const notes = await client.listNotesCreatedBetween(start, end);
      return { date: day, timezone: tz, count: notes.length, notes };
    },

    daily_append: async (raw: unknown) => {
      const { content, date } = dailyAppendInput.parse(raw);
      const tz = resolveTimeZone();
      const day = date ?? todayInZone(tz);
      const { start, end } = dayBounds(day, tz);
      const todays = await client.listNotesCreatedBetween(start, end);
      const wanted = journalTitle(day).toLowerCase();
      const existing = todays.find((n) => n.title.toLowerCase() === wanted);
      if (existing) {
        const delta = await client.appendNote({
          uuid: existing.uuid,
          content,
          position: "append",
        });
        await client.sync();
        return {
          ok: true,
          date: day,
          uuid: existing.uuid,
          created: false,
          ...delta,
        };
      }
      if (day !== todayInZone(tz)) {
        throw new ToolError(
          "journal_not_found",
          `No "${journalTitle(day)}" note exists and notes cannot be created with a past creation date.`,
          `Omit \`date\` to append to today's journal, or use notes_create with a title of your choice.`,
        );
      }
      const uuid = await client.createNote({
        title: journalTitle(day),
        text: content,
        noteType: "markdown",
      });
      await client.sync();
      return { ok: true, date: day, uuid, created: true };
    },
  };
}

export type DailyHandlers = ReturnType<typeof registerDailyHandlers>;
