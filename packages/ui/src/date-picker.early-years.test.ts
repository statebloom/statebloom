// Civil-date arithmetic is correct for years 0000-0099 (`Date.UTC` would map them to 1900-1999) as
// well as for years 2000+.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  document.body.replaceChildren();
});

async function mountSingle(overrides: PickerOptions): Promise<DatePickerElement> {
  const el = mountPicker({ label: 'Date', locale: 'en-US', ...overrides });
  el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
  await taskEnd();
  return el;
}

async function keydown(target: Element, key: string): Promise<void> {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }));
  await taskEnd();
}

async function pressKeys(el: DatePickerElement, ...keys: string[]): Promise<void> {
  const grid = el.querySelector('tbody');
  if (!grid) throw new Error('grid not rendered');
  for (const key of keys) keydown(grid, key);
  await taskEnd();
}

describe('years 0000-0099', () => {
  it('ArrowRight then Enter from 0099-06-10 commits 0099-06-11', async () => {
    const onChange = vi.fn();
    const el = await mountSingle({ onChange, value: '0099-06-10' });
    await pressKeys(el, 'ArrowRight', 'Enter');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('0099-06-11');
  });

  it("the grid uses the real year's leap rule (year 0000 is a leap year, 1900 is not)", async () => {
    const el = await mountSingle({ value: '0000-02-10' });
    const feb = [...el.querySelectorAll<HTMLElement>('[data-date-picker-day]')].filter(
      (cell) => !cell.hasAttribute('data-outside')
    );
    expect(feb).toHaveLength(29);
    expect(feb[0]?.dataset['date']).toBe('0000-02-01');
  });

  it('typed entry validates the day against the real year (0000 is a leap year)', async () => {
    const onChange = vi.fn();
    const el = mountPicker({ label: 'Date', locale: 'en-US', onChange, textEntry: true });
    const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    if (!input) throw new Error('input not rendered');
    input.value = '0100-02-29'; // 0100 is not a leap year (divisible by 100, not 400)
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await taskEnd();
    await keydown(input, 'Enter');
    expect(onChange).not.toHaveBeenCalled();
    input.value = '0000-02-29';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await taskEnd();
    await keydown(input, 'Enter');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('0000-02-29');
  });

  it('ArrowRight then Enter from 2026-12-31 commits 2027-01-01', async () => {
    const onChange = vi.fn();
    const el = await mountSingle({ onChange, value: '2026-12-31' });
    await pressKeys(el, 'ArrowRight', 'Enter');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2027-01-01');
  });
});
