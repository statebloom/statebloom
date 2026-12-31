// `size` sets the height, inline padding and type size of the trigger button, the text-entry fields
// and the icon-only calendar button on the same `sm | md | lg` scale as `input`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CONTROL_MIN_BLOCK_CLASS } from './control-size.js';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  document.body.replaceChildren();
});

function mount(options: PickerOptions): DatePickerElement {
  const el = mountPicker(options);
  return el;
}

const trigger = (el: DatePickerElement): HTMLElement => {
  const node = el.querySelector<HTMLElement>('[data-date-picker-trigger]');
  if (!node) throw new Error('trigger not rendered');
  return node;
};

const fields = (el: DatePickerElement): HTMLElement[] =>
  Array.from(el.querySelectorAll<HTMLElement>('[data-date-picker-input]'));

const SIZES = ['sm', 'md', 'lg'] as const;

describe('size', () => {
  it.each(SIZES)(
    '%s sets the height of the trigger, of every typed field and of its button',
    (size) => {
      const range = mount({ label: 'Stay', mode: 'range', size, textEntry: true });
      expect(fields(range)).toHaveLength(2);
      const parts = [trigger(mount({ label: 'Due', size })), trigger(range), ...fields(range)];
      for (const { classList } of parts) {
        for (const each of SIZES) {
          expect(classList.contains(CONTROL_MIN_BLOCK_CLASS[each])).toBe(each === size);
        }
      }
    }
  );

  it('is md without a size', () => {
    const { classList } = trigger(mount({ label: 'Due' }));
    expect(classList.contains(CONTROL_MIN_BLOCK_CLASS.md)).toBe(true);
  });

  it('keeps the consumer class on the trigger', () => {
    const el = mount({ class: 'ms-2', label: 'Due', size: 'sm', textEntry: true });
    expect(trigger(el).classList.contains('ms-2')).toBe(true);
  });
});
