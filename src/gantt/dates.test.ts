import { describe, expect, it } from "vitest";
import {
  addDuration,
  compileDateFormat,
  countIncludedDays,
  createDayRules,
  DAY,
  extendForExcludedDays,
  formatAxisLabel,
  formatDate,
  listTicks,
  parseDate,
  parseDuration,
} from "./dates";

const createUtcTime = (...args: [number, number, number, number?, number?]): number => Date.UTC(args[0], args[1] - 1, args[2], args[3] ?? 0, args[4] ?? 0);

describe("date formats", () => {
  it.each([
    { id: "iso-date", format: "YYYY-MM-DD", text: "2024-02-29", time: createUtcTime(2024, 2, 29) },
    { id: "german-date", format: "DD.MM.YYYY", text: "01.03.2024", time: createUtcTime(2024, 3, 1) },
    { id: "time-only", format: "HH:mm", text: "17:49", time: createUtcTime(1970, 1, 1, 17, 49) },
    { id: "date-and-time", format: "YYYY-MM-DD HH:mm", text: "2024-03-01 09:30", time: createUtcTime(2024, 3, 1, 9, 30) },
    { id: "month-name", format: "D MMM YYYY", text: "5 Jan 2025", time: createUtcTime(2025, 1, 5) },
    { id: "twelve-hour", format: "YYYY-MM-DD hh:mm A", text: "2024-03-01 02:15 PM", time: createUtcTime(2024, 3, 1, 14, 15) },
    { id: "unix-seconds", format: "X", text: "86400", time: DAY },
    { id: "escaped-literal", format: "YYYY-MM-DD[T]HH", text: "2024-03-01T08", time: createUtcTime(2024, 3, 1, 8) },
  ])("$id: a date in the chart's format is read and written back the same", ({ format, text, time }) => {
    const compiled = compileDateFormat(format)!;
    expect(parseDate(text, compiled)).toBe(time);
    expect(formatDate(time, compiled)).toBe(text);
  });

  it.each([
    { id: "february-30", text: "2024-02-30" },
    { id: "month-13", text: "2024-13-01" },
    { id: "other-format", text: "01.03.2024" },
    { id: "trailing-text", text: "2024-03-01x" },
  ])("$id: a text that is not a valid date in the format is rejected", ({ text }) => {
    expect(parseDate(text, compileDateFormat("YYYY-MM-DD")!)).toBeNull();
  });

  it("refuses a format with tokens the editor does not know", () => {
    expect(compileDateFormat("YYYY-Q")).toBeNull();
    expect(compileDateFormat("dddd")).toBeNull();
    expect(compileDateFormat("YYYY [Q]Q")).toBeNull();
    expect(compileDateFormat("YYYY [Week]")).not.toBeNull();
  });

  it("snaps to the finest unit the format can write", () => {
    expect(compileDateFormat("YYYY-MM-DD")!.step).toBe(DAY);
    expect(compileDateFormat("YYYY-MM-DD HH")!.step).toBe(DAY / 24);
    expect(compileDateFormat("HH:mm")!.step).toBe(60_000);
  });
});

describe("durations", () => {
  it.each([
    { id: "days", text: "3d", end: createUtcTime(2024, 1, 4) },
    { id: "weeks", text: "2w", end: createUtcTime(2024, 1, 15) },
    { id: "fractional-days", text: "1.5d", end: createUtcTime(2024, 1, 2, 12) },
    { id: "hours", text: "4h", end: createUtcTime(2024, 1, 1, 4) },
    { id: "minutes", text: "30m", end: createUtcTime(2024, 1, 1, 0, 30) },
    { id: "months", text: "1M", end: createUtcTime(2024, 2, 1) },
    { id: "years", text: "1y", end: createUtcTime(2025, 1, 1) },
  ])("$id: a duration is added to the start", ({ text, end }) => {
    expect(addDuration(createUtcTime(2024, 1, 1), parseDuration(text)!)).toBe(end);
  });

  it("ends a month later on the last day of a shorter month", () => {
    expect(addDuration(createUtcTime(2024, 1, 31), parseDuration("1M")!)).toBe(createUtcTime(2024, 2, 29));
  });

  it("does not read invalid durations", () => {
    expect(parseDuration("3dX")).toBeNull();
    expect(parseDuration("d")).toBeNull();
  });
});

describe("excluded days", () => {
  it("pushes the end of a task past excluded weekends, and the bar stops before them", () => {
    const rules = { ...createDayRules(), weekends: true };
    // Monday 2024-01-01 plus five days ends on Saturday; the weekend moves the end to Monday.
    const { end, renderEnd } = extendForExcludedDays(createUtcTime(2024, 1, 1), createUtcTime(2024, 1, 6), rules);
    expect(end).toBe(createUtcTime(2024, 1, 8));
    expect(renderEnd).toBe(createUtcTime(2024, 1, 6));
    expect(countIncludedDays(createUtcTime(2024, 1, 1), createUtcTime(2024, 1, 8), rules)).toBe(5);
  });

  it("uses Friday and Saturday as the weekend with `weekend friday`", () => {
    const rules = { ...createDayRules(), weekends: true, weekend: [5, 6] as [number, number] };
    // Thursday 2024-01-04 plus one day ends on Friday, an excluded day.
    expect(extendForExcludedDays(createUtcTime(2024, 1, 4), createUtcTime(2024, 1, 5), rules).end).toBe(createUtcTime(2024, 1, 7));
  });

  it("leaves tasks alone without exclusions", () => {
    expect(extendForExcludedDays(0, 5 * DAY, createDayRules())).toEqual({ end: 5 * DAY, renderEnd: 5 * DAY });
  });
});

describe("axis", () => {
  it.each([
    { id: "default", format: "%Y-%m-%d", label: "2024-03-05" },
    { id: "month-and-day", format: "%b %e", label: "Mar  5" },
    { id: "weekday-and-week", format: "%a, week %W", label: "Tue, week 10" },
    { id: "time", format: "%H:%M", label: "14:07" },
    { id: "no-padding", format: "%-d.%-m.", label: "5.3." },
  ])("$id: axis labels follow the d3 time format codes", ({ format, label }) => {
    expect(formatAxisLabel(createUtcTime(2024, 3, 5, 14, 7), format)).toBe(label);
  });

  it("aligns ticks to the chart's first day, the chosen weekday and the first of the month", () => {
    const mondays = listTicks(createUtcTime(2024, 1, 3), createUtcTime(2024, 1, 31), { amount: 1, unit: "week" }, 1);
    expect(mondays).toEqual([createUtcTime(2024, 1, 8), createUtcTime(2024, 1, 15), createUtcTime(2024, 1, 22), createUtcTime(2024, 1, 29)]);
    const everyOtherDay = listTicks(createUtcTime(2024, 1, 1), createUtcTime(2024, 1, 8), { amount: 2, unit: "day" });
    expect(everyOtherDay).toEqual([createUtcTime(2024, 1, 1), createUtcTime(2024, 1, 3), createUtcTime(2024, 1, 5), createUtcTime(2024, 1, 7)]);
    const quarters = listTicks(createUtcTime(2024, 2, 10), createUtcTime(2024, 12, 31), { amount: 3, unit: "month" });
    expect(quarters).toEqual([createUtcTime(2024, 4, 1), createUtcTime(2024, 7, 1), createUtcTime(2024, 10, 1)]);
  });
});
