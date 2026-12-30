// An open DatePicker reuses its Intl formatters (cached per locale) instead of constructing dozens
// of `Intl.DateTimeFormat`/`Intl.Locale` objects on every grid keystroke or month change.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker } from './date-picker.test.support.js';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function mountOpen(locale: string): Promise<DatePickerElement> {
  const el = mountPicker({ label: 'Date', locale, value: '2026-06-10' });
  el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
  await taskEnd();
  return el;
}

async function keydown(el: DatePickerElement, key: string): Promise<void> {
  el.querySelector('tbody')?.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key })
  );
  await taskEnd();
}

describe('DatePicker formatter reuse', () => {
  it('grid keystrokes and month changes construct no Intl formatters or locales after first open', async () => {
    const el = await mountOpen('en-GB');
    const formatters = vi.spyOn(Intl, 'DateTimeFormat');
    const locales = vi.spyOn(Intl, 'Locale');
    await keydown(el, 'ArrowRight');
    await keydown(el, 'PageDown');
    el.querySelector<HTMLButtonElement>('[data-date-picker-next-month]')?.click();
    await taskEnd();
    expect(formatters).not.toHaveBeenCalled();
    expect(locales).not.toHaveBeenCalled();
  });

  // The calendar of the locale costs a Gregorian picker nothing, and another one a single formatter. Each
  // locale is used by this test alone, since the formatters are kept per locale.
  it.each([
    ['en-NZ', 5],
    ['fa-IR', 6],
  ])('opening and stepping constructs one set of formatters for %s', async (locale, count) => {
    const formatters = vi.spyOn(Intl, 'DateTimeFormat');
    const el = await mountOpen(locale);
    await keydown(el, 'PageDown');
    await keydown(el, 'PageUp');
    el.querySelector('tbody')?.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'PageDown',
        shiftKey: true,
      })
    );
    await taskEnd();
    expect(formatters).toHaveBeenCalledTimes(count);
  });

  it('typing constructs one formatter for a Gregorian locale, and none for an ISO date', async () => {
    const el = mountPicker({ label: 'Date', locale: 'en-ZA', textEntry: true });
    const formatters = vi.spyOn(Intl, 'DateTimeFormat');
    for (const [entry, count] of [
      ['2026-06-20', 0],
      ['2026/06/21', 1],
      ['2026/06/22', 1],
    ] as const) {
      const input = el.querySelector('input')!;
      input.value = entry;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await taskEnd();
      expect(el.value).toBe(entry.replaceAll('/', '-'));
      expect(formatters).toHaveBeenCalledTimes(count);
    }
  });

  it('changing locale re-localizes the labels', async () => {
    const el = await mountOpen('en-US');
    const caption = (): string => el.querySelector('h2')?.textContent?.trim() ?? '';
    expect(caption()).toBe('June 2026');
    el.locale = 'de-DE';
    await el.updateComplete;
    expect(caption()).toBe('Juni 2026');
    const first = el.querySelector('[data-date-picker-day]')?.getAttribute('aria-label') ?? '';
    expect(first).toMatch(/Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag/u);
  });
});
