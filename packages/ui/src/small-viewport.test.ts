// Reflow (WCAG 1.4.10) at 320x256, a 1280x1024 window at 400% zoom, with the real elements and the
// checked-in stylesheet: everything in a popup or dialog can be brought on screen by keyboard. The
// popups also at 200% text (WCAG 1.4.4), where sizes in rem are wider than the screen.
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { html, render } from '@statebloom/view';
import {
  combobox,
  defineCombobox,
  defineContextMenu,
  defineMenu,
  defineMenubar,
  definePopover,
  defineSelect,
  defineTooltip,
} from '@statebloom/view/overlays';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { openDialog, type DialogHandle } from './dialog.js';
import { openDrawer, type DrawerHandle, type DrawerPlacement } from './drawer.js';
import { menuContentClass, menuItemClass, menuTriggerClass } from './menu.js';
import { popoverContentClass, popoverTriggerClass } from './popover.js';
import { selectContentClass, selectItemClass, selectTriggerClass } from './select.js';
import { tooltipContentClass } from './tooltip.js';

const WIDTH = 320;
const HEIGHT = 256;

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const loaded = new Promise((resolve, reject) => {
    sheet.addEventListener('load', resolve);
    sheet.addEventListener('error', reject);
  });
  document.head.append(sheet);
  await loaded;
  defineMenu();
  defineContextMenu();
  defineMenubar();
  definePopover();
  defineDatePicker();
  defineSelect();
  defineCombobox();
  defineTooltip();
});

beforeEach(() => page.viewport(WIDTH, HEIGHT));

let handle: DialogHandle | DrawerHandle | undefined;
afterEach(() => {
  handle?.dispose();
  handle = undefined;
  document.body.replaceChildren();
  document.documentElement.style.fontSize = '';
});

/** Whether `inner` is wholly inside `outer` and the viewport, to a pixel. */
function shown(inner: Element, outer: Element): boolean {
  const a = inner.getBoundingClientRect();
  const b = outer.getBoundingClientRect();
  return (
    a.height > 0 &&
    a.top >= Math.max(b.top, 0) - 1 &&
    a.bottom <= Math.min(b.bottom, HEIGHT) + 1 &&
    a.left >= Math.max(b.left, 0) - 1 &&
    a.right <= Math.min(b.right, WIDTH) + 1
  );
}

function insideViewport(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  return (
    rect.height > 0 &&
    rect.top >= -1 &&
    rect.left >= -1 &&
    rect.bottom <= HEIGHT + 1 &&
    rect.right <= WIDTH + 1
  );
}

const rows = (count: number, name: string, attribute = 'data-menu-item'): string =>
  Array.from(
    { length: count },
    (_, i) =>
      `<button type="button" ${attribute} class="${menuItemClass()}">${name} ${String(i + 1)}</button>`
  ).join('');

/** An Arrow Down on the focused element, which the menu must claim or the page would scroll. */
function pressArrowDown(): void {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'ArrowDown',
  });
  document.activeElement!.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
}

/** Puts `html` in the page with its first element `top` px down and `left` px in. */
function mount<T extends HTMLElement>(html: string, top: number, left = 16): T {
  document.body.innerHTML = `<div style="position:absolute;top:${String(top)}px;left:${String(left)}px">${html}</div>`;
  return document.body.firstElementChild!.firstElementChild as T;
}

/**
 * Walks from the focused first item to the last and back to the first, each fully on screen. The
 * first and last presses are real. The ones between are dispatched in the page: a real press is a
 * round trip through the test runner, and twenty of them on a loaded machine outlast the test.
 */
