// Date picker: a themed calendar-grid picker, a custom element because it holds state (open/closed,
// the focused day, the displayed month). Single mode commits a `YYYY-MM-DD` string (`''` when
// cleared); range mode commits `{ start, end }` (`null` when cleared). Rationale: packages/ui/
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
// modal's trap. While it is open a `keydown` listener on `document` handles Escape wherever focus is (inside the picker, or on `<body>` after a
// click on the dialog's own text) and pulls a Tab pressed with nothing focused back into the dialog.
// The page behind it is not made inert, so a press outside still closes it, and so does focus that
// reaches an element outside the picker some other way (a `focusout` whose `relatedTarget` is
// outside). The popover primitive uses the same document-level Escape.
//
// RTL note. Direction is read from the element with `resolveTextDirection(this)`.
//   1. The grid is a `<table>`, so its columns mirror through CSS `direction`.
//   2. `ArrowLeft`/`ArrowRight` invert to follow the mirrored grid. No other key inverts.
//   3. The month chevrons always render `ArrowLeft` and `ArrowRight`, registered as directional so
//      `icon()` mirrors them. Do not also swap the names under RTL: they would be mirrored twice.
// Range mode. `mode: 'range'` selects it. The first pick sets the start, the second commits. Preset
// buttons are retrospective or relative shortcuts, never deadlines.
// Timezone safety. Values never pass through a local `Date`: arithmetic runs on a UTC epoch and
// formatting pins `timeZone: 'UTC'`. `new Date(string)` is never called.
// Text entry (`textEntry: true`) accepts `YYYY-MM-DD` and the all-numeric date in the order the
// locale writes it (`20/06/2026` for `fr-FR`, `6/20/2026` for `en-US`), in any Unicode decimal
// digits, and rejects anything else inline; a `parse` hook replaces both. In
// range mode: [D1] two fields, one per endpoint; [D2] no separator is parsed; [D3] a partial range
// never commits; [D4] a reversed typed range is rejected, a reversed calendar pick is swapped;
// [D5] `min`/`max` apply to both endpoints, on both routes.
//
// Imports `/view` and `/anchor`, not the root barrel, whose module graph reaches `motion`.
import { AnchorController } from '@statebloom/view/anchor';
import { announce } from '@statebloom/view/announcer';
import {
  type ConfiguredControl,
  type ConstraintViolation,
  formControl,
  type FormSubmission,
  reportChoice,
} from '@statebloom/view/forms';
import {
  cx,
  defineElement,
  html,
  icon,
  ifDefined,
  nothing,
  render,
  resolveTextDirection,
  setDefaultDisplay,
  tag as resolveTag,
  type TemplateResult,
  upgradeProperties,
  visuallyHiddenClass,
} from '@statebloom/view/view';
import { composeDescribedBy } from './aria.js';
import type { AutocompleteToken } from './autocomplete.js';
import { cn } from './cn.js';
import { normalizeDigits } from './digits.js';
import { errorDescription, requiredMarker } from './field-label.js';
import { HTMLElementBase } from './html-element-base.js';
import { isSecretAutocomplete } from './secret-autocomplete.js';
import { hasCommandModifier } from './modifier-keys.js';
import { TARGET_SIZE_MIN_BLOCK_CLASS, TARGET_SIZE_MIN_CLASS } from './target-size.js';

// The dialog's Tab stops, in order: its native buttons (month navigation, presets, Clear) and the one
// grid day with `tabindex="0"`. The dialog's own markup is the whole population (no positive
// `tabindex`, no radio group), so a fixed selector in document order is exact;
// the overlay modules' `tabbable.ts` handles arbitrary slotted content and is not exported.
const DIALOG_TAB_STOPS = 'button:not(:disabled), [tabindex="0"]';

/** The pause between closing the dialog and announcing the chosen range, in which the trigger that focus
 * returned to is read out. VoiceOver dropped the message at 0 ms and said it at 500 ms. */
const RANGE_ANNOUNCE_DELAY_MS = 500;

/** An inclusive civil-date range as `YYYY-MM-DD` strings. Every commit enforces `start <= end`
 * before this shape reaches a caller: a reversed calendar pick is swapped, a reversed typed range is
 * rejected, so a caller never sees `start > end`. */
export interface DateRange {
  readonly end: string;
  readonly start: string;
}

/** A neutral, non-coercive named range shortcut rendered as a button in the range dialog. Labels
 * must stay retrospective/relative (see "Range mode" in the file header), never deadline or urgency
 * framing; `date-picker.a11y.test.ts` pins the default labels. */
export interface DatePickerPreset {
  readonly label: string;
  readonly range: DateRange;
}

/** The control sizes of the date picker's trigger and text-entry fields: the `sm | md | lg` scale
 * every sized control uses. */
export type DatePickerSize = 'lg' | 'md' | 'sm';

/** Fields shared by both the single-date and range configurations. */
interface DatePickerSharedConfiguration {
  /**
   * The native `autocomplete` attribute of the typed field(s), for example `'bday'`; see
   * {@link AutocompleteToken}. Default `'off'`. Range mode applies it to both endpoint fields. A
   * password, one-time code or payment-card token also keeps the value out of the browser's
   * restorable form state. Ignored unless `textEntry` is true.
   */
  readonly autocomplete?: AutocompleteToken;
  /**
   * Escape-hatch extra classes on the trigger `<button>`: the override contract (§2/§9). Merged last
   * through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically beats the primitive's own default (`class: 'min-h-12'` drops `min-h-10`).
   */
  readonly class?: string;
  /** Override for the in-dialog "Clear" control's text. Default `'Clear'`. */
  readonly clearLabel?: string;
  /** `aria-describedby` for the trigger button. Chain help/error message ids so the picker
   * participates in the same `field()` / `formErrorSummary()` contract the other controls use. */
  readonly describedBy?: string;
  readonly disabled?: boolean;
  /**
   * Inline message shown when `invalid` is true: the static, consumer-owned counterpart of the
   * picker's own parse/bounds messages. It is wired into the `aria-describedby` of the entry
   * field(s), or of the trigger button without `textEntry`. In range text-entry mode it renders in
   * the pair-level slot and describes both endpoints.
   */
  readonly errorMessage?: string;
  /**
   * Override for the always-visible format hint rendered below the entry field(s).
   * Default `'Use the format YYYY-MM-DD (for example 2026-06-20).'`. Pass a localized string for
   * non-English UIs, the same English-default-plus-override convention every other label on this
   * config uses. Range mode renders one hint shared by both endpoints (they take the same format).
   * Ignored unless `textEntry` is true.
   */
  readonly formatHint?: string;
  /** Visually hides the label (`sr-only`) while keeping it in the accessibility tree, for dense
   * inline/toolbar layouts (matches `combobox`'s `hideLabel` and the `class="sr-only"` native-label
   * convention). */
  readonly hideLabel?: boolean;
  /** The `id` placed on the trigger `<button>` (defaults to an internal generated id). Set it so a
   * `formErrorSummary()` anchor (`<a href="#id">`) can focus this control, like the `id` `field()`
   * assigns a native input. In text-entry mode it lands on the (start) entry field instead. */
  readonly id?: string; // parse-once-exempt: DOM element id (aria/anchor target), not a domain identifier.
  /** Marks the control invalid: the bare-presence `data-invalid` attribute (ADR-0008's single
   * authored styling seam) on the state-bearing node (the trigger, or the entry field in text-entry
   * mode), mirrored onto the host. The destructive/dashed border keys off `data-invalid` only.
   * For assistive technology an entry field gets `aria-invalid="true"`. The picker-only trigger is a
   * button, which does not take `aria-invalid`: its description carries {@link errorMessage}, or
   * {@link invalidLabel} when there is none. */
  readonly invalid?: boolean;
  /**
   * Override for the inline message shown when typed text is not a valid `YYYY-MM-DD` date. Default
   * `'Enter a date in the format YYYY-MM-DD.'`. Ignored unless `textEntry` is true.
   */
  readonly invalidFormatMessage?: string;
  /**
   * The visually hidden description that says an `invalid` picker-only trigger is invalid when no
   * {@link errorMessage} is configured. Default `'Invalid'`. Ignored when `textEntry` is true.
   */
  readonly invalidLabel?: string;
  /** Required accessible label — rendered as an associated `<label>` and folded into the trigger's
   * accessible name alongside the current value. In range text-entry mode it labels the `role="group"`
   * wrapping the two endpoint fields (each of which carries its own `startLabel`/`endLabel`). */
  readonly label: string;
  /** BCP-47 locale for all `Intl` formatting, the first day of the week and the order typed dates are
   * read in. Consumers pass `i18n.language`; when omitted the runtime default locale
   * (`new Intl.DateTimeFormat().resolvedOptions().locale`, resolved once) is used for all of them, so
   * month and day names and the week start never disagree. */
  readonly locale?: string;
  /**
   * Inclusive latest selectable date as `YYYY-MM-DD`. Optional and absent by default. Enforced on
   * both commit routes: typed entry rejects a later date inline, and later calendar days render
   * `aria-disabled="true"`/`data-disabled` and refuse to commit. An unparseable value is ignored (no
   * bound), never treated as "nothing is selectable". In range mode both endpoints must be in
   * bounds.
   */
  readonly max?: string;
  /** Inclusive earliest selectable date as `YYYY-MM-DD`. See {@link max}. */
  readonly min?: string;
  /** Form field name. The picker is form-associated: a named picker contributes its committed
   * value to the enclosing form (single mode: `name`; range mode: `{name}-start` and `{name}-end`),
   * never text a typed-entry field is showing but the picker rejected. Unnamed pickers contribute
   * nothing. A non-empty `name` attribute on the host takes precedence; this one is then not
   * submitted. */
  readonly name?: string;
  /** Override for the next-month button's accessible label. Default `'Next month'`. */
  readonly nextMonthLabel?: string;
  /** Trigger aria label / placeholder shown when no date is selected. Default `'Choose date'`. */
  readonly openLabel?: string;
  /**
   * Override for the inline message shown when a typed date parses but falls outside `min`/`max`.
   * Defaults to a factual, locale-formatted statement of the accepted window ("Enter a date between
   * Jun 1, 2026 and Jun 30, 2026."). A string is shown as is. A function receives the window's
   * bounds already formatted for `locale` (`null` for a bound that is not set) and returns the
   * message, for a translated sentence that names the dates. Ignored unless `textEntry` is true.
   */
  readonly outOfRangeMessage?:
    | string
    | ((bounds: { readonly max: string | null; readonly min: string | null }) => string);
  /**
   * Replaces the default reading of typed text. It receives the trimmed text and returns the date it
   * means, or `null` to reject it. The `Date` is read in the local time zone (`getFullYear()`,
   * `getMonth()`, `getDate()`), as `new Date(2026, 5, 20)` is, so build it from local parts rather
   * than from `new Date('2026-06-20')`, which is UTC midnight and reads as the day before west of
   * Greenwich. An invalid `Date` rejects. `min` and `max` still apply to the result. When set,
   * `YYYY-MM-DD` is accepted only if the hook accepts it. By default the text is read as
   * `YYYY-MM-DD` or as the all-numeric date in the order `locale` writes it (see {@link textEntry}).
   * Ignored unless `textEntry` is true.
   */
  readonly parse?: (text: string) => Date | null;
  /**
   * Override for the entry field's placeholder. Default `'YYYY-MM-DD'`. The placeholder is a
   * redundant convenience only. The accepted format is stated in the always-visible {@link formatHint},
   * because a placeholder disappears the moment typing starts and is not a substitute for a hint.
   */
  readonly placeholder?: string;
  /** Override for the previous-month button's accessible label. Default `'Previous month'`. */
  readonly previousMonthLabel?: string;
  /**
   * Height, inline padding and type size of the trigger button, and of the text-entry field and its
   * calendar button: `sm` is 32px tall, `md` (the default) 40px, `lg` 48px with `text-base`. The
   * same steps as `size` on `input`, so the controls in a row line up. The calendar
   * popup is not resized.
   */
  readonly size?: DatePickerSize;
  readonly testId?: string;
  /**
   * Opt-in direct text entry. Renders `<input type="text">` field(s) beside an icon-only calendar
   * trigger. By default a field accepts `YYYY-MM-DD` or an all-numeric date in the order `locale`
   * writes it (`20/06/2026` for `fr-FR`), in any Unicode decimal digits; see {@link parse} to read
   * other formats. Typed and calendar-selected values flow through the same commit path, so
   * `onChange` cannot tell them
   * apart. When absent or false, only the calendar trigger renders. Range mode renders two fields,
   * one per endpoint, and never a separator (D1/D2 in the file header).
   */
  readonly textEntry?: boolean;
}

