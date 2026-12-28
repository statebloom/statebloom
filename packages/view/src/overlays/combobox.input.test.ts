// `<sb-combobox>` driven by real input: options that change while the list is open, and tools that
// fill the field.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { type ComboboxElement, type ComboboxOption, defineCombobox } from './combobox.js';

beforeAll(() => defineCombobox('sb-combobox'));

afterEach(() => {
  document.body.replaceChildren();
});

const option = (label: string): ComboboxOption => ({ label, value: label.toLowerCase() });
const CITIES = [option('Berlin'), option('Bern'), option('Paris')];

async function mount(options: readonly ComboboxOption[], value = '') {
  document.body.innerHTML = `<button id="before">Before</button>`;
  const combobox = document.createElement('sb-combobox') as ComboboxElement;
  Object.assign(combobox, { label: 'City', options, value });
  document.body.append(combobox);
  await expect.poll(() => combobox.querySelector('input')).not.toBeNull();
  const input = combobox.querySelector('input')!;
  const status = (): string => combobox.querySelector('[data-combobox-status]')!.textContent.trim();
  const active = (): string | null => {
    const id = input.getAttribute('aria-activedescendant');
    if (id === null) return null;
    return document.getElementById(id)?.textContent.trim() ?? `gone:${id}`;
  };
  return { active, combobox, input, status };
}

describe('sb-combobox: options that change while the list is open', () => {
  it('announces the new count and highlights the first match of the typed query', async () => {
    const { active, combobox, input, status } = await mount([]);
    await userEvent.click(input);
    await userEvent.keyboard('ber');
    await expect.poll(status).toBe('No matches');
    combobox.options = CITIES;
    await expect.poll(status).toBe('2 results');
    expect(active()).toBe('Berlin');
    await userEvent.keyboard('{Enter}');
    expect(combobox.value).toBe('berlin');
  });

  it('keeps the highlight on its option, and drops it when that option is gone', async () => {
    const { active, combobox, input } = await mount(CITIES);
    await userEvent.click(input);
    await userEvent.keyboard('ber{ArrowDown}');
    combobox.options = [option('Berkeley'), ...CITIES];
    await expect.poll(active).toBe('Bern');
    combobox.options = [option('Berkeley'), option('Berlin')];
    await expect.poll(active).toBeNull();
  });

  it('highlights nothing in a list that no query narrows', async () => {
    const { active, combobox, input, status } = await mount([]);
    await userEvent.click(input);
    combobox.options = CITIES;
    await expect.poll(status).toBe('3 results');
    expect(active()).toBeNull();
  });
});
