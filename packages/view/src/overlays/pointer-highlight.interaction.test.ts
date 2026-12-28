// A pointer that rests on a list while the arrow keys scroll it, or while it opens, does not take the
// highlight; one that moves, presses or taps does (#450). Real input in each engine: only the browser
// makes the events a row gets when it slides under the pointer.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineCommand, type CommandElement } from './command-element.js';
import { defineContextMenu } from './context-menu-element.js';
import { defineMenu } from './menu-element.js';
import { defineMenubar } from './menubar-element.js';
import { defineSelect } from './select.js';

beforeAll(() => {
  defineCommand();
  defineContextMenu();
  defineMenu();
  defineMenubar();
  defineSelect();
});

// The first move a page sees has no movement, since it has nothing to be measured from.
beforeEach(() => userEvent.hover(document.documentElement, { position: { x: 1, y: 1 } }));
afterEach(() => document.body.replaceChildren());

const NAMES = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];
/** Three rows show at a time, so the fourth scrolls the list. */
const LIST = 'overflow:auto;height:90px;width:160px;margin:0;padding:0;border:0';
const ROW = 'display:block;box-sizing:border-box;height:30px;width:100%;margin:0';

const buttons = (attribute: string): string =>
  NAMES.map((name) => `<button type="button" ${attribute} style="${ROW}">${name}</button>`).join(
    ''
  );

interface List {
  readonly control: HTMLElement;
  /** The name of the highlighted row. */
  readonly highlighted: () => string | undefined;
  readonly open: string;
  readonly rows: readonly HTMLElement[];
}

const byAttribute = (): string | undefined =>
  document.querySelector('[data-highlighted]:not([data-menubar-item])')?.textContent?.trim();

function mountMarkup(markup: string, control: string, row: string, open = '{Enter}'): List {
  document.body.innerHTML = markup;
  return {
    control: document.querySelector<HTMLElement>(control)!,
    highlighted: byAttribute,
    open,
    rows: [...document.querySelectorAll<HTMLElement>(row)],
  };
}

const LISTS: Record<string, () => List> = {
  command: () => {
    const element = document.createElement('sb-command') as CommandElement;
    element.items = NAMES.map((name) => ({ id: name, label: name }));
    element.label = 'Commands';
    document.body.append(element);
    element.querySelector<HTMLElement>('[role="grid"]')!.style.cssText = LIST;
    const rows = [...element.querySelectorAll<HTMLElement>('[role="gridcell"]')];
    for (const row of rows) row.style.cssText = ROW;
    return {
      control: element.querySelector('input')!,
      highlighted: () => element.querySelector('[aria-selected="true"]')?.textContent?.trim(),
      open: '',
      rows,
    };
  },
  'context menu': () =>
    mountMarkup(
      `<sb-context-menu><div data-context-menu-trigger>File</div>
        <div data-context-menu-content style="${LIST}">${buttons('data-context-menu-item')}</div></sb-context-menu>`,
      '[data-context-menu-trigger]',
      '[data-context-menu-item]'
    ),
  menu: () =>
    mountMarkup(
      `<sb-menu><button type="button" data-menu-trigger>Actions</button>
        <div data-menu-content style="${LIST}">${buttons('data-menu-item')}</div></sb-menu>`,
      '[data-menu-trigger]',
      '[data-menu-item]'
    ),
  menubar: () =>
    mountMarkup(
      `<sb-menubar><button type="button" data-menubar-item>File</button>
        <div data-menu-content style="${LIST}">${buttons('data-menu-item')}</div></sb-menubar>`,
      '[data-menubar-item]',
      '[data-menu-item]'
    ),
  select: () =>
    mountMarkup(
      `<sb-select><sb-select-trigger>Pick</sb-select-trigger><sb-select-content style="${LIST}">${NAMES.map(
        (name) => `<sb-select-item value="${name}" style="${ROW}">${name}</sb-select-item>`
      ).join('')}</sb-select-content></sb-select>`,
      'sb-select-trigger',
      'sb-select-item'
    ),
};

/**
 * Real time for the events a browser makes up after a scroll (Chromium sends them from a timer). There
 * is nothing to await instead: the test shows that they change nothing, and most presses cause none.
 */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150));

async function openList(list: List): Promise<void> {
  list.control.focus();
  if (list.open !== '') await userEvent.keyboard(list.open);
  await vi.waitFor(() => expect(list.rows[1]!.checkVisibility()).toBe(true));
  await settle();
}

describe.each(Object.keys(LISTS))('%s and the pointer', (kind) => {
  // From the second of the three rows that show, the second press scrolls the row above the highlighted one
  // under the pointer. A slow runner takes seconds for one real input, so each test makes few.
  it('each arrow key moves one row while the pointer rests on the list', async () => {
    const list = LISTS[kind]!();
    await openList(list);
    await userEvent.hover(list.rows[1]!);
    await vi.waitFor(() => expect(list.highlighted()).toBe('Two'));
    const seen: Array<string | undefined> = [];
    for (let press = 0; press < 2; press += 1) {
      await userEvent.keyboard('{ArrowDown}');
      await settle();
      seen.push(list.highlighted());
    }
    expect(seen).toEqual(['Three', 'Four']);
  });

  it('a real move takes the highlight back from the keyboard', async () => {
    const list = LISTS[kind]!();
    await openList(list);
    await userEvent.hover(list.rows[2]!);
    await vi.waitFor(() => expect(list.highlighted()).toBe('Three'));
    await userEvent.keyboard('{ArrowDown}');
    await vi.waitFor(() => expect(list.highlighted()).toBe('Four'));
    await userEvent.hover(list.rows[1]!);
    await vi.waitFor(() => expect(list.highlighted()).toBe('Two'));
  });

  it.each(['touch', 'pen'])('a %s press highlights the row it lands on', async (pointerType) => {
    const list = LISTS[kind]!();
    await openList(list);
    list.rows[2]!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }));
    expect(list.highlighted()).toBe('Three');
  });
});

it('a select that opens under a resting pointer starts at its own option', async () => {
  const list = LISTS['select']!();
  await openList(list);
  await userEvent.hover(list.rows[1]!);
  await userEvent.keyboard('{Escape}');
  await userEvent.keyboard('{Enter}');
  await settle();
  expect(list.highlighted()).toBe('One');
});

it('a resting pointer does not switch menus in a menubar', async () => {
  document.body.innerHTML = `<sb-menubar>${['File', 'Edit']
    .map(
      (name) => `<button type="button" data-menubar-item>${name}</button>
        <div data-menu-content><button type="button" data-menu-item>${name} item</button></div>`
    )
    .join('')}</sb-menubar>`;
  const [file, edit] = [...document.querySelectorAll<HTMLElement>('[data-menubar-item]')];
  await userEvent.hover(edit!);
  file!.focus();
  await userEvent.keyboard('{Enter}');
  // A layout change under the pointer makes the browser send its boundary events again.
  document.querySelector<HTMLElement>('sb-menubar')!.style.paddingTop = '1px';
  await settle();
  expect(file!.getAttribute('aria-expanded')).toBe('true');
  await userEvent.hover(document.documentElement, { position: { x: 1, y: 1 } });
  await userEvent.hover(edit!);
  await vi.waitFor(() => expect(edit!.getAttribute('aria-expanded')).toBe('true'));
});
