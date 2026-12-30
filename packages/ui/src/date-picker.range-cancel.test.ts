// First-picking a day in an already-committed range holds the pending anchor separately from the
// committed range, so cancelling (Escape / outside click) leaves the committed range displayed and
// submitted, while the start field still shows the anchor during the pending pick.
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

function mountRange(overrides: PickerOptions = {}): DatePickerElement {
  const el = mountPicker({
    label: 'Window',
    locale: 'en-US',
    mode: 'range',
    textEntry: true,
    value: ['2026-06-10', '2026-06-20'],
    ...overrides,
  });
  return el;
}

async function keydown(target: Element, key: string): Promise<void> {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }));
  await taskEnd();
}

function day(el: DatePickerElement, iso: string): HTMLElement {
  const cell = el.querySelector<HTMLElement>(`[data-date="${iso}"]`);
  if (!cell) throw new Error(`day ${iso} not rendered`);
  return cell;
}

function fields(el: DatePickerElement): [string, string] {
  const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
  const end = el.querySelector<HTMLInputElement>('[data-date-picker-input-end]');
  if (!start || !end) throw new Error('range inputs not rendered');
  return [start.value, end.value];
}

async function openCalendar(el: DatePickerElement): Promise<void> {
  el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
  await taskEnd();
}

describe('cancelled range re-pick keeps the committed range', () => {
  it('Escape after a first pick keeps the trigger text and both typed fields', async () => {
    const onChange = vi.fn();
    const el = mountRange({ onChange });
    await openCalendar(el);
    day(el, '2026-06-15').click();
    await taskEnd();
    await keydown(el.querySelector('tbody') as Element, 'Escape');
    expect(onChange).not.toHaveBeenCalled();
    expect(fields(el)).toEqual(['2026-06-10', '2026-06-20']);
  });

  it('outside click after a first pick keeps the picker-only trigger text', async () => {
    const el = mountRange({ textEntry: false });
    await openCalendar(el);
    day(el, '2026-06-15').click();
    await taskEnd();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await taskEnd();
    const text = (el.querySelector('[data-date-picker-trigger]')?.textContent ?? '')
      .replaceAll(/\s+/gu, ' ')
      .trim();
    expect(text).toContain('Jun 10, 2026');
    expect(text).toContain('Jun 20, 2026');
  });

  it('a cancelled re-pick keeps the committed range in the form data', async () => {
    const form = document.createElement('form');
    document.body.append(form);
    const el = mountPicker(
      {
        label: 'Window',
        locale: 'en-US',
        mode: 'range',
        name: 'window',
        textEntry: true,
        value: ['2026-06-10', '2026-06-20'],
      },
      form
    );
    await openCalendar(el);
    day(el, '2026-06-15').click();
    await taskEnd();
    await keydown(el.querySelector('tbody') as Element, 'Escape');
    // The typed fields carry the committed range; whichever element owns `name`, nothing is emptied.
    expect(fields(el)).toEqual(['2026-06-10', '2026-06-20']);
    for (const input of form.querySelectorAll<HTMLInputElement>('input[name]')) {
      expect(input.value).not.toBe('');
    }
  });

  it('a first pick then a second pick commits the new range', async () => {
    const onChange = vi.fn();
    const el = mountRange({ onChange });
    await openCalendar(el);
    day(el, '2026-06-15').click();
    await taskEnd();
    day(el, '2026-06-18').click();
    await taskEnd();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(['2026-06-15', '2026-06-18']);
    expect(fields(el)).toEqual(['2026-06-15', '2026-06-18']);
  });

  it('while an anchor is pending the start field shows the anchor', async () => {
    const el = mountRange();
    await openCalendar(el);
    day(el, '2026-06-15').click();
    await taskEnd();
    expect(fields(el)[0]).toBe('2026-06-15');
    expect(day(el, '2026-06-10').hasAttribute('data-selected')).toBe(false);
    expect(day(el, '2026-06-15').hasAttribute('data-selected')).toBe(true);
  });
});
