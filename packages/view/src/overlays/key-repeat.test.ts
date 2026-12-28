// A held key auto-repeats its `keydown`. One press of Enter or Space acts once, so a menu does not run its
// first item for the press that opened it, and an item does not run again for the press that ran it.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineCommand } from './command-element.js';
import { defineContextMenu } from './context-menu-element.js';
import { defineMenu } from './menu-element.js';
import { defineMenubar } from './menubar-element.js';

beforeAll(() => {
  defineCommand();
  defineContextMenu();
  defineMenu();
  defineMenubar();
});

afterEach(() => {
  document.body.replaceChildren();
});

const MENUS = {
  'sb-menu': `<sb-menu>
    <button type="button" data-menu-trigger id="trigger">Actions</button>
    <div data-menu-content>
      <button type="button" data-menu-item id="first">Delete</button>
      <button type="button" data-menu-item>Rename</button>
    </div>
  </sb-menu>`,
  'sb-context-menu': `<sb-context-menu>
    <div data-context-menu-trigger id="trigger">Row</div>
    <div data-context-menu-content>
      <button type="button" data-context-menu-item id="first">Delete</button>
      <button type="button" data-context-menu-item>Rename</button>
    </div>
  </sb-context-menu>`,
  'sb-menubar': `<sb-menubar aria-label="Document">
    <button type="button" data-menubar-item id="trigger">File</button>
    <div data-menu-content>
      <button type="button" data-menu-item id="first">Delete</button>
      <button type="button" data-menu-item>Rename</button>
    </div>
  </sb-menubar>`,
};
const HELD = ['{Enter>4/}', '[Space>4/]'];

describe.each(Object.entries(MENUS))('%s and a held key', (_tag, markup) => {
  function mount(): { first: HTMLElement; runs: () => void; trigger: HTMLElement } {
    document.body.innerHTML = markup;
    const first = document.getElementById('first')!;
    const runs = vi.fn();
    first.addEventListener('click', runs);
    return { first, runs, trigger: document.getElementById('trigger')! };
  }

  it.each(HELD)('%s on the trigger opens the menu once and runs no item', async (keys) => {
    const { first, runs, trigger } = mount();
    trigger.focus();
    await userEvent.keyboard(keys);
    expect(runs).not.toHaveBeenCalled();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await vi.waitFor(() => expect(document.activeElement).toBe(first));
  });

  it.each(HELD)('%s on an item runs it once and leaves the menu closed', async (keys) => {
    const { first, runs, trigger } = mount();
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(document.activeElement).toBe(first));
    await userEvent.keyboard(keys);
    expect(runs).toHaveBeenCalledTimes(1);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });
});

describe('sb-command and a held key', () => {
  it('Enter activates the row once', async () => {
    const element = document.createElement('sb-command');
    Object.assign(element, { items: [{ id: 'new', label: 'New file' }], label: 'Commands' });
    const activated = vi.fn();
    element.addEventListener('item-activate', activated);
    document.body.append(element);
    element.querySelector('input')!.focus();
    await userEvent.keyboard('{Enter>4/}');
    expect(activated).toHaveBeenCalledTimes(1);
  });
});
