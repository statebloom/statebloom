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
  el.querySelector<HTMLButtonElement>('[data-dp-trigger]')?.click();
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
    el.querySelector<HTMLButtonElement>('[data-dp-next-month]')?.click();
    await taskEnd();
    expect(formatters).not.toHaveBeenCalled();
    expect(locales).not.toHaveBeenCalled();
  });

  it('changing locale re-localizes the labels', async () => {
    const el = await mountOpen('en-US');
    const caption = (): string => el.querySelector('h2')?.textContent?.trim() ?? '';
    expect(caption()).toBe('June 2026');
    el.locale = 'de-DE';
    await el.updateComplete;
    expect(caption()).toBe('Juni 2026');
    const first = el.querySelector('[data-dp-day]')?.getAttribute('aria-label') ?? '';
    expect(first).toMatch(/Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag/u);
  });
});
