// Positioning subscription lifecycle of ComboboxElement.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const calls = { autoUpdate: 0, cleanup: 0 };
vi.mock('@floating-ui/dom', async (importOriginal) => {
  const real = await importOriginal<typeof import('@floating-ui/dom')>();
  return {
    ...real,
    autoUpdate: (...args: Parameters<typeof real.autoUpdate>) => {
      calls.autoUpdate += 1;
      const stop = real.autoUpdate(...args);
      return () => {
        calls.cleanup += 1;
        stop();
      };
    },
  };
});

import { ComboboxElement } from './combobox.js';

beforeAll(() => {
  if (!customElements.get('sb-combobox')) customElements.define('sb-combobox', ComboboxElement);
});
afterEach(() => document.body.replaceChildren());

const keydown = (input: HTMLElement, key: string): void =>
  void input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));

function mount() {
  const el = document.createElement('sb-combobox') as ComboboxElement;
  el.label = 'x';
  el.options = Array.from({ length: 50 }, (_, i) => ({ label: `Option ${i}`, value: String(i) }));
  document.body.append(el);
  return { el, input: el.querySelector<HTMLInputElement>('[data-combobox-input]')! };
}

describe('Combobox positioning subscription', () => {
  it('further Arrow/input events on an open list add 0 autoUpdate calls', () => {
    const { input } = mount();
    keydown(input, 'ArrowDown');
    const afterOpen = calls.autoUpdate;
    for (let i = 0; i < 10; i += 1) keydown(input, 'ArrowDown');
    for (const q of ['O', 'Op', 'Opt']) {
      input.value = q;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    expect(calls.autoUpdate - afterOpen).toBe(0);
  });

  it('close then reopen starts exactly one subscription', () => {
    const { input } = mount();
    keydown(input, 'ArrowDown');
    keydown(input, 'Escape');
    const before = calls.autoUpdate;
    keydown(input, 'ArrowDown');
    expect(calls.autoUpdate - before).toBe(1);
  });
});
