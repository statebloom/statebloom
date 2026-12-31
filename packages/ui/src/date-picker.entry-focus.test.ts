// Where focus goes when typed text is committed: nowhere. Only a choice made in the calendar gives focus back
// to the trigger. Driven with real keys, since a browser fires `change` for a field that loses focus.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';
import { taskEnd } from './declared.test.support.js';
import { between, tab } from './tab.test.support.js';
import { pressKeys } from './user-input.test.support.js';

beforeAll(() => defineDatePicker());
afterEach(() => document.body.replaceChildren());

function mount(options: PickerOptions = {}, parent?: Element) {
  const onChange = vi.fn();
  const el = mountPicker(
    { label: 'Due', locale: 'en-US', onChange, textEntry: true, ...options },
    parent
  );
  return { el, onChange, trigger: el.querySelector<HTMLElement>('[data-date-picker-trigger]')! };
}
const dialog = (el: DatePickerElement) => el.querySelector('[data-date-picker-dialog]');
const fields = (el: DatePickerElement) => [
  ...el.querySelectorAll<HTMLInputElement>('[data-date-picker-input]'),
];
async function type(input: HTMLInputElement, text: string): Promise<void> {
  await userEvent.click(input);
  input.select();
  await pressKeys(text);
}
const RANGE = { mode: 'range', value: ['2026-06-10', '2026-06-20'] } as const;

describe('Alt+ArrowDown after typing', () => {
  it('opens the calendar on the typed date, and keeps it open', async () => {
    const { el, onChange } = mount({ value: '2026-06-10' });
    await type(fields(el)[0]!, '2026-09-25');
    await pressKeys('{Alt>}{ArrowDown}{/Alt}');
    await taskEnd();
    expect(dialog(el)).not.toBeNull();
    expect(document.activeElement?.getAttribute('data-date')).toBe('2026-09-25');
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-09-25');
  });

  it('opens it on a typed range', async () => {
    const { el, onChange } = mount(RANGE);
    const [start, end] = fields(el);
    await type(start!, '2026-08-05');
    await type(end!, '2026-08-09');
    await pressKeys('{Alt>}{ArrowDown}{/Alt}');
    await taskEnd();
    expect(dialog(el)).not.toBeNull();
    expect(document.activeElement?.getAttribute('data-date')).toBe('2026-08-05');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(['2026-08-05', '2026-08-09']);
  });

  it('opens it on the held date when the typed text is refused, and says so', async () => {
    const { el, onChange } = mount({ value: '2026-06-10' });
    await type(fields(el)[0]!, 'soon');
    await pressKeys('{Alt>}{ArrowDown}{/Alt}');
    await taskEnd();
    expect(document.activeElement?.getAttribute('data-date')).toBe('2026-06-10');
    expect(el.querySelector('[data-date-picker-error]')).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('typing while the calendar is open', () => {
  it.each<[string, PickerOptions, unknown]>([
    ['a date', { value: '2026-06-10' }, '2026-06-25'],
    ['a range', RANGE, ['2026-06-25', '2026-06-28']],
  ])('Shift+Tab commits %s, closes it and goes back', async (_name, options, value) => {
    const { el, onChange, trigger } = mount(options);
    const { before } = between(el);
    await userEvent.click(trigger);
    const inputs = fields(el);
    if (inputs.length === 2) await type(inputs[1]!, '2026-06-28');
    // The end field first, so that the start field is the last one left.
    await type(inputs[0]!, '2026-06-25');
    expect(dialog(el)).not.toBeNull();
    await tab({ shift: true });
    await taskEnd();
    expect(onChange).toHaveBeenLastCalledWith(value);
    expect(dialog(el)).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it('Enter commits, closes it, submits the form and stays in the field', async () => {
    const form = document.createElement('form');
    document.body.append(form);
    const submitted = vi.fn((event: Event) => event.preventDefault());
    form.addEventListener('submit', submitted);
    const { el, onChange, trigger } = mount({ value: '2026-06-10' }, form);
    await userEvent.click(trigger);
    const [input] = fields(el);
    await type(input!, '2026-06-25');
    await pressKeys('{Enter}');
    await taskEnd();
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-06-25');
    expect(submitted).toHaveBeenCalledOnce();
    expect(dialog(el)).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it('a click on a day after it takes that day and gives focus back to the trigger', async () => {
    const { el, trigger } = mount({ value: '2026-06-10' });
    await userEvent.click(trigger);
    await type(fields(el)[0]!, '2026-06-25');
    await userEvent.click(el.querySelector('[data-date="2026-06-17"]')!);
    await taskEnd();
    expect(el.value).toBe('2026-06-17');
    expect(dialog(el)).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
