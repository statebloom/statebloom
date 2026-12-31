// The calendar of the locale (#877): the grid, its steps, its limits and typed dates are in the calendar
// `Intl` names for the locale, and the value stays a Gregorian `YYYY-MM-DD`. The arithmetic itself is in
// `local-calendar.test.ts`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';

const PERSIAN = 'fa-IR';
const THAI = 'th-TH';
const PERSIAN_GREGORIAN = 'fa-IR-u-ca-gregory';
const ISLAMIC = 'ar-SA-u-ca-islamic-umalqura';
const HEBREW = 'he-IL-u-ca-hebrew';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

async function mountOpen(options: PickerOptions): Promise<DatePickerElement> {
  const el = mountPicker({ label: 'Date', ...options });
  await userEvent.click(el.querySelector('[data-date-picker-trigger]')!);
  await el.updateComplete;
  return el;
}

const text = (el: Element, selector: string): string =>
  el.querySelector(selector)?.textContent.trim() ?? '';

const cell = (el: Element, iso: string): HTMLElement =>
  el.querySelector<HTMLElement>(`[data-date="${iso}"]`)!;

const monthCells = (el: Element): HTMLElement[] => [
  ...el.querySelectorAll<HTMLElement>('[data-date-picker-day]:not([data-outside])'),
];

const isoOf = (day: HTMLElement | undefined): string => day?.dataset['date'] ?? '';

const focusedDay = (el: Element): string =>
  isoOf(el.querySelector<HTMLElement>('[data-date-picker-day][tabindex="0"]') ?? undefined);

/** One field of a day as `locale` writes it in the label of a cell. */
function part(iso: string, locale: string, type: Intl.DateTimeFormatPartTypes): string {
  const format = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
    weekday: 'long',
    year: 'numeric',
  });
  return format.formatToParts(Date.parse(iso)).find((entry) => entry.type === type)?.value ?? '';
}

const shiftDays = (iso: string, days: number): string =>
  new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);

describe('the month grid', () => {
  it.each([PERSIAN, THAI, PERSIAN_GREGORIAN, ISLAMIC, HEBREW, 'en-GB', 'ar-EG'])(
    'names one month and one set of days in the heading, the cells and their labels for %s',
    async (locale) => {
      const el = await mountOpen({ locale, value: '2026-01-15' });
      const cells = monthCells(el);
      const month = part('2026-01-15', locale, 'month');
      expect(text(el, 'h2')).toContain(month);
      expect(text(el, 'h2')).toContain(part('2026-01-15', locale, 'year'));
      for (const day of cells) {
        const iso = isoOf(day);
        expect(part(iso, locale, 'month')).toBe(month);
        expect(day.getAttribute('aria-label')).toContain(month);
        expect(day.textContent.trim()).toBe(part(iso, locale, 'day'));
        expect(day.getAttribute('aria-label')).toContain(day.textContent.trim());
      }
      // The month is whole: the days around it belong to others.
      expect(part(shiftDays(isoOf(cells[0]), -1), locale, 'month')).not.toBe(month);
      expect(part(shiftDays(isoOf(cells.at(-1)), 1), locale, 'month')).not.toBe(month);
    }
  );

  it.each([
    [PERSIAN, '2025-12-22', '2026-01-20', '۱', '۳۰'],
    [THAI, '2026-01-01', '2026-01-31', '1', '31'],
    [PERSIAN_GREGORIAN, '2026-01-01', '2026-01-31', '۱', '۳۱'],
    [HEBREW, '2025-12-21', '2026-01-18', '1', '29'],
    ['en-GB', '2026-01-01', '2026-01-31', '1', '31'],
  ])('starts and ends the month of %s on its own days', async (locale, first, last, one, end) => {
    const cells = monthCells(await mountOpen({ locale, value: '2026-01-15' }));
    expect([isoOf(cells[0]), cells[0]?.textContent.trim()]).toEqual([first, one]);
    expect([isoOf(cells.at(-1)), cells.at(-1)?.textContent.trim()]).toEqual([last, end]);
  });

  it.each([PERSIAN, THAI, PERSIAN_GREGORIAN, ISLAMIC, HEBREW, 'en-GB'])(
    'commits the Gregorian date of the day clicked for %s',
    async (locale) => {
      const onChange = vi.fn();
      const el = await mountOpen({ locale, onChange, value: '2026-01-15' });
      const day = cell(el, '2026-01-10');
      expect(day.textContent.trim()).toBe(part('2026-01-10', locale, 'day'));
      await userEvent.click(day);
      expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-01-10');
      const shown = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
      expect(text(el, '[data-date-picker-trigger]')).toBe(shown.format(Date.parse('2026-01-10')));
    }
  );

  it('shows every day once while the next month is pressed through a leap month', async () => {
    const el = await mountOpen({ locale: HEBREW, value: '2024-01-15' });
    let last = shiftDays(isoOf(monthCells(el)[0]), -1);
    for (let month = 0; month < 4; month += 1) {
      for (const day of monthCells(el)) {
        expect(isoOf(day)).toBe(shiftDays(last, 1));
        last = isoOf(day);
      }
      await userEvent.click(el.querySelector('[data-date-picker-next-month]')!);
      await el.updateComplete;
    }
  });
});

