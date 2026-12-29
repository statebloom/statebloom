// Date picker: a themed calendar-grid picker, a custom element because it holds state (open/closed,
// the focused day, the displayed month). Single mode commits a `YYYY-MM-DD` string (`''` when
// cleared); range mode commits the pair `[start, end]` (`['', '']` when cleared). It declares its options
// with `declareElement()` (ADR-0041) and has the attribute form only: an authored date input submits an ISO
// date, and turning it into this picker would change what the author wrote. Rationale: packages/ui/
// DESIGN.md and the `date-picker` sections of packages/ui/README.md.
//
// Pattern: WAI-ARIA APG "Date Picker Dialog"
// (https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/examples/datepicker-dialog/). A trigger
// button opens a `role="dialog"` holding a `role="grid"` month. Each day is a focusable
// `role="gridcell"` `<td>`, as in the current APG example, so the focused element is the one that
// carries `aria-selected`, `aria-current="date"` (today) and `aria-disabled`. One day is
// `tabindex="0"` (roving tabindex). A range grid is `aria-multiselectable` and selects every day from
// start to end.
//
// Keyboard (stated for LTR). The APG grid keys; the same interaction shape as the MIT-licensed
// Base UI, Zag.js and Ark UI calendars, with no source taken from them:
//   ArrowDown / Enter / Space (trigger)  open the dialog
//   ArrowLeft / ArrowRight               previous / next day (inverted under RTL)
//   ArrowUp / ArrowDown                  previous / next week
//   Home / End                           first / last day of the week
//   PageUp / PageDown                    previous / next month
//   Ctrl+PageUp / Ctrl+PageDown          previous / next year (Shift is accepted too)
//   Enter / Space (on a day)             select, commit, close
//   Tab / Shift+Tab                      cycle through the dialog's controls, never out of it
//   Escape                               close without committing, focus the trigger
//
// Dialog containment. The popup is a modal-ish dialog as in the APG pattern: it carries
// `aria-modal="true"`, and a `keydown` listener on the dialog moves focus itself on every Tab and
// Shift+Tab, to the next or previous control in its own list, wrapping at the ends. It does not
// leave any press to the browser, whose Tab may skip the buttons (Safari's with macOS keyboard
// navigation off, #232), and it listens on the dialog so it claims the press before an enclosing
// modal's trap. While it is open, `keydown` listeners on `document` handle Escape wherever focus is (inside
// the picker, or on `<body>` after a click on the dialog's own text), before any layer around the picker, and
// pull a Tab pressed with nothing focused back into the dialog.
// The page behind it is not made inert, so a press outside still closes it, and so does focus that
// reaches an element outside the picker some other way (a `focusout` whose `relatedTarget` is
// outside).
//
// RTL note. Direction is read from the element with `resolveTextDirection(this)`.
//   1. The grid is a `<table>`, so its columns mirror through CSS `direction`.
//   2. `ArrowLeft`/`ArrowRight` invert to follow the mirrored grid. No other key inverts.
//   3. The month chevrons always render `ArrowLeft` and `ArrowRight`, the host's or the directional
//      ones below, and the icon wrapper mirrors a directional one. Do not also swap the names under
//      RTL: they would be mirrored twice.
// Icons. `Calendar`, `ArrowLeft` and `ArrowRight` come from the host's catalog where it has them when
// the picker draws, else from the glyphs here, so that a picker from plain HTML needs no catalog.
// Range mode. `mode="range"` selects it. The first pick sets the start, the second commits. Preset
// buttons are retrospective or relative shortcuts, never deadlines.
// Timezone safety. Values never pass through a local `Date`: arithmetic runs on a UTC epoch and
// formatting pins `timeZone: 'UTC'`. `new Date(string)` is never called.
// Calendars. Every date the picker holds, takes and gives is Gregorian. What it shows, and its month and
// year steps, are in the calendar of the locale (`local-calendar.ts`).
// Text entry (`text-entry`) accepts `YYYY-MM-DD` and the all-numeric date in the order and the calendar
// the locale writes it in (`20/06/2026` for `fr-FR`, `1405/3/30` for `fa-IR`), in any Unicode decimal
// digits, and rejects anything else inline; a `parse` hook replaces both. In
// range mode: [D1] two fields, one per endpoint; [D2] no separator is parsed; [D3] a partial range
// never commits; [D4] a reversed typed range is rejected, a reversed calendar pick is swapped;
// [D5] `min`/`max` apply to both endpoints, on both routes.
import { AnchorController } from '@statebloom/view/anchor';
import { announce } from '@statebloom/view/announcer';
import {
  declaredElement,
  declareElement,
  elementFactory,
  type ElementOptions,
  iconWithFallback,
  type TextOption,
} from '@statebloom/view/element';
import {
  type ConstraintViolation,
  formControl,
  formMessageSource,
  type FormSubmission,
} from '@statebloom/view/forms';
import { type ControlMessages, messageSource, type MessageSource } from '@statebloom/view/messages';
import {
  defineElement,
  html,
  ifDefined,
  nothing,
  resolveTextDirection,
  svg,
  tag as resolveTag,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view';
import { composeDescribedBy } from './aria.js';
import type { AutocompleteToken } from './autocomplete.js';
import { addDays, type CalendarDate, daysInMonth, todayCivil, utcInstant } from './civil-date.js';
import { cn } from './cn.js';
import { CONTROL_MIN_BLOCK_CLASS } from './control-size.js';
import { normalizeDigits } from './digits.js';
import { isPresentYear, monthCalendar, type MonthCalendar } from './local-calendar.js';
import { controlLocale, isLocale } from './locale.js';
import { errorDescription, fieldNotes, requiredMarker } from './field-label.js';
import { submitImplicitly } from './implicit-submit.js';
import type { DatePickerMessages } from './messages.js';
import { isSecretAutocomplete } from './secret-autocomplete.js';
import { hasCommandModifier } from './modifier-keys.js';
import { PressGuard } from './press-guard.js';
import { listenPress } from './press-start.js';
import { TARGET_SIZE_MIN_BLOCK_CLASS, TARGET_SIZE_MIN_CLASS } from './target-size.js';

// The dialog's Tab stops, in order: its native buttons (month navigation, presets, Clear) and the one
// grid day with `tabindex="0"`. The dialog's own markup is the whole population (no positive
// `tabindex`, no radio group), so a fixed selector in document order is exact;
// the overlay modules' `tabbable.ts` handles arbitrary slotted content and is not exported.
const DIALOG_TAB_STOPS = 'button:not(:disabled), [tabindex="0"]';

/** Whether `outer` is around `node`, across the shadow roots between them. */
function surrounds(outer: Node, node: Node): boolean {
  if (outer.contains(node)) return true;
  const root = node.getRootNode();
  return 'host' in root && surrounds(outer, (root as ShadowRoot).host);
}

/** The focused element as `node` sees it: in its own tree, or in the nearest one around it. The document
 * alone would name the outermost shadow host for anything inside. */
function focusedAround(node: Node): Element | null {
  const root = node.getRootNode() as Document | ShadowRoot;
  return root.activeElement ?? ('host' in root ? focusedAround(root.host) : null);
}

/** The pause between closing the dialog and announcing the chosen range, in which the trigger that focus
 * returned to is read out. VoiceOver dropped the message at 0 ms and said it at 500 ms. */
const RANGE_ANNOUNCE_DELAY_MS = 500;

/** An inclusive range of dates as `YYYY-MM-DD` texts, or `['', '']` for none. What the element holds is
 * always in order: a reversed calendar pick is swapped and a reversed typed range is refused. */
export type DateRange = readonly [start: string, end: string];

/** What a date picker holds: a `YYYY-MM-DD` text or `''`, and in range mode a {@link DateRange}. */
export type DatePickerValue = DateRange | string;

/** A neutral, non-coercive named range shortcut rendered as a button in the range dialog. Labels
 * must stay retrospective/relative (see "Range mode" in the file header), never deadline or urgency
 * framing; `date-picker.a11y.test.ts` pins the default labels. */
export interface DatePickerPreset {
  readonly label: string;
  readonly range: DateRange;
}

/** A range as two `CalendarDate`s, the internal counterpart of {@link DateRange}. Always `start <= end`
 * by construction (every site that builds one enforces it). */
interface CivilRange {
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
function parseISO(value: string): CalendarDate | null {
  const match = ISO_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (month < 0 || month > 11 || day < 1 || day > daysInMonth(year, month)) return null;
  return { day, month, year };
}

const pad = (n: number): string => String(n).padStart(2, '0');

function toISO(date: CalendarDate): string {
  return `${String(date.year).padStart(4, '0')}-${pad(date.month + 1)}-${pad(date.day)}`;
}

/** Weekday of a civil date, 0 = Sunday … 6 = Saturday (read in UTC to avoid a local-timezone shift). */
function weekday(date: CalendarDate): number {
  return utcInstant(date).getUTCDay();
}

function sameDate(a: CalendarDate, b: CalendarDate): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

// ── Range-mode helpers: the UTC-anchored arithmetic of `civil-date.ts`; a range endpoint never
// round-trips through a local `Date` any more than a single value does. ───────────────────────────
/** Chronological comparison of two civil dates: negative if `a` is before `b`, positive if after, `0`
 * if equal. Backs the reversed-pick swap (never a `start > end` range) at every mutation site. */
function compareDate(a: CalendarDate, b: CalendarDate): number {
  return utcInstant(a).getTime() - utcInstant(b).getTime();
}

const NO_RANGE: DateRange = ['', ''];

/** Parses a public range, sorted to `start <= end`. `null` for anything else, an open end too. */
function parseRange(value: unknown): CivilRange | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [start, end] = value.map((text) => (typeof text === 'string' ? parseISO(text) : null));
  if (!start || !end) return null;
  return compareDate(start, end) <= 0 ? { end, start } : { end: start, start: end };
}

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
function parseEntryText(raw: string, locale: string): CalendarDate | null {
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

/** The civil date a hook's `Date` stands for, read in the local time zone as `todayCivil` reads
 * "today". `null` for an invalid `Date`. */
function civilOfLocalDate(date: Date): CalendarDate | null {
  if (Number.isNaN(date.getTime())) return null;
  return { day: date.getDate(), month: date.getMonth(), year: date.getFullYear() };
}

/** The resolved, optional `[min, max]` window, each entry `null` when unset or unparseable. */
interface DateBounds {
  readonly max: CalendarDate | null;
  readonly min: CalendarDate | null;
}

const parseBound = (text: string | undefined): CalendarDate | null =>
  text ? parseISO(text.trim()) : null;

/** True when `date` falls outside the (inclusive) bounds. An absent bound never excludes anything. */
function outOfBounds(date: CalendarDate, bounds: DateBounds): boolean {
  if (bounds.min !== null && compareDate(date, bounds.min) < 0) return true;
  return bounds.max !== null && compareDate(date, bounds.max) > 0;
}

/** True when a range (a preset, a restored state) reaches outside the bounds at either end. An
 * unparseable one (`null`) is not "out of bounds": it is inert either way. */
function rangeOutOfBounds(range: CivilRange | null, bounds: DateBounds): boolean {
  return range !== null && (outOfBounds(range.start, bounds) || outOfBounds(range.end, bounds));
}

/** The default preset set (see "Range mode" in the file header): calm, retrospective/relative labels
 * only, pinned by `date-picker.a11y.test.ts`. Computed at render time (like
 * every other `todayCivil()` call in this file) so "today" is always current, never a stale value
 * captured once at module load. "This month" is the month the calendar of `locale` shows. */
function defaultDateRangePresets(
  text: DatePickerMessages,
  locale: string
): ReadonlyArray<DatePickerPreset> {
  const today = todayCivil();
  const monthStart = formattersFor(locale).calendar.monthStart(today);
  return [
    { label: text.today, range: [toISO(today), toISO(today)] },
    { label: text.lastDays(7), range: [toISO(addDays(today, -6)), toISO(today)] },
    { label: text.lastDays(30), range: [toISO(addDays(today, -29)), toISO(today)] },
    { label: text.thisMonth, range: [toISO(monthStart), toISO(today)] },
  ];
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
function firstDayOfWeek(locale: string): number {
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

function formattersFor(locale: string): LocaleFormatters {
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

function formatMonthYear(date: CalendarDate, locale: string): string {
  return formattersFor(locale).monthYear.format(utcInstant(date));
}

function formatFull(date: CalendarDate, locale: string): string {
  return formattersFor(locale).full.format(utcInstant(date));
}

/** The label of a day's cell and the day number in it, from one formatting, so that both have the same
 * calendar and the same digits. */
function formatDay(date: CalendarDate, locale: string): { label: string; number: string } {
  let label = '';
  let number = '';
  for (const { type, value } of formattersFor(locale).full.formatToParts(utcInstant(date))) {
    label += value;
    if (type === 'day') number = value;
  }
  return { label, number };
}

function formatMedium(date: CalendarDate, locale: string): string {
  return formattersFor(locale).medium.format(utcInstant(date));
}

/** The trigger's display string for a committed range. Reuses `formatMedium` for each endpoint (the
 * same locale/UTC-pinned formatting every other display string in this file uses). */
function formatRangeDisplay(range: CivilRange, locale: string): string {
  return `${formatMedium(range.start, locale)} – ${formatMedium(range.end, locale)}`;
}

/** The 7 weekday header names (short + long), ordered from the locale's first day of week. Generated
 * from a known reference week (2023-01-01 was a Sunday) so the labels are always locale-correct. */
function weekdayHeaders(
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

/** Build the 6×7 (42-cell) grid of civil dates covering the month that starts on `first`, starting from
 * the first-day-of-week on or before it. A fixed 6-week height keeps the dialog from resizing as the
 * month changes. */
function monthGrid(first: CalendarDate, firstDay: number): CalendarDate[] {
  const lead = (weekday(first) - firstDay + 7) % 7;
  const start = addDays(first, -lead);
  const cells: CalendarDate[] = [];
  for (let i = 0; i < 42; i += 1) {
    cells.push(addDays(start, i));
  }
  return cells;
}

// `data-[invalid]:border-destructive` gives the invalid state its destructive border without a
// conflicting plain `border-*` class: the trigger's own classes are one string, and without the
// merge entry `cn` is a plain join, so two border-color utilities would race on source order. The
// attribute variant's higher specificity wins
// deterministically when `data-invalid` is present, and the base border applies otherwise.
// `forced-colors:data-[invalid]:border-dashed`: `border-destructive` is color-only and collapses
// under forced colors (the same reasoning as `input.ts`'s `border-dashed`).
// The variant keys off `data-invalid`, not `aria-invalid`. ADR-0008 §5 makes `data-invalid`
// the one authored styling seam and keeps ARIA an accessibility-tree channel only. This is a
// correctness requirement: validity reflected through `internals.ariaInvalid` sets the
// accessibility-tree semantic without writing a DOM attribute, so an `aria-[invalid=true]:` variant
// would not match and the forced-colors affordance would be lost with it. Both channels are emitted
// together from one derivation (see `#triggerTemplate` / `#entryTemplate` / `#rangeEntryTemplate`)
// so they cannot drift.
// SC 1.4.12 (Text Spacing, AA): the trigger's height is a minimum. It is a `<button>` whose child is
// flowed text: the formatted date, or for the range trigger a longer "Jun 20, 2026 – Jun 26, 2026"
// string, which wraps to a second line at 320px with the text-spacing overrides.
const triggerBase =
  'sb:font-[family-name:inherit] sb:flex sb:w-full sb:items-center sb:justify-between sb:gap-2 sb:rounded-control sb:border sb:border-border-control sb:data-[invalid]:border-destructive sb:forced-colors:data-[invalid]:border-dashed sb:bg-surface sb:text-app-fg sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring sb:disabled:cursor-not-allowed sb:disabled:opacity-50';
// `size`: the height of `control-size.ts`, and `input.ts`'s padding and type size (16px type below `md`,
// `text-sm` from `md` up for `sm` and `md`, `text-base` throughout for `lg`: iOS Safari zooms on a
// focused field under 16px), so a date picker lines up with the inputs beside it. They are copied
// rather than imported, since `input.ts` pulls in the form-associated base and the addon markup, which
// a date picker does not otherwise load. The three maps apply to the trigger button, whose text can
// wrap and keeps some block padding, to the text-entry `<input>` and to the icon-only trigger beside it.
const triggerSizes: Record<DatePickerSize, string> = {
  sm: `${CONTROL_MIN_BLOCK_CLASS.sm} sb:px-3 sb:py-0.5 sb:text-base sb:md:text-sm`,
  md: `${CONTROL_MIN_BLOCK_CLASS.md} sb:px-3 sb:py-1 sb:text-base sb:md:text-sm`,
  lg: `${CONTROL_MIN_BLOCK_CLASS.lg} sb:px-4 sb:py-1.5 sb:text-base`,
};
const entryInputSizes: Record<DatePickerSize, string> = {
  sm: `${CONTROL_MIN_BLOCK_CLASS.sm} sb:px-3 sb:py-0.5 sb:text-base sb:md:text-sm`,
  md: `${CONTROL_MIN_BLOCK_CLASS.md} sb:px-3 sb:py-0.5 sb:text-base sb:md:text-sm`,
  lg: `${CONTROL_MIN_BLOCK_CLASS.lg} sb:px-4 sb:py-0.5 sb:text-base`,
};
/** The glyph on the trigger, in both of its forms. */
const calendarIcon = (): TemplateResult =>
  iconWithFallback(
    'Calendar',
    svg`<rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />`,
    { size: 'sm' }
  );

const entryTriggerSizes: Record<DatePickerSize, string> = {
  sm: `${CONTROL_MIN_BLOCK_CLASS.sm} sb:min-w-[max(var(--sb-control-sm,2rem),var(--sb-target-min,24px))]`,
  md: `${CONTROL_MIN_BLOCK_CLASS.md} sb:min-w-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))]`,
  lg: `${CONTROL_MIN_BLOCK_CLASS.lg} sb:min-w-[max(var(--sb-control-lg,3rem),var(--sb-target-min,24px))]`,
};
// Text-entry mode uses two strings rather than `triggerBase`, because the two controls have
// different jobs: the `<input>` carries the value and grows, the trigger is a square icon-only
// control beside it.
//
// `entryInputBase` matches `input.ts`'s shape,
// and the invalid channels are `border-2 border-destructive` + `forced-colors:border-dashed` (a
// color-only distinction collapses under forced colors, `border-style` does not). It reaches them
// through the same `data-[invalid]:` attribute variant as `triggerBase`, for the reason documented
// there: this file's `cx` is a plain join, so two competing plain `border-*` utilities would race on
// generated-CSS source order, while the attribute variant's higher specificity wins deterministically.
// `min-w-0 flex-1` (not `w-full`) keeps the field shrinking inside its flex row instead of pushing
// the trigger past the viewport at 320px: a flex item's default `min-width: auto` floors at its
// content width, which would push the page past 320px (`pnpm check:gallery` fails a page that
// scrolls horizontally at 320 CSS px in the light theme).
const entryInputBase =
  'sb:font-[family-name:inherit] sb:min-w-0 sb:flex-1 sb:rounded-control sb:border sb:border-border-control sb:bg-surface sb:text-app-fg sb:placeholder:text-text-soft sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring sb:disabled:cursor-not-allowed sb:disabled:opacity-50 sb:data-[invalid]:border-2 sb:data-[invalid]:border-destructive sb:forced-colors:data-[invalid]:border-dashed';
// A range endpoint's `<input>` sits inside a block-level wrapper carrying its own `<label>`,
// not directly in the flex row, so `entryInputBase`'s `flex-1` has nothing to act on there — `w-full`
// is what makes the field fill its wrapper. The `min-w-0` in the base is still load-bearing: it is
// the WRAPPER's `flex-1 min-w-0` that lets two fields plus the trigger shrink instead of pushing the
// page past 320px (the reflow failure `pnpm check:gallery` checks for in the light theme).
const rangeEntryInputBase = `${entryInputBase} sb:w-full`;
// The endpoint wrapper uses `grow basis-40` with `flex-wrap` on the row rather than `flex-1`. With
// two fields sharing one row inside `max-w-sm`, a 320px viewport leaves each field ~96px, and under
// the SC 1.4.12 overrides (0.12em letter-spacing, 0.16em word-spacing) a `YYYY-MM-DD` value needs
// 115px, so it clips horizontally (no automated check in this repository applies these overrides). A
// 10rem basis with wrapping lets the pair reflow onto two lines when the row cannot hold them, so
// each field gets most of the container instead of half of a too-small one. `grow`/`basis-*` are
// separate CSS properties (unlike `flex-1`, which is the `flex` shorthand and would fight `basis-*`
// on generated-CSS source order, the same plain-join `cx` hazard `triggerBase` documents above).
// `min-w-0` defeats the flex item's `min-width: auto` content floor, which keeps the page from
// overflowing 320px even before the wrap point.
const rangeEntryFieldBase = 'sb:min-w-0 sb:grow sb:basis-40';
// The trigger is a square at the height of the field. `shrink-0` keeps it when the field beside it is
// squeezed.
const entryTriggerBase =
  'sb:font-[family-name:inherit] sb:inline-flex sb:shrink-0 sb:items-center sb:justify-center sb:rounded-control sb:border sb:border-border-control sb:bg-surface sb:text-app-fg sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring sb:disabled:cursor-not-allowed sb:disabled:opacity-50';
// `fixed m-0` are the position and margin `AnchorController` writes through the CSSOM once it
// places the dialog, as classes rather than a `style` attribute, which a strict CSP blocks.
const dialogBase =
  'sb:fixed sb:m-0 sb:z-overlay sb:w-72 sb:rounded-control sb:border sb:border-border sb:bg-surface sb:p-3 sb:text-sm sb:text-app-fg sb:shadow-overlay';
// The month-nav chevron buttons. Two accessibility criteria bear on this one size, and they resolve
// differently:
//
//   SC 1.4.12 (Text Spacing, AA): out of scope. The buttons hold a single icon glyph (an SVG child)
//   and no text content, so a text-spacing override has nothing to act on and a fixed `h-7 w-7`
//   carries no clipping risk.
//
//   SC 2.5.8 (Target Size (Minimum), AA): applies. `h-7 w-7` is 28px at the default `--spacing` and
//   22.4px at compact density, so the size stays and `target-size.ts`'s floor goes underneath it.
// Both axes here: the chevrons are square icon-only shells, so neither dimension has a text label
// whose content floor an explicit `min-*` could displace (see target-size.ts's header).
// `bg-transparent` on every popup button below: without a CSS reset (the island stylesheet ships
// none) a `<button>` keeps the browser's own button face, which is mid-grey under a dark
// `color-scheme` and puts the muted text below 4.5:1. `border-0` is the same reset for the border:
// the browser's default is a 2px outset frame that the island stylesheet does not remove.
const navButtonBase = `sb:font-[family-name:inherit] sb:inline-flex sb:h-7 sb:w-7 ${TARGET_SIZE_MIN_CLASS} sb:items-center sb:justify-center sb:rounded-control sb:border-0 sb:bg-transparent sb:p-0 sb:text-text-muted sb:transition-colors sb:duration-fast sb:ease-standard sb:hover:bg-surface-muted sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring`;
// `accent-strong`/`accent-contrast` (the `accent` tone of `button()`) is the AA-verified filled-accent
// pairing in every theme `catppuccin-contrast.node.test.ts` covers (light, dark, high-contrast,
// dark-high-contrast and the four Catppuccin flavors).
//
// `data-[today]`: weight alone (`font-semibold`) is hard to read at a glance and invisible once a day
// is also `data-[selected]`, since bold digits sit on the same accent fill either way. Today therefore
// also gets a neutral boundary in `--sb-border-control` (the ≥3:1 interactive-boundary gray, used the same
// way by `button.ts`'s `subtle` variant and the `input.ts`/`slider.ts` borders). It is
// `border`/`border-border-control`, not a `ring-*` utility: `ring-1`'s
// `--tw-ring-shadow`/`--tw-ring-color` custom properties are the same slot
// `focus-visible:ring-focus focus-visible:ring-focus-ring` (below) writes to, and Tailwind's generated
// stylesheet places `data-[today]:ring-*` after `focus-visible:ring-*` (verified by compiling this
// file's candidates through `tailwindcss`'s `getClassOrder`/`candidatesToCss`). When roving focus
// lands on today's cell, a decorative ring would win the box-shadow property and discolor the focus
// indicator. `border` is a different CSS property from both `box-shadow` (ring) and
// `focus:outline-hidden`'s `outline-style`, so it cannot contend with either regardless of
// generated-CSS order, and no `!important` is needed (the house style recorded in the sibling
// `override-contract.node.test.ts`: "no `!important`, no reliance on fragile generated-CSS source order").
// It is also a separate property from `data-[selected]`'s `bg-[color:var(--sb-accent-strong)]` fill, so a
// day that is both today and selected shows the fill with the neutral border around it.
//
// `data-[in-range]`: the in-between days of a committed range use the accent-soft token pair `dayBase`
// uses for `hover:`, never `data-[selected]`'s accent-strong fill, which is reserved for the two
// endpoints. An in-range day and a selected endpoint are mutually exclusive per day (see
// `#dialogTemplate`'s `isInRange`, strictly between `start`/`end`), so the two variants never compete
// for the same cell.
//
// `forced-colors:data-[selected]:…` / `data-[in-range]:…`: `data-[selected]`'s only signal is
// `bg-[color:var(--sb-accent-strong)]`, a raw color that forced-colors mode overrides like every other
// author background. `data-[today]`'s `border-border-control` collapses to the same system border, so
// without more the two states would be indistinguishable from each other and from a plain day.
// `outline` + `Highlight` (a SystemColor keyword the UA leaves alone) is layered on `data-[selected]`
// only; it does not touch `border-style`, so it cannot be confused with `data-[today]`'s border.
// `data-[in-range]` gets `underline`, a third independent channel, since a run of in-range days
// between two `Highlight`-outlined endpoints needs its own signal.
//
// Height and width on a table cell: the cell is the day itself (it takes focus), and CSS table layout
// treats them as floors, so the cell still grows when SC 1.4.12 text spacing widens a two-digit number.
// Only the height has the target floor: seven columns of 44px are wider than the popup. The grid uses
// `border-separate border-spacing-0`, so today's border and the rounded corners stay per cell.
//
// `data-[disabled]`: a day outside an optional `min`/`max` window. It renders `text-text-muted` rather
// than an `opacity-50` fade: an opacity-faded disabled control is a real contrast problem that
// axe-core does not measure once `aria-disabled="true"` is present. The
// cell also carries `aria-disabled="true"` (accessibility tree) alongside the `data-*` styling seam,
// the ADR-0008 pairing the rest of this file uses.
// `forced-colors:data-[disabled]:line-through`: `text-text-muted` is color-only and collapses under
// forced colors, so the disabled signal needs its own non-color channel. `text-decoration-line` is
// unused by every other day state here (`data-[in-range]`'s `underline` is the only other decoration,
// and an in-range day is inside the window by definition, so the two never co-occur).
const dayBase =
  'sb:h-[max(calc(var(--spacing)*8),var(--sb-target-min,24px))] sb:w-8 sb:rounded-control sb:p-0 sb:text-center sb:text-app-fg sb:transition-colors sb:duration-fast sb:ease-standard sb:hover:bg-accent-soft sb:hover:text-accent-soft-text sb:focus:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:data-[outside]:text-text-soft sb:data-[today]:font-semibold sb:data-[today]:border sb:data-[today]:border-border-control sb:data-[selected]:bg-[color:var(--sb-accent-strong)] sb:data-[selected]:text-[color:var(--sb-accent-contrast)] sb:data-[in-range]:bg-accent-soft sb:data-[in-range]:text-accent-soft-text sb:data-[disabled]:cursor-not-allowed sb:data-[disabled]:text-text-muted sb:data-[disabled]:hover:bg-transparent sb:forced-colors:data-[selected]:outline sb:forced-colors:data-[selected]:outline-2 sb:forced-colors:data-[selected]:[outline-color:Highlight] sb:forced-colors:data-[in-range]:underline sb:forced-colors:data-[disabled]:line-through';

// The messages about a refused entry are factual and free of "must", deadline or urgency framing.
const datePickerText: MessageSource<DatePickerMessages & ControlMessages> =
  /* @__PURE__ */ messageSource(
    {
      datePicker: {
        chooseDate: 'Choose date',
        clear: 'Clear',
        end: 'End',
        formatHint: 'Use the format YYYY-MM-DD (for example 2026-06-20).',
        incompleteRange: 'Enter both a start and an end date.',
        invalidFormat: 'Enter a date in the format YYYY-MM-DD.',
        invalidValue: 'Invalid',
        lastDays: (days) => `Last ${days} days`,
        nextMonth: 'Next month',
        outOfRange: ({ max, min }) => {
          if (min === null) return `Enter a date on or before ${max}.`;
          return max === null
            ? `Enter a date on or after ${min}.`
            : `Enter a date between ${min} and ${max}.`;
        },
        placeholder: 'YYYY-MM-DD',
        previousMonth: 'Previous month',
        rangeSelected: (start, end) => `Selected range: ${start} to ${end}`,
        reversedRange: 'Enter an end date on or after the start date.',
        start: 'Start',
        thisMonth: 'This month',
        today: 'Today',
      },
    },
    formMessageSource
  );

/** What `<sb-date-picker>` and `datePicker()` take. */
export const datePickerDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:block',
  props: {
    /** The visible label of the picker, and its name. In range text entry it names the group of the two
     * fields. */
    label: { type: 'string' },
    /** Hides `label` visually and keeps it as the accessible name. */
    hideLabel: false,
    /** Ids of the elements that name the picker, in place of `label`. */
    labelledby: { type: 'string' },
    /** Ids of elements that describe the picker. */
    describedby: { type: 'string' },
    /** Help that is always there, under the picker and in its description. */
    hint: { type: 'string' },
    /** Shown while `invalid` is set and the picker has nothing to say about typed text itself. */
    errorMessage: { type: 'string' },
    /** Marks the picker as invalid. The page decides when. The trigger is a button, which takes no
     * `aria-invalid`, so its description carries `errorMessage` or the `invalidValue` message. */
    invalid: false,
    /** The name the form submits the date under. A range submits `{name}-start` and `{name}-end`. */
    name: { default: '', reflect: true },
    /** The date as `YYYY-MM-DD` or `''`, and `[start, end]` or `['', '']` for a range. One that does not
     * exist, such as `2026-02-31`, is none. The attribute, or `value-start` and `value-end` for a range,
     * sets `defaultValue`, which a form reset restores. */
    value: {
      default: '',
      defaultProperty: 'defaultValue',
      pairAttributes: ['value-start', 'value-end'],
    },
    /** The form needs a date here. Shows a ` *` after the label. */
    required: { default: false, reflect: true },
    disabled: { default: false, reflect: true },
    /** One date, or a range with a start and an end. */
    mode: { type: ['range', 'single'], default: 'single' },
    /** The first date that can be chosen, as `YYYY-MM-DD`. Earlier days cannot be picked, and typed ones
     * are refused. A `value` before it is kept and makes the form invalid. */
    min: { type: 'string' },
    /** The last date that can be chosen; see `min`. */
    max: { type: 'string' },
    /** The language of month and day names, the calendar, its digits, the first day of the week and the
     * order typed dates are read in. `fa-IR` shows Persian months and `fa-IR-u-ca-gregory` Gregorian ones;
     * the value is Gregorian in both. Default: `messageLocale` of the message catalog, else the
     * browser's. */
    locale: { type: 'string', validate: isLocale },
    /** Height, padding and type size of the trigger and the fields: 32, 40 or 48 pixels high. */
    size: { type: ['sm', 'md', 'lg'], default: 'md' },
    /** Shown in an empty text field. Default: the `placeholder` message. The accepted format is always in
     * the text under the field, because a placeholder goes as soon as typing starts. */
    placeholder: { type: 'string' },
    /** What the browser may fill in to the text fields, such as `bday`. A password, one-time code or
     * payment card token also leaves the picker empty after the user goes Back. */
    autocomplete: { type: 'string' } as TextOption<AutocompleteToken>,
    /** Adds a text field, or two for a range, beside a calendar button. A field reads `YYYY-MM-DD` and the
     * numeric date in the order and the calendar `locale` writes it in (`20/06/2026` for `fr-FR`), in any
     * decimal digits. */
    textEntry: false,
    /** The label of the start field of a range. Default: the `start` message. */
    startLabel: { type: 'string' },
    /** The label of the end field of a range. Default: the `end` message. */
    endLabel: { type: 'string' },
  },
  properties: {
    /** The buttons under a range calendar. Default: today, the last 7 and 30 days and this month. `[]`
     * shows none. */
    presets: undefined as readonly DatePickerPreset[] | undefined,
    /** Reads typed text in place of the picker: returns the date it means, or `null` to refuse it. The
     * `Date` is read in the local time zone, so build it from its parts (`new Date(2026, 5, 20)`):
     * `new Date('2026-06-20')` is the day before west of Greenwich. `min` and `max` still
     * apply. */
    parse: undefined as ((text: string) => Date | null) | undefined,
  },
  events: { input: 'native', change: 'native' },
  formValue: 'value',
  messages: datePickerText,
  rootClass: true,
  // The first one is the field in text entry. A click on the trigger would open the calendar.
  control: { labelClick: 'focus', rendered: '[data-dp-input], [data-dp-trigger]' },
});

/** The control sizes of the date picker's trigger and text-entry fields: the `sm | md | lg` scale
 * every sized control uses. */
export type DatePickerSize = ElementOptions<typeof datePickerDeclaration>['size'];

/** Which endpoint of a typed range a state refers to. */
type RangeEndpoint = 'end' | 'start';

/** Why a typed endpoint was refused. `'missing'` is the half-entered case (D3 in the file header) and
 * is only raised on an explicit commit; the other two are raised on either commit route. */
type EntryErrorKind = 'format' | 'missing' | 'range';

/** The refusal state of the last typed-range commit attempt. `reversed` is a pair-level fault (both
 * endpoints parsed and are in bounds, but `start > end`), so it never coexists with a per-endpoint
 * kind and describes both fields rather than either one (D4 in the file header). */
interface RangeEntryError {
  readonly end: EntryErrorKind | null;
  readonly reversed: boolean;
  readonly start: EntryErrorKind | null;
}

let datePickerSeq = 0;

/** The name of the picker, as `aria-label` and `aria-labelledby` carry it. */
interface PickerName {
  readonly label: string | undefined;
  readonly labelledby: string | undefined;
}

/**
 * `<sb-date-picker>`: a button that opens a calendar, with text fields beside it when `text-entry` is
 * set. The file header has its keys.
 *
 * ```html
 * <sb-date-picker label="Due" name="due" value="2026-06-20" text-entry></sb-date-picker>
 * <sb-date-picker label="Stay" name="stay" mode="range"></sb-date-picker>
 * ```
 *
 * It submits the date under `name` (a range as `{name}-start` and `{name}-end`) and fires `input` and
 * `change` when a date was picked, typed or cleared. Writing the `value` it already has keeps text the
 * user has not finished; any other `value` replaces it.
 */
export class DatePickerElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(datePickerDeclaration))
{
  readonly #baseId = `sb-date-picker-${(datePickerSeq += 1)}`;
  /** The picker's name, for the validity message. */
  #name = '';
  /** Set for good once `autocomplete` named a secret, as in `input.ts`. */
  #secret = false;
  #open = false;
  /** The value the texts below belong to. Another one, from the host or a reset, replaces them. */
  #held = '';
  /** The first-picked day of an in-progress two-click range selection; null when no pick is pending.
   * Range mode only. */
  #rangeAnchor: CalendarDate | null = null;
  /** The roving-focus day; also implies the displayed month. Null while closed (computed on open). */
  #focused: CalendarDate | null = null;
  /** Applied once after the next render: move focus to the focusable grid day (used on open + nav). */
  #focusGridPending = false;
  /** Typed-entry buffer: the raw text the user has typed since the last commit, or `null` when
   * the field simply mirrors the committed value. Never a parsed date — rejected text stays here
   * verbatim so the user can correct it rather than having it rewritten for them. */
  #entryDraft: string | null = null;
  /** Which rejection (if any) the last typed-entry commit attempt produced. */
  #entryError: 'format' | 'range' | null = null;
  /** Typed-range buffers: the range-mode counterparts of `#entryDraft`, one per endpoint.
   * Same rule: rejected text stays here verbatim so the user can correct it. */
  #rangeStartDraft: string | null = null;
  #rangeEndDraft: string | null = null;
  /** The refusal state of the last typed-range commit attempt, or `null` when there is none. */
  #rangeEntryError: RangeEntryError | null = null;
  /** Whether `min` or `max` changed, so that a date refused for them has to be read again. */
  #limitsChanged = false;
  readonly #press = new PressGuard(this);
  #stopPresses: (() => void) | undefined;
  /** Whether the message of a new error waits for a press to end. The validity has it at once. */
  #hushed = false;
  /** The range announcement that waits for focus to be back on the trigger. */
  #rangeAnnouncement: ReturnType<typeof setTimeout> | undefined;

  readonly #anchor = new AnchorController(null, {
    floating: () => this.querySelector<HTMLElement>('[data-dp-dialog]'),
    offset: 4,
    placement: 'bottom-start',
    reference: () => this.querySelector<HTMLElement>('[data-dp-trigger]'),
  });

  /** The anchor watches the dialog from the render that shows it until it closes. */
  #anchored = false;

  public constructor() {
    super();
    this.addEventListener('focusout', this.#onFocusout);
  }

  /** `'date'`, as on the native control. */
  public get type(): 'date' {
    return 'date';
  }

  get #isRange(): boolean {
    return this.mode === 'range';
  }

  /** The chosen date, or `null` for none and in range mode. */
  get #date(): CalendarDate | null {
    const { value } = this;
    return typeof value === 'string' ? parseISO(value) : null;
  }

  /** The chosen range, or `null` for none and in single mode. */
  get #range(): CivilRange | null {
    return parseRange(this.value);
  }

  get #bounds(): DateBounds {
    return { max: parseBound(this.max), min: parseBound(this.min) };
  }

  /** The value as the mode reads it. One of the other mode gives the default. */
  protected override constrainOption(name: string, value: unknown): unknown {
    if (name !== 'value' && name !== 'defaultValue') return value;
    const range = this.#isRange;
    if (range && Array.isArray(value)) {
      const civil = parseRange(value);
      return civil === null ? NO_RANGE : [toISO(civil.start), toISO(civil.end)];
    }
    if (!range && typeof value === 'string') return parseISO(value) === null ? '' : value;
    if (name === 'value') return this.defaultValue;
    return range ? NO_RANGE : '';
  }

  protected override optionChanged(name: string): void {
    const held = String(this.value);
    if (held !== this.#held || name === 'mode' || name === 'textEntry') {
      this.#held = held;
      this.#dropEntry();
      this.#closeDialog(false);
    }
    if (name === 'min' || name === 'max') this.#limitsChanged = true;
    if (this.isActive) this.syncForm();
  }

  protected override updated(): void {
    this.#held = String(this.value);
    this.#restoreEntryText();
    this.syncForm();
    if (this.#open && !this.#anchored) {
      this.#anchored = true;
      this.#anchor.start();
    }
    if (this.#focusGridPending) {
      this.#focusGridPending = false;
      const day = this.querySelector<HTMLElement>('[data-dp-day][tabindex="0"]');
      day?.focus();
      // Chromium and Firefox leave a day that shows in part where it is when it gets focus.
      // Not before the calendar has its place: that would scroll the page.
      if (day?.closest('[data-dp-dialog][data-placement]')) {
        day.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
    // After the render and not in the write of `min`: the page may be in the middle of its own render, and
    // a commit fires events. Until then the refusal stands, so nothing older is submitted.
    if (this.#limitsChanged && !this.isDisabled()) {
      this.#limitsChanged = false;
      this.#retryRefusedDate();
    }
  }

  /** Commit the typed text again when it was refused for limits that have changed. */
  #retryRefusedDate(): void {
    const { end, start } = this.#rangeEntryError ?? {};
    const kinds = [this.#entryError, start, end];
    if (kinds.includes('range')) this.#commitTyped(kinds.includes('missing'));
  }

  /** Forget what the user has not finished: typed text and its errors, and a first pick of a range. */
  #dropEntry(): void {
    this.#rangeAnchor = null;
    this.#entryDraft = null;
    this.#entryError = null;
    this.#rangeStartDraft = null;
    this.#rangeEndDraft = null;
    this.#rangeEntryError = null;
  }

  public override disconnectedCallback(): void {
    // A move/reconnect ends the gesture (as for menu/popover): close without focus restore, so the
    // reconnect renders closed rather than open with no outside-click listener or anchor.
    this.#closeDialog(false);
    this.#press.unwatch();
    super.disconnectedCallback();
  }

  /**
   * Enter in a text entry: the field has already committed in place, so the keypress is not
   * allowed to reach implicit submission with unparsed text. Once the commit was accepted the
   * calendar closes and the owning form is submitted here through its default button, which is what Enter
   * does in every other text field; a rejected entry keeps the form from submitting and shows its inline
   * error.
   */
  #submitAfterCommit(accepted: boolean): void {
    if (!accepted) return;
    this.#closeDialog(false);
    submitImplicitly(this.form);
  }

  #locale(): string {
    return controlLocale(this.locale);
  }

  /** A typed date's meaning: the `parse` hook's answer when there is one (its `Date` read in the
   * local time zone), else `YYYY-MM-DD` or the numeric date in the locale's order and calendar. */
  #parseEntry(raw: string): CalendarDate | null {
    const { parse } = this;
    if (parse) {
      const date = parse(raw.trim());
      return date ? civilOfLocalDate(date) : null;
    }
    return parseEntryText(raw, this.#locale());
  }

  /** The date of a field that shows `text`. `held` is the text the picker wrote there itself: it stays the
   * date it was made from, since a `parse` hook or the locale's calendar may refuse it. */
  #readEntry(text: string, held: unknown): CalendarDate | null {
    return text === held ? parseISO(text) : this.#parseEntry(text);
  }

  #openDialog(): void {
    if (this.#open || this.isDisabled()) return;
    this.#open = true;
    this.#seedRangeAnchorFromTypedStart();
    this.#focused = this.#rangeAnchor ?? this.#range?.start ?? this.#date ?? todayCivil();
    this.#stopPresses = listenPress(document, this.#onOutsidePointer, true);
    document.addEventListener('keydown', this.#onDocumentEscape, true);
    document.addEventListener('keydown', this.#onDocumentKeydown);
    this.#focusGridPending = true;
    this.requestUpdate();
  }

  #closeDialog(restoreFocus: boolean): void {
    if (!this.#open) return;
    this.#open = false;
    this.#focused = null;
    this.#focusGridPending = false;
    // A pending (anchor-only) range pick does not survive a close: Escape/outside-click cancels it,
    // as single mode discards an uncommitted focus move. The next open always starts fresh.
    this.#rangeAnchor = null;
    this.#stopPresses?.();
    document.removeEventListener('keydown', this.#onDocumentEscape, true);
    document.removeEventListener('keydown', this.#onDocumentKeydown);
    this.#anchored = false;
    this.#anchor.stop();
    this.requestUpdate();
    if (restoreFocus) this.querySelector<HTMLElement>('[data-dp-trigger]')?.focus();
  }

  /** A picked day (a click, or Enter and Space in the grid): the date, or one end of a range. */
  #selectDay(date: CalendarDate): void {
    // A disabled picker commits nothing, even from a dialog that was open when it was disabled.
    if (this.isDisabled()) return;
    // An out-of-bounds day is inert: the dialog stays open so the user can pick again, as if they
    // had clicked the gap between cells. Nothing is committed and nothing is clamped to the nearest
    // in-bounds date (that would be a different date than the one they clicked).
    if (outOfBounds(date, this.#bounds)) return;
    if (this.#isRange) this.#selectRangeDay(date);
    else this.#commit(toISO(date));
  }

  /**
   * The one path of every choice: a picked day, a preset, typed text and Clear. It reports `input` and
   * `change` unless this is the value already held. A choice made in the calendar closes it and gives focus
   * back first, so that a listener finds the picker settled. `typed` text leaves both alone: the user may
   * be on the way to another control or into the calendar, and {@link #onFocusout} closes it when they leave
   * the picker.
   */
  #commit(next: DatePickerValue, typed = false): void {
    const changed = String(next) !== this.#held;
    const wasOpen = this.#open;
    // Before the write, which would take it for the host's.
    this.#held = String(next);
    this.#dropEntry();
    this.value = next;
    this.requestUpdate();
    if (!typed) this.#closeDialog(true);
    if (changed) {
      this.emit('input');
      this.emit('change');
    }
    clearTimeout(this.#rangeAnnouncement);
    // What is spoken is the range now held: a listener may have written another one, or none. The
    // dialog's own live region leaves with it, so the commit is spoken here (#49). Focus goes back to the
    // trigger when it closes, and what a screen reader says about that drops an announcement made in the
    // same moment (#456).
    const range = this.#range;
    if (range === null) return;
    const message = this.#rangeMessage(range);
    if (wasOpen) {
      this.#rangeAnnouncement = setTimeout(() => announce(message), RANGE_ANNOUNCE_DELAY_MS);
    } else {
      announce(message);
    }
  }

  /** The text the entry field shows: the user's in-flight draft, else the committed value. */
  #entryValue(): string {
    return this.#entryDraft ?? String(this.value);
  }

  readonly #onEntryInput = (event: Event): void => {
    event.stopPropagation();
    this.#entryDraft = (event.currentTarget as HTMLInputElement).value;
    // Calm feedback: an error is raised at commit time and retracted the moment the user resumes
    // typing, never raised keystroke by keystroke while a value is still half-entered.
    if (this.#entryError !== null) {
      this.#entryError = null;
      this.syncForm();
      this.requestUpdate();
    }
  };

  /** Leaving a field is an implicit commit; it never raises the half-entered message (D3). */
  readonly #onEntryChange = (event: Event): void => {
    event.stopPropagation();
    this.#commitTyped(false);
  };

  /** Commit what the fields of this mode show; see {@link #commitRangeEntry} for `explicit`. */
  #commitTyped(explicit: boolean): boolean {
    return this.#isRange ? this.#commitRangeEntry(explicit) : this.#commitEntry();
  }

  readonly #onEntryKeydown = (event: KeyboardEvent): void => {
    // Enter confirming an IME candidate is not a commit: the text is still being composed. WebKit sends
    // it after `compositionend`, so `isComposing` is already false and only the key code tells.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      // Commit in place rather than letting the keypress reach an enclosing form's implicit submit
      // with text that may not have been parsed yet.
      event.preventDefault();
      this.#submitAfterCommit(this.#commitTyped(true));
      return;
    }
    // Alt+ArrowDown opens the calendar from the field (the WAI-ARIA combobox convention). A plain
    // ArrowDown is left alone: inside a text field it moves the caret, and taking it would break
    // ordinary editing. The text is committed first: the calendar opens on it, and the `change` the field
    // fires when focus moves into the calendar finds nothing left to do.
    if (event.key === 'ArrowDown' && event.altKey) {
      event.preventDefault();
      this.#commitTyped(false);
      this.#openDialog();
    }
  };

  /**
   * Parse and commit the typed draft. Called on Enter, on Alt+ArrowDown and on the field's native
   * `change` (i.e. leaving the field after editing). A no-op when nothing has been typed since the last
   * commit. Returns whether the field now holds an accepted value (or none): `false` when the typed
   * text was rejected.
   */
  #commitEntry(): boolean {
    const draft = this.#entryDraft;
    if (draft === null) return this.#entryError === null;
    const raw = draft.trim();
    if (raw === '') {
      this.#commit('', true);
      return true;
    }
    const parsed = this.#readEntry(raw, this.value);
    if (parsed && !outOfBounds(parsed, this.#bounds)) {
      this.#commit(toISO(parsed), true);
      return true;
    }
    this.#entryError = parsed ? 'range' : 'format';
    this.#refuse();
    return false;
  }

  /** Report typed text that was refused: to the form now, and on screen after a press that took the focus,
   * see `press-guard.ts`. */
  #refuse(): void {
    if (this.isActive) this.syncForm();
    this.#hushed = this.#press.pressed;
    this.#press.afterPress(() => {
      this.#hushed = false;
      this.requestUpdate();
    });
  }

  readonly #onEntryFocus = (): void => this.#press.watch();
  readonly #onEntryBlur = (): void => this.#press.unwatch();

  /** The page's own message, shown while the picker has no verdict of its own. */
  #pageMessage(): string | null {
    return this.invalid && this.errorMessage ? this.errorMessage : null;
  }

  /** The message for the picker's own refusal of typed text (single or range), or `null` when the last
   * typed commit was accepted or nothing was typed. Shared by the inline message and form validity. */
  #rejectionMessage(): string | null {
    const error = this.#rangeEntryError;
    if (error === null) return this.#errorMessage(this.#entryError);
    if (error.reversed) return this.text.reversedRange;
    return this.#errorMessage(error.start) ?? this.#errorMessage(error.end);
  }

  /** The out-of-window message, with the locale-formatted bounds. */
  #outOfRangeMessage(): string {
    const { max, min } = this.#bounds;
    // The page can take the limits away from under a refused date.
    if (max === null && min === null) return this.text.invalidFormat;
    const locale = this.#locale();
    return this.text.outOfRange({
      max: max && formatMedium(max, locale),
      min: min && formatMedium(min, locale),
    });
  }

  /** The two-click range flow: the first pick sets `#rangeAnchor` and leaves the dialog open; the
   * second pick commits the range (swapped into order if picked in reverse). A pick after a completed
   * range (the dialog necessarily reopened, since `#rangeAnchor` is cleared on close) always starts a
   * new range. */
  #selectRangeDay(date: CalendarDate): void {
    const anchor = this.#rangeAnchor;
    if (!anchor) {
      // The committed range stays in place until a second pick replaces it: cancelling (Escape /
      // outside click) must leave the displayed and submitted range untouched.
      // In typed-entry mode a first pick also settles the start field's text, so the two routes
      // stay visibly in step: the pending anchor and a typed-but-uncommitted start are the same
      // state, reached from different directions. Stale drafts are dropped so the fields mirror what
      // the calendar shows rather than text the user abandoned.
      this.#dropEntry();
      this.#rangeAnchor = date;
      this.#focused = date;
      this.syncForm();
      this.requestUpdate();
      return;
    }
    // D4: the calendar swaps a reversed pick, unlike typed text. "The swap follows the gesture that
    // supplies the second endpoint": a click carries no ordering intent and rewrites no text the
    // user authored.
    const [start, end] = compareDate(anchor, date) > 0 ? [date, anchor] : [anchor, date];
    this.#commit([toISO(start), toISO(end)]);
  }

  /** The "Selected range" sentence for a committed range, in the picker's locale. */
  #rangeMessage(range: { readonly end: CalendarDate; readonly start: CalendarDate }): string {
    const locale = this.#locale();
    return this.text.rangeSelected(formatFull(range.start, locale), formatFull(range.end, locale));
  }

  #selectPreset(preset: DatePickerPreset): void {
    const range = parseRange(preset.range);
    if (this.isDisabled() || !range || rangeOutOfBounds(range, this.#bounds)) return;
    this.#commit([toISO(range.start), toISO(range.end)]);
  }

  /** The text a range endpoint's field shows: the user's in-flight draft, else what the picker writes. */
  #rangeEntryValue(endpoint: RangeEndpoint): string {
    const draft = endpoint === 'start' ? this.#rangeStartDraft : this.#rangeEndDraft;
    return draft ?? this.#heldText(endpoint);
  }

  /** What the picker writes in a range endpoint's field: a pending calendar anchor (start field only;
   * D3), else the committed endpoint. */
  #heldText(endpoint: RangeEndpoint): string {
    // A pending calendar anchor outranks the committed range it is about to replace: the start field
    // shows the anchor and the end field waits for the second pick.
    const anchor = this.#rangeAnchor;
    const [start, end] = anchor ? [toISO(anchor), ''] : (this.value as DateRange);
    return endpoint === 'start' ? start : end;
  }

  /**
   * D3: a typed-but-incomplete start is the two-click flow's `#rangeAnchor`, so opening the
   * calendar adopts it and one click finishes the range. Runs on every open (never cached), which
   * is what makes `#closeDialog`'s unconditional anchor reset safe. A no-op outside range
   * typed-entry mode, when a range is already committed, when the end is also filled, or when the
   * typed start is unparseable or out of bounds.
   */
  #seedRangeAnchorFromTypedStart(): void {
    if (!this.#isRange || !this.textEntry || this.#range !== null) return;
    const start = this.#parseEntry(this.#rangeEntryValue('start').trim());
    if (!start || outOfBounds(start, this.#bounds)) return;
    if (this.#rangeEntryValue('end').trim() !== '') return;
    this.#rangeAnchor = start;
  }

  #onRangeEntryInput(endpoint: RangeEndpoint, event: Event): void {
    event.stopPropagation();
    const text = (event.currentTarget as HTMLInputElement).value;
    if (endpoint === 'start') this.#rangeStartDraft = text;
    else this.#rangeEndDraft = text;
    // The same calm retraction as single mode: an error is raised at commit time and dropped the
    // moment the user resumes typing, in either field, since a pair-level fault belongs to both.
    if (this.#rangeEntryError !== null) {
      this.#rangeEntryError = null;
      this.requestUpdate();
    }
    // Not only for the error: emptying or filling one field changes whether the pair is complete.
    this.syncValidity();
  }

  readonly #onRangeStartInput = (event: Event): void => {
    this.#onRangeEntryInput('start', event);
  };

  readonly #onRangeEndInput = (event: Event): void => {
    this.#onRangeEntryInput('end', event);
  };

  /** The empty field of a pair that was typed in and has one date only. The form cannot be submitted
   * meanwhile: the picker still holds what it held before. */
  #missingField(): HTMLElement | null {
    if (this.#rangeStartDraft === null && this.#rangeEndDraft === null) return null;
    const noStart = this.#rangeEntryValue('start').trim() === '';
    const noEnd = this.#rangeEntryValue('end').trim() === '';
    if (noStart === noEnd) return null;
    return this.querySelector(noStart ? '[data-dp-input-start]' : '[data-dp-input-end]');
  }

  /**
   * Parse and commit the typed range. `explicit` is true for Enter and false for a field's native
   * `change` and Alt+ArrowDown; it changes one thing, whether a missing endpoint is named, because a user moving
   * between the two fields of a half-entered range has not finished, and flagging them would be
   * keystroke-by-keystroke feedback. Everything else (unparseable text, an out-of-bounds endpoint, a
   * reversed pair) is reported either way, since those are wrong regardless of what the other field
   * holds. A no-op when nothing has been typed since the last commit. Returns whether the fields now hold an accepted range (or
   * none): `false` when the typed text was rejected or is still incomplete.
   */
  #commitRangeEntry(explicit: boolean): boolean {
    if (this.#rangeStartDraft === null && this.#rangeEndDraft === null) {
      return this.#rangeEntryError === null;
    }
    const rawStart = this.#rangeEntryValue('start').trim();
    const rawEnd = this.#rangeEntryValue('end').trim();

    if (rawStart === '' && rawEnd === '') {
      // Both fields emptied is a clear. One field emptied is not; that is a half-entered range,
      // handled below.
      this.#commit(NO_RANGE, true);
      return true;
    }

    const bounds = this.#bounds;
    const refuse = (error: RangeEntryError | null): false => {
      this.#rangeEntryError = error;
      this.#refuse();
      return false;
    };
    const evaluate = (
      raw: string,
      endpoint: RangeEndpoint
    ): { date: CalendarDate | null; kind: EntryErrorKind | null } => {
      if (raw === '') return { date: null, kind: explicit ? 'missing' : null };
      const parsed = this.#readEntry(raw, this.#heldText(endpoint));
      if (!parsed) return { date: null, kind: 'format' };
      if (outOfBounds(parsed, bounds)) return { date: null, kind: 'range' };
      return { date: parsed, kind: null };
    };
    const start = evaluate(rawStart, 'start');
    const end = evaluate(rawEnd, 'end');

    if (!start.date || !end.date) {
      const hasFault = start.kind !== null || end.kind !== null;
      return refuse(hasFault ? { end: end.kind, reversed: false, start: start.kind } : null);
    }
    // D4: rejected, never reordered. Both typed strings stay exactly as the user wrote them.
    if (compareDate(start.date, end.date) > 0) {
      return refuse({ end: null, reversed: true, start: null });
    }
    this.#commit([toISO(start.date), toISO(end.date)], true);
    return true;
  }

  /** The inline message for a refused text, or `null` when it is fine. */
  #errorMessage(kind: EntryErrorKind | null): string | null {
    switch (kind) {
      case 'format':
        return this.text.invalidFormat;
      case 'missing':
        return this.text.incompleteRange;
      case 'range':
        return this.#outOfRangeMessage();
      default:
        return null;
    }
  }

  readonly #clear = (): void => {
    if (!this.isDisabled()) this.#commit(this.#isRange ? NO_RANGE : '');
  };

  /** Change the displayed month without moving DOM focus off the nav button (roving day clamps into
   * the new month). lit patches the stable grid in place, so nav-button focus survives the re-render. */
  #shiftMonth(delta: number): void {
    if (!this.#focused) return;
    this.#focused = formattersFor(this.#locale()).calendar.addMonths(this.#focused, delta);
    this.requestUpdate();
  }

  /** Move the roving focus by `delta` days (or to an explicit target), then focus the new day. */
  #moveFocus(next: CalendarDate): void {
    this.#focused = next;
    this.#focusGridPending = true;
    this.requestUpdate();
  }

  readonly #onOutsidePointer = (event: Event): void => {
    // The path, because a listener on the document gets a shadow host as the target.
    if (!event.composedPath().includes(this)) this.#closeDialog(false);
  };

  readonly #onTriggerKeydown = (event: KeyboardEvent): void => {
    // ArrowDown / Enter / Space open the dialog from the trigger (APG affordance).
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.#openDialog();
    }
  };

  /** Focus reaching an element outside the picker (a `focusout` whose `relatedTarget` is outside)
   * closes the dialog without moving focus: it is already where the user sent it. A `focusout` to
   * nothing (the focused control was re-rendered away, or the window lost focus) or to an element
   * that contains the picker keeps it open, as the outside-press listener covers a press elsewhere.
   * Focus reaches an ancestor when a click lands on something inside that takes no focus (the
   * dialog's text, or in Safari the month and Clear buttons): the browser hands focus to the
   * nearest focusable ancestor, such as a `<main tabindex="-1">`. Tab never lands on an ancestor. */
  readonly #onFocusout = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null;
    if (!this.#open || next === null || surrounds(next, this) || this.contains(next)) return;
    this.#closeDialog(false);
  };

  /**
   * Escape closes the open dialog and returns focus to the trigger, wherever focus is: on `document` while
   * the dialog is open. In the capture phase, so that the picker has the key before a popover or a dialog
   * around it, whose own listener on `document` may be the older one. `preventDefault` claims the key, so
   * neither closes for it too. One pressed while focus is on an unrelated control outside the picker is left
   * alone (a modal dialog above it keeps its Escape).
   */
  readonly #onDocumentEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const active = focusedAround(this);
    if (active !== null && !surrounds(active, this) && !this.contains(active)) return;
    event.preventDefault();
    this.#closeDialog(true);
  };

  /**
   * A Tab pressed with nothing focused (focus on `<body>` or another element that contains the picker)
   * enters the open dialog rather than the page; a Tab inside the dialog is handled by
   * {@link #onDialogKeydown} first.
   */
  readonly #onDocumentKeydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented) return;
    const active = focusedAround(this);
    if (active === null || surrounds(active, this)) this.#moveTabFocus(event);
  };

  /** Tab and Shift+Tab inside the open dialog: always moves focus to the next or previous control,
   * wrapping at the ends (see "Dialog containment" at the top of the file). On the dialog element, so
   * it runs before an enclosing modal's trap, which leaves a press already claimed alone. */
  readonly #onDialogKeydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented) return;
    this.#moveTabFocus(event);
  };

  /** Claims a Tab or Shift+Tab (not Ctrl+ or Cmd+Tab, which belong to the browser; Option+Tab is
   * handled like Tab) and focuses the next or previous of the dialog's stops after the active
   * element, wrapping; from outside the dialog, the first or last. */
  #moveTabFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey) return;
    const dialog = this.querySelector<HTMLElement>('[data-dp-dialog]');
    if (!dialog) return;
    const stops = Array.from(dialog.querySelectorAll<HTMLElement>(DIALOG_TAB_STOPS));
    if (stops.length === 0) return;
    event.preventDefault();
    const backward = event.shiftKey;
    const active = focusedAround(this);
    const index =
      active !== null && dialog.contains(active) ? stops.indexOf(active as HTMLElement) : -2;
    let target: HTMLElement | undefined;
    if (index === -2) {
      // Focus is outside the dialog (on `<body>` or an ancestor): enter it at the matching end.
      target = backward ? stops.at(-1) : stops[0];
    } else if (index === -1) {
      // Focus is on something in the dialog that is not a stop (the dialog, a day being re-rendered):
      // the nearest stop after it, or before it, in document order.
      const position = backward
        ? Node.DOCUMENT_POSITION_PRECEDING
        : Node.DOCUMENT_POSITION_FOLLOWING;
      const after = stops.filter(
        (stop) => (active!.compareDocumentPosition(stop) & position) !== 0
      );
      target = (backward ? after.at(-1) : after[0]) ?? (backward ? stops.at(-1) : stops[0]);
    } else {
      target = stops[(index + (backward ? -1 : 1) + stops.length) % stops.length];
    }
    target?.focus();
  }

  readonly #onGridKeydown = (event: KeyboardEvent): void => {
    const focused = this.#focused;
    if (!focused) return;
    // Ctrl+PageUp/PageDown is the year step; every other chord is the browser's or the system's.
    const yearChord =
      event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      (event.key === 'PageUp' || event.key === 'PageDown');
    if (!yearChord && hasCommandModifier(event)) return;
    const locale = this.#locale();
    const firstDay = firstDayOfWeek(locale);
    // The grid's columns mirror under `dir=rtl`, so the horizontal pair inverts too: the
    // visually-left cell is the next day. Read per keystroke (never cached, never an option) so a
    // runtime direction change takes effect immediately, as in `tabs.ts`. Every other key below is
    // block-axis or reading-order and does not invert.
    const inlineStep = resolveTextDirection(this) === 'rtl' ? -1 : 1;
    switch (event.key) {
      case 'ArrowLeft':
        this.#moveFocus(addDays(focused, -inlineStep));
        break;
      case 'ArrowRight':
        this.#moveFocus(addDays(focused, inlineStep));
        break;
      case 'ArrowUp':
        this.#moveFocus(addDays(focused, -7));
        break;
      case 'ArrowDown':
        this.#moveFocus(addDays(focused, 7));
        break;
      case 'Home': {
        const offset = (weekday(focused) - firstDay + 7) % 7;
        this.#moveFocus(addDays(focused, -offset));
        break;
      }
      case 'End': {
        const offset = (weekday(focused) - firstDay + 7) % 7;
        this.#moveFocus(addDays(focused, 6 - offset));
        break;
      }
      case 'PageUp':
      case 'PageDown': {
        const { calendar } = formattersFor(locale);
        const delta = event.key === 'PageUp' ? -1 : 1;
        // Ctrl, or Shift (APG alias): a year; otherwise a month.
        this.#moveFocus(
          event.ctrlKey || event.shiftKey
            ? calendar.addYears(focused, delta)
            : calendar.addMonths(focused, delta)
        );
        break;
      }
      case 'Enter':
      case ' ':
        this.#selectDay(focused);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  /**
   * Mirror the derived validity onto the host as the bare-presence `data-invalid` attribute
   * (ADR-0008 §5), so `sb-date-picker[data-invalid]` is the same consumer seam
   * `sb-input`/`sb-textarea` expose (both use `toggleAttribute` on their host for this). Called from
   * whichever template owns the derivation (the three modes derive validity by different rules:
   * consumer flag / typed-entry verdict / per-endpoint verdict), so the host can never disagree with
   * the field it wraps. In range mode the host reads "either endpoint is invalid", since a host
   * attribute cannot name an endpoint.
   *
   * The state-bearing node carries its own `data-invalid` as well (ADR-0008 §1: the attribute
   * belongs directly to the node that has the state rather than a distant ancestor); that per-node attribute is what
   * `triggerBase`/`entryInputBase`'s `data-[invalid]:` utilities key off.
   */
  #syncHostInvalid(invalid: boolean): void {
    this.toggleAttribute('data-invalid', invalid);
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.focusTarget;
  }

  /**
   * This picker's committed value, never the text a field is showing. A single date is the `name`
   * entry (`''` while empty); a range is the two entries `{name}-start` / `{name}-end` (each `''`
   * while unset). The restorable state is kept except for a secret.
   */
  protected override formSubmission(): FormSubmission {
    const { name, value } = this;
    const state = typeof value === 'string' ? value : JSON.stringify(value);
    let submitted: FormData | string | null = null;
    if (typeof value === 'string') {
      submitted = value;
    } else if (name !== '') {
      // These entries name themselves, so the browser does not leave them out for want of a name.
      submitted = new FormData();
      submitted.set(`${name}-start`, value[0]);
      submitted.set(`${name}-end`, value[1]);
    }
    return { state: this.#holdsSecret() ? null : state, value: submitted };
  }

  #holdsSecret(): boolean {
    this.#secret ||= isSecretAutocomplete(this.autocomplete);
    return this.#secret;
  }

  /** Typed text that cannot be committed, a rejected one or half a range, makes the field invalid, so a
   * form cannot be submitted silently while the field visibly disagrees with the value it would post.
   * Half a range is reported before it shows a message (D3 in the file header). A committed date outside `min` and `max` is
   * reported as a native date field does. */
  protected override formViolation(): ConstraintViolation | null {
    const message = this.#rejectionMessage();
    if (message !== null) return { flags: { customError: true }, message };
    const anchor = this.#missingField();
    if (anchor !== null) {
      return { anchor, flags: { customError: true }, message: this.text.incompleteRange };
    }
    const date = this.#date;
    const range = this.#range;
    const dates = range ? [range.start, range.end] : date ? [date] : [];
    if (dates.length === 0) return this.missingValue(this.#name, this.text);
    const { max, min } = this.#bounds;
    const rangeUnderflow = min !== null && dates.some((day) => compareDate(day, min) < 0);
    const rangeOverflow = max !== null && dates.some((day) => compareDate(day, max) > 0);
    return rangeUnderflow || rangeOverflow
      ? { flags: { rangeOverflow, rangeUnderflow }, message: this.#outOfRangeMessage() }
      : null;
  }

  /** A state is a `YYYY-MM-DD` or `''`, and for a range a JSON `[start, end]`. A malformed or
   * out-of-bounds one is ignored. The mode may come later, from a script, and says then whether it fits. */
  protected override restoreFormState(state: string | null): void {
    if (state === null || this.#holdsSecret()) return;
    let next: unknown = state;
    if (state.startsWith('[')) {
      try {
        next = JSON.parse(state);
      } catch {
        return;
      }
    }
    const date = typeof next === 'string' ? parseISO(next) : null;
    const range = parseRange(next) ?? (date && { end: date, start: date });
    const empty = next === '' || String(next) === String(NO_RANGE);
    if (range ? !rangeOutOfBounds(range, this.#bounds) : empty)
      this.value = next as DatePickerValue;
  }

  // As in `input.ts`: removes what the browser put back into a text field.
  protected override pageShown(): void {
    this.#restoreEntryText();
  }

  /** Text the browser fills in counts as typed, also in a field whose value is never restored. */
  protected override autofillFormValue(text: string): void {
    const date = this.#parseEntry(text);
    if (!this.#isRange && date) this.value = toISO(date);
  }

  // The browser empties the inner fields before it tells the element, so their text is written again
  // even when the value did not change.
  protected override resetFormValue(): void {
    this.#dropEntry();
    this.#closeDialog(false);
    this.resetValues();
    this.#restoreEntryText();
    this.syncForm();
    this.requestUpdate();
  }

  protected override formDisabledChanged(): void {
    // Disabling while the calendar is open ends the gesture: the dialog closes rather than staying
    // live behind a frozen field.
    if (this.isDisabled()) this.#closeDialog(false);
    if (this.isActive) this.syncForm();
    this.requestUpdate();
  }

  /** Lit rewrites a field only when its bound value differs from the last render, so a value the host put
   * back would leave the typed text on screen. */
  #restoreEntryText(): void {
    for (const input of this.querySelectorAll<HTMLInputElement>('[data-dp-input]')) {
      const text = input.hasAttribute('data-dp-input-start')
        ? this.#rangeEntryValue('start')
        : input.hasAttribute('data-dp-input-end')
          ? this.#rangeEntryValue('end')
          : this.#entryValue();
      if (input.value !== text) input.value = text;
    }
  }

  /** The classes of the visible label. */
  get #labelClass(): string {
    return this.hideLabel
      ? visuallyHiddenClass()
      : 'sb:mb-2 sb:block sb:text-sm sb:font-semibold sb:text-app-fg';
  }

  /** The visible label for the control `id`, when the picker has one of its own. */
  #ownLabel(id: string): TemplateResult | typeof nothing {
    return this.label === undefined
      ? nothing
      : html`<label class=${this.#labelClass} for=${id} id=${`${this.#baseId}-label`}
          >${this.label}${requiredMarker(this.required)}</label
        >`;
  }

  /** The page's `hint`, and the ids of what describes the control before its error: help comes first. */
  #helpTemplate(): TemplateResult {
    return fieldNotes(this.#baseId, {
      errorMessage: undefined,
      hint: this.hint,
      invalid: false,
    }).content;
  }

  /** The `aria-describedby` of a control: the page's ids, the help, then its errors. */
  #describedBy(...ids: Array<string | undefined>): string | undefined {
    return composeDescribedBy(
      this.describedby,
      this.hint ? `${this.#baseId}-hint` : undefined,
      ...ids
    );
  }

  /** The button beside the text fields that opens the calendar. */
  #entryTriggerTemplate(): TemplateResult {
    return html`<button
      aria-controls=${ifDefined(this.#open ? `${this.#baseId}-dialog` : undefined)}
      aria-expanded=${this.#open ? 'true' : 'false'}
      aria-haspopup="dialog"
      aria-label=${this.text.chooseDate}
      class=${cn(entryTriggerBase, entryTriggerSizes[this.size], this.rootClass)}
      data-dp-trigger
      data-testid=${ifDefined(this.testId)}
      ?disabled=${this.isDisabled()}
      id=${`${this.#baseId}-trigger`}
      type="button"
      @click=${this.#onTriggerClick}
      @keydown=${this.#onTriggerKeydown}
    >
      ${calendarIcon()}
    </button>`;
  }

  /** The always-visible format under the text fields. */
  #formatTemplate(id: string): TemplateResult {
    return html`<p class="sb:mt-1 sb:mb-0 sb:text-xs sb:text-text-muted" data-dp-hint id=${id}>
      ${this.text.formatHint}
    </p>`;
  }

  /**
   * Single-date text-entry mode: a `<label for>`, a real `<input>` beside an icon-only calendar
   * trigger, an always-visible format hint, and an optional inline error. Replaces
   * `#triggerTemplate` when `textEntry` is true.
   */
  #entryTemplate(name: PickerName): TemplateResult {
    const inputId = `${this.#baseId}-input`;
    const formatId = `${this.#baseId}-format`;
    const errorId = `${this.#baseId}-error`;
    const message = (this.#hushed ? null : this.#rejectionMessage()) ?? this.#pageMessage();
    const invalid = message !== null || this.invalid;
    this.#syncHostInvalid(invalid);
    const describedBy = this.#describedBy(formatId, message !== null ? errorId : undefined);
    const autocomplete: AutocompleteToken = this.autocomplete ?? 'off';
    return html`
      ${this.#ownLabel(inputId)}
      <div class="sb:flex sb:items-center sb:gap-2">
        <input
          aria-describedby=${ifDefined(describedBy)}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-label=${ifDefined(name.label)}
          aria-labelledby=${ifDefined(name.labelledby)}
          aria-required=${ifDefined(this.required ? 'true' : undefined)}
          autocomplete=${autocomplete}
          ?autofocus=${this.autofocus}
          class=${cn(entryInputBase, entryInputSizes[this.size])}
          data-dp-input
          ?data-invalid=${invalid}
          data-testid=${ifDefined(this.testId && `${this.testId}-input`)}
          ?disabled=${this.isDisabled()}
          id=${inputId}
          placeholder=${this.placeholder ?? this.text.placeholder}
          spellcheck="false"
          type="text"
          .value=${this.#entryValue()}
          @blur=${this.#onEntryBlur}
          @change=${this.#onEntryChange}
          @focus=${this.#onEntryFocus}
          @input=${this.#onEntryInput}
          @keydown=${this.#onEntryKeydown}
        />
        ${this.#entryTriggerTemplate()}
      </div>
      ${this.#helpTemplate()}${this.#formatTemplate(formatId)}
      ${
        message !== null
          ? html`${errorDescription(errorId, message)}
              <p
                class="sb:mt-1 sb:mb-0 sb:text-xs sb:font-medium sb:text-destructive-soft-text"
                data-dp-error
                role="alert"
              >
                ${message}
              </p>`
          : nothing
      }
    `;
  }

  /**
   * Range text-entry mode: a `role="group"` with the name of the picker, holding two
   * `<label for>` + `<input>` endpoint fields (never one field plus a separator; D1/D2) beside the
   * same icon-only calendar trigger single mode uses, then one shared format hint (both endpoints
   * take the same format) and up to three inline messages: one per endpoint, plus a pair-level slot
   * for the reversed-order verdict and the page's own `errorMessage`. Each field is
   * described by the hint, its own error, and the pair error, never the other endpoint's.
   */
  #rangeEntryTemplate(name: PickerName): TemplateResult {
    const labelId = `${this.#baseId}-label`;
    const startId = `${this.#baseId}-start`;
    const endId = `${this.#baseId}-end`;
    const formatId = `${this.#baseId}-format`;
    const startErrorId = `${this.#baseId}-error-start`;
    const endErrorId = `${this.#baseId}-error-end`;
    const pairErrorId = `${this.#baseId}-error-range`;
    const disabled = this.isDisabled();
    const error = this.#hushed ? null : this.#rangeEntryError;
    const startMessage = this.#errorMessage(error?.start ?? null);
    const endMessage = this.#errorMessage(error?.end ?? null);
    // A reversed order belongs to the pair; the page's message shows when the picker has none for it.
    const pairMessage = error?.reversed === true ? this.text.reversedRange : this.#pageMessage();
    const startInvalid = startMessage !== null || pairMessage !== null;
    const endInvalid = endMessage !== null || pairMessage !== null;
    this.#syncHostInvalid(startInvalid || endInvalid);
    const describedBy = (own: string | undefined): string | undefined =>
      this.#describedBy(formatId, own, pairMessage !== null ? pairErrorId : undefined);
    const autocomplete: AutocompleteToken = this.autocomplete ?? 'off';
    const field = (
      endpoint: RangeEndpoint,
      id: string,
      label: string,
      invalid: boolean,
      own: string | undefined,
      onInput: (event: Event) => void
    ): TemplateResult => html`
      <div class=${rangeEntryFieldBase}>
        <label class="sb:mb-1 sb:block sb:text-xs sb:font-medium sb:text-text-muted" for=${id}
          >${label}</label
        >
        <input
          aria-describedby=${ifDefined(describedBy(own))}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-required=${ifDefined(this.required ? 'true' : undefined)}
          autocomplete=${autocomplete}
          ?autofocus=${this.autofocus && endpoint === 'start'}
          class=${cn(rangeEntryInputBase, entryInputSizes[this.size])}
          data-dp-input
          ?data-invalid=${invalid}
          data-testid=${ifDefined(this.testId && `${this.testId}-${endpoint}-input`)}
          ?data-dp-input-end=${endpoint === 'end'}
          ?data-dp-input-start=${endpoint === 'start'}
          ?disabled=${disabled}
          id=${id}
          placeholder=${this.placeholder ?? this.text.placeholder}
          spellcheck="false"
          type="text"
          .value=${this.#rangeEntryValue(endpoint)}
          @blur=${this.#onEntryBlur}
          @change=${this.#onEntryChange}
          @focus=${this.#onEntryFocus}
          @input=${onInput}
          @keydown=${this.#onEntryKeydown}
        />
      </div>
    `;
    const message = (id: string, field_: string, text: string): TemplateResult =>
      html`${errorDescription(id, text)}
        <p
          class="sb:mt-1 sb:mb-0 sb:text-xs sb:font-medium sb:text-destructive-soft-text"
          data-dp-error
          data-dp-error-field=${field_}
          role="alert"
        >
          ${text}
        </p>`;
    return html`
      <div
        aria-label=${ifDefined(name.label)}
        aria-labelledby=${ifDefined(
          name.labelledby ?? (this.label === undefined ? undefined : labelId)
        )}
        data-dp-group
        role="group"
      >
        ${
          this.label === undefined
            ? nothing
            : html`<span class=${this.#labelClass} id=${labelId}
                >${this.label}${requiredMarker(this.required)}</span
              >`
        }
        <div class="sb:flex sb:flex-wrap sb:items-end sb:gap-2">
          ${field(
            'start',
            startId,
            this.startLabel ?? this.text.start,
            startInvalid,
            startMessage !== null ? startErrorId : undefined,
            this.#onRangeStartInput
          )}
          ${field(
            'end',
            endId,
            this.endLabel ?? this.text.end,
            endInvalid,
            endMessage !== null ? endErrorId : undefined,
            this.#onRangeEndInput
          )}
          ${this.#entryTriggerTemplate()}
        </div>
        ${this.#helpTemplate()}${this.#formatTemplate(formatId)}
        ${startMessage !== null ? message(startErrorId, 'start', startMessage) : nothing}
        ${endMessage !== null ? message(endErrorId, 'end', endMessage) : nothing}
        ${pairMessage !== null ? message(pairErrorId, 'range', pairMessage) : nothing}
      </div>
    `;
  }

  /** A click on the label of a picker without a text field focuses the trigger. The browser would also
   * press it, which opens the calendar. */
  readonly #onLabelClick = (event: Event): void => {
    event.preventDefault();
    this.focus();
  };

  readonly #onTriggerClick = (): void => this.#openDialog();

  #triggerTemplate(name: PickerName): TemplateResult {
    const labelId = `${this.#baseId}-label`;
    const valueId = `${this.#baseId}-value`;
    const triggerId = `${this.#baseId}-trigger`;
    const { invalid, text } = this;
    this.#syncHostInvalid(invalid);
    // A button does not take `aria-invalid` (ARIA 1.2), so the description carries the verdict.
    const errorId = `${this.#baseId}-error`;
    const describedBy = this.#describedBy(invalid ? errorId : undefined);
    const date = this.#date;
    const range = this.#range;
    const display = range
      ? formatRangeDisplay(range, this.#locale())
      : date
        ? formatMedium(date, this.#locale())
        : text.chooseDate;
    // The name and then the date. A name from an `aria-label` is the trigger's own.
    const named =
      name.labelledby ??
      (this.label !== undefined ? labelId : name.label === undefined ? undefined : triggerId);
    // `aria-labelledby` names the trigger, and `for` ties the label to it as well: without it VoiceOver
    // says only the value once that has changed (#455).
    return html`
      ${
        this.label === undefined
          ? nothing
          : html`<label
              class=${this.#labelClass}
              for=${triggerId}
              id=${labelId}
              @click=${this.#onLabelClick}
              >${this.label}${requiredMarker(this.required)}</label
            >`
      }
      <button
        aria-controls=${ifDefined(this.#open ? `${this.#baseId}-dialog` : undefined)}
        aria-describedby=${ifDefined(describedBy)}
        aria-expanded=${this.#open ? 'true' : 'false'}
        aria-haspopup="dialog"
        aria-label=${ifDefined(name.label)}
        aria-labelledby=${named === undefined ? valueId : `${named} ${valueId}`}
        ?autofocus=${this.autofocus}
        class=${cn(triggerBase, triggerSizes[this.size], this.rootClass)}
        data-dp-trigger
        ?data-invalid=${invalid}
        data-testid=${ifDefined(this.testId)}
        ?disabled=${this.isDisabled()}
        id=${triggerId}
        type="button"
        @click=${this.#onTriggerClick}
        @keydown=${this.#onTriggerKeydown}
      >
        <span class=${range || date ? '' : 'sb:text-text-soft'} id=${valueId}>${display}</span>
        ${calendarIcon()}
      </button>
      ${this.#helpTemplate()}
      ${
        !invalid
          ? nothing
          : this.errorMessage
            ? html`${errorDescription(errorId, this.errorMessage)}
                <p
                  class="sb:mt-1 sb:mb-0 sb:text-xs sb:font-medium sb:text-destructive-soft-text"
                  data-dp-error
                  role="alert"
                >
                  ${this.errorMessage}
                </p>`
            : html`<span class=${visuallyHiddenClass()} id=${errorId}>${text.invalidValue}</span>`
      }
    `;
  }

  #dialogTemplate(name: PickerName): TemplateResult {
    const focused = this.#focused;
    if (!focused) return html`${nothing}`;
    const locale = this.#locale();
    const firstDay = firstDayOfWeek(locale);
    const dialogId = `${this.#baseId}-dialog`;
    const captionId = `${this.#baseId}-caption`;
    const caption = formatMonthYear(focused, locale);
    const headers = weekdayHeaders(locale, firstDay);
    const { calendar } = formattersFor(locale);
    const monthStart = calendar.monthStart(focused);
    const nextMonthStart = calendar.addMonths(monthStart, 1);
    const cells = monthGrid(monthStart, firstDay);
    const today = todayCivil();
    const isRange = this.#isRange;
    const chosen = this.#date;
    // Range mode: every day from start to end is `aria-selected`. Visually an endpoint carries
    // `data-selected` like single mode's chosen day, and a strictly-between day the distinct
    // `data-in-range` hook instead (never both; see `dayBase`'s comment). The in-progress anchor (first pick, awaiting the second) is shown as selected too, so the user sees
    // which day they have already picked.
    const pendingAnchor = isRange ? this.#rangeAnchor : null;
    // While a first pick is pending, the range it is replacing is not drawn as selected.
    const committedRange = pendingAnchor === null ? this.#range : null;
    const bounds = this.#bounds;
    // RTL (item 3 of the file header's RTL note): the month-nav chevrons below always render
    // `ArrowLeft` (previous) and `ArrowRight` (next); directional entries mirror them under RTL.
    // Never swap the names by direction here: a swapped directional glyph mirrors twice.

    const rows: CalendarDate[][] = [];
    for (let i = 0; i < 6; i += 1) {
      rows.push(cells.slice(i * 7, i * 7 + 7));
    }

    return html`
      <div
        aria-label=${ifDefined(name.labelledby === undefined ? (this.label ?? name.label) : undefined)}
        aria-labelledby=${ifDefined(name.labelledby)}
        aria-modal="true"
        class=${dialogBase}
        data-dp-dialog
        data-state="open"
        id=${dialogId}
        role="dialog"
        @keydown=${this.#onDialogKeydown}
      >
        <div class="sb:mb-2 sb:flex sb:items-center sb:justify-between">
          <button
            aria-label=${this.text.previousMonth}
            class=${navButtonBase}
            data-dp-prev-month
            type="button"
            @click=${(): void => this.#shiftMonth(-1)}
          >
            ${iconWithFallback(
              'ArrowLeft',
              { directional: true, fragment: svg`<path d="m15 18-6-6 6-6" />` },
              { size: 'sm' }
            )}
          </button>
          <h2
            aria-live="polite"
            class="sb:m-0 sb:text-sm sb:font-semibold sb:text-app-fg"
            id=${captionId}
          >
            ${caption}
          </h2>
          <button
            aria-label=${this.text.nextMonth}
            class=${navButtonBase}
            data-dp-next-month
            type="button"
            @click=${(): void => this.#shiftMonth(1)}
          >
            ${iconWithFallback(
              'ArrowRight',
              { directional: true, fragment: svg`<path d="m9 18 6-6-6-6" />` },
              { size: 'sm' }
            )}
          </button>
        </div>
        <table
          aria-labelledby=${captionId}
          aria-multiselectable=${ifDefined(isRange ? 'true' : undefined)}
          class="sb:w-full sb:border-separate sb:border-spacing-0"
          role="grid"
        >
          <thead>
            <tr role="row">
              ${headers.map(
                (header) =>
                  html`<th
                    class="sb:px-0 sb:pt-0 sb:pb-1 sb:text-xs sb:font-normal sb:text-text-muted"
                    role="columnheader"
                    scope="col"
                  >
                    <span aria-hidden="true">${header.short}</span>
                    <span class=${visuallyHiddenClass()}>${header.long}</span>
                  </th>`
              )}
            </tr>
          </thead>
          <tbody @keydown=${this.#onGridKeydown}>
            ${rows.map(
              (row) =>
                html`<tr role="row">
                  ${row.map((date) => {
                    const isRangeEndpoint =
                      (committedRange !== null &&
                        (sameDate(date, committedRange.start) ||
                          sameDate(date, committedRange.end))) ||
                      (pendingAnchor !== null && sameDate(date, pendingAnchor));
                    const isSelected =
                      (chosen !== null && sameDate(date, chosen)) || isRangeEndpoint;
                    const isInRange =
                      committedRange !== null &&
                      compareDate(date, committedRange.start) > 0 &&
                      compareDate(date, committedRange.end) < 0;
                    const isOutside =
                      compareDate(date, monthStart) < 0 || compareDate(date, nextMonthStart) >= 0;
                    const isToday = sameDate(date, today);
                    const isFocusable = sameDate(date, focused);
                    // Out-of-bounds days stay in the grid and stay roving-focusable (the APG
                    // pattern keeps disabled dates reachable so a keyboard user can read why the
                    // window ends where it does); they refuse to commit, in `#selectDay`.
                    const isDisabled = outOfBounds(date, bounds);
                    const { label, number } = formatDay(date, locale);
                    return html`<td
                      aria-current=${ifDefined(isToday ? 'date' : undefined)}
                      aria-disabled=${ifDefined(isDisabled ? 'true' : undefined)}
                      aria-label=${label}
                      aria-selected=${isSelected || isInRange ? 'true' : 'false'}
                      class=${dayBase}
                      data-date=${toISO(date)}
                      data-dp-day
                      ?data-disabled=${isDisabled}
                      ?data-in-range=${isInRange}
                      ?data-outside=${isOutside}
                      ?data-selected=${isSelected}
                      ?data-today=${isToday}
                      role="gridcell"
                      tabindex=${isFocusable ? '0' : '-1'}
                      @click=${(): void => this.#selectDay(date)}
                    >
                      ${number}
                    </td>`;
                  })}
                </tr>`
            )}
          </tbody>
        </table>
        ${isRange ? this.#rangeAnnouncementTemplate() : nothing}
        ${isRange ? this.#presetsTemplate() : nothing}
        <div class="sb:mt-2 sb:flex sb:justify-end sb:border-t sb:border-border sb:pt-2">
          <button
            class="sb:inline-flex ${TARGET_SIZE_MIN_BLOCK_CLASS} sb:items-center sb:justify-center sb:rounded-control sb:border-0 sb:bg-transparent sb:px-2 sb:py-1 sb:font-[family-name:inherit] sb:text-xs sb:text-text-muted sb:hover:bg-surface-muted sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring"
            data-dp-clear
            type="button"
            @click=${this.#clear}
          >
            ${this.text.clear}
          </button>
        </div>
      </div>
    `;
  }

  /** A visually hidden `aria-live="polite"` announcement of the committed range: screen readers get
   * an explicit "Selected range: X to Y" statement rather than having to infer it from the run of
   * `aria-selected` gridcells. Renders nothing until both endpoints are chosen. */
  #rangeAnnouncementTemplate(): TemplateResult {
    const range = this.#rangeAnchor ? null : this.#range;
    if (!range) return html`${nothing}`;
    return html`<div aria-live="polite" class=${visuallyHiddenClass()} data-dp-range-announcement>
      ${this.#rangeMessage(range)}
    </div>`;
  }

  /** The neutral preset column: native `<button type="button">`s (built-in keyboard/focus
   * semantics), rendered below the grid. Defaults to `defaultDateRangePresets()`; a caller passing
   * `presets: []` gets no column at all. */
  #presetsTemplate(): TemplateResult {
    const presets = this.presets ?? defaultDateRangePresets(this.text, this.#locale());
    if (presets.length === 0) return html`${nothing}`;
    const bounds = this.#bounds;
    return html`
      <div
        class="sb:mt-2 sb:flex sb:flex-col sb:gap-1 sb:border-t sb:border-border sb:pt-2"
        data-dp-presets
      >
        ${presets.map((preset) => {
          // A preset reaching outside `min`/`max` is inert, like an out-of-window day.
          const isDisabled = rangeOutOfBounds(parseRange(preset.range), bounds);
          return html`<button
            aria-disabled=${ifDefined(isDisabled ? 'true' : undefined)}
            class="${TARGET_SIZE_MIN_BLOCK_CLASS} sb:rounded-control sb:border-0 sb:bg-transparent sb:px-2 sb:py-1 sb:text-start sb:font-[family-name:inherit] sb:text-xs sb:text-app-fg sb:hover:bg-surface-muted sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring sb:data-[disabled]:cursor-not-allowed sb:data-[disabled]:opacity-50"
            data-dp-preset
            ?data-disabled=${isDisabled}
            type="button"
            @click=${(): void => this.#selectPreset(preset)}
          >
            ${preset.label}
          </button>`;
        })}
      </div>
    `;
  }

  protected override template(): TemplateResult {
    const { label, labelledby } = this;
    const outside =
      label === undefined && labelledby === undefined ? this.outsideLabel() : undefined;
    this.#name = label ?? outside?.text ?? '';
    const name: PickerName = {
      label: outside?.ids === undefined ? outside?.text : undefined,
      labelledby: labelledby ?? outside?.ids,
    };
    const head = !this.textEntry
      ? this.#triggerTemplate(name)
      : this.#isRange
        ? this.#rangeEntryTemplate(name)
        : this.#entryTemplate(name);
    return html`${head}${this.#open ? this.#dialogTemplate(name) : nothing}`;
  }
}

/**
 * `<sb-date-picker>` for a lit template. `onChange` receives the date, or the pair of a range:
 *
 * ```ts
 * datePicker({ label: 'Due', value: due(), onChange: (date) => due.set(date) });
 * ```
 */
export const datePicker = /* @__PURE__ */ elementFactory(DatePickerElement, 'date-picker');

/** StateBloom's default tag for the date picker (the `sb-*` prefix, ADR-0006 §2). Pass an explicit
 * tag to {@link defineDatePicker} to register under another. */
export const DATE_PICKER_DEFAULT_TAG = 'sb-date-picker';

/**
 * Register {@link DatePickerElement} under `tag` (default {@link DATE_PICKER_DEFAULT_TAG}).
 * Registration is caller-invoked rather than a module-load side effect, so the module stays
 * tree-shakeable; mirrors @statebloom/view's `defineTooltip()`/`defineMenu()`. Guarded and
 * idempotent via `defineElement`.
 */
export function defineDatePicker(tag: `${string}-${string}` = resolveTag('date-picker')): void {
  defineElement(tag, DatePickerElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-date-picker': DatePickerElement;
  }
}
