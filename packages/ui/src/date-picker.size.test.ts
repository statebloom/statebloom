// `size` sets the height, inline padding and type size of the trigger button, the text-entry fields
// and the icon-only calendar button on the same `sm | md | lg` scale as `input`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  document.body.replaceChildren();
});

function mount(configuration: PickerOptions): DatePickerElement {
  const el = mountPicker(configuration);
  return el;
}

const trigger = (el: DatePickerElement): HTMLElement => {
  const node = el.querySelector<HTMLElement>('[data-dp-trigger]');
  if (!node) throw new Error('trigger not rendered');
  return node;
};

const fields = (el: DatePickerElement): HTMLElement[] =>
  Array.from(el.querySelectorAll<HTMLElement>('[data-dp-input]'));

describe('picker-only trigger', () => {
  it.each([
    ['sm', ['min-h-8', 'px-3', 'py-1', 'text-base', 'md:text-sm'], ['min-h-10', 'min-h-12']],
    ['md', ['min-h-10', 'px-3', 'py-2', 'text-base', 'md:text-sm'], ['min-h-8', 'min-h-12']],
    ['lg', ['min-h-12', 'px-4', 'py-2.5', 'text-base'], ['min-h-10', 'min-h-8', 'md:text-sm']],
  ] as const)('%s', (size, has, lacks) => {
    const { classList } = trigger(mount({ label: 'Due', size }));
    for (const name of has) expect(classList.contains(name)).toBe(true);
    for (const name of lacks) expect(classList.contains(name)).toBe(false);
  });

  it('is md without a size', () => {
    const { classList } = trigger(mount({ label: 'Due' }));
    expect(classList.contains('min-h-10')).toBe(true);
    expect(classList.contains('md:text-sm')).toBe(true);
  });
});

describe('text entry', () => {
  it('sizes the field and the calendar button together', () => {
    const el = mount({ label: 'Due', size: 'lg', textEntry: true });
    const [input] = fields(el);
    expect(input?.classList.contains('h-12')).toBe(true);
    expect(input?.classList.contains('h-10')).toBe(false);
    expect(input?.classList.contains('text-base')).toBe(true);
    expect(input?.classList.contains('md:text-sm')).toBe(false);
    expect(trigger(el).classList.contains('min-h-12')).toBe(true);
    expect(trigger(el).classList.contains('min-w-12')).toBe(true);
    expect(trigger(el).classList.contains('min-w-10')).toBe(false);
  });

  it('sizes both range fields and the calendar button', () => {
    const el = mount({ label: 'Stay', mode: 'range', size: 'sm', textEntry: true });
    const both = fields(el);
    expect(both).toHaveLength(2);
    for (const input of both) {
      expect(input.classList.contains('h-8')).toBe(true);
      expect(input.classList.contains('h-10')).toBe(false);
    }
    expect(trigger(el).classList.contains('min-w-8')).toBe(true);
  });

  it('keeps the consumer class on the trigger', () => {
    const el = mount({ class: 'ms-2', label: 'Due', size: 'sm', textEntry: true });
    expect(trigger(el).classList.contains('ms-2')).toBe(true);
  });
});
