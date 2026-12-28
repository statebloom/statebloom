// Gregorian civil dates for the date picker (`date-picker.ts`, `local-calendar.ts`). All arithmetic runs on
// a UTC epoch, never on a local `Date`, so no time zone shifts a day.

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
