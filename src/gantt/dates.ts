/**
 * Dates of Gantt charts: reading and writing them in the chart's `dateFormat`
 * (Day.js tokens, as Mermaid uses), durations, excluded days and axis
 * labels (`axisFormat`, d3 `%` codes).
 *
 * All times are milliseconds in UTC: a date written as `2024-03-01` is
 * midnight UTC, so layout and arithmetic never depend on the time zone or on
 * daylight saving time.
 */

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;

export type DurationUnit = "ms" | "s" | "m" | "h" | "d" | "w" | "M" | "y";

export interface Duration {
  amount: number;
  unit: DurationUnit;
}

const FIXED_UNITS: Partial<Record<DurationUnit, number>> = { ms: 1, s: SECOND, m: MINUTE, h: HOUR, d: DAY, w: WEEK };

const DURATION_RE = /^(\d+(?:\.\d+)?)(ms|[smhdwMy])$/;

/** `5d`, `1.5h`, `2w`, `1M` (`m` is minutes, `M` months). */
export function parseDuration(text: string): Duration | null {
  const match = DURATION_RE.exec(text.trim());
  return match ? { amount: Number(match[1]), unit: match[2] as DurationUnit } : null;
}

export function formatDuration(duration: Duration): string {
  return `${Number(duration.amount.toFixed(3))}${duration.unit}`;
}

/** Add whole and fractional months in the calendar (a fraction counts as 30 days). */
function addMonths(time: number, months: number): number {
  const whole = Math.trunc(months);
  const date = new Date(time);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + whole);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.getTime() + (months - whole) * 30 * DAY;
}

/** `time` plus a duration, before excluded days are taken into account. */
export function addDuration(time: number, duration: Duration): number {
  const fixed = FIXED_UNITS[duration.unit];
  if (fixed !== undefined) return time + duration.amount * fixed;
  return addMonths(time, duration.unit === "y" ? duration.amount * 12 : duration.amount);
}

/* ------------------------------------------------------------------ */
/* dateFormat                                                          */
/* ------------------------------------------------------------------ */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Day.js tokens this editor reads and writes; `[...]` is literal text. */
const FORMAT_TOKEN_RE = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|Do|DD|D|HH|H|hh|h|mm|m|ss|s|SSS|SS|S|A|a|X|x/g;

const TOKEN_PATTERNS: Record<string, string> = {
  YYYY: String.raw`(\d{4})`,
  YY: String.raw`(\d{2})`,
  MMMM: "([A-Za-z]+)",
  MMM: "([A-Za-z]{3})",
  MM: String.raw`(\d{2})`,
  M: String.raw`(\d{1,2})`,
  Do: String.raw`(\d{1,2})(?:st|nd|rd|th)`,
  DD: String.raw`(\d{2})`,
  D: String.raw`(\d{1,2})`,
  HH: String.raw`(\d{2})`,
  H: String.raw`(\d{1,2})`,
  hh: String.raw`(\d{2})`,
  h: String.raw`(\d{1,2})`,
  mm: String.raw`(\d{2})`,
  m: String.raw`(\d{1,2})`,
  ss: String.raw`(\d{2})`,
  s: String.raw`(\d{1,2})`,
  SSS: String.raw`(\d{3})`,
  SS: String.raw`(\d{2})`,
  S: String.raw`(\d)`,
  A: "([AaPp][Mm])",
  a: "([AaPp][Mm])",
  X: String.raw`(-?\d+(?:\.\d+)?)`,
  x: String.raw`(-?\d+)`,
};

export interface DateFormat {
  /** As written after `dateFormat`. */
  source: string;
  regex: RegExp;
  /** The token of each capture group. */
  tokens: string[];
  /** The smallest unit the format can express: dragging snaps to it. */
  step: number;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Split a format into tokens and literal text. */
function tokenizeFormat(format: string): { token: string | null; text: string }[] {
  const parts: { token: string | null; text: string }[] = [];
  let last = 0;
  for (const match of format.matchAll(FORMAT_TOKEN_RE)) {
    if (match.index > last) parts.push({ token: null, text: format.slice(last, match.index) });
    if (match[1] !== undefined) parts.push({ token: null, text: match[1] });
    else parts.push({ token: match[0], text: match[0] });
    last = match.index + match[0].length;
  }
  if (last < format.length) parts.push({ token: null, text: format.slice(last) });
  return parts;
}

/** A `dateFormat` this editor can read and write, or null. */
export function compileDateFormat(format: string): DateFormat | null {
  const source = format.trim();
  if (!source) return null;
  const parts = tokenizeFormat(source);
  if (parts.every((p) => p.token === null)) return null;
  // Letters outside `[...]` that are no known token (`Q`, `dddd`, `Z`, ...): a format this editor cannot read.
  if (/[A-Za-z]/.test(source.replace(/\[[^\]]*\]/g, "").replace(FORMAT_TOKEN_RE, ""))) return null;
  const tokens = parts.filter((p) => p.token !== null).map((p) => p.token!);
  const regex = new RegExp(`^${parts.map((p) => (p.token ? TOKEN_PATTERNS[p.token] : escapeRegExp(p.text))).join("")}$`);
  let step = DAY;
  if (tokens.some((t) => /^[Hh]{1,2}$/.test(t))) step = HOUR;
  if (tokens.some((t) => t === "m" || t === "mm")) step = MINUTE;
  if (tokens.some((t) => t === "s" || t === "ss")) step = SECOND;
  if (tokens.some((t) => /^S+$/.test(t))) step = 1;
  return { source, regex, tokens, step };
}

