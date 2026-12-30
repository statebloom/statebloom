// Gregorian civil dates for the date picker (`date-picker.ts`, `local-calendar.ts`, `date-text.ts`):
// parsing, comparison, ranges, bounds and the month grid. No DOM. All arithmetic runs on a UTC epoch,
// never on a local `Date`, so no time zone shifts a day.

/** A Gregorian date as plain integers. `month` is 0-indexed (matching `Date`'s month). This is the only
 * representation the picker holds; a value never becomes a local `Date`. */
export interface CalendarDate {
  readonly day: number;
  readonly month: number;
  readonly year: number;
}

export const DAY_MS = 86_400_000;

/** A UTC `Date` positioned exactly at this civil date's midnight: the single conversion point, always
 * paired with `timeZone: 'UTC'` formatting so no offset is reintroduced. Built with
 * `setUTCFullYear`, never `Date.UTC(year, …)`: the latter maps years 0-99 onto 1900-1999. */
export function utcInstant(date: CalendarDate): Date {
  return utcInstantOf(date.year, date.month, date.day);
}

function utcInstantOf(year: number, month: number, day: number): Date {
  const instant = new Date(0);
  instant.setUTCFullYear(year, month, day);
  return instant;
}

export function fromInstant(instant: Date): CalendarDate {
  return {
    day: instant.getUTCDate(),
    month: instant.getUTCMonth(),
    year: instant.getUTCFullYear(),
  };
}

export function addDays(date: CalendarDate, delta: number): CalendarDate {
  return fromInstant(new Date(utcInstant(date).getTime() + delta * DAY_MS));
}

export function daysInMonth(year: number, month: number): number {
  // Day 0 of the next month is the last day of this month (UTC-anchored, no local shift).
  return utcInstantOf(year, month + 1, 0).getUTCDate();
}

export function todayCivil(): CalendarDate {
  // "Today" in the user's own time zone: the civil date they would name looking at a wall clock.
  const now = new Date();
  return { day: now.getDate(), month: now.getMonth(), year: now.getFullYear() };
}

/** A range as two `CalendarDate`s, the internal counterpart of {@link DateRange}. Always `start <= end`
 * by construction (every site that builds one enforces it). */
export interface CivilRange {
  readonly end: CalendarDate;
  readonly start: CalendarDate;
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parse `YYYY-MM-DD`, for a written value, the `min`/`max` bounds and the first step of
 * {@link parseEntryText}. `null` for anything else, never a guess. The day is checked against the real
 * days in the month: `utcInstant` would roll `2026-02-30` forward to March 2, a different date.
 *
 * `new Date(text)` is never used: its parsing of non-ISO strings is implementation-defined, so it
 * produces silent wrong dates for exactly the inputs this function must reject.
 */
export function parseISO(value: string): CalendarDate | null {
  const match = ISO_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (month < 0 || month > 11 || day < 1 || day > daysInMonth(year, month)) return null;
  return { day, month, year };
}

const pad = (n: number): string => String(n).padStart(2, '0');

export function toISO(date: CalendarDate): string {
  return `${String(date.year).padStart(4, '0')}-${pad(date.month + 1)}-${pad(date.day)}`;
}

/** Weekday of a civil date, 0 = Sunday … 6 = Saturday (read in UTC to avoid a local-timezone shift). */
export function weekday(date: CalendarDate): number {
  return utcInstant(date).getUTCDay();
}

export function sameDate(a: CalendarDate, b: CalendarDate): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

// ── Range-mode helpers: the UTC-anchored arithmetic of `civil-date.ts`; a range endpoint never
// round-trips through a local `Date` any more than a single value does. ───────────────────────────
/** Chronological comparison of two civil dates: negative if `a` is before `b`, positive if after, `0`
 * if equal. Backs the reversed-pick swap (never a `start > end` range) at every mutation site. */
export function compareDate(a: CalendarDate, b: CalendarDate): number {
  return utcInstant(a).getTime() - utcInstant(b).getTime();
}

/** Parses a public range, sorted to `start <= end`. `null` for anything else, an open end too. */
export function parseRange(value: unknown): CivilRange | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [start, end] = value.map((text) => (typeof text === 'string' ? parseISO(text) : null));
  if (!start || !end) return null;
  return compareDate(start, end) <= 0 ? { end, start } : { end: start, start: end };
}

