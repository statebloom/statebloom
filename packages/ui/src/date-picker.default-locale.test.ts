// With no `locale` configured, the month and day names, the week start and the order typed dates are
// read in all come from the one runtime default locale, resolved once. The runtime's default is
// stubbed to de-DE before the first render (the picker resolves it on first use), so this lives in
// its own file: the resolved default is kept for the life of the module.
import './test-setup.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker } from './date-picker.test.support.js';

beforeAll(() => {
  const real = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
    this: Intl.DateTimeFormat
  ) {
    return { ...real.call(this), locale: 'de-DE' };
  });
  defineDatePicker();
});

afterAll(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount(): { el: DatePickerElement; onChange: ReturnType<typeof vi.fn> } {
  const onChange = vi.fn();
  const el = mountPicker({ label: 'Lieferdatum', onChange, textEntry: true, value: '2026-06-17' });
  return { el, onChange };
}

describe('default locale', () => {
  it('names the month and starts the week on Monday, as de-DE does', async () => {
    const { el } = mount();
    el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
    await taskEnd();
    expect(el.querySelector('h2')?.textContent?.trim()).toBe('Juni 2026');
    expect(el.querySelector('thead th span:not([aria-hidden])')?.textContent?.trim()).toBe(
      'Montag'
    );
    // 2026-06-01 is a Monday: the June grid begins on it, not on Sunday 2026-05-31.
    expect(el.querySelector<HTMLElement>('[data-date-picker-day]')?.dataset['date']).toBe(
      '2026-06-01'
    );
  });

  it('reads typed dates in the default locale order', async () => {
    const { el, onChange } = mount();
    const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    if (!input) throw new Error('text-entry input not rendered');
    input.value = '20.06.2026';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await taskEnd();
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await taskEnd();
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });
});