/** Single-date configuration: `value`/`onChange` carry a `YYYY-MM-DD` string. A config without
 * `mode` is single mode. */
export interface SingleDatePickerConfiguration extends DatePickerSharedConfiguration {
  /** Discriminant: always absent/undefined in single-date mode (contrast
   * `RangeDatePickerConfiguration`'s required `mode: 'range'`). Declared rather than omitted so
   * `config.mode === 'range'` type-narrows the union with no cast, the same technique `slider.ts`'s
   * `isRangeConfig` documents for its own `Array.isArray(config.value)` split. */
  readonly mode?: undefined;
  /** Called with the committed `YYYY-MM-DD` string on day-select, or `''` when cleared. */
  readonly onChange?: (value: string) => void;
  /** The currently-selected date as `YYYY-MM-DD`, or `''`/absent for no selection (controlled). A
   * date that does not exist, such as `2026-02-31`, reads as no selection. */
  readonly value?: string;
}

/** Two-date range configuration. `value`/`onChange` carry a `{ start, end }` pair instead of a
 * string; the discriminant is the required `mode: 'range'` field. */
export interface RangeDatePickerConfiguration extends DatePickerSharedConfiguration {
  /** Visible label for the end endpoint's typed field. Default `'End'`. Ignored unless `textEntry`
   * is true (two labelled fields, never one field plus a separator; D1 in the file header). */
  readonly endLabel?: string;
  /**
   * Override for the inline message shown when an explicit typed commit (Enter) leaves one endpoint
   * empty. Default `'Enter both a start and an end date.'`. A half-entered range is never committed
   * as an open-ended one (D3 in the file header), and plain field exit shows no message: this
   * message appears only when the user asked to commit. Ignored unless `textEntry` is true.
   */
  readonly incompleteRangeMessage?: string;
  readonly mode: 'range';
  /** Called with the committed range (always `start <= end`) once both dates are chosen, or `null`
   * when cleared. */
  readonly onChange?: (value: DateRange | null) => void;
  /** Neutral preset shortcuts rendered as a button column in the dialog. Defaults to four presets
   * ("Today" / "Last 7 days" / "Last 30 days" / "This month") when omitted; see
   * `defaultDateRangePresets`. Pass `[]` to render no presets. */
  readonly presets?: ReadonlyArray<DatePickerPreset>;
  /**
   * Override for the sentence a screen reader hears when a range is committed. It receives the two
   * endpoints already formatted for `locale` (for example `'June 20, 2026'`). Default
   * `` `Selected range: ${start} to ${end}` ``. Pass a function that returns a translated sentence
   * for non-English UIs, the same English-default-plus-override convention the other messages use.
   * It is spoken through the shared announcer on every commit route (calendar, preset, typed entry),
   * and is also the text of the dialog's hidden live region.
   */
  readonly rangeSelectedMessage?: (start: string, end: string) => string;
  /**
   * Override for the inline message shown when both typed endpoints parse but `start > end`. Default
   * `'Enter an end date on or after the start date.'`. Typed text is rejected here rather than
   * reordered; D4 in the file header explains why this differs from the calendar's swap. Ignored
   * unless `textEntry` is true.
   */
  readonly reversedRangeMessage?: string;
  /** Visible label for the start endpoint's typed field. Default `'Start'`. See {@link endLabel}. */
  readonly startLabel?: string;
  /** The current range (controlled), or `null`/absent for no selection. */
  readonly value?: DateRange | null;
}

/** What a date picker holds: a `YYYY-MM-DD` string or `''`, and in range mode a range or `null`. */
export type DatePickerValue = DateRange | string | null;

/** Configuration for `<sb-date-picker>`, single or range mode. */
export type DatePickerConfiguration = SingleDatePickerConfiguration | RangeDatePickerConfiguration;

function isRangeConfig(config: DatePickerConfiguration): config is RangeDatePickerConfiguration {
  return config.mode === 'range';
}

/** A civil (calendar) date as plain integers. `month` is 0-indexed (matching `Date`'s month). This is
 * the only representation the picker computes on; a value never becomes a local `Date` (see
 * "Timezone safety" in the file header). */
interface CalendarDate {
  readonly day: number;
  readonly month: number;
  readonly year: number;
}

/** A committed range as two `CalendarDate`s, the internal counterpart of the public, ISO-string
 * `DateRange`. Always `start <= end` by construction (every site that builds one enforces it). */
interface CivilRange {
  readonly end: CalendarDate;
  readonly start: CalendarDate;
}

// ── Timezone-safe civil-date helpers (all arithmetic on a UTC epoch; never a local Date) ───────────
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parse `YYYY-MM-DD`, for configured values, the `min`/`max` bounds and the first step of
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

/** A UTC `Date` positioned exactly at this civil date's midnight: the single conversion point, always
 * paired with `timeZone: 'UTC'` formatting so no offset is reintroduced. Built with
 * `setUTCFullYear`, never `Date.UTC(year, …)`: the latter maps years 0-99 onto 1900-1999. */
function utcInstant(date: CalendarDate): Date {
  return utcInstantOf(date.year, date.month, date.day);
}

function utcInstantOf(year: number, month: number, day: number): Date {
  const instant = new Date(0);
  instant.setUTCFullYear(year, month, day);
  return instant;
}

function fromInstant(instant: Date): CalendarDate {
  return {
    day: instant.getUTCDate(),
    month: instant.getUTCMonth(),
    year: instant.getUTCFullYear(),
  };
}

const DAY_MS = 86_400_000;

function addDays(date: CalendarDate, delta: number): CalendarDate {
  return fromInstant(new Date(utcInstant(date).getTime() + delta * DAY_MS));
}

function daysInMonth(year: number, month: number): number {
  // Day 0 of the next month is the last day of this month (UTC-anchored, no local shift).
  return utcInstantOf(year, month + 1, 0).getUTCDate();
}

function addMonths(date: CalendarDate, delta: number): CalendarDate {
  const total = date.year * 12 + date.month + delta;
  const year = Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const day = Math.min(date.day, daysInMonth(year, month));
  return { day, month, year };
}

/** Weekday of a civil date, 0 = Sunday … 6 = Saturday (read in UTC to avoid a local-timezone shift). */
function weekday(date: CalendarDate): number {
  return utcInstant(date).getUTCDay();
}

function sameDate(a: CalendarDate, b: CalendarDate): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

function sameOptionalDate(a: CalendarDate | null, b: CalendarDate | null): boolean {
  return a === null || b === null ? a === b : sameDate(a, b);
}

function sameRange(a: CivilRange | null, b: CivilRange | null): boolean {
  return a === null || b === null ? a === b : sameDate(a.start, b.start) && sameDate(a.end, b.end);
}

function todayCivil(): CalendarDate {
  // "Today" in the user's own local calendar: the civil date they would name looking at a wall clock.
  const now = new Date();
  return { day: now.getDate(), month: now.getMonth(), year: now.getFullYear() };
}

// ── Range-mode helpers: the same UTC-anchored arithmetic as the block above; a range endpoint never
// round-trips through a local `Date` any more than a single value does. ───────────────────────────
/** Chronological comparison of two civil dates: negative if `a` is before `b`, positive if after, `0`
 * if equal. Backs the reversed-pick swap (never a `start > end` range) at every mutation site. */
function compareDate(a: CalendarDate, b: CalendarDate): number {
  return utcInstant(a).getTime() - utcInstant(b).getTime();
}

const toRange = (range: CivilRange | null): DateRange | null =>
  range && { end: toISO(range.end), start: toISO(range.start) };

/** Parses a public `DateRange` into a `CivilRange`, defensively re-sorting to `start <= end` even if a
 * caller-supplied `value` arrived reversed. `null` for an absent/unparseable range. */
function parseRange(value: DateRange | null | undefined): CivilRange | null {
  if (!value) return null;
  const start = parseISO(value.start);
  const end = parseISO(value.end);
  if (!start || !end) return null;
  return compareDate(start, end) <= 0 ? { end, start } : { end: start, start: end };
}

// ── Typed-entry parsing + bounds ───────────────────────────────────────────────────────────────────
type DateField = 'day' | 'month' | 'year';

const entryOrders = new Map<string, ReadonlyArray<DateField> | null>();

/** The order `locale` writes the numeric day, month and year in (`['day', 'month', 'year']` for
 * `fr-FR`), from `Intl.DateTimeFormat` parts, so no per-locale table is kept here. `null` for a
 * locale whose default calendar is not Gregorian (Thai Buddhist, Persian, Islamic …): its typed years
 * are not Gregorian years, so only `YYYY-MM-DD` is read for it. */
function entryOrder(locale: string): ReadonlyArray<DateField> | null {
  const known = entryOrders.get(locale);
  if (known !== undefined) return known;
  let order: ReadonlyArray<DateField> | null = null;
  const format = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'numeric',
    timeZone: 'UTC',
    year: 'numeric',
  });
  if (format.resolvedOptions().calendar === 'gregory') {
    const fields: DateField[] = [];
    for (const part of format.formatToParts(0)) {
      if (part.type === 'day' || part.type === 'month' || part.type === 'year') {
        fields.push(part.type);
      }
    }
    if (new Set(fields).size === 3) order = fields;
  }
  entryOrders.set(locale, order);
  return order;
}

// Three digit groups split by anything that is neither a letter nor a number: `/`, `.`, `-`, spaces,
// a trailing `.` (Korean), the Arabic date separators. Letters stay rejected, so a month name never
// reads as a separator.
const NUMERIC_DATE = /^[^\p{L}\p{N}]*(\d+)[^\p{L}\p{N}]+(\d+)[^\p{L}\p{N}]+(\d+)[^\p{L}\p{N}]*$/u;
// Direction marks that `Intl` puts between the parts of a right-to-left date and users paste along.
const DIRECTION_MARKS = /[\u200e\u200f\u061c]/g;

/**
 * Read typed text as a date: `YYYY-MM-DD`, else an all-numeric day, month and year in the order
 * `locale` writes them (`20/06/2026` for `fr-FR`, `6/20/2026` for `en-US`). Unicode decimal digits
 * count as their ASCII digits. The year must have four digits and the day must exist in the month: a
 * date that does not is a rejection, never a rollover or a guess. `null` for anything else.
 */
