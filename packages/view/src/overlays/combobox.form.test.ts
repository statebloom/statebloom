// Form value, disabled and IME-composition behaviour of ComboboxElement.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { ComboboxElement, type ComboboxConfiguration } from './combobox.js';

beforeAll(() => {
  if (!customElements.get('sb-combobox')) customElements.define('sb-combobox', ComboboxElement);
});
afterEach(() => document.body.replaceChildren());

const OPTIONS = [
  { label: 'Ada Lovelace', value: 'u-1' },
  { label: 'Alan Turing', value: 'u-2' },
  { label: 'Grace Hopper', value: 'u-3' },
];

function mount(extra: Partial<ComboboxConfiguration> = {}) {
  const form = document.createElement('form');
  const el = document.createElement('sb-combobox') as ComboboxElement;
  form.append(el);
  document.body.append(form);
  const onChange = vi.fn();
  el.configuration = { label: 'Assignee', name: 'assignee', onChange, options: OPTIONS, ...extra };
  const input = el.querySelector<HTMLInputElement>('[data-combobox-input]')!;
  return { el, form, input, onChange };
}

const keydown = (input: HTMLElement, key: string, init: KeyboardEventInit = {}): void =>
  void input.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...init })
  );

describe('ComboboxElement form value', () => {
  it('submits the committed option value, and nothing when none is selected', () => {
    const { form, input, el } = mount({ value: 'u-2' });
    expect(input.value).toBe('Alan Turing');
    expect(new FormData(form).get('assignee')).toBe('u-2');
    el.configuration = { ...el.configuration!, value: '' };
    expect(new FormData(form).get('assignee') ?? '').toBe('');
    keydown(input, 'ArrowDown');
    el.querySelectorAll<HTMLElement>('[role="option"]')[0]!.click();
    expect(new FormData(form).get('assignee')).toBe('u-1');
  });

  it('an unmatched typed query does not change the submitted value', () => {
    const { form, input } = mount({ value: 'u-2' });
    input.value = 'zzz not a person';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(new FormData(form).get('assignee')).toBe('u-2');
    expect([...new FormData(form).getAll('assignee')]).toEqual(['u-2']);
  });
});

describe('ComboboxElement after the form changed it', () => {
  it('shows and submits the default after a reset, whatever was being typed', async () => {
    const { el, form, input, onChange } = mount({ value: 'u-2' });
    await userEvent.click(input);
    await userEvent.click(el.querySelectorAll('[role="option"]')[0]!);
    expect(new FormData(form).get('assignee')).toBe('u-1');
    await userEvent.fill(input, 'grac');
    form.reset();
    expect(input.value).toBe('Alan Turing');
    expect(el.value).toBe('u-2');
    expect(new FormData(form).getAll('assignee')).toEqual(['u-2']);
    expect(onChange.mock.calls).toEqual([['u-1']]); // a reset reports nothing
  });

  it('shows its selected option and every option when it is inserted again while being edited', async () => {
    const { el, form, input } = mount({ value: 'u-2' });
    await userEvent.click(input);
    await userEvent.fill(input, 'grac');
    expect(el.querySelectorAll('[role="option"]')).toHaveLength(1);
    el.remove();
    form.append(el);
    expect(input.value).toBe('Alan Turing');
    await userEvent.click(input);
    expect(el.querySelectorAll('[role="option"]')).toHaveLength(3);
  });

  it('is described as required to assistive technology and in its label', () => {
    const { el, form, input } = mount();
    el.required = true;
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(el.querySelector('label')!.textContent?.trim()).toBe('Assignee *');
    expect(form.checkValidity()).toBe(false);
  });
});

describe('ComboboxElement disabled while open', () => {
  it('disabling closes the list and collapses aria-expanded', () => {
    const { el, input } = mount();
    keydown(input, 'ArrowDown');
    expect(el.querySelector('[role="listbox"]')).not.toBeNull();
    el.configuration = { ...el.configuration!, disabled: true };
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('a click on a previously rendered option does not commit', () => {
    const { el, input, form, onChange } = mount();
    keydown(input, 'ArrowDown');
    const stale = el.querySelectorAll<HTMLElement>('[role="option"]')[1]!;
    el.configuration = { ...el.configuration!, disabled: true };
    stale.click();
    expect(onChange).not.toHaveBeenCalled();
    expect(new FormData(form).get('assignee') ?? '').toBe('');
  });

  it('re-enabling restores normal behaviour', () => {
    const { el, input, onChange } = mount();
    el.configuration = { ...el.configuration!, disabled: true };
    keydown(input, 'ArrowDown');
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    el.configuration = { ...el.configuration!, disabled: false };
    keydown(input, 'ArrowDown');
    el.querySelectorAll<HTMLElement>('[role="option"]')[1]!.click();
    expect(onChange).toHaveBeenCalledWith('u-2');
  });
});

describe('ComboboxElement IME composition', () => {
  it('Enter with isComposing does not call onChange', () => {
    const { input, onChange } = mount();
    keydown(input, 'ArrowDown');
    keydown(input, 'Enter', { isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Enter without composition selects the active option', () => {
    const { input, onChange } = mount();
    keydown(input, 'ArrowDown');
    keydown(input, 'Enter');
    expect(onChange).toHaveBeenCalledWith('u-1');
  });
});
