// Documented interactions of the command palette, driven with real input in each engine.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineCommand, type CommandElement } from './command-element.js';

beforeAll(() => defineCommand());
afterEach(() => document.body.replaceChildren());

function mount() {
  const run = vi.fn();
  const element = document.createElement('sb-command') as CommandElement;
  element.configuration = {
    label: 'Commands',
    placeholder: 'Type a command',
    emptyLabel: 'No matches',
    items: [
      { id: 'new', label: 'New project', run: () => run('new') },
      { id: 'open', label: 'Open recent', run: () => run('open') },
      { id: 'settings', label: 'Settings', run: () => run('settings') },
    ],
  };
  document.body.append(element);
  const input = element.querySelector('input')!;
  const options = (): HTMLElement[] => [
    ...element.querySelectorAll<HTMLElement>('[role="row"] button'),
  ];
  const active = (): string =>
    document
      .getElementById(input.getAttribute('aria-activedescendant') ?? '')
      ?.textContent?.trim() ?? '';
  return { run, element, input, options, active };
}

describe('command with real input', () => {
  it('typing filters and Enter runs the active command', async () => {
    const { run, input, options } = mount();
    await userEvent.click(input);
    await userEvent.keyboard('sett');
    await vi.waitFor(() => expect(options()).toHaveLength(1));
    await userEvent.keyboard('{Enter}');
    expect(run).toHaveBeenCalledExactlyOnceWith('settings');
  });

  it('arrows move the active command and stop at the ends', async () => {
    const { input, active } = mount();
    await userEvent.click(input);
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    await vi.waitFor(() => expect(active()).toBe('New project'));
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
    await vi.waitFor(() => expect(active()).toBe('Settings'));
    expect(document.activeElement).toBe(input);
  });

  it('exposes the active and disabled rows as data-highlighted and data-disabled', async () => {
    const { input, options, element } = mount();
    element.configuration = {
      ...element.configuration!,
      items: [
        { id: 'new', label: 'New project', run: () => {} },
        { id: 'open', label: 'Open recent', disabled: true, run: () => {} },
      ],
    };
    const marked = (name: string): boolean[] => options().map((row) => row.hasAttribute(name));
    expect(marked('data-highlighted')).toEqual([true, false]);
    expect(marked('data-disabled')).toEqual([false, true]);
    await userEvent.click(input);
    await userEvent.keyboard('{ArrowDown}');
    await vi.waitFor(() => expect(marked('data-highlighted')).toEqual([false, true]));
  });

  it('a click on a row runs it', async () => {
    const { run, options } = mount();
    await userEvent.click(options()[1]!);
    expect(run).toHaveBeenCalledExactlyOnceWith('open');
  });

  it('Tab and Shift+Tab move from and to the field, past the rows', async () => {
    const { input } = mount();
    const element = input.closest('sb-command')!;
    const before = document.createElement('input');
    const after = document.createElement('input');
    element.before(before);
    element.after(after);
    before.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(input);
    await userEvent.tab();
    expect(document.activeElement).toBe(after);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(input);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(before);
  });
});
