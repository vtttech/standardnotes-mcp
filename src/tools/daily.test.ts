import { describe, expect, it, vi } from "vitest";
import type { SnClient } from "../sn/client.js";
import type { Note, NoteSummary } from "../sn/types.js";
import { isoWeek, monthRange } from "../sn/dates.js";
import { periodInfo, registerDailyHandlers } from "./daily.js";

function summary(over: Partial<NoteSummary> = {}): NoteSummary {
  return {
    uuid: "11111111-1111-4111-8111-111111111111",
    title: "Journal 2026-12-09",
    updatedAt: "2026-12-09T18:00:00Z",
    preview: "coffee",
    trashed: false,
    protected: false,
    locked: false,
    archived: false,
    pinned: false,
    noteType: "markdown",
    ...over,
  };
}

function fullNote(over: Partial<Note> = {}): Note {
  return {
    uuid: "11111111-1111-4111-8111-111111111111",
    title: "Journal 2026-12-09",
    text: "coffee, then standup",
    createdAt: "2026-12-09T08:00:00Z",
    updatedAt: "2026-12-09T18:00:00Z",
    trashed: false,
    protected: false,
    locked: false,
    archived: false,
    pinned: false,
    tags: [],
    noteType: "markdown",
    ...over,
  };
}

function fakeClient(created: NoteSummary[], full: Note | null = null) {
  const c = {
    listNotesCreatedBetween: vi.fn(async () => created),
    getNote: vi.fn(async () => full),
    listTags: vi.fn(async () => []),
    appendNote: vi.fn(async () => ({
      previousSizeInBytes: 4,
      currentSizeInBytes: 12,
    })),
    createNote: vi.fn(async () => "11111111-1111-4111-8111-111111111111"),
    sync: vi.fn(async () => ({
      notes: 0,
      tags: 0,
      syncedAt: "2026-12-09T18:00:00Z",
    })),
  };
  return c as unknown as SnClient & typeof c;
}

function hintOf(res: unknown): string {
  return (res as { hint?: string }).hint ?? "";
}

describe("periodic_get", () => {
  it("finds the day's note when the vault names it differently (SN_PERIODIC_TITLE)", async () => {
    const voice = "Today - Thu Dec 10";
    const h = registerDailyHandlers(
      fakeClient([summary({ title: voice })], fullNote({ title: voice, text: "voice note" })),
      null,
      "Today - {weekdayShort} {monthShort} {day}",
    );
    const res = await h.periodic_get({ date: "2026-12-10" });
    expect(res).toMatchObject({
      found: true,
      title: voice,
      label: "2026-12-10",
      text: "voice note",
    });
  });

  it("keeps looking for the default title when no template is configured", async () => {
    const h = registerDailyHandlers(fakeClient([summary({ title: "Today - Thu Dec 10" })]));
    const res = await h.periodic_get({ date: "2026-12-10" });
    expect(res).toMatchObject({ found: false, title: "Journal 2026-12-10" });
  });

  it("creates with the configured title in periodic_append", async () => {
    const c = fakeClient([]);
    const h = registerDailyHandlers(c, null, "Today - {weekdayShort} {monthShort} {day}");
    const res = await h.periodic_append({ content: "hello" });
    expect(c.createNote).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringMatching(/^Today - [A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2}$/) }),
    );
    expect(res).toMatchObject({ created: true });
  });

  it("leaves weekly and monthly titles alone, so a day-style format can't clash", () => {
    const tpl = "Today - {weekdayShort} {monthShort} {day}";
    expect(periodInfo("week", "2026-12-10", tpl).title).toBe(`Week ${isoWeek("2026-12-10").label}`);
    expect(periodInfo("month", "2026-12-10", tpl).title).toBe(`Month ${monthRange("2026-12-10").label}`);
  });

  it("returns the day's journal note by date, with its text", async () => {
    const h = registerDailyHandlers(fakeClient([summary()], fullNote()));
    const res = await h.periodic_get({ date: "2026-12-09" });
    expect(res).toMatchObject({
      found: true,
      period: "day",
      label: "2026-12-09",
      title: "Journal 2026-12-09",
      uuid: "11111111-1111-4111-8111-111111111111",
      noteType: "markdown",
      text: "coffee, then standup",
    });
    expect(res).not.toHaveProperty("hint");
  });

  it("uses each period's own title (week and month)", async () => {
    const day = "2026-12-09";
    const weekLabel = isoWeek(day).label;
    const monthLabel = monthRange(day).label;

    const week = await registerDailyHandlers(
      fakeClient([summary({ title: `Week ${weekLabel}` })], fullNote({ title: `Week ${weekLabel}` })),
    ).periodic_get({ period: "week", date: day });
    expect(week).toMatchObject({ found: true, period: "week", label: weekLabel, title: `Week ${weekLabel}` });

    const month = await registerDailyHandlers(
      fakeClient([summary({ title: `Month ${monthLabel}` })], fullNote({ title: `Month ${monthLabel}` })),
    ).periodic_get({ period: "month", date: day });
    expect(month).toMatchObject({ found: true, period: "month", label: monthLabel, title: `Month ${monthLabel}` });
  });

  it("reports found=false and how to create it, without writing anything", async () => {
    const c = fakeClient([]);
    const res = await registerDailyHandlers(c).periodic_get({});
    expect(res).toMatchObject({ found: false, period: "day", current: true });
    expect(hintOf(res)).toMatch(/periodic_append/);
    expect(c.createNote).not.toHaveBeenCalled();
    expect(c.appendNote).not.toHaveBeenCalled();
  });

  it("says a past period's missing note can't be created", async () => {
    const res = await registerDailyHandlers(fakeClient([])).periodic_get({ date: "2020-01-01" });
    expect(res).toMatchObject({ found: false, label: "2020-01-01", current: false });
    expect(hintOf(res)).toMatch(/past creation date/);
  });

  it("doesn't mistake another note created that day for the journal", async () => {
    const res = await registerDailyHandlers(fakeClient([summary({ title: "Shopping" })])).periodic_get({
      date: "2026-12-09",
    });
    expect(res).toMatchObject({ found: false, title: "Journal 2026-12-09" });
  });

  it("only looks at notes created in that period", async () => {
    const c = fakeClient([]);
    await registerDailyHandlers(c).periodic_get({ date: "2026-12-09" });
    const [start, end] = (c.listNotesCreatedBetween as ReturnType<typeof vi.fn>).mock.calls[0]! as [number, number];
    // Midnight to 23:59:59.999 local, give or take a DST hour on odd zones.
    const span = end - start;
    expect(span).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(span).toBeLessThanOrEqual(25 * 60 * 60 * 1000);
  });
});