describe('month and year steps', () => {
  // [locale, from, previous month, next month, previous year, next year]
  it.each([
    // 30 Esfand 1403, a leap day.
    [PERSIAN, '2025-03-20', '2025-02-18', '2025-04-19', '2024-03-19', '2026-03-20'],
    [THAI, '2024-02-29', '2024-01-29', '2024-03-29', '2023-02-28', '2025-02-28'],
    [PERSIAN_GREGORIAN, '2024-02-29', '2024-01-29', '2024-03-29', '2023-02-28', '2025-02-28'],
    ['en-GB', '2024-02-29', '2024-01-29', '2024-03-29', '2023-02-28', '2025-02-28'],
    // 15 Adar I 5784, a leap month: the years around it have one Adar.
    [HEBREW, '2024-02-24', '2024-01-25', '2024-03-25', '2023-03-08', '2025-03-15'],
    // 15 Adar 5785: the year before it has two, and Adar II is the Adar of a common year.
    [HEBREW, '2025-03-15', '2025-02-13', '2025-04-13', '2024-03-25', '2026-03-04'],
  ])(
    'steps in the calendar of %s from %s',
    async (locale, value, previousMonth, nextMonth, previousYear, nextYear) => {
      const steps = {
        '{PageUp}': previousMonth,
        '{PageDown}': nextMonth,
        '{Shift>}{PageUp}{/Shift}': previousYear,
        '{Shift>}{PageDown}{/Shift}': nextYear,
        '{Control>}{PageDown}{/Control}': nextYear,
      };
      for (const [keys, expected] of Object.entries(steps)) {
        const el = await mountOpen({ locale, value });
        await userEvent.keyboard(keys);
        await el.updateComplete;
        expect([keys, focusedDay(el)]).toEqual([keys, expected]);
        el.remove();
      }
    }
  );

  it('steps to the same day of the neighbouring month and year in an Islamic calendar', async () => {
    const el = await mountOpen({ locale: ISLAMIC, value: '2026-01-15' });
    const field = (type: Intl.DateTimeFormatPartTypes): string =>
      part(focusedDay(el), ISLAMIC, type);
    const [day, month, year] = [field('day'), field('month'), field('year')];
    await userEvent.keyboard('{Shift>}{PageDown}{/Shift}');
    await el.updateComplete;
    expect([field('day'), field('month')]).toEqual([day, month]);
    expect(field('year')).not.toBe(year);
    await userEvent.keyboard('{Shift>}{PageUp}{/Shift}{PageDown}');
    await el.updateComplete;
    expect([field('day'), field('year')]).toEqual([day, year]);
    expect(field('month')).not.toBe(month);
    await userEvent.keyboard('{PageUp}');
    await el.updateComplete;
    expect(focusedDay(el)).toBe('2026-01-15');
  });
});