/** The civil date a hook's `Date` stands for, read in the local time zone as `todayCivil` reads
 * "today". `null` for an invalid `Date`. */
export function civilOfLocalDate(date: Date): CalendarDate | null {
  if (Number.isNaN(date.getTime())) return null;
  return { day: date.getDate(), month: date.getMonth(), year: date.getFullYear() };
}

/** The resolved, optional `[min, max]` window, each entry `null` when unset or unparseable. */
export interface DateBounds {
  readonly max: CalendarDate | null;
  readonly min: CalendarDate | null;
}

export const parseBound = (text: string | undefined): CalendarDate | null =>
  text ? parseISO(text.trim()) : null;

/** True when `date` falls outside the (inclusive) bounds. An absent bound never excludes anything. */
export function outOfBounds(date: CalendarDate, bounds: DateBounds): boolean {
  if (bounds.min !== null && compareDate(date, bounds.min) < 0) return true;
  return bounds.max !== null && compareDate(date, bounds.max) > 0;
}

/** True when a range (a preset, a restored state) reaches outside the bounds at either end. An
 * unparseable one (`null`) is not "out of bounds": it is inert either way. */
export function rangeOutOfBounds(range: CivilRange | null, bounds: DateBounds): boolean {
  return range !== null && (outOfBounds(range.start, bounds) || outOfBounds(range.end, bounds));
}

// `Intl.Locale`'s week info (`getWeekInfo()`/`weekInfo`) is not in the TS DOM lib types; describe
// only the shape read here and cross the boundary with a single `as unknown as` cast.
interface LocaleWeekInfo {
  readonly firstDay: number;
}
interface LocaleWithWeek {
  readonly getWeekInfo?: () => LocaleWeekInfo;
  readonly weekInfo?: LocaleWeekInfo;
}

const firstDayByLocale = new Map<string, number>();

/** First day of the week for a locale, normalized to 0 = Sunday … 6 = Saturday. Intl reports 1..7 with
 * 7 = Sunday; falls back to Sunday (the `Intl` default for locales without week metadata). Memoized
 * per locale: every grid keystroke asks, and the answer cannot change. */
export function firstDayOfWeek(locale: string): number {
  const cached = firstDayByLocale.get(locale);
  if (cached !== undefined) return cached;
  const firstDay = resolveFirstDayOfWeek(locale);
  firstDayByLocale.set(locale, firstDay);
  return firstDay;
}

function resolveFirstDayOfWeek(locale: string): number {
  try {
    const loc = new Intl.Locale(locale) as unknown as LocaleWithWeek;
    const info = loc.getWeekInfo?.() ?? loc.weekInfo;
    if (info && typeof info.firstDay === 'number') {
      return info.firstDay === 7 ? 0 : info.firstDay;
    }
  } catch {
    // Unsupported/invalid locale tag: fall through to the Sunday default.
  }
  return 0;
}

/** Build the 6×7 (42-cell) grid of civil dates covering the month that starts on `first`, starting from
 * the first-day-of-week on or before it. A fixed 6-week height keeps the dialog from resizing as the
 * month changes. */
export function monthGrid(first: CalendarDate, firstDay: number): CalendarDate[] {
  const lead = (weekday(first) - firstDay + 7) % 7;
  const start = addDays(first, -lead);
  const cells: CalendarDate[] = [];
  for (let i = 0; i < 42; i += 1) {
    cells.push(addDays(start, i));
  }
  return cells;
}