/** The default `dateFormat`, as in Mermaid. */
export const DEFAULT_DATE_FORMAT = compileDateFormat("YYYY-MM-DD")!;

function findMonth(name: string): number {
  const lower = name.toLowerCase();
  return MONTHS.findIndex((m) => m.toLowerCase() === lower || m.slice(0, 3).toLowerCase() === lower);
}

/** Read a date written in `format` (strictly, like Day.js); null if it is not one. */
export function parseDate(text: string, format: DateFormat): number | null {
  const match = format.regex.exec(text.trim());
  if (!match) return null;
  let year = 1970;
  let month = 0;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let millisecond = 0;
  let pm: boolean | null = null;
  let twelveHour = false;
  for (let i = 0; i < format.tokens.length; i++) {
    const token = format.tokens[i];
    const value = match[i + 1];
    const n = Number(value);
    switch (token) {
      case "X":
        return Math.round(n * 1000);
      case "x":
        return n;
      case "YYYY":
        year = n;
        break;
      case "YY":
        year = n + (n > 68 ? 1900 : 2000);
        break;
      case "MMMM":
      case "MMM":
        month = findMonth(value);
        if (month < 0) return null;
        break;
      case "MM":
      case "M":
        month = n - 1;
        break;
      case "Do":
      case "DD":
      case "D":
        day = n;
        break;
      case "HH":
      case "H":
        hour = n;
        break;
      case "hh":
      case "h":
        hour = n;
        twelveHour = true;
        break;
      case "mm":
      case "m":
        minute = n;
        break;
      case "ss":
      case "s":
        second = n;
        break;
      case "SSS":
        millisecond = n;
        break;
      case "SS":
        millisecond = n * 10;
        break;
      case "S":
        millisecond = n * 100;
        break;
      case "A":
      case "a":
        pm = value.toLowerCase() === "pm";
        break;
    }
  }
  if (twelveHour) {
    if (hour < 1 || hour > 12) return null;
    if (pm !== null) hour = (hour % 12) + (pm ? 12 : 0);
  }
  if (month < 0 || month > 11 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const time = Date.UTC(year, month, day, hour, minute, second, millisecond);
  // Date.UTC rolls 31 February over to March: reject it.
  if (new Date(time).getUTCDate() !== day) return null;
  return time;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

function formatOrdinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** Write a time in `format`. */
export function formatDate(time: number, format: DateFormat): string {
  const d = new Date(time);
  const hour = d.getUTCHours();
  return tokenizeFormat(format.source)
    .map(({ token, text }) => {
      switch (token) {
        case null:
          return text;
        case "YYYY":
          return pad(d.getUTCFullYear(), 4);
        case "YY":
          return pad(d.getUTCFullYear() % 100);
        case "MMMM":
          return MONTHS[d.getUTCMonth()];
        case "MMM":
          return MONTHS[d.getUTCMonth()].slice(0, 3);
        case "MM":
          return pad(d.getUTCMonth() + 1);
        case "M":
          return String(d.getUTCMonth() + 1);
        case "Do":
          return formatOrdinal(d.getUTCDate());
        case "DD":
          return pad(d.getUTCDate());
        case "D":
          return String(d.getUTCDate());
        case "HH":
          return pad(hour);
        case "H":
          return String(hour);
        case "hh":
          return pad(hour % 12 || 12);
        case "h":
          return String(hour % 12 || 12);
        case "mm":
          return pad(d.getUTCMinutes());
        case "m":
          return String(d.getUTCMinutes());
        case "ss":
          return pad(d.getUTCSeconds());
        case "s":
          return String(d.getUTCSeconds());
        case "SSS":
          return pad(d.getUTCMilliseconds(), 3);
        case "SS":
          return pad(Math.floor(d.getUTCMilliseconds() / 10));
        case "S":
          return String(Math.floor(d.getUTCMilliseconds() / 100));
        case "A":
          return hour < 12 ? "AM" : "PM";
        case "a":
          return hour < 12 ? "am" : "pm";
        case "X":
          return String(Math.floor(time / 1000));
        case "x":
          return String(time);
        default:
          return text;
      }
    })
    .join("");
}

/* ------------------------------------------------------------------ */
/* Excluded days                                                       */
/* ------------------------------------------------------------------ */

export interface DayRules {
  /** `excludes weekends`. */
  weekends: boolean;
  /** The weekend days (0 = Sunday): Saturday and Sunday, or Friday and Saturday with `weekend friday`. */
  weekend: [number, number];
  /** Weekdays excluded by name (`excludes monday`). */
  weekdays: Set<number>;
  /** Excluded and included dates, as the start of their day. */
  dates: Set<number>;
  included: Set<number>;
}

export function createDayRules(): DayRules {
  return { weekends: false, weekend: [6, 0], weekdays: new Set(), dates: new Set(), included: new Set() };
}

export function checkHasExclusions(rules: DayRules): boolean {
  return rules.weekends || rules.weekdays.size > 0 || rules.dates.size > 0;
}

/** Index of a weekday name (`monday` → 1), or -1. */
export function findWeekday(name: string): number {
  return WEEKDAYS.findIndex((d) => d.toLowerCase() === name.toLowerCase());
}

export function getDayStart(time: number): number {
  return Math.floor(time / DAY) * DAY;
}

/** Whether the day around `time` is excluded. */
export function checkExcluded(time: number, rules: DayRules): boolean {
  const day = getDayStart(time);
  if (rules.included.has(day)) return false;
  const weekday = new Date(day).getUTCDay();
  if (rules.weekends && rules.weekend.includes(weekday)) return true;
  return rules.weekdays.has(weekday) || rules.dates.has(day);
}

/**
 * Mermaid's handling of excluded days for a task whose end follows from a
 * duration: every excluded day from the start up to the end pushes the end
 * one day later. Returns the end (where following tasks start) and where the
 * bar is drawn to (it stops before excluded days at its end).
 */
export function extendForExcludedDays(start: number, end: number, rules: DayRules): { end: number; renderEnd: number } {
  if (!checkHasExclusions(rules)) return { end, renderEnd: end };
  let day = start;
  let invalid = false;
  let renderEnd = end;
  // A safety limit: ten years of days.
  for (let guard = 0; day <= end && guard < 3660; guard++) {
    if (!invalid) renderEnd = end;
    invalid = checkExcluded(day, rules);
    if (invalid) end += DAY;
    day += DAY;
  }
  return { end, renderEnd };
}

/** The number of days from `start` to `end` that are not excluded (the duration to write for that span). */
export function countIncludedDays(start: number, end: number, rules: DayRules): number {
  if (!checkHasExclusions(rules)) return (end - start) / DAY;
  let count = 0;
  for (let day = start; day < end; day += DAY) if (!checkExcluded(day, rules)) count++;
  return count;
}

/* ------------------------------------------------------------------ */
/* Axis                                                                */
/* ------------------------------------------------------------------ */

/** The default `axisFormat`, as in Mermaid. */
export const DEFAULT_AXIS_FORMAT = "%Y-%m-%d";

function getDayOfYear(d: Date): number {
  return Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY) + 1;
}

/** Week of the year, weeks starting on `firstDay` (d3's `%U` for Sunday, `%W` for Monday). */
function getWeekOfYear(d: Date, firstDay: number): number {
  const jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  // Days from 1 January to the first `firstDay`; weeks count those days, days before it are week 0.
  const first = (firstDay - jan1.getUTCDay() + 7) % 7;
  const index = getDayOfYear(d) - 1;
  return index < first ? 0 : Math.floor((index - first) / 7) + 1;
}

/** An axis label: the `%` codes of d3's time format. */
export function formatAxisLabel(time: number, format: string): string {
  const d = new Date(time);
  const hour = d.getUTCHours();
  return format.replace(/%([-_0]?)([a-zA-Z%])/g, (whole, flag: string, code: string) => {
    const padWith = (n: number, width = 2): string => (flag === "-" ? String(n) : String(n).padStart(width, flag === "_" ? " " : "0"));
    switch (code) {
      case "a":
        return WEEKDAYS[d.getUTCDay()].slice(0, 3);
      case "A":
        return WEEKDAYS[d.getUTCDay()];
      case "b":
        return MONTHS[d.getUTCMonth()].slice(0, 3);
      case "B":
        return MONTHS[d.getUTCMonth()];
      case "c":
        return d.toUTCString();
      case "d":
        return padWith(d.getUTCDate());
      case "e":
        return flag ? padWith(d.getUTCDate()) : String(d.getUTCDate()).padStart(2, " ");
      case "H":
        return padWith(hour);
      case "I":
        return padWith(hour % 12 || 12);
      case "j":
        return padWith(getDayOfYear(d), 3);
      case "L":
        return padWith(d.getUTCMilliseconds(), 3);
      case "m":
        return padWith(d.getUTCMonth() + 1);
      case "M":
        return padWith(d.getUTCMinutes());
      case "p":
        return hour < 12 ? "AM" : "PM";
      case "S":
        return padWith(d.getUTCSeconds());
      case "U":
        return padWith(getWeekOfYear(d, 0));
      case "W":
        return padWith(getWeekOfYear(d, 1));
      case "w":
        return String(d.getUTCDay());
      case "x":
        return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
      case "X":
        return `${padWith(hour)}:${padWith(d.getUTCMinutes())}:${padWith(d.getUTCSeconds())}`;
      case "y":
        return padWith(d.getUTCFullYear() % 100);
      case "Y":
        return String(d.getUTCFullYear());
      case "Z":
        return "+0000";
      case "%":
        return "%";
      default:
        return whole;
    }
  });
}

export type TickUnit = "millisecond" | "second" | "minute" | "hour" | "day" | "week" | "month";

export interface TickInterval {
  amount: number;
  unit: TickUnit;
}

const TICK_INTERVAL_RE = /^([1-9][0-9]*)(millisecond|second|minute|hour|day|week|month)$/;

/** `1day`, `2week`, `1month`, ... */
export function parseTickInterval(text: string): TickInterval | null {
  const match = TICK_INTERVAL_RE.exec(text.trim());
  return match ? { amount: Number(match[1]), unit: match[2] as TickUnit } : null;
}

const TICK_UNIT_MS: Record<Exclude<TickUnit, "month">, number> = { millisecond: 1, second: SECOND, minute: MINUTE, hour: HOUR, day: DAY, week: WEEK };

/** Tick intervals the axis chooses from, finest first. */
export const AUTO_TICK_INTERVALS: TickInterval[] = [
  { amount: 1, unit: "second" },
  { amount: 5, unit: "second" },
  { amount: 15, unit: "second" },
  { amount: 30, unit: "second" },
  { amount: 1, unit: "minute" },
  { amount: 5, unit: "minute" },
  { amount: 15, unit: "minute" },
  { amount: 30, unit: "minute" },
  { amount: 1, unit: "hour" },
  { amount: 3, unit: "hour" },
  { amount: 6, unit: "hour" },
  { amount: 12, unit: "hour" },
  { amount: 1, unit: "day" },
  { amount: 2, unit: "day" },
  { amount: 1, unit: "week" },
  { amount: 2, unit: "week" },
  { amount: 1, unit: "month" },
  { amount: 3, unit: "month" },
  { amount: 6, unit: "month" },
  { amount: 12, unit: "month" },
];

/** The finest unit an axis format shows (`%H` hours, `%M` minutes, ...): finer ticks would repeat labels. */
export function getAxisResolution(format: string): number {
  if (/%[-_0]?L/.test(format)) return 1;
  if (/%[-_0]?[SX]/.test(format)) return SECOND;
  if (/%[-_0]?M/.test(format)) return MINUTE;
  if (/%[-_0]?[HIp]/.test(format)) return HOUR;
  return DAY;
}

/** Approximate length of a tick interval, to choose one. */
export function getTickIntervalLength(interval: TickInterval): number {
  return interval.unit === "month" ? interval.amount * 30 * DAY : interval.amount * TICK_UNIT_MS[interval.unit];
}

/** Ticks from `from` to `to`: from the first day on, weeks on `weekStart` (0 = Sunday), months on the 1st. At most `limit`. */
export function listTicks(from: number, to: number, interval: TickInterval, weekStart = 0, limit = 400): number[] {
  const ticks: number[] = [];
  if (interval.unit === "month") {
    const d = new Date(from);
    let month = d.getUTCFullYear() * 12 + d.getUTCMonth();
    // Align multi-month steps to the year (quarters start in January, April, ...).
    month -= month % interval.amount;
    for (let t = Date.UTC(Math.floor(month / 12), month % 12, 1); t <= to && ticks.length < limit; ) {
      if (t >= from) ticks.push(t);
      month += interval.amount;
      t = Date.UTC(Math.floor(month / 12), month % 12, 1);
    }
    return ticks;
  }
  const step = interval.amount * TICK_UNIT_MS[interval.unit];
  let first: number;
  if (interval.unit === "week") {
    const day = getDayStart(from);
    first = day - ((new Date(day).getUTCDay() - weekStart + 7) % 7) * DAY;
  } else {
    // Steps of several days or hours count from the chart's first day.
    first = getDayStart(from);
    first += Math.max(0, Math.floor((from - first) / step)) * step;
  }
  for (let t = first; t <= to && ticks.length < limit; t += step) if (t >= from) ticks.push(t);
  return ticks;
}