describe('limits and ranges', () => {
  it('takes min and max at the edges of a month', async () => {
    const onChange = vi.fn();
    // Dey 1404, from its first to its last day.
    const el = await mountOpen({
      locale: PERSIAN,
      max: '2026-01-20',
      min: '2025-12-22',
      onChange,
      value: '2026-01-15',
    });
    for (const day of el.querySelectorAll('[data-date-picker-day]')) {
      expect(day.hasAttribute('data-disabled')).toBe(day.hasAttribute('data-outside'));
    }
    // Forced, because the driver waits for a disabled cell to become enabled.
    await userEvent.click(cell(el, '2026-01-21'), { force: true });
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(cell(el, '2026-01-20'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-01-20');
  });

  it('picks a range across two months', async () => {
    const onChange = vi.fn();
    const el = await mountOpen({
      locale: PERSIAN,
      mode: 'range',
      onChange,
      presets: [],
      value: ['2026-01-10', '2026-01-10'],
    });
    await userEvent.click(cell(el, '2026-01-18')); // 28 Dey
    await userEvent.click(el.querySelector('[data-date-picker-next-month]')!);
    await el.updateComplete;
    expect(text(el, 'h2')).toContain('بهمن');
    await userEvent.click(cell(el, '2026-01-23')); // 3 Bahman
    expect(onChange).toHaveBeenCalledExactlyOnceWith(['2026-01-18', '2026-01-23']);
    await userEvent.click(el.querySelector('[data-date-picker-trigger]')!);
    await el.updateComplete;
    expect([...el.querySelectorAll<HTMLElement>('[data-in-range]')].map(isoOf)).toEqual([
      '2026-01-19',
      '2026-01-20',
      '2026-01-21',
      '2026-01-22',
    ]);
  });

  it('starts "This month" on the first day of the month shown', async () => {
    const onChange = vi.fn();
    const el = await mountOpen({ locale: PERSIAN, mode: 'range', onChange });
    const [first] = monthCells(el);
    const thisMonth = [...el.querySelectorAll('[data-date-picker-preset]')].at(-1)!;
    await userEvent.click(thisMonth);
    expect(onChange).toHaveBeenCalledExactlyOnceWith([isoOf(first), expect.any(String)]);
    expect(part(isoOf(first), PERSIAN, 'day')).toBe('۱');
  });
});

describe('typed dates', () => {
  async function typed(locale: string, entry: string): Promise<DatePickerElement> {
    const el = mountPicker({ label: 'Date', locale, textEntry: true });
    await userEvent.fill(el.querySelector('input')!, entry);
    await userEvent.keyboard('{Enter}');
    await el.updateComplete;
    return el;
  }

  it.each([
    [PERSIAN, '1404/10/25', '2026-01-15'],
    [PERSIAN, '۱۴۰۴/۱۰/۲۵', '2026-01-15'],
    [PERSIAN, '1403/12/30', '2025-03-20'],
    [PERSIAN, '1300/1/1', '1921-03-21'],
    [PERSIAN, '2026-01-15', '2026-01-15'],
    [PERSIAN, '۲۰۲۶-۰۱-۱۵', '2026-01-15'],
    [PERSIAN_GREGORIAN, '2026/1/15', '2026-01-15'],
    [THAI, '15/1/2569', '2026-01-15'],
    [THAI, '29/2/2567', '2024-02-29'],
    [THAI, '2026-01-15', '2026-01-15'],
    [HEBREW, '2026-01-15', '2026-01-15'],
    ['en-u-ca-roc', '1/15/115', '2026-01-15'],
    ['en-u-ca-chinese', '2026-01-15', '2026-01-15'],
    ['en-u-ca-ethiopic', '2026-01-15', '2026-01-15'],
    // An ISO date is Gregorian however old it is.
    ['en-GB', '1404-10-25', '1404-10-25'],
  ])('reads %s text %s', async (locale, entry, value) => {
    expect((await typed(locale, entry)).value).toBe(value);
  });

  it('reads the numbers of an Islamic calendar', async () => {
    // From the English form: WebKit writes the Arabic one with the name of the month.
    const written = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
      day: 'numeric',
      month: 'numeric',
      timeZone: 'UTC',
      year: 'numeric',
    }).formatToParts(Date.parse('2026-01-15'));
    const field = (name: string) => written.find(({ type }) => type === name)?.value;
    const el = await typed(ISLAMIC, `${field('day')}/${field('month')}/${field('year')}`);
    expect(el.value).toBe('2026-01-15');
  });

  it.each([
    ['a Gregorian year in the Persian order', PERSIAN, '2026/01/15'],
    ['a Persian year in the ISO form', PERSIAN, '1404-10-25'],
    ['a year without its century', PERSIAN, '04/10/25'],
    ['30 Esfand of a common year', PERSIAN, '1404/12/30'],
    ['a month that does not exist', PERSIAN, '1404/13/01'],
    ['a Gregorian year in the Thai order', THAI, '15/1/2026'],
    ['a Buddhist year in the ISO form', THAI, '2569-01-15'],
    ['30 February', THAI, '30/2/2569'],
    // The Ethiopic year is 2018 in 2026, and the Chinese year has the number of the Gregorian one.
    ['a year that both calendars have now', 'en-u-ca-ethiopic', '5/7/2018'],
    ['a Chinese date', 'en-u-ca-chinese', '11/27/2025'],
    ['a year without its era', 'ja-JP-u-ca-japanese', '8/1/15'],
    ['a month number where months have names only', HEBREW, '26/4/5786'],
    ['a Hebrew year in the ISO form', HEBREW, '5786-04-26'],
  ])('refuses %s', async (_name, locale, entry) => {
    const el = await typed(locale, entry);
    expect(el.value).toBe('');
    expect(text(el, '[data-date-picker-error]')).not.toBe('');
    expect(el.querySelector('input')?.value).toBe(entry);
  });

  it('gives a parse hook the text as typed and takes its date as Gregorian', async () => {
    const parse = vi.fn(() => new Date(2026, 0, 15));
    const el = mountPicker({ label: 'Date', locale: PERSIAN, parse, textEntry: true });
    await userEvent.fill(el.querySelector('input')!, '1404/10/25');
    await userEvent.keyboard('{Enter}');
    expect(parse).toHaveBeenCalledWith('1404/10/25');
    expect(el.value).toBe('2026-01-15');
  });
});
