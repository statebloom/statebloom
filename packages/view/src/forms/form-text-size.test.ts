// iOS Safari zooms the page when a focused text field computes below 16px. Every text-entry class
// is `text-base` (16px) below the `md` breakpoint and `md:text-sm` above it. A computed-size check
// needs a real engine with the generated stylesheet; this pins the classes that produce it.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ComboboxElement } from '../overlays/combobox.js';
import { COMMAND_DEFAULT_TAG, CommandElement, defineCommand } from '../overlays/command-element.js';
import { formClasses } from './form-associated-element.js';

beforeAll(() => {
  if (!customElements.get('sb-combobox')) customElements.define('sb-combobox', ComboboxElement);
  defineCommand();
});
afterEach(() => document.body.replaceChildren());

const tokens = (classes: string): string[] => classes.split(/\s+/);

describe('text-entry classes are 16px below md', () => {
  it.each(['input', 'select', 'textarea'] as const)('formClasses.%s', (key) => {
    const list = tokens(formClasses[key]);
    expect(list).toContain('sb:text-base');
    expect(list).toContain('sb:md:text-sm');
    expect(list).not.toContain('sb:text-sm');
  });

  it('the combobox input', () => {
    const el = document.createElement('sb-combobox') as ComboboxElement;
    Object.assign(el, { label: 'Assignee', options: [] });
    document.body.append(el);
    const list = tokens(el.querySelector('[data-combobox-input]')!.getAttribute('class') ?? '');
    expect(list).toContain('sb:text-base');
    expect(list).toContain('sb:md:text-sm');
    expect(list).not.toContain('sb:text-sm');
  });

  it('the command palette input', () => {
    const el = document.createElement(COMMAND_DEFAULT_TAG) as CommandElement;
    Object.assign(el, { items: [], label: 'Commands' });
    document.body.append(el);
    const list = tokens(el.querySelector('input')!.getAttribute('class') ?? '');
    expect(list).toContain('sb:text-base');
    expect(list).toContain('sb:md:text-sm');
    expect(list).not.toContain('sb:text-sm');
  });
});
