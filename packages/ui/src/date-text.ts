// The dates of a locale, as the date picker reads and writes them: typed text, display strings and weekday
// names. No DOM. Apart from `civil-date.ts`, which `local-calendar.ts` builds on, so that imports go one way.
import { type CalendarDate, type CivilRange, parseISO, utcInstant } from './civil-date.js';
import { normalizeDigits } from './digits.js';
import { isPresentYear, monthCalendar, type MonthCalendar } from './local-calendar.js';

// ── Typed-entry parsing + bounds ───────────────────────────────────────────────────────────────────
type DateField = 'day' | 'month' | 'year';

/** How `locale` writes a numeric date. */
interface EntryForm {
  readonly calendar: MonthCalendar;
  /** The order of the fields (`['day', 'month', 'year']` for `fr-FR`), or `null` for a date without the
   * three, such as a Chinese one, whose year is the Gregorian one it begins in. */
  readonly order: ReadonlyArray<DateField> | null;
}

const entryForms = new Map<string, EntryForm>();

/** The calendar and the field order of `locale`, from `Intl.DateTimeFormat` parts, so no per-locale table
 * is kept here. */
function entryForm(locale: string): EntryForm {
  const known = entryForms.get(locale);
  if (known !== undefined) return known;
  const format = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'numeric',
    timeZone: 'UTC',
    year: 'numeric',
  });
  const fields: DateField[] = [];
  for (const part of format.formatToParts(0)) {
    if (part.type === 'day' || part.type === 'month' || part.type === 'year') {
      fields.push(part.type);
    }
  }
  const form: EntryForm = {
    calendar: monthCalendar(format.resolvedOptions().calendar),
    order: new Set(fields).size === 3 ? fields : null,
  };
  entryForms.set(locale, form);
  return form;
}

// Three digit groups split by anything that is neither a letter nor a number: `/`, `.`, `-`, spaces,
// a trailing `.` (Korean), the Arabic date separators. Letters stay rejected, so a month name never
// reads as a separator.
const NUMERIC_DATE = /^[^\p{L}\p{N}]*(\d+)[^\p{L}\p{N}]+(\d+)[^\p{L}\p{N}]+(\d+)[^\p{L}\p{N}]*$/u;
// Direction marks that `Intl` puts between the parts of a right-to-left date and users paste along.
const DIRECTION_MARKS = /[\u200e\u200f\u061c]/g;

/**
 * Read typed text as a date: a Gregorian `YYYY-MM-DD`, else an all-numeric day, month and year in the
 * order and the calendar `locale` writes them in (`20/06/2026` for `fr-FR`, `6/20/2026` for `en-US`,
 * `1405/3/30` for `fa-IR`). Unicode decimal digits count as their ASCII digits. The year must be written
 * in full and the day must exist in the month: a date that does not is a rejection, never a rollover or a
 * guess. So is a year of the wrong calendar: `1405-03-30` and `2026/06/20` for `fa-IR`. `null` for
 * anything else.
 */
export function parseEntryText(raw: string, locale: string): CalendarDate | null {
  const text = normalizeDigits(raw).replaceAll(DIRECTION_MARKS, '').trim();
  const iso = parseISO(text);
  if (iso && isPresentYear(iso.year)) return iso;
  const { calendar, order } = entryForm(locale);
  if (iso) return calendar.claimsYear(iso.year) ? null : iso;
  const match = order ? NUMERIC_DATE.exec(text) : null;
  if (!order || !match) return null;
  const parts = { day: '', month: '', year: '' };
  for (let i = 0; i < 3; i += 1) {
    const field = order[i];
    const digits = match[i + 1];
    if (field === undefined || digits === undefined) return null;
    if (field !== 'year' && digits.length > 2) return null;
    parts[field] = digits;
  }
  return calendar.read(parts.year, Number(parts.month), Number(parts.day));
}

// ── Locale-aware formatters (each pins timeZone: 'UTC' so it reads the exact civil date) ───────────
// `Intl.DateTimeFormat` construction resolves locale data every time, so the five formatters a locale
// needs are built once and reused: an open calendar formats ~46 strings per grid keystroke or month
// change. The cache is keyed by the locale string, so changing `locale` re-localizes.
interface LocaleFormatters {
  /** The calendar the formatters write in. */
  readonly calendar: MonthCalendar;
  readonly full: Intl.DateTimeFormat;
  readonly medium: Intl.DateTimeFormat;
  readonly monthYear: Intl.DateTimeFormat;
  readonly weekdayLong: Intl.DateTimeFormat;
  readonly weekdayShort: Intl.DateTimeFormat;
}

const formattersByLocale = new Map<string, LocaleFormatters>();

export function formattersFor(locale: string): LocaleFormatters {
  const cached = formattersByLocale.get(locale);
  if (cached) return cached;
  const full = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
    weekday: 'long',
    year: 'numeric',
  });
  const formatters: LocaleFormatters = {
    calendar: monthCalendar(full.resolvedOptions().calendar),
    full,
    medium: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }),
    monthYear: new Intl.DateTimeFormat(locale, {
      month: 'long',
      timeZone: 'UTC',
      year: 'numeric',
    }),
    weekdayLong: new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' }),
    weekdayShort: new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short' }),
  };
  formattersByLocale.set(locale, formatters);
  return formatters;
}

export function formatMonthYear(date: CalendarDate, locale: string): string {
  return formattersFor(locale).monthYear.format(utcInstant(date));
}

export function formatFull(date: CalendarDate, locale: string): string {
  return formattersFor(locale).full.format(utcInstant(date));
}

/** The label of a day's cell and the day number in it, from one formatting, so that both have the same
 * calendar and the same digits. */
export function formatDay(date: CalendarDate, locale: string): { label: string; number: string } {
  let label = '';
  let number = '';
  for (const { type, value } of formattersFor(locale).full.formatToParts(utcInstant(date))) {
    label += value;
    if (type === 'day') number = value;
  }
  return { label, number };
}

export function formatMedium(date: CalendarDate, locale: string): string {
  return formattersFor(locale).medium.format(utcInstant(date));
}

/** The trigger's display string for a committed range. Reuses `formatMedium` for each endpoint (the
 * same locale/UTC-pinned formatting every other display string in this file uses). */
export function formatRangeDisplay(range: CivilRange, locale: string): string {
  return `${formatMedium(range.start, locale)} – ${formatMedium(range.end, locale)}`;
}

/** The 7 weekday header names (short + long), ordered from the locale's first day of week. Generated
 * from a known reference week (2023-01-01 was a Sunday) so the labels are always locale-correct. */
export function weekdayHeaders(
  locale: string,
  firstDay: number
): ReadonlyArray<{ long: string; short: string }> {
  const { weekdayLong, weekdayShort } = formattersFor(locale);
  const headers: Array<{ long: string; short: string }> = [];
  for (let i = 0; i < 7; i += 1) {
    // 2023-01-01 (UTC) is a Sunday; offset by firstDay + i to walk the ordered week.
    const instant = new Date(Date.UTC(2023, 0, 1 + ((firstDay + i) % 7)));
    headers.push({ long: weekdayLong.format(instant), short: weekdayShort.format(instant) });
  }
  return headers;
}
