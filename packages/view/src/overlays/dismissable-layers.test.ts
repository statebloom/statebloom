// Escape and the open popovers, tooltips and menus: the one that opened last answers first, one press
// closes one of them, and focus goes back where that one was opened from.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineContextMenu } from './context-menu-element.js';
import { defineMenu } from './menu-element.js';
import { defineMenubar } from './menubar-element.js';
import { definePopover } from './popover-element.js';
import { defineTooltip } from './tooltip-element.js';

beforeAll(() => {
  defineContextMenu();
  defineMenu();
  defineMenubar();
  definePopover();
  defineTooltip();
});

afterEach(async () => {
  document.body.replaceChildren();
  // Park the pointer, so that the next test starts with a move onto its trigger.
  const corner = document.createElement('div');
  document.body.append(corner);
  corner.style.cssText = 'position:fixed;right:0;bottom:0;width:4px;height:4px';
  await userEvent.hover(corner);
  corner.remove();
});

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const focused = (id: string): Promise<void> =>
  vi.waitFor(() => expect(document.activeElement?.id).toBe(id));
const isOpen = (trigger: string): boolean => byId(trigger).getAttribute('aria-expanded') === 'true';
const isShown = (id: string): boolean => byId(id).checkVisibility();
/** Puts the focus on `id` and presses Enter. WebKit does not focus a clicked button. */
const press = async (id: string): Promise<void> => {
  byId(id).focus();
  await userEvent.keyboard('{Enter}');
};

const popover = (trigger: string, content: string): string => `<sb-popover>
  <button type="button" data-popover-trigger id="${trigger}">${trigger}</button>
  <div data-popover-content>${content}</div>
</sb-popover>`;
const tooltip = (trigger: string): string => `<sb-tooltip>
  <button type="button" data-tooltip-trigger id="${trigger}">${trigger}</button>
  <div data-tooltip-content id="${trigger}-tip">Tip</div>
</sb-tooltip>`;
const menu = (trigger: string, item: string): string => `<sb-menu>
  <button type="button" data-menu-trigger id="${trigger}">${trigger}</button>
  <div data-menu-content><button type="button" data-menu-item id="${item}">${item}</button></div>
</sb-menu>`;

describe('Escape with more than one layer open', () => {
  it('closes a popover before the popover it is in', async () => {
    document.body.innerHTML = popover(
      'outer',
      popover('inner', '<button type="button" id="leaf">Copy link</button>')
    );
    await press('outer');
    await focused('inner');
    await press('inner');
    await focused('leaf');

    await userEvent.keyboard('{Escape}');
    expect(isOpen('inner')).toBe(false);
    expect(isOpen('outer')).toBe(true);
    expect(document.activeElement).toBe(byId('inner'));

    await userEvent.keyboard('{Escape}');
    expect(isOpen('outer')).toBe(false);
    expect(document.activeElement).toBe(byId('outer'));
  });

  it('closes a hovered tooltip before the popover it is in', async () => {
    document.body.innerHTML = popover(
      'outer',
      `<button type="button" id="leaf">Copy link</button>${tooltip('hint')}`
    );
    await press('outer');
    await focused('leaf');
    await userEvent.hover(byId('hint'));
    await vi.waitFor(() => expect(isShown('hint-tip')).toBe(true));

    await userEvent.keyboard('{Escape}');
    expect(isShown('hint-tip')).toBe(false);
    expect(isOpen('outer')).toBe(true);
    expect(document.activeElement).toBe(byId('leaf'));

    await userEvent.keyboard('{Escape}');
    expect(isOpen('outer')).toBe(false);
  });

  it('closes a popover before the tooltip of its trigger, which opened first', async () => {
    document.body.innerHTML = `<sb-popover><sb-tooltip>
      <button type="button" data-popover-trigger data-tooltip-trigger id="share">Share</button>
      <div data-tooltip-content id="tip">Tip</div>
    </sb-tooltip><div data-popover-content>Anyone with the link</div></sb-popover>`;
    byId('share').focus();
    expect(isShown('tip')).toBe(true);
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(isOpen('share')).toBe(true));

    await userEvent.keyboard('{Escape}');
    expect(isOpen('share')).toBe(false);
    expect(isShown('tip')).toBe(true);
    await userEvent.keyboard('{Escape}');
    expect(isShown('tip')).toBe(false);
  });

  it('closes a hovered tooltip before the menu that opened earlier, and a menu before its popover', async () => {
    document.body.innerHTML = popover('outer', menu('actions', 'rename')) + tooltip('hint');
    await press('outer');
    await focused('actions');
    await press('actions');
    await focused('rename');
    await userEvent.hover(byId('hint'));
    await vi.waitFor(() => expect(isShown('hint-tip')).toBe(true));

    await userEvent.keyboard('{Escape}');
    expect(isShown('hint-tip')).toBe(false);
    expect(document.activeElement).toBe(byId('rename'));

    await userEvent.keyboard('{Escape}');
    expect(isOpen('actions')).toBe(false);
    expect(isOpen('outer')).toBe(true);
    expect(document.activeElement).toBe(byId('actions'));
  });

  it('closes a popover that opened again after one that opened in between', async () => {
    document.body.innerHTML = `${popover('first', 'First')}${tooltip('hint')}`;
    await press('first');
    await vi.waitFor(() => expect(isOpen('first')).toBe(true));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(isOpen('first')).toBe(false));
    await userEvent.hover(byId('hint'));
    await vi.waitFor(() => expect(isShown('hint-tip')).toBe(true));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(isOpen('first')).toBe(true));

    await userEvent.keyboard('{Escape}');
    expect(isOpen('first')).toBe(false);
    expect(isShown('hint-tip')).toBe(true);
  });
});

const contextMenu = `<sb-context-menu>
  <button type="button" data-context-menu-trigger id="trigger">Row</button>
  <div data-context-menu-content><button type="button" data-context-menu-item id="item">Rename</button></div>
</sb-context-menu>`;
const menubar = `<sb-menubar aria-label="Document">
  <button type="button" data-menubar-item id="trigger">File</button>
  <div data-menu-content><button type="button" data-menu-item id="item">New</button></div>
</sb-menubar>`;

describe.each([
  ['sb-menu', menu('trigger', 'item')],
  ['sb-context-menu', contextMenu],
  ['sb-menubar', menubar],
])('%s and the focus leaving it', (_tag, markup) => {
  const open = async (): Promise<void> => {
    document.body.innerHTML = `${markup}<input id="outside" />`;
    await press('trigger');
    await focused('item');
  };

  it('closes when the focus goes to a control outside, and leaves it there', async () => {
    await open();
    byId('outside').focus();
    expect(isOpen('trigger')).toBe(false);
    expect(isShown('item')).toBe(false);
    expect(document.activeElement).toBe(byId('outside'));
  });

  it('leaves the focus where the handler of an item put it', async () => {
    await open();
    byId('item').addEventListener('click', () => byId('outside').focus());
    await userEvent.keyboard('{Enter}');
    expect(isOpen('trigger')).toBe(false);
    expect(document.activeElement).toBe(byId('outside'));
  });

  it('stays open when the focus goes to nothing or to an element around it, and Escape closes it', async () => {
    await open();
    byId('item').blur();
    expect(isShown('item')).toBe(true);
    byId('item').focus();
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
    expect(isShown('item')).toBe(true);
    await userEvent.keyboard('{Escape}');
    expect(isOpen('trigger')).toBe(false);
    expect(document.activeElement).toBe(byId('trigger'));
  });
});