function parseEntryText(raw: string, locale: string): CalendarDate | null {
  const text = normalizeDigits(raw).replaceAll(DIRECTION_MARKS, '').trim();
  const iso = parseISO(text);
  if (iso) return iso;
  const order = entryOrder(locale);
  const match = order ? NUMERIC_DATE.exec(text) : null;
  if (!order || !match) return null;
  const parts = { day: 0, month: 0, year: 0 };
  for (let i = 0; i < 3; i += 1) {
    const field = order[i];
    const digits = match[i + 1];
    if (field === undefined || digits === undefined) return null;
    if (digits.length > (field === 'year' ? 4 : 2) || (field === 'year' && digits.length < 4)) {
      return null;
    }
    parts[field] = Number(digits);
  }
  if (parts.month < 1 || parts.month > 12 || parts.day < 1) return null;
  if (parts.day > daysInMonth(parts.year, parts.month - 1)) return null;
  return { day: parts.day, month: parts.month - 1, year: parts.year };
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

/** The optional `min`/`max` window. Both live on the shared configuration, so single and range mode
 * resolve the same window through this helper. */
function resolveBounds(config: DatePickerConfiguration): DateBounds {
  return {
    max: config.max ? parseISO(config.max.trim()) : null,
    min: config.min ? parseISO(config.min.trim()) : null,
  };
}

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
 * captured once at module load. */
function defaultDateRangePresets(): ReadonlyArray<DatePickerPreset> {
  const today = todayCivil();
  const monthStart: CalendarDate = { day: 1, month: today.month, year: today.year };
  return [
    { label: 'Today', range: { end: toISO(today), start: toISO(today) } },
    { label: 'Last 7 days', range: { end: toISO(today), start: toISO(addDays(today, -6)) } },
    { label: 'Last 30 days', range: { end: toISO(today), start: toISO(addDays(today, -29)) } },
    { label: 'This month', range: { end: toISO(today), start: toISO(monthStart) } },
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

let runtimeLocale: string | undefined;

/** The runtime's default locale, resolved once. The one fallback for names, week start and typed
 * entry when no `locale` is configured, so they cannot disagree. */
function defaultLocale(): string {
  runtimeLocale ??= new Intl.DateTimeFormat().resolvedOptions().locale;
  return runtimeLocale;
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
  const formatters: LocaleFormatters = {
    full: new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
      weekday: 'long',
      year: 'numeric',
    }),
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

const defaultRangeSelectedMessage = (start: string, end: string): string =>
  `Selected range: ${start} to ${end}`;

function formatFull(date: CalendarDate, locale: string): string {
  return formattersFor(locale).full.format(utcInstant(date));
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

/** Build the 6×7 (42-cell) grid of civil dates covering the displayed month, starting from the
 * first-day-of-week on or before the 1st. A fixed 6-week height keeps the dialog from resizing as the
 * month changes. */
function monthGrid(year: number, month: number, firstDay: number): CalendarDate[] {
  const first: CalendarDate = { day: 1, month, year };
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
// SC 1.4.12 (Text Spacing, AA): `min-h-10`, not `h-10`. A native `<input>`/`<select>` never wraps
// its own value and so keeps a fixed `h-10` (see `input.ts`), but this is a `<button>` whose child is
// flowed text: the formatted date, or for the range trigger a longer "Jun 20, 2026 – Jun 26, 2026"
// string. At 320px with the four text-spacing overrides applied (1.5x line-height, 0.12em
// letter-spacing, 0.16em word-spacing), the range trigger's text wraps to a second line, which a
// fixed `h-10` clips (`scrollHeight: 40` vs. `clientHeight: 38`, measured when this was written;
// no automated check in this repository applies the text-spacing overrides). `min-h-10` keeps the
// usual single-line 40px height while letting the button grow to fit a wrapped second line.
const triggerBase =
  'font-[family-name:inherit] flex w-full items-center justify-between gap-2 rounded-control border border-border-control data-[invalid]:border-destructive forced-colors:data-[invalid]:border-dashed bg-surface text-app-fg focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50';
// `size`: the same sm / md / lg steps as `input.ts`'s `inputSizes` (32 / 40 / 48px; 16px type below
// `md`, `text-sm` from `md` up for `sm` and `md`, `text-base` throughout for `lg`: iOS Safari zooms
// on a focused field under 16px), so a date picker lines up with the inputs beside it. They are
// copied rather than imported, since `input.ts` pulls in the form-associated base and the addon
// markup, which a date picker does not otherwise load. Only the height floor, inline padding and type size
// vary; the three maps below apply them to the trigger button, the text-entry `<input>` and the
// icon-only trigger beside it. The trigger and the icon button keep `min-h-*` (see the SC 1.4.12 note
// above); the native `<input>` keeps a fixed `h-*`, as `input.ts` does.
const triggerSizes: Record<DatePickerSize, string> = {
  sm: 'min-h-8 px-3 py-1 text-base md:text-sm',
  md: 'min-h-10 px-3 py-2 text-base md:text-sm',
  lg: 'min-h-12 px-4 py-2.5 text-base',
};
const entryInputSizes: Record<DatePickerSize, string> = {
  sm: 'h-8 px-3 py-1 text-base md:text-sm',
  md: 'h-10 px-3 py-2 text-base md:text-sm',
  lg: 'h-12 px-4 py-2.5 text-base',
};
const entryTriggerSizes: Record<DatePickerSize, string> = {
  sm: 'min-h-8 min-w-8',
  md: 'min-h-10 min-w-10',
  lg: 'min-h-12 min-w-12',
};
// Text-entry mode uses two strings rather than `triggerBase`, because the two controls have
// different jobs: the `<input>` carries the value and grows, the trigger is a square icon-only
// control beside it.
//
// `entryInputBase` matches `input.ts`'s shape: a fixed `h-10` is correct for a native `<input>` (it
// never wraps its own content but scrolls horizontally, so a taller line box has nothing to clip),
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
  'font-[family-name:inherit] min-w-0 flex-1 rounded-control border border-border-control bg-surface text-app-fg placeholder:text-text-soft focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50 data-[invalid]:border-2 data-[invalid]:border-destructive forced-colors:data-[invalid]:border-dashed';
// A range endpoint's `<input>` sits inside a block-level wrapper carrying its own `<label>`,
// not directly in the flex row, so `entryInputBase`'s `flex-1` has nothing to act on there — `w-full`
// is what makes the field fill its wrapper. The `min-w-0` in the base is still load-bearing: it is
// the WRAPPER's `flex-1 min-w-0` that lets two fields plus the trigger shrink instead of pushing the
// page past 320px (the reflow failure `pnpm check:gallery` checks for in the light theme).
const rangeEntryInputBase = `${entryInputBase} w-full`;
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
const rangeEntryFieldBase = 'min-w-0 grow basis-40';
// `min-h-10 min-w-10`: the trigger is icon-only, so text spacing has nothing to wrap (as for
// `navButtonBase` below), but the 24px target-size floor (SC 2.5.8) applies, and a floor rather than
// a fixed size can only help it. `shrink-0` keeps the trigger's square target when the field beside
// it is squeezed.
const entryTriggerBase =
  'font-[family-name:inherit] inline-flex shrink-0 items-center justify-center rounded-control border border-border-control bg-surface text-app-fg focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50';
// `fixed m-0` are the position and margin `AnchorController` writes through the CSSOM once it
// places the dialog, as classes rather than a `style` attribute, which a strict CSP blocks.
const dialogBase =
  'fixed m-0 z-overlay w-72 rounded-control border border-border bg-surface p-3 text-sm text-app-fg shadow-overlay';
// The month-nav chevron buttons. Two accessibility criteria bear on this one size, and they resolve
// differently:
//
//   SC 1.4.12 (Text Spacing, AA): out of scope. The buttons hold a single icon glyph (an SVG child)
//   and no text content, so a text-spacing override has nothing to act on and a fixed `h-7 w-7`
//   carries no clipping risk.
//
//   SC 2.5.8 (Target Size (Minimum), AA): applies. `h-7 w-7` is 28px at the default `--spacing`, but
//   22.39px if a consumer's stylesheet rescales `--spacing` by 0.8 (this package ships no such
//   rescale, and no automated check here measures rendered target sizes).
//
// So the fixed size stays and a spacing-independent px floor is added underneath it, which leaves
// the default size at 28px. An `h-8 w-8`/`min-h-8 min-w-8` bump would also survive a rescale, but only
// by enlarging the default from 28px to 32px, a visible change for every consumer. `dayBase` below
// and `entryTriggerBase` above use spacing steps because their default sizes
// (32px, 40px) are large enough to survive a 0.8 rescale on their own; this one is not.
// Both axes here: the chevrons are square icon-only shells, so neither dimension has a text label
// whose content floor an explicit `min-*` could displace (see target-size.ts's header).
// `bg-transparent` on every popup button below: without a CSS reset (the island stylesheet ships
// none) a `<button>` keeps the browser's own button face, which is mid-grey under a dark
// `color-scheme` and puts the muted text below 4.5:1. `border-0` is the same reset for the border:
// the browser's default is a 2px outset frame that the island stylesheet does not remove.
const navButtonBase = `font-[family-name:inherit] inline-flex h-7 w-7 ${TARGET_SIZE_MIN_CLASS} items-center justify-center rounded-control border-0 bg-transparent p-0 text-text-muted transition-colors duration-fast ease-standard hover:bg-surface-muted focus:outline-hidden focus:ring-focus focus:ring-focus-ring`;
// `accent-strong`/`accent-contrast` (the `accent` tone of `button()`) is the AA-verified filled-accent
// pairing in every theme `catppuccin-contrast.node.test.ts` covers (light, dark, high-contrast,
// dark-high-contrast and the four Catppuccin flavors).
//
// `data-[today]`: weight alone (`font-semibold`) is hard to read at a glance and invisible once a day
// is also `data-[selected]`, since bold digits sit on the same accent fill either way. Today therefore
// also gets a neutral boundary in `--border-control` (the ≥3:1 interactive-boundary gray, used the same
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
// It is also a separate property from `data-[selected]`'s `bg-[color:var(--accent-strong)]` fill, so a
// day that is both today and selected shows the fill with the neutral border around it.
//
// `data-[in-range]`: the in-between days of a committed range use the accent-soft token pair `dayBase`
// uses for `hover:`, never `data-[selected]`'s accent-strong fill, which is reserved for the two
// endpoints. An in-range day and a selected endpoint are mutually exclusive per day (see
// `#dialogTemplate`'s `isInRange`, strictly between `start`/`end`), so the two variants never compete
// for the same cell.
//
// `forced-colors:data-[selected]:…` / `data-[in-range]:…`: `data-[selected]`'s only signal is
// `bg-[color:var(--accent-strong)]`, a raw color that forced-colors mode overrides like every other
// author background. `data-[today]`'s `border-border-control` collapses to the same system border, so
// without more the two states would be indistinguishable from each other and from a plain day.
// `outline` + `Highlight` (a SystemColor keyword the UA leaves alone) is layered on `data-[selected]`
// only; it does not touch `border-style`, so it cannot be confused with `data-[today]`'s border.
// `data-[in-range]` gets `underline`, a third independent channel, since a run of in-range days
// between two `Highlight`-outlined endpoints needs its own signal.
//
// `h-8 w-8` on a table cell: the cell is the day itself (it takes focus), and CSS table layout
// treats a cell's `height` and `width` as floors, so the 32px (≥24px, SC 2.5.8) target size holds and
// the cell still grows when SC 1.4.12 text spacing widens a two-digit number. The grid uses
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
  'h-8 w-8 rounded-control p-0 text-center text-app-fg transition-colors duration-fast ease-standard hover:bg-accent-soft hover:text-accent-soft-text focus:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring data-[outside]:text-text-soft data-[today]:font-semibold data-[today]:border data-[today]:border-border-control data-[selected]:bg-[color:var(--accent-strong)] data-[selected]:text-[color:var(--accent-contrast)] data-[in-range]:bg-accent-soft data-[in-range]:text-accent-soft-text data-[disabled]:cursor-not-allowed data-[disabled]:text-text-muted data-[disabled]:hover:bg-transparent forced-colors:data-[selected]:outline forced-colors:data-[selected]:outline-2 forced-colors:data-[selected]:[outline-color:Highlight] forced-colors:data-[in-range]:underline forced-colors:data-[disabled]:line-through';

/** Default English copy for the typed-entry hint/messages; each has a config override. */
const DEFAULT_INVALID_LABEL = 'Invalid';
const DEFAULT_FORMAT_HINT = 'Use the format YYYY-MM-DD (for example 2026-06-20).';
const DEFAULT_INVALID_FORMAT_MESSAGE = 'Enter a date in the format YYYY-MM-DD.';
/** Default English copy for the range-only typed-entry states; each has a config override. Both are
 * factual and free of "must"/urgency framing, the same restraint `#defaultOutOfRangeMessage`
 * documents. */
const DEFAULT_INCOMPLETE_RANGE_MESSAGE = 'Enter both a start and an end date.';
const DEFAULT_REVERSED_RANGE_MESSAGE = 'Enter an end date on or after the start date.';
const DEFAULT_RANGE_START_LABEL = 'Start';
const DEFAULT_RANGE_END_LABEL = 'End';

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

/**
 * The date-picker element; the file header documents its behaviour and contracts. The
 * `@customElement` annotation names the tag the class ships with (`DATE_PICKER_DEFAULT_TAG`); a
 * consumer may register it under any tag with {@link defineDatePicker}.
 * @customElement sb-date-picker
 */
export class DatePickerElement extends /* @__PURE__ */ formControl(HTMLElementBase) {
  readonly #baseId = `sb-date-picker-${(datePickerSeq += 1)}`;
  #config: DatePickerConfiguration | null = null;
  #open = false;
  /** Committed value as a civil date, or null for no selection. Single-date mode only. */
  #value: CalendarDate | null = null;
  /** Committed range, or null for no selection. Range mode only. */
  #rangeValue: CivilRange | null = null;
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
  /** What a form reset restores: the first configured value of the mode, until a host writes a
   * default. */
  #default: DatePickerValue | undefined;
  /** A value written before the first `configuration`, which says the mode. */
  #early: DatePickerValue | undefined;
  /** Whether the value was written, picked or restored since it last showed the default. */
  #changed = false;
  /** The range announcement that waits for focus to be back on the trigger. */
  #rangeAnnouncement: ReturnType<typeof setTimeout> | undefined;

  readonly #anchor = new AnchorController(null, {
    floating: () => this.querySelector<HTMLElement>('[data-dp-dialog]'),
    offset: 4,
    placement: 'bottom-start',
    reference: () => this.querySelector<HTMLElement>('[data-dp-trigger]'),
  });

  /** `'date'`, as on the native control. */
  public get type(): 'date' {
    return 'date';
  }

  /** The committed value: `YYYY-MM-DD` or `''`, and for a range `{ start, end }` or `null`. Writing it
   * replaces text the user was typing and leaves {@link defaultValue} alone. A date outside `min` and
   * `max` is kept and reported through `validity`. */
  public get value(): DatePickerValue {
    const config = this.#config;
    if (config === null) return this.#early ?? this.#default ?? '';
    return isRangeConfig(config)
      ? toRange(this.#rangeValue)
      : this.#value
        ? toISO(this.#value)
        : '';
  }

  public set value(value: DatePickerValue) {
    this.#changed = true;
    if (this.#config === null) this.#early = value;
    else this.#show(value);
  }

  /** What a form reset restores, and what shows until something changes the value. */
  public get defaultValue(): DatePickerValue {
    const config = this.#config;
    if (config === null) return this.#default ?? '';
    if (isRangeConfig(config)) return toRange(this.#read(this.#default).range);
    const { date } = this.#read(this.#default);
    return date ? toISO(date) : '';
  }

  public set defaultValue(value: DatePickerValue) {
    this.#default = value;
    if (this.#config !== null && !this.#changed) this.#show(value);
  }

  /** `value` as the mode reads it. One of the other mode, or no date, is no selection. */
  #read(value: DatePickerValue | undefined): {
    date: CalendarDate | null;
    range: CivilRange | null;
  } {
    const range = this.#config !== null && isRangeConfig(this.#config);
    return {
      date: !range && typeof value === 'string' ? parseISO(value) : null,
      range: range && typeof value === 'object' ? parseRange(value) : null,
    };
  }

  /** Commit `value` outside a user gesture: typed drafts and their errors, a pending range anchor and
   * an open calendar are all dropped. A native `form.reset()` has already blanked the light-DOM text
   * fields by now, and lit would skip rewriting a field whose bound value did not change, so the text
   * is written back explicitly. */
  #show(value: DatePickerValue | undefined): void {
    let next = this.#read(value);
    const range = this.#config !== null && isRangeConfig(this.#config);
    // A value that does not fit the mode gives the default.
    if (typeof value === 'string' ? range && value !== '' : !range && value) {
      next = this.#read(this.#default);
    }
    this.#value = next.date;
    this.#rangeValue = next.range;
    this.#rangeAnchor = null;
    this.#entryDraft = null;
    this.#entryError = null;
    this.#rangeStartDraft = null;
    this.#rangeEndDraft = null;
    this.#rangeEntryError = null;
    this.#closeDialog(false);
    this.#renderView();
    this.#restoreEntryText();
  }

  public set configuration(config: DatePickerConfiguration) {
    const previous = this.#config;
    this.#config = config;
    // The value reset restores: what the picker was first configured with (per mode).
    const firstOfMode = previous === null || isRangeConfig(previous) !== isRangeConfig(config);
    // A re-push that carries the same committed value (a parent re-render, a store tick, a sibling
    // field's edit) is not a new authoritative value, so it must not discard in-flight typed text or
    // its error. Only a changed value (the controlled path: onChange, new config, the field
    // re-mirrors) or a mode switch replaces the drafts.
    let valueChanged: boolean;
    if (isRangeConfig(config)) {
      const next = parseRange(config.value);
      valueChanged =
        previous === null || !isRangeConfig(previous) || !sameRange(this.#rangeValue, next);
      this.#rangeValue = next;
      this.#value = null;
    } else {
      const next = config.value ? parseISO(config.value) : null;
      valueChanged =
        previous === null || isRangeConfig(previous) || !sameOptionalDate(this.#value, next);
      this.#value = next;
      this.#rangeValue = null;
    }
    if (firstOfMode) {
      this.#changed = false;
      // A default of the other mode does not count.
      if (
        this.#default === undefined ||
        (typeof this.#default === 'object') !== isRangeConfig(config)
      ) {
        this.#default = config.value ?? (isRangeConfig(config) ? null : '');
      }
    } else {
      this.#changed ||= valueChanged;
    }
    if (valueChanged) {
      this.#rangeAnchor = null;
      this.#entryDraft = null;
      this.#entryError = null;
      this.#rangeStartDraft = null;
      this.#rangeEndDraft = null;
      this.#rangeEntryError = null;
    }
    // Disabling while the calendar is open ends the gesture: the dialog closes rather than staying
    // live behind a frozen field.
    if (this.#open && this.#isDisabled()) this.#closeDialog(false);
    else this.#renderView();
    const pending = this.takePendingState();
    if (pending !== null) this.restoreFormState(pending.state);
  }

  public get configuration(): DatePickerConfiguration | null {
    return this.#config;
  }

  /** Observed so a host `name` added, changed or removed later renames the submitted entries. */
  public static readonly observedAttributes: readonly string[] = ['name', 'required'];

  public attributeChangedCallback(name: string): void {
    if ((name !== 'name' || this.hostWroteName()) && this.#config) this.#renderView();
  }

  public connectedCallback(): void {
    setDefaultDisplay(this, 'block');
    upgradeProperties(this, ['configuration']);
    this.upgradeFormProperties();
    this.addEventListener('focusout', this.#onFocusout);
    if (this.#config) this.#renderView();
  }

  /**
   * Focus the control a user types into: the text-entry input (the start input in range entry), or
   * the trigger button in picker-only mode. This host is a light-DOM custom element with no
   * `tabindex`, so the inherited `focus()` does nothing. The picker-only label's click goes to the
   * same trigger.
   */
  public override focus(options?: FocusOptions): void {
    const target = this.querySelector<HTMLElement>('[data-dp-input], [data-dp-trigger]');
    if (target === null) {
      super.focus(options);
      return;
    }
    target.focus(options);
  }

  /**
   * Enter in a text entry: the field has already committed in place, so the keypress is not
   * allowed to reach implicit submission with unparsed text. Once the commit was accepted the
   * owning form is submitted here instead (`requestSubmit()`, so validation runs), which is what
   * Enter does in every other text field; a rejected entry keeps the form from submitting and
   * shows its inline error.
   */
  #submitAfterCommit(accepted: boolean): void {
    if (accepted) this.form?.requestSubmit();
  }

  public disconnectedCallback(): void {
    // A move/reconnect ends the gesture (as for menu/popover): close without focus restore, so the
    // reconnect renders closed rather than open with no outside-click listener or anchor.
    this.#closeDialog(false);
    this.removeEventListener('focusout', this.#onFocusout);
    document.removeEventListener('pointerdown', this.#onOutsidePointer, true);
    document.removeEventListener('keydown', this.#onDocumentKeydown);
    this.#anchor.stop();
  }

  #locale(): string {
    return this.#config?.locale ?? defaultLocale();
  }

  /** A typed date's meaning: the `parse` hook's answer when one is configured (its `Date` read in the
   * local time zone), else `YYYY-MM-DD` or the numeric date in the configured locale's order. */
  #parseEntry(raw: string): CalendarDate | null {
    const hook = this.#config?.parse;
    if (hook) {
      const date = hook(raw.trim());
      return date ? civilOfLocalDate(date) : null;
    }
    return parseEntryText(raw, this.#locale());
  }

  #isDisabled(): boolean {
    return this.#config?.disabled === true || this.isDisabled();
  }

  #openDialog(): void {
    if (this.#open || this.#isDisabled()) return;
    const config = this.#config;
    this.#open = true;
    this.#seedRangeAnchorFromTypedStart();
    this.#focused =
      config && isRangeConfig(config)
        ? (this.#rangeAnchor ?? this.#rangeValue?.start ?? todayCivil())
        : (this.#value ?? todayCivil());
    document.addEventListener('pointerdown', this.#onOutsidePointer, true);
    document.addEventListener('keydown', this.#onDocumentKeydown);
    this.#focusGridPending = true;
    this.#renderView();
    this.#anchor.start();
  }

  #closeDialog(restoreFocus: boolean): void {
    if (!this.#open) return;
    this.#open = false;
    this.#focused = null;
    // A pending (anchor-only) range pick does not survive a close: Escape/outside-click cancels it,
    // as single mode discards an uncommitted focus move. The next open always starts fresh.
    this.#rangeAnchor = null;
    document.removeEventListener('pointerdown', this.#onOutsidePointer, true);
    document.removeEventListener('keydown', this.#onDocumentKeydown);
    this.#anchor.stop();
    this.#renderView();
    if (restoreFocus) this.querySelector<HTMLElement>('[data-dp-trigger]')?.focus();
  }

  /** Dispatches to the single- or range-mode selection handler; the caller (click handler, grid
   * Enter/Space) does not need to know which mode is active. */
  #selectDay(date: CalendarDate): void {
    const config = this.#config;
    // A disabled picker commits nothing, even from a dialog that was open when it was disabled.
    if (!config || this.#isDisabled()) return;
    // An out-of-bounds day is inert: the dialog stays open so the user can pick again, as if they
    // had clicked the gap between cells. Nothing is committed and nothing is clamped to the nearest
    // in-bounds date (that would be a different date than the one they clicked). The check runs
    // before the mode split, so a bounded range refuses the same days a bounded single date does;
    // with neither `min` nor `max` set, `outOfBounds` is always false.
    if (outOfBounds(date, resolveBounds(config))) return;
    if (isRangeConfig(config)) {
      this.#selectRangeDay(config, date);
      return;
    }
    this.#commitSingle(config, date);
    this.#closeDialog(true);
  }

  /**
   * The single commit path for single-date mode. Both routes (a calendar day pick and a typed
   * entry) go through here, so `onChange` receives the same `YYYY-MM-DD` string and the element ends
   * in the same state either way; a consumer cannot tell which route produced a value, because there
   * is only one.
   */
  #commitSingle(config: SingleDatePickerConfiguration, date: CalendarDate): void {
    const changed = !sameOptionalDate(this.#value, date);
    this.#value = date;
    this.#entryDraft = null;
    this.#entryError = null;
    this.#changed = true;
    this.syncForm();
    this.#report(changed, () => config.onChange?.(toISO(date)));
  }

  /** A committed value is one step: `input` and `change`, unless it is the value already held. */
  #report(changed: boolean, callback: () => void): void {
    if (changed) reportChoice(this, callback);
    else callback();
  }

  /** The single-date config, or `null` in range mode — the narrowing the typed-entry paths need. */
  #singleConfig(): SingleDatePickerConfiguration | null {
    const config = this.#config;
    if (!config || isRangeConfig(config)) return null;
    return config;
  }

  #textEntryConfig(): SingleDatePickerConfiguration | null {
    const config = this.#singleConfig();
    return config?.textEntry === true ? config : null;
  }

  /** The text the entry field shows: the user's in-flight draft, else the committed value. */
  #entryValue(): string {
    return this.#entryDraft ?? (this.#value ? toISO(this.#value) : '');
  }

  readonly #onEntryInput = (event: Event): void => {
    event.stopPropagation();
    this.#entryDraft = (event.currentTarget as HTMLInputElement).value;
    // Calm feedback: an error is raised at commit time and retracted the moment the user resumes
    // typing, never raised keystroke by keystroke while a value is still half-entered.
    if (this.#entryError !== null) {
      this.#entryError = null;
      this.#renderView();
    }
  };

  readonly #onEntryChange = (event: Event): void => {
    event.stopPropagation();
    this.#commitEntry();
  };

  readonly #onEntryKeydown = (event: KeyboardEvent): void => {
    // Enter confirming an IME candidate is not a commit: the text is still being composed. WebKit sends
    // it after `compositionend`, so `isComposing` is already false and only the key code tells.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      // Commit in place rather than letting the keypress reach an enclosing form's implicit submit
      // with text that may not have been parsed yet.
      event.preventDefault();
      this.#submitAfterCommit(this.#commitEntry());
      return;
    }
    // Alt+ArrowDown opens the calendar from the field (the WAI-ARIA combobox convention). A plain
    // ArrowDown is left alone: inside a text field it moves the caret, and taking it would break
    // ordinary editing.
    if (event.key === 'ArrowDown' && event.altKey) {
      event.preventDefault();
      this.#openDialog();
    }
  };

  /**
   * Parse and commit the typed draft. Called on Enter and on the field's native `change`
   * (i.e. leaving the field after editing). A no-op when nothing has been typed since the last
   * commit, so re-blurring an untouched field never re-fires `onChange`. Returns whether the field
   * now holds an accepted value (or none): `false` when the typed text was rejected.
   */
  #commitEntry(): boolean {
    const config = this.#textEntryConfig();
    const draft = this.#entryDraft;
    if (!config) return false;
    if (draft === null) return this.#entryError === null;
    const raw = draft.trim();

    if (raw === '') {
      // An emptied field is a clear: the same `''` the Clear control commits.
      this.#entryDraft = null;
      this.#entryError = null;
      const hadValue = this.#value !== null;
      this.#value = null;
      this.#changed = true;
      this.syncForm();
      if (hadValue) reportChoice(this, () => config.onChange?.(''));
      this.#renderAfterEntry(config);
      return true;
    }

    const parsed = this.#parseEntry(raw);
    if (!parsed) {
      this.#entryError = 'format';
      this.#renderView();
      return false;
    }
    if (outOfBounds(parsed, resolveBounds(config))) {
      this.#entryError = 'range';
      this.#renderView();
      return false;
    }
    this.#commitSingle(config, parsed);
    this.#renderAfterEntry(config);
    return true;
  }

  /** Render after a typed commit. lit rewrites a field only when its bound value differs from the
   * last render, so a configuration pushed by `onChange` with the previous value would leave the
   * typed text on screen: write the text back explicitly. */
  #renderAfterEntry(committed: DatePickerConfiguration): void {
    this.#renderView();
    if (this.#config !== committed) this.#restoreEntryText();
  }

  /** The inline message to show below the entry field, or `null` when there is nothing to say. */
  #entryMessage(config: SingleDatePickerConfiguration): string | null {
    const rejection = this.#rejectionMessage();
    if (rejection !== null) return rejection;
    // Consumer-owned invalidity (a form-level verdict), shown when the picker itself has no verdict
    // of its own to report.
    return config.invalid === true && config.errorMessage ? config.errorMessage : null;
  }

  /** The message for the picker's own refusal of typed text (single or range), or `null` when the last
   * typed commit was accepted or nothing was typed. Shared by the inline message and form validity. */
  #rejectionMessage(): string | null {
    const single = this.#textEntryConfig();
    if (single) {
      if (this.#entryError === 'format') {
        return single.invalidFormatMessage ?? DEFAULT_INVALID_FORMAT_MESSAGE;
      }
      if (this.#entryError === 'range') {
        return this.#outOfRangeMessage(single);
      }
      return null;
    }
    const range = this.#rangeEntryConfig();
    const error = this.#rangeEntryError;
    if (!range || !error) return null;
    if (error.reversed) return range.reversedRangeMessage ?? DEFAULT_REVERSED_RANGE_MESSAGE;
    return this.#rangeFieldMessage(range, error.start) ?? this.#rangeFieldMessage(range, error.end);
  }

  /** The out-of-window message: the configured string, the configured function's answer for the
   * locale-formatted bounds, else `#defaultOutOfRangeMessage`. */
  #outOfRangeMessage(config: DatePickerConfiguration): string {
    const custom = config.outOfRangeMessage;
    if (typeof custom === 'string') return custom;
    if (custom === undefined) return this.#defaultOutOfRangeMessage(config);
    const { max, min } = resolveBounds(config);
    const locale = this.#locale();
    return custom({
      max: max ? formatMedium(max, locale) : null,
      min: min ? formatMedium(min, locale) : null,
    });
  }

  /** Factual, locale-formatted statement of the accepted window, free of "must"/"deadline"/urgency
   * framing. */
  #defaultOutOfRangeMessage(config: DatePickerConfiguration): string {
    const { max, min } = resolveBounds(config);
    const locale = this.#locale();
    if (min && max) {
      return `Enter a date between ${formatMedium(min, locale)} and ${formatMedium(max, locale)}.`;
    }
    if (min) return `Enter a date on or after ${formatMedium(min, locale)}.`;
    if (max) return `Enter a date on or before ${formatMedium(max, locale)}.`;
    return DEFAULT_INVALID_FORMAT_MESSAGE;
  }

  /** The two-click range flow: the first pick sets `#rangeAnchor` and leaves the dialog open; the
   * second pick commits `{ start, end }` (swapped into order if picked in reverse) and closes, the
   * same commit-and-close shape single mode uses. A pick after a completed range (the dialog
   * necessarily reopened, since `#rangeAnchor` is cleared on close) always starts a new range. */
  #selectRangeDay(config: RangeDatePickerConfiguration, date: CalendarDate): void {
    const anchor = this.#rangeAnchor;
    if (!anchor) {
      this.#rangeAnchor = date;
      // The committed range stays in place until a second pick replaces it: cancelling (Escape /
      // outside click) must leave the displayed and submitted range untouched.
      // In typed-entry mode a first pick also settles the start field's text, so the two routes
      // stay visibly in step: the pending anchor and a typed-but-uncommitted start are the same
      // state, reached from different directions. Stale drafts are dropped so the fields mirror what
      // the calendar shows rather than text the user abandoned.
      this.#rangeStartDraft = null;
      this.#rangeEndDraft = null;
      this.#rangeEntryError = null;
      this.#focused = date;
      this.#renderView();
      return;
    }
    // D4: the calendar swaps a reversed pick, unlike typed text. "The swap follows the gesture that
    // supplies the second endpoint": a click carries no ordering intent and rewrites no text the
    // user authored.
    const reversed = compareDate(anchor, date) > 0;
    const start = reversed ? date : anchor;
    const end = reversed ? anchor : date;
    this.#commitRange(config, start, end);
    this.#closeDialog(true);
  }

  /**
   * The single commit path for range mode, the counterpart of `#commitSingle`. All three routes
   * (the two-click calendar flow, a preset button, and typed entry) go through here, so `onChange`
   * receives the same `{ start, end }` and the element ends in the same state; a consumer cannot
   * tell which route produced a range, because there is only one. Callers own closing the dialog
   * (the typed route has none open).
   */
  #commitRange(config: RangeDatePickerConfiguration, start: CalendarDate, end: CalendarDate): void {
    const changed = !sameRange(this.#rangeValue, { end, start });
    this.#rangeValue = { end, start };
    this.#rangeAnchor = null;
    this.#rangeStartDraft = null;
    this.#rangeEndDraft = null;
    this.#rangeEntryError = null;
    this.#changed = true;
    this.syncForm();
    this.#report(changed, () => config.onChange?.({ end: toISO(end), start: toISO(start) }));
    // The dialog closes on every route but typed entry, and its own live region leaves with it, so
    // the commit is spoken here (#49). When it closes, focus goes back to the trigger, and what a
    // screen reader says about that drops an announcement made in the same moment (#456).
    // What is spoken is the range now held: `onChange` may have pushed another one, or none.
    clearTimeout(this.#rangeAnnouncement);
    if (!this.#rangeValue) return;
    const message = this.#rangeMessage(this.#rangeValue);
    if (this.#open) {
      this.#rangeAnnouncement = setTimeout(() => announce(message), RANGE_ANNOUNCE_DELAY_MS);
    } else {
      announce(message);
    }
  }

  /** The "Selected range" sentence for a committed range, in the configured locale. */
  #rangeMessage(range: { readonly end: CalendarDate; readonly start: CalendarDate }): string {
    const config = this.#config;
    const message =
      (config && isRangeConfig(config) ? config.rangeSelectedMessage : undefined) ??
      defaultRangeSelectedMessage;
    const locale = this.#locale();
    return message(formatFull(range.start, locale), formatFull(range.end, locale));
  }

  #selectPreset(config: RangeDatePickerConfiguration, preset: DatePickerPreset): void {
    if (this.#isDisabled()) return;
    const range = parseRange(preset.range);
    if (!range || rangeOutOfBounds(range, resolveBounds(config))) return;
    this.#commitRange(config, range.start, range.end);
    this.#closeDialog(true);
  }

  /** The range config, or `null` unless both range mode and `textEntry` are active. */
  #rangeEntryConfig(): RangeDatePickerConfiguration | null {
    const config = this.#config;
    if (!config || !isRangeConfig(config) || config.textEntry !== true) return null;
    return config;
  }

  /** The text a range endpoint's field shows: the user's in-flight draft, else a pending calendar
   * anchor (start field only; D3), else the committed endpoint. */
  #rangeEntryValue(endpoint: RangeEndpoint): string {
    const draft = endpoint === 'start' ? this.#rangeStartDraft : this.#rangeEndDraft;
    if (draft !== null) return draft;
    // A pending calendar anchor outranks the committed range it is about to replace: the start field
    // shows the anchor and the end field waits for the second pick.
    if (this.#rangeAnchor) return endpoint === 'start' ? toISO(this.#rangeAnchor) : '';
    const range = this.#rangeValue;
    return range ? toISO(endpoint === 'start' ? range.start : range.end) : '';
  }

  /**
   * D3: a typed-but-incomplete start is the two-click flow's `#rangeAnchor`, so opening the
   * calendar adopts it and one click finishes the range. Runs on every open (never cached), which
   * is what makes `#closeDialog`'s unconditional anchor reset safe. A no-op outside range
   * typed-entry mode, when a range is already committed, when the end is also filled, or when the
   * typed start is unparseable or out of bounds.
   */
  #seedRangeAnchorFromTypedStart(): void {
    const config = this.#rangeEntryConfig();
    if (!config || this.#rangeAnchor || this.#rangeValue) return;
    const start = this.#parseEntry(this.#rangeEntryValue('start').trim());
    if (!start || outOfBounds(start, resolveBounds(config))) return;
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
      this.#renderView();
    }
  }

  readonly #onRangeStartInput = (event: Event): void => {
    this.#onRangeEntryInput('start', event);
  };

  readonly #onRangeEndInput = (event: Event): void => {
    this.#onRangeEntryInput('end', event);
  };

  /** Leaving a field is an implicit commit; it never raises the half-entered message (D3). */
  readonly #onRangeEntryChange = (event: Event): void => {
    event.stopPropagation();
    this.#commitRangeEntry(false);
  };

  readonly #onRangeEntryKeydown = (event: KeyboardEvent): void => {
    // As in `#onEntryKeydown`: an Enter that confirms an IME candidate is not a commit.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      // Commit in place rather than letting the keypress reach an enclosing form's implicit submit
      // with text that may not have been parsed yet. Enter is the explicit commit.
      event.preventDefault();
      this.#submitAfterCommit(this.#commitRangeEntry(true));
      return;
    }
    if (event.key === 'ArrowDown' && event.altKey) {
      event.preventDefault();
      this.#openDialog();
    }
  };

  /**
   * Parse and commit the typed range. `explicit` is true for Enter and false for a field's native
   * `change`; it changes one thing, whether a missing endpoint is named, because a user moving
   * between the two fields of a half-entered range has not finished, and flagging them would be
   * keystroke-by-keystroke feedback. Everything else (unparseable text, an out-of-bounds endpoint, a
   * reversed pair) is reported either way, since those are wrong regardless of what the other field
   * holds. A no-op when nothing has been typed since the last commit, so re-blurring an untouched
   * field never re-fires `onChange`. Returns whether the fields now hold an accepted range (or
   * none): `false` when the typed text was rejected or is still incomplete.
   */
  #commitRangeEntry(explicit: boolean): boolean {
    const config = this.#rangeEntryConfig();
    if (!config) return false;
    if (this.#rangeStartDraft === null && this.#rangeEndDraft === null) {
      return this.#rangeEntryError === null;
    }
    const rawStart = this.#rangeEntryValue('start').trim();
    const rawEnd = this.#rangeEntryValue('end').trim();

    if (rawStart === '' && rawEnd === '') {
      // Both fields emptied is a clear: the same `null` the Clear control commits. One field
      // emptied is not; that is a half-entered range, handled below.
      const hadValue = this.#rangeValue !== null;
      this.#rangeStartDraft = null;
      this.#rangeEndDraft = null;
      this.#rangeEntryError = null;
      this.#rangeValue = null;
      this.#rangeAnchor = null;
      this.#changed = true;
      this.syncForm();
      if (hadValue) reportChoice(this, () => config.onChange?.(null));
      this.#renderAfterEntry(config);
      return true;
    }

    const bounds = resolveBounds(config);
    const evaluate = (raw: string): { date: CalendarDate | null; kind: EntryErrorKind | null } => {
      if (raw === '') return { date: null, kind: explicit ? 'missing' : null };
      const parsed = this.#parseEntry(raw);
      if (!parsed) return { date: null, kind: 'format' };
      if (outOfBounds(parsed, bounds)) return { date: null, kind: 'range' };
      return { date: parsed, kind: null };
    };
    const start = evaluate(rawStart);
    const end = evaluate(rawEnd);

    if (!start.date || !end.date) {
      const hasFault = start.kind !== null || end.kind !== null;
      this.#rangeEntryError = hasFault
        ? { end: end.kind, reversed: false, start: start.kind }
        : null;
      this.#renderView();
      return false;
    }
    if (compareDate(start.date, end.date) > 0) {
      // D4: rejected, never reordered. Both typed strings stay exactly as the user wrote them.
      this.#rangeEntryError = { end: null, reversed: true, start: null };
      this.#renderView();
      return false;
    }
    this.#commitRange(config, start.date, end.date);
    this.#renderAfterEntry(config);
    return true;
  }

  /** The inline message for one typed range endpoint, or `null` when that endpoint is fine. */
  #rangeFieldMessage(
    config: RangeDatePickerConfiguration,
    kind: EntryErrorKind | null
  ): string | null {
    switch (kind) {
      case 'format':
        return config.invalidFormatMessage ?? DEFAULT_INVALID_FORMAT_MESSAGE;
      case 'missing':
        return config.incompleteRangeMessage ?? DEFAULT_INCOMPLETE_RANGE_MESSAGE;
      case 'range':
        return this.#outOfRangeMessage(config);
      default:
        return null;
    }
  }

  /** The pair-level message: a reversed order, else the consumer's own static verdict (shown when
   * the picker has no verdict of its own to report, mirroring `#entryMessage`'s last branch). */
  #rangePairMessage(config: RangeDatePickerConfiguration): string | null {
    if (this.#rangeEntryError?.reversed === true) {
      return config.reversedRangeMessage ?? DEFAULT_REVERSED_RANGE_MESSAGE;
    }
    return config.invalid === true && config.errorMessage ? config.errorMessage : null;
  }

  #clear(): void {
    const config = this.#config;
    if (!config || this.#isDisabled()) return;
    this.#changed = true;
    if (isRangeConfig(config)) {
      const hadValue = this.#rangeValue !== null;
      this.#rangeValue = null;
      this.#rangeAnchor = null;
      // Clear also drops any in-flight typed drafts/errors, so the fields reflect the cleared value
      // rather than stale text the user never committed.
      this.#rangeStartDraft = null;
      this.#rangeEndDraft = null;
      this.#rangeEntryError = null;
      this.syncForm();
      this.#report(hadValue, () => config.onChange?.(null));
    } else {
      const hadValue = this.#value !== null;
      this.#value = null;
      // Clear also drops any in-flight typed draft/error, so the field reflects the cleared value
      // rather than stale text the user never committed.
      this.#entryDraft = null;
      this.#entryError = null;
      this.syncForm();
      this.#report(hadValue, () => config.onChange?.(''));
    }
    this.#closeDialog(true);
  }

  /** Change the displayed month without moving DOM focus off the nav button (roving day clamps into
   * the new month). lit patches the stable grid in place, so nav-button focus survives the re-render. */
  #shiftMonth(delta: number): void {
    if (!this.#focused) return;
    this.#focused = addMonths(this.#focused, delta);
    this.#renderView();
  }

  /** Move the roving focus by `delta` days (or to an explicit target), then focus the new day. */
  #moveFocus(next: CalendarDate): void {
    this.#focused = next;
    this.#focusGridPending = true;
    this.#renderView();
  }

  readonly #onOutsidePointer = (event: Event): void => {
    if (!this.contains(event.target as Node)) this.#closeDialog(false);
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
    if (!this.#open || next === null || next.contains(this) || this.contains(next)) return;
    this.#closeDialog(false);
  };

  /**
   * Keys that act on the open dialog wherever focus is, registered on `document` while it is open.
   * Escape closes it and returns focus to the trigger. `preventDefault` claims the key, so an
   * enclosing `<dialog>` does not also cancel and an outer layer does not handle it twice; a key an
   * inner layer already claimed is left alone, and so is one pressed while focus is on an unrelated
   * control outside the picker (a modal dialog above it keeps its Escape). A Tab pressed with nothing
   * focused (focus on `<body>` or another element that contains the picker) enters the dialog rather
   * than the page; a Tab inside the dialog is handled by {@link #onDialogKeydown} first.
   */
  readonly #onDocumentKeydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented) return;
    const active = document.activeElement;
    const unfocused = active === null || active.contains(this);
    if (event.key === 'Escape') {
      if (!unfocused && !this.contains(active)) return;
      event.preventDefault();
      this.#closeDialog(true);
      return;
    }
    if (unfocused) this.#moveTabFocus(event);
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
    const active = document.activeElement;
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
    const firstDay = firstDayOfWeek(this.#locale());
    // The grid's columns mirror under `dir=rtl`, so the horizontal pair inverts too: the
    // visually-left cell is the next day. Read per keystroke (never cached, never a config flag) so a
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
        // Ctrl, or Shift (APG alias): previous year; otherwise previous month.
        this.#moveFocus(addMonths(focused, event.ctrlKey || event.shiftKey ? -12 : -1));
        break;
      case 'PageDown':
        this.#moveFocus(addMonths(focused, event.ctrlKey || event.shiftKey ? 12 : 1));
        break;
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

  #renderView(): void {
    render(this.#template(), this);
    this.syncForm();
    if (this.#focusGridPending) {
      this.#focusGridPending = false;
      this.querySelector<HTMLElement>('[data-dp-day][tabindex="0"]')?.focus();
    }
  }

  protected override configuredControl(): ConfiguredControl {
    return this.#config ?? {};
  }

  protected override get formReady(): boolean {
    return this.#config !== null;
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.querySelector<HTMLElement>('[data-dp-input], [data-dp-trigger]');
  }

  /**
   * This picker's committed value, never the text a field is showing. A single date is the `name`
   * entry (`''` while empty); a range is the two entries `{name}-start` / `{name}-end` (each `''`
   * while unset). An unnamed picker contributes nothing. The restorable state is kept even while
   * nothing is submitted (disabled or unnamed), except for a secret.
   */
  protected override formSubmission(): FormSubmission {
    const config = this.#config;
    if (config === null) return { state: null, value: null };
    const name = this.submitName();
    const submits = name !== '' && !this.#isDisabled();
    let state: string;
    let value: FormData | string | null = null;
    if (isRangeConfig(config)) {
      const { end, start } = toRange(this.#rangeValue) ?? { end: '', start: '' };
      state = JSON.stringify(this.#rangeValue ? [start, end] : []);
      if (submits) {
        value = new FormData();
        value.set(`${name}-start`, start);
        value.set(`${name}-end`, end);
      }
    } else {
      state = this.#value ? toISO(this.#value) : '';
      if (submits) value = state;
    }
    return { state: isSecretAutocomplete(config.autocomplete) ? null : state, value };
  }

  /** A rejected typed entry makes the field invalid, so a form cannot be submitted silently while the
   * field visibly disagrees with the value it would post. A committed date outside `min` and `max` is
   * reported as a native date field does. */
  protected override formViolation(): ConstraintViolation | null {
    const config = this.#config;
    if (config === null) return null;
    const message = this.#rejectionMessage();
    if (message !== null) return { flags: { customError: true }, message };
    const dates = this.#rangeValue
      ? [this.#rangeValue.start, this.#rangeValue.end]
      : this.#value
        ? [this.#value]
        : [];
    if (dates.length === 0) return this.missingValue(config.label);
    const { max, min } = resolveBounds(config);
    const rangeUnderflow = min !== null && dates.some((date) => compareDate(date, min) < 0);
    const rangeOverflow = max !== null && dates.some((date) => compareDate(date, max) > 0);
    return rangeUnderflow || rangeOverflow
      ? { flags: { rangeOverflow, rangeUnderflow }, message: this.#outOfRangeMessage(config) }
      : null;
  }

  /** A state is a `YYYY-MM-DD` or `''` in single mode and a JSON `[start, end]` or `[]` in range mode.
   * Malformed, out-of-bounds or other-mode state is ignored. */
  protected override restoreFormState(state: string | null): void {
    const config = this.#config;
    if (!config || state === null || isSecretAutocomplete(config.autocomplete)) return;
    const bounds = resolveBounds(config);
    if (!isRangeConfig(config)) {
      const date = parseISO(state);
      if (state !== '' && (!date || outOfBounds(date, bounds))) return;
      this.#changed = true;
      this.#show(state);
      return;
    }
    let pair: unknown;
    try {
      pair = JSON.parse(state);
    } catch {
      return;
    }
    if (!Array.isArray(pair)) return;
    let range: DateRange | null = null;
    if (pair.length !== 0) {
      const [start, end] = pair as unknown[];
      if (pair.length !== 2 || typeof start !== 'string' || typeof end !== 'string') return;
      range = { end, start };
      const civil = parseRange(range);
      if (!civil || rangeOutOfBounds(civil, bounds)) return;
    }
    this.#changed = true;
    this.#show(range);
  }

  /** Text the browser fills in counts as typed, also in a field whose value is never restored. */
  protected override autofillFormValue(text: string): void {
    const date = this.#parseEntry(text);
    if (this.#singleConfig() && date) this.value = toISO(date);
  }

  protected override resetFormValue(): void {
    this.#changed = false;
    this.#show(this.defaultValue);
  }

  /** Form-level disabling (`<fieldset disabled>`): the same effect as `configuration.disabled`. */
  protected override formDisabledChanged(): void {
    if (this.#isDisabled()) this.#closeDialog(false);
    this.#renderView();
  }

  #restoreEntryText(): void {
    const fields: ReadonlyArray<[string, string]> = [
      ['[data-dp-input]:not([data-dp-input-start]):not([data-dp-input-end])', this.#entryValue()],
      ['[data-dp-input-start]', this.#rangeEntryValue('start')],
      ['[data-dp-input-end]', this.#rangeEntryValue('end')],
    ];
    for (const [selector, text] of fields) {
      const input = this.querySelector<HTMLInputElement>(selector);
      if (input && input.value !== text) input.value = text;
    }
  }

  /**
   * Single-date text-entry mode: a `<label for>`, a real `<input>` beside an icon-only calendar
   * trigger, an always-visible format hint, and an optional inline error. Replaces
   * `#triggerTemplate` when `textEntry` is true.
   */
  #entryTemplate(config: SingleDatePickerConfiguration): TemplateResult {
    const labelId = `${this.#baseId}-label`;
    // In this mode `config.id` lands on the input, not the trigger: the input is the control a
    // `formErrorSummary()` anchor (`<a href="#id">`) should focus, since it is where the user fixes
    // the value. Picker-only mode puts `config.id` on the trigger.
    const inputId = config.id ?? `${this.#baseId}-input`;
    const hintId = `${this.#baseId}-hint`;
    const errorId = `${this.#baseId}-error`;
    const dialogId = `${this.#baseId}-dialog`;
    const disabled = this.#isDisabled();
    const message = this.#entryMessage(config);
    const invalid = message !== null || config.invalid === true;
    this.#syncHostInvalid(invalid);
    // `composeDescribedBy`: hint id before error id (the "help before error" ordering of
    // `field.ts`'s `fieldA11y()`, which `input.ts` follows), with the caller's own `describedBy`
    // kept ahead of both rather than replaced by them; the helper exists so that no source silently
    // drops another.
    const describedBy = composeDescribedBy(
      config.describedBy,
      hintId,
      message !== null ? errorId : undefined
    );
    return html`
      <label
        class=${cx(
          config.hideLabel ? visuallyHiddenClass() : 'mb-2 block text-sm font-semibold text-app-fg'
        )}
        for=${inputId}
        id=${labelId}
      >
        ${config.label}${requiredMarker(this.required)}
      </label>
      <div class="flex items-center gap-2">
        <input
          aria-describedby=${describedBy ?? nothing}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-required=${ifDefined(this.required ? 'true' : undefined)}
          autocomplete=${config.autocomplete ?? 'off'}
          class=${cn(entryInputBase, entryInputSizes[config.size ?? 'md'])}
          data-dp-input
          ?data-invalid=${invalid}
          data-testid=${config.testId ? `${config.testId}-input` : nothing}
          ?disabled=${disabled}
          id=${inputId}
          placeholder=${config.placeholder ?? 'YYYY-MM-DD'}
          spellcheck="false"
          type="text"
          .value=${this.#entryValue()}
          @change=${this.#onEntryChange}
          @input=${this.#onEntryInput}
          @keydown=${this.#onEntryKeydown}
        />
        <button
          aria-controls=${this.#open ? dialogId : nothing}
          aria-expanded=${this.#open ? 'true' : 'false'}
          aria-haspopup="dialog"
          aria-label=${config.openLabel ?? 'Choose date'}
          class=${cn(entryTriggerBase, entryTriggerSizes[config.size ?? 'md'], config.class)}
          data-dp-trigger
          data-testid=${config.testId ?? nothing}
          ?disabled=${disabled}
          id=${`${this.#baseId}-trigger`}
          type="button"
          @click=${(): void => this.#openDialog()}
          @keydown=${this.#onTriggerKeydown}
        >
          ${icon('Calendar', { size: 'sm' })}
        </button>
      </div>
      <p class="mt-1 text-xs text-text-muted" data-dp-hint id=${hintId}>
        ${config.formatHint ?? DEFAULT_FORMAT_HINT}
      </p>
      ${
        message !== null
          ? html`${errorDescription(errorId, message)}
              <p
                class="mt-1 text-xs font-medium text-destructive-soft-text"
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
   * Range text-entry mode: a `role="group"` labelled by `config.label`, holding two
   * `<label for>` + `<input>` endpoint fields (never one field plus a separator; D1/D2) beside the
   * same icon-only calendar trigger single mode uses, then one shared format hint (both endpoints
   * take the same format) and up to three inline messages: one per endpoint, plus a pair-level slot
   * for the reversed-order verdict and the consumer's own static `errorMessage`. Each field is
   * described by the hint, its own error, and the pair error, never the other endpoint's.
   */
  #rangeEntryTemplate(config: RangeDatePickerConfiguration): TemplateResult {
    const labelId = `${this.#baseId}-label`;
    // As in single text-entry mode, `config.id` lands on the control an error-summary anchor should
    // focus — here the START field, the first place a user fixes a range.
    const startId = config.id ?? `${this.#baseId}-start`;
    const endId = `${this.#baseId}-end`;
    const hintId = `${this.#baseId}-hint`;
    const startErrorId = `${this.#baseId}-error-start`;
    const endErrorId = `${this.#baseId}-error-end`;
    const pairErrorId = `${this.#baseId}-error-range`;
    const dialogId = `${this.#baseId}-dialog`;
    const disabled = this.#isDisabled();
    const error = this.#rangeEntryError;
    const startMessage = this.#rangeFieldMessage(config, error?.start ?? null);
    const endMessage = this.#rangeFieldMessage(config, error?.end ?? null);
    const pairMessage = this.#rangePairMessage(config);
    const startInvalid = startMessage !== null || pairMessage !== null;
    const endInvalid = endMessage !== null || pairMessage !== null;
    this.#syncHostInvalid(startInvalid || endInvalid);
    const describedBy = (own: string | undefined): string | undefined =>
      composeDescribedBy(
        config.describedBy,
        hintId,
        own,
        pairMessage !== null ? pairErrorId : undefined
      );
    const field = (
      endpoint: RangeEndpoint,
      id: string,
      label: string,
      invalid: boolean,
      own: string | undefined,
      onInput: (event: Event) => void
    ): TemplateResult => html`
      <div class=${rangeEntryFieldBase}>
        <label class="mb-1 block text-xs font-medium text-text-muted" for=${id}>${label}</label>
        <input
          aria-describedby=${describedBy(own) ?? nothing}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-required=${ifDefined(this.required ? 'true' : undefined)}
          autocomplete=${config.autocomplete ?? 'off'}
          class=${cn(rangeEntryInputBase, entryInputSizes[config.size ?? 'md'])}
          data-dp-input
          ?data-invalid=${invalid}
          data-testid=${config.testId ? `${config.testId}-${endpoint}-input` : nothing}
          ?data-dp-input-end=${endpoint === 'end'}
          ?data-dp-input-start=${endpoint === 'start'}
          ?disabled=${disabled}
          id=${id}
          placeholder=${config.placeholder ?? 'YYYY-MM-DD'}
          spellcheck="false"
          type="text"
          .value=${this.#rangeEntryValue(endpoint)}
          @change=${this.#onRangeEntryChange}
          @input=${onInput}
          @keydown=${this.#onRangeEntryKeydown}
        />
      </div>
    `;
    const message = (id: string, field_: string, text: string): TemplateResult =>
      html`${errorDescription(id, text)}
        <p
          class="mt-1 text-xs font-medium text-destructive-soft-text"
          data-dp-error
          data-dp-error-field=${field_}
          role="alert"
        >
          ${text}
        </p>`;
    return html`
      <div aria-labelledby=${labelId} data-dp-group role="group">
        <span
          class=${cx(
            config.hideLabel
              ? visuallyHiddenClass()
              : 'mb-2 block text-sm font-semibold text-app-fg'
          )}
          id=${labelId}
          >${config.label}${requiredMarker(this.required)}</span
        >
        <div class="flex flex-wrap items-end gap-2">
          ${field(
            'start',
            startId,
            config.startLabel ?? DEFAULT_RANGE_START_LABEL,
            startInvalid,
            startMessage !== null ? startErrorId : undefined,
            this.#onRangeStartInput
          )}
          ${field(
            'end',
            endId,
            config.endLabel ?? DEFAULT_RANGE_END_LABEL,
            endInvalid,
            endMessage !== null ? endErrorId : undefined,
            this.#onRangeEndInput
          )}
          <button
            aria-controls=${this.#open ? dialogId : nothing}
            aria-expanded=${this.#open ? 'true' : 'false'}
            aria-haspopup="dialog"
            aria-label=${config.openLabel ?? 'Choose date'}
            class=${cn(entryTriggerBase, entryTriggerSizes[config.size ?? 'md'], config.class)}
            data-dp-trigger
            data-testid=${config.testId ?? nothing}
            ?disabled=${disabled}
            id=${`${this.#baseId}-trigger`}
            type="button"
            @click=${(): void => this.#openDialog()}
            @keydown=${this.#onTriggerKeydown}
          >
            ${icon('Calendar', { size: 'sm' })}
          </button>
        </div>
        <p class="mt-1 text-xs text-text-muted" data-dp-hint id=${hintId}>
          ${config.formatHint ?? DEFAULT_FORMAT_HINT}
        </p>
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

  #triggerTemplate(config: DatePickerConfiguration): TemplateResult {
    const labelId = `${this.#baseId}-label`;
    const valueId = `${this.#baseId}-value`;
    const triggerId = config.id ?? this.#baseId;
    const dialogId = `${this.#baseId}-dialog`;
    const disabled = this.#isDisabled();
    const openLabel = config.openLabel ?? 'Choose date';
    const invalid = config.invalid === true;
    this.#syncHostInvalid(invalid);
    // A button does not take `aria-invalid` (ARIA 1.2), so the description carries the verdict.
    const errorId = `${this.#baseId}-error`;
    const describedBy = composeDescribedBy(config.describedBy, invalid ? errorId : undefined);
    const isRange = isRangeConfig(config);
    const hasValue = isRange ? this.#rangeValue !== null : this.#value !== null;
    const display = isRange
      ? this.#rangeValue
        ? formatRangeDisplay(this.#rangeValue, this.#locale())
        : openLabel
      : this.#value
        ? formatMedium(this.#value, this.#locale())
        : openLabel;
    // `aria-labelledby` names the trigger, and `for` ties the label to it as well: without it VoiceOver
    // says only the value once that has changed (#455).
    return html`
      <label
        class=${cx(
          config.hideLabel ? visuallyHiddenClass() : 'mb-2 block text-sm font-semibold text-app-fg'
        )}
        for=${triggerId}
        id=${labelId}
        @click=${this.#onLabelClick}
      >
        ${config.label}${requiredMarker(this.required)}
      </label>
      <button
        aria-controls=${this.#open ? dialogId : nothing}
        aria-describedby=${describedBy ?? nothing}
        aria-expanded=${this.#open ? 'true' : 'false'}
        aria-haspopup="dialog"
        aria-labelledby=${`${labelId} ${valueId}`}
        class=${cn(triggerBase, triggerSizes[config.size ?? 'md'], config.class)}
        data-dp-trigger
        ?data-invalid=${invalid}
        data-testid=${config.testId ?? nothing}
        ?disabled=${disabled}
        id=${triggerId}
        type="button"
        @click=${(): void => this.#openDialog()}
        @keydown=${this.#onTriggerKeydown}
      >
        <span class=${hasValue ? '' : 'text-text-soft'} id=${valueId}>${display}</span>
        ${icon('Calendar', { size: 'sm' })}
      </button>
      ${
        !invalid
          ? nothing
          : config.errorMessage
            ? html`${errorDescription(errorId, config.errorMessage)}
                <p
                  class="mt-1 text-xs font-medium text-destructive-soft-text"
                  data-dp-error
                  role="alert"
                >
                  ${config.errorMessage}
                </p>`
            : html`<span class=${visuallyHiddenClass()} id=${errorId}
                >${config.invalidLabel ?? DEFAULT_INVALID_LABEL}</span
              >`
      }
    `;
  }

  #dialogTemplate(config: DatePickerConfiguration): TemplateResult {
    const focused = this.#focused;
    if (!focused) return html`${nothing}`;
    const locale = this.#locale();
    const firstDay = firstDayOfWeek(locale);
    const dialogId = `${this.#baseId}-dialog`;
    const captionId = `${this.#baseId}-caption`;
    const caption = formatMonthYear(focused, locale);
    const headers = weekdayHeaders(locale, firstDay);
    const cells = monthGrid(focused.year, focused.month, firstDay);
    const today = todayCivil();
    const isRange = isRangeConfig(config);
    // Range mode: every day from start to end is `aria-selected`. Visually an endpoint carries
    // `data-selected` like single mode's chosen day, and a strictly-between day the distinct
    // `data-in-range` hook instead (never both; see `dayBase`'s comment). The in-progress anchor (first pick, awaiting the second) is shown as selected too, so the user sees
    // which day they have already picked.
    const pendingAnchor = isRange ? this.#rangeAnchor : null;
    // While a first pick is pending, the range it is replacing is not drawn as selected.
    const committedRange = isRange && pendingAnchor === null ? this.#rangeValue : null;
    // Optional bounds. `min`/`max` live on the shared configuration, so one call serves both modes
    // (a config setting neither resolves to no window).
    const bounds: DateBounds = resolveBounds(config);
    // RTL (item 3 of the file header's RTL note): the month-nav chevrons below always render
    // `ArrowLeft` (previous) and `ArrowRight` (next); the host catalog's directional entries mirror
    // them under RTL. Never swap the names by direction here: a swapped directional glyph mirrors
    // twice.

    const rows: CalendarDate[][] = [];
    for (let i = 0; i < 6; i += 1) {
      rows.push(cells.slice(i * 7, i * 7 + 7));
    }

    return html`
      <div
        aria-label=${config.label}
        aria-modal="true"
        class=${dialogBase}
        data-dp-dialog
        data-state="open"
        id=${dialogId}
        role="dialog"
        @keydown=${this.#onDialogKeydown}
      >
        <div class="mb-2 flex items-center justify-between">
          <button
            aria-label=${config.previousMonthLabel ?? 'Previous month'}
            class=${navButtonBase}
            data-dp-prev-month
            type="button"
            @click=${(): void => this.#shiftMonth(-1)}
          >
            ${icon('ArrowLeft', { size: 'sm' })}
          </button>
          <h2 aria-live="polite" class="text-sm font-semibold text-app-fg" id=${captionId}>
            ${caption}
          </h2>
          <button
            aria-label=${config.nextMonthLabel ?? 'Next month'}
            class=${navButtonBase}
            data-dp-next-month
            type="button"
            @click=${(): void => this.#shiftMonth(1)}
          >
            ${icon('ArrowRight', { size: 'sm' })}
          </button>
        </div>
        <table
          aria-labelledby=${captionId}
          aria-multiselectable=${ifDefined(isRange ? 'true' : undefined)}
          class="w-full border-separate border-spacing-0"
          role="grid"
        >
          <thead>
            <tr role="row">
              ${headers.map(
                (header) =>
                  html`<th
                    class="pb-1 text-xs font-normal text-text-muted"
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
                      (!isRange && this.#value !== null && sameDate(date, this.#value)) ||
                      isRangeEndpoint;
                    const isInRange =
                      committedRange !== null &&
                      compareDate(date, committedRange.start) > 0 &&
                      compareDate(date, committedRange.end) < 0;
                    const isOutside = date.month !== focused.month;
                    const isToday = sameDate(date, today);
                    const isFocusable = sameDate(date, focused);
                    // Out-of-bounds days stay in the grid and stay roving-focusable (the APG
                    // pattern keeps disabled dates reachable so a keyboard user can read why the
                    // window ends where it does); they refuse to commit, in `#selectDay`.
                    const isDisabled = outOfBounds(date, bounds);
                    return html`<td
                      aria-current=${ifDefined(isToday ? 'date' : undefined)}
                      aria-disabled=${ifDefined(isDisabled ? 'true' : undefined)}
                      aria-label=${formatFull(date, locale)}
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
                      ${date.day}
                    </td>`;
                  })}
                </tr>`
            )}
          </tbody>
        </table>
        ${isRange ? this.#rangeAnnouncementTemplate() : nothing}
        ${isRange ? this.#presetsTemplate(config) : nothing}
        <div class="mt-2 flex justify-end border-t border-border pt-2">
          <!-- Clear has no height of its own: py-1 plus text-xs's 16px line box lands it on exactly
               24px at the default --spacing and 22.38px if a consumer rescales it by 0.8. A px
               block floor fixes the rescaled case and is inert at the default.
               The centering utilities come with it because a min-height alone would leave the label
               top-aligned in the taller box; display is already blockified to flex by the
               justify-end parent row, so this moves no layout, only where the label sits. No inline
               floor: the label makes this 41.97px wide even when rescaled, and an explicit
               min-width would displace the flex content floor (see target-size.ts). -->
          <button
            class="inline-flex ${TARGET_SIZE_MIN_BLOCK_CLASS} items-center justify-center rounded-control bg-transparent px-2 py-1 font-[family-name:inherit] text-xs text-text-muted hover:bg-surface-muted focus:outline-hidden focus:ring-focus focus:ring-focus-ring"
            data-dp-clear
            type="button"
            @click=${(): void => this.#clear()}
          >
            ${config.clearLabel ?? 'Clear'}
          </button>
        </div>
      </div>
    `;
  }

  /** A visually hidden `aria-live="polite"` announcement of the committed range: screen readers get
   * an explicit "Selected range: X to Y" statement rather than having to infer it from the run of
   * `aria-selected` gridcells. Renders nothing until both endpoints are chosen. */
  #rangeAnnouncementTemplate(): TemplateResult {
    const range = this.#rangeAnchor ? null : this.#rangeValue;
    if (!range) return html`${nothing}`;
    return html`<div aria-live="polite" class=${visuallyHiddenClass()} data-dp-range-announcement>
      ${this.#rangeMessage(range)}
    </div>`;
  }

  /** The neutral preset column: native `<button type="button">`s (built-in keyboard/focus
   * semantics), rendered below the grid. Defaults to `defaultDateRangePresets()`; a caller passing
   * `presets: []` gets no column at all. */
  #presetsTemplate(config: RangeDatePickerConfiguration): TemplateResult {
    const presets = config.presets ?? defaultDateRangePresets();
    if (presets.length === 0) return html`${nothing}`;
    const bounds = resolveBounds(config);
    return html`
      <div class="mt-2 flex flex-col gap-1 border-t border-border pt-2" data-dp-presets>
        ${presets.map((preset) => {
          // A preset reaching outside `min`/`max` is inert, like an out-of-window day.
          const isDisabled = rangeOutOfBounds(parseRange(preset.range), bounds);
          return html`<button
            aria-disabled=${ifDefined(isDisabled ? 'true' : undefined)}
            class="rounded-control bg-transparent px-2 py-1 text-start font-[family-name:inherit] text-xs text-app-fg hover:bg-surface-muted focus:outline-hidden focus:ring-focus focus:ring-focus-ring data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50"
            data-dp-preset
            ?data-disabled=${isDisabled}
            type="button"
            @click=${(): void => this.#selectPreset(config, preset)}
          >
            ${preset.label}
          </button>`;
        })}
      </div>
    `;
  }

  #template(): TemplateResult {
    const config = this.#config;
    if (!config) return html`${nothing}`;
    const single = this.#textEntryConfig();
    const range = this.#rangeEntryConfig();
    const head = single
      ? this.#entryTemplate(single)
      : range
        ? this.#rangeEntryTemplate(range)
        : this.#triggerTemplate(config);
    return html`${head}${this.#open ? this.#dialogTemplate(config) : nothing}`;
  }
}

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
