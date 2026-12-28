// Typed text the picker has not committed makes it invalid: a form never submits a value other than the
// one the fields show. Driven with real input, and asserted on what the form submits.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';
import { taskEnd } from './declared.test.support.js';
import { pressKeys, tabFrom } from './user-input.test.support.js';

beforeAll(() => defineDatePicker());
afterEach(() => {
  // Firefox closes the message of a refused submit when its field loses the focus, and not when the field
  // is removed: left open, it takes the next test's click.
  (document.activeElement as HTMLElement | null)?.blur();
  document.body.replaceChildren();
});

function mount(options: PickerOptions) {
  const form = document.createElement('form');
  document.body.append(form);
  const onChange = vi.fn();
  const el = mountPicker(
    { label: 'Stay', locale: 'en-US', name: 'stay', onChange, textEntry: true, ...options },
    form
  );
  const send = document.createElement('button');
  send.textContent = 'Send';
  form.append(send);
  const posted: unknown[] = [];
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    posted.push([...new FormData(form)]);
  });
  return { el, form, onChange, posted, send };
}

const field = (el: DatePickerElement, end: 'end' | 'start'): HTMLInputElement =>
  el.querySelector<HTMLInputElement>(`[data-dp-input-${end}]`)!;
const errors = (el: DatePickerElement): string[] =>
  Array.from(el.querySelectorAll('[data-dp-error]'), ({ textContent }) => textContent!.trim());

async function empty(input: HTMLInputElement): Promise<void> {
  await userEvent.click(input);
  input.select();
  await pressKeys('{Backspace}');
}

describe('a range with one empty field', () => {
  const held = { mode: 'range', value: ['2026-06-10', '2026-06-20'] } as const;

  it.each(['start', 'end'] as const)('does not submit a deleted %s', async (which) => {
    const { el, onChange, posted, send } = mount(held);
    await empty(field(el, which));
    await userEvent.click(send);
    await taskEnd();
    expect(posted).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
    expect(el.validationMessage).toBe('Enter both a start and an end date.');
    // The browser takes the user to the field to fill in.
    expect(document.activeElement).toBe(field(el, which));
  });

  it('does not submit a start alone, with no range held', async () => {
    const { el, posted, send } = mount({ mode: 'range' });
    await userEvent.click(field(el, 'start'));
    await pressKeys('2026-06-20');
    await userEvent.click(send);
    await taskEnd();
    expect(posted).toEqual([]);
    expect(field(el, 'start').value).toBe('2026-06-20');
  });

  it('is invalid before the field is left, for a submit from a key or a script', async () => {
    const { el, form, posted } = mount(held);
    await empty(field(el, 'end'));
    form.requestSubmit();
    expect(posted).toEqual([]);
  });

  it('shows no message when the field is left', async () => {
    const { el } = mount(held);
    await empty(field(el, 'end'));
    await tabFrom(field(el, 'end'));
    await taskEnd();
    expect(el.checkValidity()).toBe(false);
    expect(errors(el)).toEqual([]);
    expect(field(el, 'end').getAttribute('aria-invalid')).toBe('false');
  });

  it('submits again once the pair is complete, or both fields are empty', async () => {
    const { el, posted, send } = mount(held);
    await empty(field(el, 'end'));
    await tabFrom(field(el, 'end'));
    await userEvent.click(field(el, 'end'));
    await pressKeys('2026-06-25');
    await userEvent.click(send);
    await empty(field(el, 'end'));
    await empty(field(el, 'start'));
    await userEvent.click(send);
    expect(posted).toEqual([
      [
        ['stay-start', '2026-06-10'],
        ['stay-end', '2026-06-25'],
      ],
      [
        ['stay-start', ''],
        ['stay-end', ''],
      ],
    ]);
  });
});

describe('a date refused for `min` or `max`', () => {
  it('is committed once the limits allow it', async () => {
    const { el, onChange, posted, send } = mount({ min: '2026-06-10' });
    const input = el.querySelector('input')!;
    await userEvent.fill(input, '2026-06-05');
    await tabFrom(input);
    expect(el.checkValidity()).toBe(false);

    el.min = '2026-06-08';
    await taskEnd();
    expect(el.checkValidity()).toBe(false);
    expect(errors(el)).toEqual(['Enter a date on or after Jun 8, 2026.']);
    expect(onChange).not.toHaveBeenCalled();

    el.min = '2026-06-01';
    await taskEnd();
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-06-05');
    expect(el.checkValidity()).toBe(true);
    expect(errors(el)).toEqual([]);
    await userEvent.click(send);
    expect(posted).toEqual([[['stay', '2026-06-05']]]);
  });

  it('is committed in a range, together with the other end', async () => {
    const { el, onChange } = mount({ max: '2026-06-20', mode: 'range' });
    await userEvent.fill(field(el, 'start'), '2026-06-10');
    await userEvent.fill(field(el, 'end'), '2026-06-25');
    await tabFrom(field(el, 'end'));
    expect(errors(el)).toEqual(['Enter a date on or before Jun 20, 2026.']);
    el.max = undefined;
    await taskEnd();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(['2026-06-10', '2026-06-25']);
    expect(el.checkValidity()).toBe(true);
    expect(errors(el)).toEqual([]);
  });

  it('waits while the picker is disabled', async () => {
    const { el, onChange } = mount({ min: '2026-06-10' });
    const input = el.querySelector('input')!;
    await userEvent.fill(input, '2026-06-05');
    await tabFrom(input);
    Object.assign(el, { disabled: true, min: '2026-06-01' });
    await taskEnd();
    expect(onChange).not.toHaveBeenCalled();
    el.disabled = false;
    await taskEnd();
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-06-05');
  });
});
