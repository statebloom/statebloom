// What VoiceOver with Safari needs to read the label of a filled combobox (#470), and what the focus
// must leave as it is: the value, the caret and the undo history. No engine tells what a screen reader
// says, so the first group checks the two conditions the runs with VoiceOver showed to matter.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { server, userEvent } from 'vitest/browser';
import { ComboboxElement, type ComboboxConfiguration } from './combobox.js';

beforeAll(() => {
  if (!customElements.get('sb-combobox')) customElements.define('sb-combobox', ComboboxElement);
});
afterEach(() => document.body.replaceChildren());

function mount(extra: Partial<ComboboxConfiguration> = {}) {
  const before = document.createElement('button');
  before.textContent = 'Before';
  const el = document.createElement('sb-combobox') as ComboboxElement;
  document.body.append(before, el);
  el.configuration = {
    label: 'City',
    options: [
      { label: 'Athens', value: 'ath' },
      { label: 'Berlin', value: 'ber' },
    ],
    ...extra,
  };
  return { before, el, input: el.querySelector<HTMLInputElement>('[data-combobox-input]')! };
}

const caret = (input: HTMLInputElement) => [input.selectionStart, input.selectionEnd];

/** Every value written to the field from now on. */
function writes(input: HTMLInputElement): string[] {
  const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
  const written: string[] = [];
  Object.defineProperty(input, 'value', {
    ...native,
    set(value: string) {
      written.push(value);
      native.set!.call(this, value);
    },
  });
  return written;
}

describe.skipIf(server.browser !== 'webkit')('ComboboxElement: the label in VoiceOver', () => {
  /** Hiding the wrapper around the text shows whether WebKit has built it. */
  const height = (input: HTMLInputElement): number => {
    const style = document.createElement('style');
    style.textContent = `input { height: auto !important; }
      input::-webkit-textfield-decoration-container { display: none !important; }`;
    document.body.append(style);
    const { height: hidden } = input.getBoundingClientRect();
    style.remove();
    return hidden;
  };

  it('has the wrapper of a filled field built before its first focus', () => {
    const { input: empty } = mount();
    const { input: filled } = mount({ value: 'ber' });
    expect(height(filled)).toBeLessThan(height(empty));
    expect(filled.hasAttribute('list')).toBe(false);
  });

  it('writes the value again on the first focus only', () => {
    const { before, input } = mount({ value: 'ber' });
    const written = writes(input);
    input.focus();
    expect(written).toEqual(['', 'Berlin']);
    before.focus();
    input.focus();
    expect(written).toHaveLength(2);
  });

  it('writes the value again when the field had the focus only while it was empty', () => {
    const { before, el, input } = mount();
    input.focus();
    before.focus();
    el.configuration = { ...el.configuration!, value: 'ber' };
    const written = writes(input);
    input.focus();
    expect(written).toEqual(['', 'Berlin']);
  });

  it('leaves an autofocus field to the focusing steps of the browser', () => {
    const { input } = mount({ value: 'ber' });
    const written = writes(input);
    input.autofocus = true;
    input.focus();
    expect(written).toEqual([]);
  });
});

describe('ComboboxElement: focus on a filled field', () => {
  it('by script keeps the value and the caret after it, and reports no input', async () => {
    const onChange = vi.fn();
    const { input } = mount({ onChange, value: 'ber' });
    const onInput = vi.fn();
    input.addEventListener('input', onInput);
    input.focus();
    expect(input.value).toBe('Berlin');
    expect(caret(input)).toEqual([6, 6]);
    await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}');
    expect(input.value).toBe('Berlin');
    expect(onInput).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('by Tab selects the value', async () => {
    const { before, input } = mount({ value: 'ber' });
    before.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(input);
    expect(caret(input)).toEqual([0, 6]);
  });

  it('by a press leaves the caret where the press puts it', async () => {
    const { input } = mount({ value: 'ber' });
    input.style.cssText = 'padding: 0; border: 0; width: 300px';
    await userEvent.click(input, { position: { x: 1, y: 5 } });
    expect(document.activeElement).toBe(input);
    expect(caret(input)).toEqual([0, 0]);
  });
});