async function walk(popup: HTMLElement, items: readonly HTMLElement[]): Promise<void> {
  // An engine may scroll to a focused element a frame after `focus()`, so what is shown is polled.
  await expect.poll(() => document.activeElement).toBe(items[0]);
  await expect.poll(() => shown(items[0]!, popup)).toBe(true);
  expect(insideViewport(popup)).toBe(true);
  for (const [index, item] of items.slice(1).entries()) {
    if (index === 0) await userEvent.keyboard('{ArrowDown}');
    else pressArrowDown();
    expect(document.activeElement).toBe(item);
    await expect.poll(() => shown(item, popup), { message: item.textContent }).toBe(true);
  }
  await userEvent.keyboard('{Home}');
  expect(document.activeElement).toBe(items[0]);
  await expect.poll(() => shown(items[0]!, popup)).toBe(true);
}

const ownItems = (popup: HTMLElement): HTMLElement[] =>
  Array.from(
    popup.querySelectorAll<HTMLElement>(
      ':scope > [data-menu-item], :scope > [data-context-menu-item]'
    )
  );

describe('a menu longer than the screen', () => {
  const menu = (items: string): string => `<sb-menu>
    <button type="button" data-menu-trigger class="${menuTriggerClass()}">Actions</button>
    <div data-menu-content class="${menuContentClass()}">${items}</div>
  </sb-menu>`;

  it.each([
    ['top', 8],
    ['middle', 110],
    ['bottom', 215],
  ])('shows every item of a dropdown opened from the %s', async (_name, top) => {
    const host = mount(menu(rows(20, 'Item')), top);
    host.querySelector<HTMLElement>('[data-menu-trigger]')!.focus();
    await userEvent.keyboard('{Enter}');
    const popup = host.querySelector<HTMLElement>('[data-menu-content]')!;
    await walk(popup, ownItems(popup));
  });

  it('shows the last item when the menu opens on it', async () => {
    const host = mount(menu(rows(20, 'Item')), 8);
    // A page that can scroll, which opening the menu must not do.
    const filler = document.createElement('div');
    filler.style.height = '2000px';
    document.body.append(filler);
    host.querySelector<HTMLElement>('[data-menu-trigger]')!.focus();
    await userEvent.keyboard('{ArrowUp}');
    const popup = host.querySelector<HTMLElement>('[data-menu-content]')!;
    const last = ownItems(popup).at(-1)!;
    expect(document.activeElement).toBe(last);
    await expect.poll(() => shown(last, popup)).toBe(true);
    expect(window.scrollY).toBe(0);
  });

  it('shows every item of a submenu that fits on neither side of its owner', async () => {
    const submenu = `<div data-menu-content class="${menuContentClass({ class: 'w-60' })}">${rows(12, 'Sub')}</div>`;
    const host = mount(menu(rows(6, 'Item') + submenu + rows(6, 'More')), 8);
    host.querySelector<HTMLElement>('[data-menu-trigger]')!.focus();
    await userEvent.keyboard('{Enter}');
    const popup = host.querySelector<HTMLElement>('[data-menu-content]')!;
    const owner = ownItems(popup)[5]!;
    for (let i = 0; i < 5; i += 1) pressArrowDown();
    expect(document.activeElement).toBe(owner);
    await userEvent.keyboard('{ArrowRight}');
    const nested = popup.querySelector<HTMLElement>('[data-menu-content]')!;
    await walk(nested, ownItems(nested));
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(owner);
    await expect.poll(() => shown(owner, popup)).toBe(true);
  });

  it('shows every item of a menubar dropdown', async () => {
    const host = mount(
      `<sb-menubar>
        <button type="button" data-menubar-item>File</button>
        <div data-menu-content class="${menuContentClass()}">${rows(20, 'Item')}</div>
      </sb-menubar>`,
      100
    );
    host.querySelector<HTMLElement>('[data-menubar-item]')!.focus();
    await userEvent.keyboard('{ArrowDown}');
    const popup = host.querySelector<HTMLElement>('[data-menu-content]')!;
    await walk(popup, ownItems(popup));
  });

  it('shows every item of a context menu whose target fills the screen', async () => {
    const host = mount(
      `<sb-context-menu>
        <div data-context-menu-trigger style="width:288px;height:240px">Canvas</div>
        <div data-context-menu-content class="${menuContentClass()}">${rows(20, 'Item', 'data-context-menu-item')}</div>
      </sb-context-menu>`,
      8
    );
    host.querySelector<HTMLElement>('[data-context-menu-trigger]')!.focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    const popup = host.querySelector<HTMLElement>('[data-context-menu-content]')!;
    await walk(popup, ownItems(popup));
  });
});

