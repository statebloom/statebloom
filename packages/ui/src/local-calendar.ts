// The months of the calendar a locale uses, for the date picker's grid, steps and typed dates. The picker
// holds Gregorian dates throughout. Gregorian months are computed. Those of every other calendar are
// looked up day by day in `Intl`, so no table of leap years or observed months is kept here, and the
// grid agrees with the names `Intl` writes. `Temporal` would do this, but is not in every engine
// ADR-0011 supports.
import {
  type CalendarDate,
  DAY_MS,
  daysInMonth,
  fromInstant,
  todayCivil,
  utcInstant,
} from './civil-date.js';

/** The calendar arithmetic of a date picker. Dates go in and come out Gregorian. */
export interface MonthCalendar {
  /** The same day `delta` months on, or the last day of a shorter month. */
  addMonths(date: CalendarDate, delta: number): CalendarDate;
  /** The same day and month in the next (`1`) or previous (`-1`) year. */
  addYears(date: CalendarDate, delta: -1 | 1): CalendarDate;
  /** Whether `year`, too far from the present for a Gregorian one, is a year of this calendar near it. */
  claimsYear(year: number): boolean;
  /** The first day of the month that holds `date`. */
  monthStart(date: CalendarDate): CalendarDate;
  /** The date with these typed numbers, `month` from 1. `null` for one that does not exist, or whose year
   * is not written in full or could be a Gregorian one. */
  read(year: string, month: number, day: number): CalendarDate | null;
}

/** How far from the present a typed year still counts as one that is meant, in years. */
const PRESENT_YEARS = 200;

/** Whether a typed `year` is near enough to the present to be meant as a Gregorian one. */
export const isPresentYear = (year: number): boolean =>
  Math.abs(year - todayCivil().year) <= PRESENT_YEARS;

const GREGORIAN: MonthCalendar = {
  monthStart: ({ month, year }) => ({ day: 1, month, year }),
  addMonths(date, delta) {
    const total = date.year * 12 + date.month + delta;
    const year = Math.floor(total / 12);
    const month = ((total % 12) + 12) % 12;
    const day = Math.min(date.day, daysInMonth(year, month));
    return { day, month, year };
  },
  addYears: (date, delta) => GREGORIAN.addMonths(date, delta * 12),
  claimsYear: () => false,
  read(digits, month, day) {
    const year = Number(digits);
    if (digits.length !== 4 || month < 1 || month > 12 || day < 1) return null;
    return day > daysInMonth(year, month - 1) ? null : { day, month: month - 1, year };
  },
};

/** What `Intl` says about one day, in Latin digits. */
interface LocalDay {
  day: number;
  /** A number (`7`), a number with a mark for a leap month (`6bis`), or a name (Hebrew `Adar II`). */
  month: string;
  /** Not a number in a calendar without year numbers of its own (Chinese). */
  year: number;
}

/** Days kept per calendar: a few years of steps. A look-up is a full `formatToParts`. */
const KEPT_DAYS = 500;

/** The first word of a month, which a leap month shares with its neighbour: `Adar` of `Adar II`. */
const monthStem = (month: string): string | undefined => /^(?:\d+|\p{L}+)/u.exec(month)?.[0];

const epochDay = (date: CalendarDate): number => utcInstant(date).getTime() / DAY_MS;
const fromEpochDay = (day: number): CalendarDate => fromInstant(new Date(day * DAY_MS));

/** A calendar read from `Intl`. A month is known by its first day, as a day number since 1970, so
 * neither eras that change inside a month nor leap months need a rule. */
class LookedUpCalendar implements MonthCalendar {
  readonly #format: Intl.DateTimeFormat;
  readonly #days = new Map<number, LocalDay>();

