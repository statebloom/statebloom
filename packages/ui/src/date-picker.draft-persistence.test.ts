// The DatePicker keeps in-flight typed text (and its error) across a parent re-render that re-pushes
// an unchanged `value`, and replaces it when the `value` really changes.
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
  vi.restoreAllMocks();
});

function mountDate(config: PickerOptions, parent: HTMLElement = document.body): DatePickerElement {
  const el = mountPicker(config, parent);
  return el;
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await taskEnd();
}

async function keydown(target: Element, key: string): Promise<void> {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }));
  await taskEnd();
}

describe('typed draft survives an unchanged value written again', () => {
  it('single: typing, an equal-value re-push, then blur commits the typed date', async () => {
    const onChange = vi.fn();
    const config: PickerOptions = {
      label: 'Due',
      locale: 'en-US',
      onChange,
      textEntry: true,
      value: '2026-06-10',
    };
    const el = mountDate(config);
    const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    if (!input) throw new Error('input not rendered');
    await typeInto(input, '2026-07-01');
    Object.assign(el, { ...config });
    await taskEnd(); // a parent re-render that did not touch the value
    expect(input.value).toBe('2026-07-01');
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await taskEnd();
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-07-01');
  });

  it('range: typing both endpoints, an equal-value re-push, then Enter commits the range', async () => {
    const onChange = vi.fn();
    const config: PickerOptions = {
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      onChange,
      textEntry: true,
      value: ['', ''],
    };
    const el = mountDate(config);
    const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
    const end = el.querySelector<HTMLInputElement>('[data-date-picker-input-end]');
    if (!start || !end) throw new Error('range inputs not rendered');
    await typeInto(start, '2026-07-01');
    await typeInto(end, '2026-07-09');
    Object.assign(el, { ...config });
    await taskEnd();
    expect([start.value, end.value]).toEqual(['2026-07-01', '2026-07-09']);
    await keydown(end, 'Enter');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(['2026-07-01', '2026-07-09']);
  });

  it('a re-push with a DIFFERENT value replaces the draft (controlled path)', async () => {
    const onChange = vi.fn();
    const config: PickerOptions = {
      label: 'Due',
      locale: 'en-US',
      onChange,
      textEntry: true,
      value: '2026-06-10',
    };
    const el = mountDate(config);
    const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    if (!input) throw new Error('input not rendered');
    await typeInto(input, '2026-07-01');
    Object.assign(el, { ...config, value: '2026-08-15' });
    await taskEnd();
    expect(input.value).toBe('2026-08-15');
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await taskEnd();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a range re-push with a DIFFERENT value replaces both drafts', async () => {
    const config: PickerOptions = {
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      textEntry: true,
      value: ['2026-06-10', '2026-06-20'],
    };
    const el = mountDate(config);
    const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
    const end = el.querySelector<HTMLInputElement>('[data-date-picker-input-end]');
    if (!start || !end) throw new Error('range inputs not rendered');
    await typeInto(start, '2026-07-01');
    Object.assign(el, { ...config, value: ['2026-09-01', '2026-09-30'] });
    await taskEnd();
    expect([start.value, end.value]).toEqual(['2026-09-01', '2026-09-30']);
  });

  it('a rejected draft and its error message survive an equal-value re-push', async () => {
    const config: PickerOptions = {
      label: 'Due',
      locale: 'en-US',
      textEntry: true,
      value: '2026-06-10',
    };
    const el = mountDate(config);
    const input = el.querySelector<HTMLInputElement>('[data-date-picker-input]');
    if (!input) throw new Error('input not rendered');
    await typeInto(input, '2026-02-30');
    await keydown(input, 'Enter');
    const message = el.querySelector('[data-date-picker-error]')?.textContent?.trim();
    expect(message).toBeTruthy();
    Object.assign(el, { ...config });
    await taskEnd();
    expect(input.value).toBe('2026-02-30');
    expect(el.querySelector('[data-date-picker-error]')?.textContent?.trim()).toBe(message);
  });

  it('a rejected range draft and its error survive an equal-value re-push', async () => {
    const config: PickerOptions = {
      label: 'Window',
      locale: 'en-US',
      mode: 'range',
      textEntry: true,
      value: ['', ''],
    };
    const el = mountDate(config);
    const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]');
    const end = el.querySelector<HTMLInputElement>('[data-date-picker-input-end]');
    if (!start || !end) throw new Error('range inputs not rendered');
    await typeInto(start, '2026-07-09');
    await typeInto(end, '2026-07-01');
    await keydown(end, 'Enter');
    expect(el.querySelector('[data-date-picker-error]')).not.toBeNull();
    Object.assign(el, { ...config });
    await taskEnd();
    expect([start.value, end.value]).toEqual(['2026-07-09', '2026-07-01']);
    expect(el.querySelector('[data-date-picker-error]')).not.toBeNull();
  });
});