describe('a popover longer than the screen', () => {
  const popover = (content: string): HTMLElement =>
    mount(
      `<sb-popover placement="bottom-start">
        <button type="button" data-popover-trigger class="${popoverTriggerClass()}">Terms</button>
        <div data-popover-content class="${popoverContentClass()}">${content}</div>
      </sb-popover>`,
      60
    );
  const paragraphs = Array.from({ length: 12 }, (_, i) => `<p>Paragraph ${String(i)}</p>`).join('');

  it('is a named Tab stop that scrolls by keyboard when it holds only text', async () => {
    const host = popover(paragraphs);
    const trigger = host.querySelector<HTMLElement>('[data-popover-trigger]')!;
    const content = host.querySelector<HTMLElement>('[data-popover-content]')!;
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => content.getAttribute('tabindex')).toBe('0');
    expect(insideViewport(content)).toBe(true);
    expect(page.getByRole('dialog', { exact: true, name: 'Terms' }).query()).toBe(content);
    await userEvent.tab();
    expect(document.activeElement).toBe(content);
    const last = content.lastElementChild!;
    expect(shown(last, content)).toBe(false);
    await userEvent.keyboard('{End}');
    await expect.poll(() => shown(last, content)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.activeElement).toBe(trigger);
    expect(content.hasAttribute('tabindex')).toBe(false);
  });

  it('shows the control it focuses on open', async () => {
    const host = popover(`${paragraphs}<button type="button">Accept</button>`);
    host.querySelector<HTMLElement>('[data-popover-trigger]')!.focus();
    await userEvent.keyboard('{Enter}');
    const content = host.querySelector<HTMLElement>('[data-popover-content]')!;
    const accept = content.querySelector('button')!;
    await expect.poll(() => document.activeElement).toBe(accept);
    await expect.poll(() => shown(accept, content)).toBe(true);
  });

  it('adds no Tab stop when nothing scrolls', async () => {
    const host = popover('<p>Short</p>');
    host.querySelector<HTMLElement>('[data-popover-trigger]')!.focus();
    await userEvent.keyboard('{Enter}');
    const content = host.querySelector<HTMLElement>('[data-popover-content]')!;
    await expect.poll(() => content.getAttribute('data-placement')).not.toBeNull();
    // The element decides in a `ResizeObserver` callback, which runs before the second frame.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    expect(content.hasAttribute('tabindex')).toBe(false);
  });
});

describe('a date picker calendar', () => {
  it('scrolls to the focused day', async () => {
    const host = mount<DatePickerElement>(
      '<sb-date-picker label="Start" value="2026-01-31"></sb-date-picker>',
      100
    );
    host.querySelector<HTMLElement>('[data-date-picker-trigger]')!.focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => host.querySelector('[data-date-picker-dialog]')).not.toBeNull();
    const calendar = host.querySelector<HTMLElement>('[data-date-picker-dialog]')!;
    await expect.poll(() => insideViewport(calendar)).toBe(true);
    await expect.poll(() => calendar.contains(document.activeElement)).toBe(true);
    await expect.poll(() => shown(document.activeElement!, calendar)).toBe(true);
  });
});

