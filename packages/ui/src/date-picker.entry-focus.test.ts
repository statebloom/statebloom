// Typed text and the calendar beside it: how a commit of the one leaves the other. Driven with real keys, since a browser fires `change` for a field that loses focus.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';
import { taskEnd } from './declared.test.support.js';
import { pressKeys } from './user-input.test.support.js';

beforeAll(() => defineDatePicker());
afterEach(() => document.body.replaceChildren());

function mount(options: PickerOptions) {
  const onChange = vi.fn();
  const el = mountPicker({ label: 'Due', locale: 'en-US', onChange, textEntry: true, ...options });
  return { el, onChange };
}
const dialog = (el: DatePickerElement) => el.querySelector('[data-dp-dialog]');
const fields = (el: DatePickerElement) => [
  ...el.querySelectorAll<HTMLInputElement>('[data-dp-input]'),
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
    expect(el.querySelector('[data-dp-error]')).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
