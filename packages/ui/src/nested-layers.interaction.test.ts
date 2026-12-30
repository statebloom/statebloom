// Documented interactions of layers nested in a dialog, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html, render } from '@statebloom/view';
import { defineMenu, definePopover, defineSelect } from '@statebloom/view/overlays';
import { defineDatePicker } from './date-picker.js';
import { openDialog } from './dialog.js';
import { openDrawer } from './drawer.js';
import { pressKeys } from './user-input.test.support.js';

beforeAll(() => {
  defineDatePicker();
  defineMenu();
  definePopover();
  defineSelect();
});
afterEach(() => document.body.replaceChildren());

describe('nested layers with real input', () => {
  it('Escape closes the open list or menu first, then the dialog', async () => {
    const onClose = vi.fn();
    const handle = openDialog({
      heading: 'Move task',
      onClose: () => {
        onClose();
        handle.dispose();
      },
      body: html`<sb-select>
          <sb-select-trigger aria-label="Folder">Choose</sb-select-trigger>
          <sb-select-content aria-label="Folder">
            <sb-select-item value="inbox">Inbox</sb-select-item>
          </sb-select-content>
        </sb-select>
        <sb-menu>
          <button type="button" data-menu-trigger>More</button>
          <div data-menu-content>
            <button type="button" data-menu-item>Copy</button>
          </div>
        </sb-menu>`,
    });
    for (const selector of ['sb-select-trigger', '[data-menu-trigger]']) {
      const trigger = document.querySelector<HTMLElement>(selector)!;
      const expanded = (value: string): Promise<void> =>
        vi.waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe(value));
      trigger.focus();
      await userEvent.keyboard('{Enter}');
      await expanded('true');
      await userEvent.keyboard('{Escape}');
      await expanded('false');
      expect(onClose).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    }
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('a dialog opened from a menu item returns focus to the menu button', async () => {
    document.body.innerHTML = `<sb-menu><button type="button" data-menu-trigger>Document</button>
      <div data-menu-content><button type="button" data-menu-item>Rename</button></div></sb-menu>`;
    const trigger = document.querySelector<HTMLButtonElement>('[data-menu-trigger]')!;
    const item = document.querySelector<HTMLButtonElement>('[data-menu-item]')!;
    item.addEventListener('click', () => {
      const handle = openDialog({
        heading: 'Rename',
        message: 'New name',
        onClose: () => handle.dispose(),
      });
    });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(document.activeElement).toBe(item));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull());
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(document.querySelector('dialog[open]')).toBeNull();
  });

  it('Tab and Shift+Tab wrap inside a dialog and never reach the page', async () => {
    document.body.innerHTML = '<button type="button">behind</button>';
    const handle = openDialog({
      heading: 'Move task',
      onClose: () => handle.dispose(),
      body: html`<input aria-label="Name" /><button type="button">Apply</button>`,
    });
    const modal = document.querySelector('dialog')!;
    await vi.waitFor(() => expect(modal.contains(document.activeElement)).toBe(true));
    const first = document.activeElement;
    const visit = async (shift: boolean): Promise<Element[]> => {
      const seen: Element[] = [];
      do {
        // The trap claims a plain Tab itself (#232), so no engine needs Option here.
        await userEvent.tab({ shift });
        expect(modal.contains(document.activeElement)).toBe(true);
        seen.push(document.activeElement!);
      } while (document.activeElement !== first && seen.length < 10);
      return seen;
    };
    const forward = await visit(false);
    expect(forward.length).toBeGreaterThan(1);
    expect(forward.at(-1)).toBe(first);
    const backward = await visit(true);
    expect(backward).toEqual([...forward.slice(0, -1).reverse(), first]);
    handle.dispose();
  });
});

describe('Escape in a calendar inside another layer', () => {
  const picker = html`<sb-date-picker
    label="Due"
    locale="en-US"
    value="2026-06-20"
  ></sb-date-picker>`;
  const calendar = () => document.querySelector('[data-date-picker-dialog]');
  const trigger = () => document.querySelector<HTMLElement>('[data-date-picker-trigger]')!;
  const inOverlay = (open: typeof openDialog) => () => {
    const handle = open({ body: picker, heading: 'Filter', onClose: () => handle.dispose() });
    return () => document.querySelector('dialog[open]') !== null;
  };
  const layers: ReadonlyArray<[string, () => () => boolean]> = [
    [
      'a popover',
      () => {
        const host = document.createElement('div');
        document.body.append(host);
        render(
          html`<sb-popover>
            <button type="button" data-popover-trigger>Filter</button>
            <div data-popover-content>${picker}</div>
          </sb-popover>`,
          host
        );
        host.querySelector<HTMLElement>('[data-popover-trigger]')!.click();
        return () => host.querySelector('[data-popover-content]')!.matches(':popover-open');
      },
    ],
    ['a dialog', inOverlay(openDialog)],
    ['a drawer', inOverlay((options) => openDrawer({ ...options, placement: 'inline-end' }))],
  ];

  it.each(layers)('closes the calendar alone, then %s', async (_name, mount) => {
    const isOpen = mount();
    await vi.waitFor(() => expect(isOpen()).toBe(true));
    // From a day, and after a click on the text of the calendar, which leaves the focus on no control.
    for (const onText of [false, true]) {
      trigger().focus();
      await pressKeys('{Enter}');
      await vi.waitFor(() => expect(calendar()?.contains(document.activeElement)).toBe(true));
      if (onText) await userEvent.click(calendar()!.querySelector('h2')!);
      await pressKeys('{Escape}');
      expect(calendar()).toBeNull();
      expect(isOpen()).toBe(true);
      expect(document.activeElement).toBe(trigger());
    }
    await pressKeys('{Escape}');
    await vi.waitFor(() => expect(isOpen()).toBe(false));
  });
});