describe('a popup at 200% text', () => {
  const name = 'Quarterly reconciliation of the northern accounts';
  const numbers = Array.from({ length: 12 }, (_, i) => String(i));
  const popups: ReadonlyArray<readonly [name: string, view: unknown, popup: string]> = [
    [
      'date range calendar',
      html`<sb-date-picker label="Stay" locale="en-US" mode="range"></sb-date-picker>`,
      '[data-date-picker-dialog]',
    ],
    [
      'menu',
      html`<sb-menu>
        <button type="button" data-menu-trigger>Actions</button>
        <div data-menu-content class=${menuContentClass()}>
          ${numbers.map(() => html`<button type="button" data-menu-item class=${menuItemClass()}>${name}</button>`)}
        </div>
      </sb-menu>`,
      '[data-menu-content]',
    ],
    [
      'popover',
      html`<sb-popover>
        <button type="button" data-popover-trigger>Terms</button>
        <div data-popover-content class=${popoverContentClass()}>
          ${numbers.map(() => html`<p>${name}</p>`)}
        </div>
      </sb-popover>`,
      '[data-popover-content]',
    ],
    [
      'select',
      html`<sb-select aria-label="Account">
        <sb-select-trigger class=${selectTriggerClass()}>Choose</sb-select-trigger>
        <sb-select-content class=${selectContentClass()}>
          ${numbers.map((value) => html`<sb-select-item value=${value} class=${selectItemClass()}>${name}</sb-select-item>`)}
        </sb-select-content>
      </sb-select>`,
      'sb-select-content',
    ],
    [
      'combobox',
      combobox({ label: 'Account', options: numbers.map((value) => ({ label: name, value })) }),
      '[role="listbox"]',
    ],
    [
      'tooltip',
      html`<sb-tooltip>
        <button type="button" data-tooltip-trigger>Help</button>
        <div data-tooltip-content class=${tooltipContentClass()}>${name}</div>
      </sb-tooltip>`,
      '[data-tooltip-content]',
    ],
  ];

  it.each(popups)('keeps a %s inside the screen', async (_name, view, selector) => {
    document.documentElement.style.fontSize = '200%';
    const host = document.createElement('div');
    document.body.append(host);
    render(view, host);
    await expect.poll(() => host.querySelector('button, input, [tabindex="0"]')).not.toBeNull();
    const trigger = host.querySelector<HTMLElement>(
      '[data-date-picker-trigger], [aria-haspopup]:not(sb-select), [role="combobox"], button'
    )!;
    trigger.focus();
    if (selector !== '[data-tooltip-content]') trigger.click();
    await expect.poll(() => host.querySelector(`${selector}[data-placement]`)).not.toBeNull();
    const popup = host.querySelector(selector)!;
    await expect.poll(() => insideViewport(popup)).toBe(true);
  });

  it('brings every weekday of the calendar on screen by keyboard', async () => {
    document.documentElement.style.fontSize = '200%';
    // Letters as wide as in some fonts of Linux and Windows, and more.
    const host = mount<DatePickerElement>(
      '<sb-date-picker label="Start" locale="en-US" value="2026-06-14" style="letter-spacing:0.5em"></sb-date-picker>',
      8
    );
    host.querySelector<HTMLElement>('[data-date-picker-trigger]')!.focus();
    await userEvent.keyboard('{Enter}');
    const calendar = await vi.waitUntil(() => host.querySelector('[data-date-picker-dialog]'));
    for (let day = 14; day <= 20; day += 1) {
      const cell = calendar.querySelector(`[data-date="2026-06-${String(day)}"]`)!;
      await expect.poll(() => document.activeElement).toBe(cell);
      await expect.poll(() => shown(cell, calendar)).toBe(true);
      if (day < 20) await userEvent.keyboard('{ArrowRight}');
    }
    expect(insideViewport(calendar)).toBe(true);
  });
});