  constructor(calendar: string) {
    this.#format = new Intl.DateTimeFormat('en-u-nu-latn', {
      calendar,
      day: 'numeric',
      month: 'numeric',
      timeZone: 'UTC',
      year: 'numeric',
    });
  }

  #at(day: number): LocalDay {
    const known = this.#days.get(day);
    if (known) return known;
    const found: LocalDay = { day: 0, month: '', year: Number.NaN };
    for (const { type, value } of this.#format.formatToParts(day * DAY_MS)) {
      if (type === 'month') found.month = value;
      else if (type === 'day' || type === 'year') found[type] = Number(value);
    }
    if (this.#days.size >= KEPT_DAYS) this.#days.clear();
    this.#days.set(day, found);
    return found;
  }

  /** The first day of the month that holds `day`. The loop is for a month whose numbers have a gap:
   * `Intl` moves the Buddhist calendar from Julian to Gregorian months in October 1582. */
  #start(day: number): number {
    let first = day - this.#at(day).day + 1;
    while (first < day && this.#at(first).day !== 1) first += 1;
    return first;
  }

  /** The start of the next or previous month. No month is longer than 31 days, and the short 13th month
   * of the Coptic and Ethiopic calendars, with at least 5, is not stepped over from the 30 before it. */
  #step(start: number, delta: number): number {
    return this.#start(delta > 0 ? start + 31 : start - 1);
  }

  /** The day of the month from `to` that stands where `day` does in the month from `from`. */
  #sameDay(day: number, from: number, to: number): CalendarDate {
    return fromEpochDay(Math.min(to + day - from, this.#step(to, 1) - 1));
  }

  monthStart(date: CalendarDate): CalendarDate {
    return fromEpochDay(this.#start(epochDay(date)));
  }

  addMonths(date: CalendarDate, delta: number): CalendarDate {
    const day = epochDay(date);
    const from = this.#start(day);
    let to = from;
    for (let left = Math.abs(delta); left > 0; left -= 1) to = this.#step(to, delta);
    return this.#sameDay(day, from, to);
  }

  /** The next month with the same name in that direction. A leap month has none in a common year, nor has
   * Adar in a leap year: then the month with the same stem, and Adar II of the two. */
  addYears(date: CalendarDate, delta: -1 | 1): CalendarDate {
    const day = epochDay(date);
    const from = this.#start(day);
    const { month } = this.#at(from);
    let to = from;
    let similar: number | undefined;
    // A year has 12 or 13 months, and a leap month can move the name one further.
    for (let months = 1; months <= 14; months += 1) {
      to = this.#step(to, delta);
      const name = this.#at(to).month;
      if (name === month) return this.#sameDay(day, from, to);
      if (months < 12 || monthStem(name) !== monthStem(month)) continue;
      if (similar === undefined || delta > 0) similar = to;
    }
    return this.#sameDay(day, from, similar ?? to);
  }

  claimsYear(year: number): boolean {
    return Math.abs(year - this.#at(epochDay(todayCivil())).year) <= PRESENT_YEARS;
  }

  read(digits: string, month: number, day: number): CalendarDate | null {
    const now = epochDay(todayCivil());
    const thisYear = this.#at(now).year;
    const year = Number(digits);
    // As many digits as the present year has, so that a shortened year is never taken for a full one. Two
    // digits are never a full year: those of a Japanese era come again in the next one.
    if (!/^[1-9]\d{2,}$/.test(digits) || digits.length !== String(thisYear).length) return null;
    if (isPresentYear(year)) return null;
    // Between the shortest (Islamic) and the longest years there are, with a year to spare.
    const expected = now + (year - thisYear) * 360;
    const reach = Math.abs(year - thisYear) * 6 + 400;
    let low = expected - reach;
    let high = expected + reach;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const at = this.#at(middle);
      const order = at.year - year || Number(at.month) - month || at.day - day;
      if (order < 0) low = middle + 1;
      else high = middle;
    }
    // A day that does not exist gives the one after it, and a month that has only a name is no number.
    const found = this.#at(low);
    if (found.year !== year || Number(found.month) !== month || found.day !== day) return null;
    const date = fromEpochDay(low);
    return date.year < 0 || date.year > 9999 ? null : date;
  }
}

const lookedUp = new Map<string, MonthCalendar>();

/** The arithmetic of the calendar `name`, as `resolvedOptions().calendar` gives it. */
export function monthCalendar(name: string): MonthCalendar {
  if (name === 'gregory' || name === 'iso8601') return GREGORIAN;
  let calendar = lookedUp.get(name);
  if (!calendar) {
    calendar = new LookedUpCalendar(name);
    lookedUp.set(name, calendar);
  }
  return calendar;
}