describe('a dialog header longer than the screen', () => {
  const title = 'Delete the quarterly reconciliation of the northern regional accounts and ledgers';
  const description = 'This removes every ledger, comment and attachment in it. '.repeat(8).trim();
  const message = 'Members lose access at once. '.repeat(20).trim();

  const open = (placement: DrawerPlacement | 'center'): HTMLDialogElement => {
    const options = { description, message, onClose() {}, heading: title };
    handle = placement === 'center' ? openDialog(options) : openDrawer({ ...options, placement });
    return document.querySelector('dialog')!;
  };

  /** Where the end of `element`'s text is: on screen inside every box that clips it, or past it. */
  const endOf = (element: Element, surface: Element): 'above' | 'shown' | 'below' => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const end = [...range.getClientRects()].findLast((rect) => rect.width > 0)!;
    const box = surface.getBoundingClientRect();
    if (end.bottom > Math.min(HEIGHT, box.bottom) + 1) return 'below';
    return end.top >= Math.max(0, box.top) - 1 ? 'shown' : 'above';
  };

  it.each<DrawerPlacement | 'center'>(['center', 'inline-end', 'block-end'])(
    'scrolls with the body, by keyboard, from the first line to the last: %s',
    async (placement) => {
      const surface = open(placement);
      await expect.poll(() => insideViewport(surface)).toBe(true);
      const region = surface.querySelector<HTMLElement>('[data-dialog-content]')!;
      region.focus();
      /** Resolves once the surface has kept its position for ten frames. */
      const still = async (): Promise<void> => {
        let last = surface.scrollTop;
        for (let frames = 0; frames < 10; frames += 1) {
          await new Promise(requestAnimationFrame);
          if (surface.scrollTop === last) continue;
          last = surface.scrollTop;
          frames = -1;
        }
      };
      // The key is held until the surface moves and the scroll is waited out. A key released at
      // once, or pressed again meanwhile, can leave WebKit's animated scroll with little or no
      // movement. The position is read, since a `scroll` or `scrollend` event may still be due from
      // the scroll before: `focus()` above also scrolls.
      const press = async (key: 'ArrowDown' | 'End' | 'Home'): Promise<void> => {
        const before = surface.scrollTop;
        await userEvent.keyboard(`{${key}>}`);
        await expect.poll(() => surface.scrollTop).not.toBe(before);
        await userEvent.keyboard(`{/${key}}`);
        await still();
      };
      await still();
      await press('End');
      await press('Home');
      expect(surface.scrollTop).toBe(0);
      await expect.poll(() => endOf(surface.querySelector('h2')!, surface)).toBe('shown');
      // WebKit scrolls for as long as the arrow is held, and the release is a round trip through the
      // test runner, so on a loaded machine one press can carry the line past the whole screen (#1070).
      // The scroll is continuous, so the line was on screen on the way: press only while it is below.
      const descriptionEnd = surface.querySelector('[data-overlay-description]')!;
      const bottom = surface.scrollHeight - surface.clientHeight;
      while (endOf(descriptionEnd, surface) === 'below') {
        expect(surface.scrollTop).toBeLessThan(bottom);
        await press('ArrowDown');
      }
      // A long held arrow ends here already, and then End has nothing to move.
      if (surface.scrollTop < bottom) await press('End');
      expect(endOf(surface.querySelector('[data-dialog-message]')!, surface)).toBe('shown');
    }
  );

  it('stays in place when the screen has room for it', async () => {
    const surface = open('center');
    expect(surface.scrollHeight).toBeGreaterThan(surface.clientHeight);
    await page.viewport(1280, 700);
    await expect.poll(() => surface.scrollHeight).toBe(surface.clientHeight);
    await page.viewport(WIDTH, HEIGHT);
    await expect.poll(() => surface.scrollHeight).toBeGreaterThan(surface.clientHeight);
  });

  it('wraps a title of one unbroken word', () => {
    handle = openDialog({ message: 'Body', onClose() {}, heading: 'reconciliation_'.repeat(6) });
    const surface = document.querySelector('dialog')!;
    expect(insideViewport(surface.querySelector('[data-dialog-close]')!)).toBe(true);
    const heading = surface.querySelector('h2')!.getBoundingClientRect();
    expect(heading.left).toBeGreaterThanOrEqual(0);
    expect(heading.right).toBeLessThanOrEqual(WIDTH);
  });
});
