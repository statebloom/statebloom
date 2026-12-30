// a11y coverage for the command primitive, modelled on `combobox.a11y.test.ts` (the closest analogue:
// a filtered, keyboard-navigated, combobox-semantics overlay), with one difference: the popup is a
// `role="grid"`, not a `role="listbox"`. See packages/view/DESIGN.md, `overlays/command-element.ts`, for why.
//
// Covers the generic primitive standalone (no i18n, no command registry, no domain types).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CommandElement,
  COMMAND_DEFAULT_TAG,
  command,
  defineCommand,
  mountCommand,
  type CommandItem,
  type CommandItemActivateDetail,
} from './command-element.js';
import { render } from '../render.js';

beforeAll(() => {
  defineCommand();
});

/** The ids of the rows the mounted element reported as run. */
let ran: string[] = [];

afterEach(() => {
  document.body.replaceChildren();
  ran = [];
});

const makeItem = (
  id: string,
  label: string,
  overrides: Partial<CommandItem> = {}
): CommandItem => ({
  id,
  label,
  ...overrides,
});

interface Mounted {
  el: CommandElement;
  input: HTMLInputElement;
  items: readonly CommandItem[];
}

function mount(overrides: Partial<CommandElement> = {}): Mounted {
  const items = [
    makeItem('projects', 'Go to projects', { keywords: ['navigate'], shortcut: 'Ctrl+P' }),
    makeItem('portfolio', 'Go to portfolio', { group: 'Navigate' }),
    makeItem('members', 'Go to members'),
  ];
  const el = document.createElement(COMMAND_DEFAULT_TAG) as CommandElement;
  el.addEventListener('item-activate', ({ detail }) =>
    ran.push((detail as CommandItemActivateDetail).item.id)
  );
  Object.assign(el, { items, label: 'Command palette', ...overrides });
  document.body.append(el);
  const input = el.querySelector<HTMLInputElement>('input[role="combobox"]');
  if (!input) throw new Error('command input not rendered');
  return { el, input, items: (overrides.items ?? items) as readonly CommandItem[] };
}

const key = (target: HTMLElement, k: string): void =>
  void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: k }));

const type = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

/** The index of the row the field names as active, or `null`. */
const activeIndex = (input: HTMLInputElement): number | null => {
  const id = input.getAttribute('aria-activedescendant');
  return id === null ? null : Number(document.getElementById(id)!.dataset['index']);
};

const rows = (el: CommandElement): HTMLElement[] =>
  Array.from(el.querySelectorAll<HTMLElement>('[role="row"]'));
const cells = (el: CommandElement): HTMLElement[] =>
  Array.from(el.querySelectorAll<HTMLElement>('[role="gridcell"]'));
const grid = (el: CommandElement): HTMLElement => {
  const found = el.querySelector<HTMLElement>('[role="grid"]');
  if (!found) throw new Error('command grid not rendered');
  return found;
};

describe('command primitive — combobox ↔ grid wiring', () => {
  it('renders an input role="combobox" that owns focus and controls the grid', () => {
    const { el, input } = mount();
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-haspopup')).toBe('grid');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('aria-controls')).toBe(grid(el).id);
  });

  // The popup is a grid, not a listbox: each row carries two independent pieces of content (a label
  // and a shortcut), which is the APG condition for choosing `grid` over `listbox` as the
  // combobox popup type.
  it('renders the results as role="grid" / role="row" / role="gridcell", not a listbox', () => {
    const { el } = mount();
    expect(grid(el).getAttribute('role')).toBe('grid');
    expect(grid(el).getAttribute('aria-label')).toBe('Command palette');
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(el.querySelector('[role="option"]')).toBeNull();
    expect(rows(el)).toHaveLength(3);
    expect(cells(el)).toHaveLength(3);
  });

  it('exposes a 1-based aria-rowcount / aria-rowindex pair', () => {
    const { el } = mount();
    expect(grid(el).getAttribute('aria-rowcount')).toBe('3');
    expect(rows(el).map((row) => row.getAttribute('aria-rowindex'))).toEqual(['1', '2', '3']);
  });

  it('tracks the active cell with aria-activedescendant + aria-selected', () => {
    const { el, input } = mount();
    expect(cells(el)[0]!.getAttribute('aria-selected')).toBe('true');
    expect(cells(el)[1]!.getAttribute('aria-selected')).toBe('false');

    key(input, 'ArrowDown');
    expect(activeIndex(input)).toBe(1);
    expect(cells(el)[1]!.getAttribute('aria-selected')).toBe('true');
  });

  // With an active descendant on focus, a screen reader says the first result and never the field (#452).
  it('names no active cell on focus, until the user types or moves', () => {
    const { el, input } = mount();
    input.focus();
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    expect(cells(el)[0]!.getAttribute('aria-selected')).toBe('true');

    type(input, 'go to');
    expect(activeIndex(input)).toBe(0);

    input.blur();
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    input.focus();
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    key(input, 'ArrowUp');
    expect(activeIndex(input)).toBe(0);
    expect(ran).toEqual([]);
  });

  it('runs the highlighted first result on Enter in the untouched field', () => {
    const { input, items } = mount();
    input.focus();
    key(input, 'Enter');
    expect(ran).toEqual([items[0]!.id]);
  });

  it('is collapsed while nothing matches, and expanded again once something does', () => {
    const { el, input } = mount();
    type(input, 'zzz-nope');
    expect(grid(el).hidden).toBe(true);
    expect(input.getAttribute('aria-expanded')).toBe('false');

    type(input, '');
    expect(grid(el).hidden).toBe(false);
    expect(input.getAttribute('aria-expanded')).toBe('true');
  });

  it('drops aria-activedescendant entirely when nothing matches', () => {
    const { el, input } = mount();
    type(input, 'zzz-nope');
    expect(rows(el)).toHaveLength(0);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  });
});

// The combobox input's own accessible name.
//
// `label` names both the input and the sibling `role="grid"` popup. `placeholder` alone is a
// last-resort accname source per HTML-AAM (so axe passes an input named only by it, and the
// conformance gate reports `input-missing-label` in its warn tier rather than as a spec violation),
// but the placeholder stops contributing once the field has a value, so a screen-reader user would
// lose the name for the rest of the interaction.
//
// So these assert with the field non-empty. An assertion on the empty field would pass against an
// input named only by its placeholder and prove nothing.
describe('command primitive — the input carries its own accessible name', () => {
  it('names the input even when the field has a value and the placeholder is gone', () => {
    const { input } = mount();
    type(input, 'proj');
    expect(input.value).not.toBe('');
    expect(input.getAttribute('aria-label')).toBe('Command palette');
  });

  it('takes the name from `label`, the one option for both', () => {
    const { input } = mount({ label: 'Jump to anything' });
    expect(input.getAttribute('aria-label')).toBe('Jump to anything');
  });

  it('leaves the grid popup its own name — the input did not steal it', () => {
    const { el, input } = mount();
    expect(grid(el).getAttribute('aria-label')).toBe('Command palette');
    expect(input.getAttribute('aria-label')).toBe('Command palette');
  });
});

describe('command primitive — keyboard navigation', () => {
  // The behavior clamps at both ends (`clampedStep`); it does not wrap. Pinned here because "arrow
  // keys wrap" is the more common convention and a future edit could drift into it, silently
  // changing the palette's behavior.
  it('moves the active index with ArrowDown/ArrowUp and clamps (does not wrap) at both ends', () => {
    const { input } = mount();
    key(input, 'ArrowUp'); // already at 0 — clamps, does not wrap to the last row
    expect(activeIndex(input)).toBe(0);

    key(input, 'ArrowDown');
    key(input, 'ArrowDown');
    expect(activeIndex(input)).toBe(2);
    key(input, 'ArrowDown'); // at the last row — clamps, does not wrap to 0
    expect(activeIndex(input)).toBe(2);

    key(input, 'ArrowUp');
    expect(activeIndex(input)).toBe(1);
  });

  it('preventDefaults arrow/Enter so the host dialog never scrolls or submits', () => {
    const { input } = mount();
    for (const k of ['ArrowDown', 'ArrowUp', 'Enter']) {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  });

  it('scrolls the active row into view on keyboard navigation', () => {
    const spy = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = spy;
    try {
      const { input } = mount();
      key(input, 'ArrowDown');
      expect(spy).toHaveBeenCalledWith({ block: 'nearest' });
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  // Focus stays on the input (active-descendant). A result button without `tabindex="-1"` is a Tab
  // stop, so Tab would walk every result instead of leaving the palette (#115).
  it('keeps every result button out of the Tab order, disabled ones included', () => {
    const { el } = mount({
      items: [
        makeItem('open', 'Open file'),
        makeItem('export', 'Export as CSV', { disabled: true }),
      ],
    });
    const buttons = cells(el);
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button.getAttribute('tabindex')).toBe('-1');
  });

  // Home/End are not handled, matching CommandPaletteElement, which composes this primitive. Pinned so
  // adding them is a deliberate act.
  it('leaves Home/End unhandled', () => {
    const { input } = mount();
    key(input, 'ArrowDown');
    const home = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Home' });
    input.dispatchEvent(home);
    expect(home.defaultPrevented).toBe(false);
    expect(activeIndex(input)).toBe(1);
  });
});

describe('command primitive — running items', () => {
  it('runs the active item on Enter', () => {
    const { el, input, items } = mount();
    key(input, 'ArrowDown');
    key(input, 'Enter');
    expect(ran).toEqual([items[1]!.id]);
    expect(el.querySelector('[role="grid"]')).not.toBeNull(); // the primitive never self-closes
  });

  it('runs an item on pointer click', () => {
    const { el, items } = mount();
    cells(el)[2]!.click();
    expect(ran).toEqual([items[2]!.id]);
  });

  it('never runs a disabled item, by keyboard or by click', () => {
    const blocked = makeItem('blocked', 'Blocked action', { disabled: true });
    const { el, input } = mount({ items: [blocked] });
    cells(el)[0]!.click();
    key(input, 'Enter');
    expect(ran).toEqual([]);
  });

  it('makes the hovered row active, and names it in the field that has focus', () => {
    const { el, input } = mount();
    cells(el)[1]!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: 1 }));
    expect(cells(el)[1]!.getAttribute('aria-selected')).toBe('true');
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    input.focus();
    cells(el)[2]!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: 1 }));
    expect(activeIndex(input)).toBe(2);
  });
});

describe('command primitive — filtering', () => {
  it('filters with the built-in substring matcher over label + keywords', () => {
    const { el, input } = mount();
    type(input, 'members');
    expect(rows(el)).toHaveLength(1);
    expect(cells(el)[0]!.textContent).toContain('Go to members');

    type(input, 'NAVIGATE'); // matches `keywords`, case-insensitively
    expect(rows(el)).toHaveLength(1);
    expect(cells(el)[0]!.textContent).toContain('Go to projects');
  });

  it('delegates to a caller-supplied filter hook when one is given', () => {
    const filter = vi.fn((items: readonly CommandItem[], query: string) =>
      query === '' ? items : items.filter((item) => item.id === 'portfolio')
    );
    const { el, input } = mount({ filter });
    type(input, 'anything at all');
    expect(filter).toHaveBeenCalled();
    expect(rows(el)).toHaveLength(1);
    expect(cells(el)[0]!.textContent).toContain('Go to portfolio');
  });

  it('resets the active row to the top when the query changes', () => {
    const { input } = mount();
    key(input, 'ArrowDown');
    key(input, 'ArrowDown');
    type(input, 'go to');
    expect(activeIndex(input)).toBe(0);
  });

  it('reports the typed query, and no input event of its own', () => {
    const { el, input } = mount();
    const heard: unknown[] = [];
    el.addEventListener('query-change', ({ detail }) => heard.push(detail));
    el.addEventListener('input', () => heard.push('input'));
    type(input, 'proj');
    expect(heard).toEqual([{ query: 'proj' }]);
  });

  it('renders the caller-supplied empty state when nothing matches', () => {
    const { el, input } = mount({ emptyLabel: 'No commands match.' });
    type(input, 'zzz-nope');
    expect(rows(el)).toHaveLength(0);
    expect(grid(el).getAttribute('aria-rowcount')).toBe('0');
    expect(el.textContent).toContain('No commands match.');
  });

  // `role="grid"` may own only rows (axe `aria-required-children`), so the empty message is not a
  // child of the grid; the grid is hidden while it has no rows and comes back when rows match again.
  it('keeps the empty message out of the grid and hides the row-less grid', () => {
    const { el, input } = mount({ emptyLabel: 'No commands match.' });
    type(input, 'zzz-nope');
    expect(grid(el).children).toHaveLength(0);
    expect(grid(el).hidden).toBe(true);
    expect(grid(el).textContent).not.toContain('No commands match.');
    type(input, 'members');
    expect(grid(el).hidden).toBe(false);
    for (const child of Array.from(grid(el).children)) {
      expect(child.getAttribute('role')).toBe('row');
    }
    expect(el.textContent).not.toContain('No commands match.');
  });
});

describe('command primitive — announcements and rendered state', () => {
  it('announces the result count in a visually-hidden polite live region once typing pauses', async () => {
    const { el, input } = mount({ messages: { results: (count) => `Results: ${count}` } });
    const status = el.querySelector<HTMLElement>('[role="status"]');
    expect(status).not.toBeNull();
    expect(status!.getAttribute('aria-live')).toBe('polite');
    expect(status!.className).toContain('sb:sr-only');
    expect(status!.textContent).toContain('Results: 3');

    // Written under the first letter, the count is cut off by the echo of the next ones (#459).
    const spoken: string[] = [];
    new MutationObserver(() => spoken.push(status!.textContent.trim())).observe(status!, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    type(input, 'g');
    type(input, 'gz');
    type(input, 'members');
    expect(status!.textContent).toContain('Results: 3');
    await expect.poll(() => status!.textContent.trim()).toBe('Results: 1');
    expect(spoken).toEqual(['Results: 1']);
  });

  it('says "1 result" and "0 results"', async () => {
    const { el, input } = mount();
    const status = el.querySelector<HTMLElement>('[role="status"]')!;
    type(input, 'members');
    await expect.poll(() => status.textContent.trim()).toBe('1 result');
    type(input, 'zzz');
    await expect.poll(() => status.textContent.trim()).toBe('0 results');
  });

  // A role-based control must express unavailability with `aria-disabled`, never the native
  // `disabled` attribute: a `disabled` <button> is removed from the tab order and from axe's contrast
  // checks, and a gridcell's availability is state the AT reads, not a native form concern.
  it('marks a disabled row with aria-disabled, never the disabled attribute', () => {
    const { el } = mount({
      items: [makeItem('ok', 'Runnable'), makeItem('blocked', 'Blocked', { disabled: true })],
    });
    expect(cells(el)[0]!.getAttribute('aria-disabled')).toBe('false');
    expect(cells(el)[1]!.getAttribute('aria-disabled')).toBe('true');
    expect(cells(el)[1]!.hasAttribute('disabled')).toBe(false);
    expect((cells(el)[1] as HTMLButtonElement).disabled).toBe(false);
  });

  // SC 1.4.12 Text Spacing: a text-bearing row must be sized by its own padding + line box, never
  // pinned to a fixed height that clips a taller line box under user text-spacing overrides.
  it('never pins a text-bearing row to a fixed height', () => {
    const { el } = mount();
    for (const node of [...rows(el), ...cells(el)]) {
      expect(node.className).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
      expect(node.className).not.toMatch(/(^|\s)(?:sb:)?h-\[/);
    }
  });

  it('exposes focusInput() so a host can move focus into the query field', () => {
    const { el, input } = mount();
    el.focusInput();
    expect(document.activeElement).toBe(input);
  });
});

describe('command primitive — IME composition', () => {
  const setup = (): Mounted => mount({ items: [makeItem('del', 'Delete project')] });

  it('Enter with isComposing does not run the active command', () => {
    const { input } = setup();
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        isComposing: true,
        key: 'Enter',
      })
    );
    expect(ran).toEqual([]);
  });

  it('Enter without composition still runs it', () => {
    const { input } = setup();
    key(input, 'Enter');
    expect(ran).toEqual(['del']);
  });
});

// #91: a palette over thousands of commands renders a capped window, filters once per query, and
// serves every row from one delegated handler.
describe('command primitive — large result sets', () => {
  const many = (count: number): CommandItem[] =>
    Array.from({ length: count }, (_, i) => makeItem(`c${i}`, `Command ${i}`));

  const more = (el: CommandElement): HTMLElement | null =>
    el.querySelector<HTMLElement>('[data-command-more]');

  it('renders 100 rows and an "N more" line outside the grid, with the full count announced', () => {
    const { el } = mount({ items: many(250) });
    expect(cells(el)).toHaveLength(100);
    expect(more(el)?.textContent?.trim()).toBe('150 more');
    expect(more(el)?.closest('[role="grid"]')).toBeNull(); // a grid owns only rows
    expect(grid(el).getAttribute('aria-rowcount')).toBe('250');
    expect(el.querySelector('[role="status"]')?.textContent?.trim()).toBe('250 results');
    expect(rows(el)[99]!.getAttribute('aria-rowindex')).toBe('100');
  });

  it('renders no "N more" line at exactly 100 matches, and honours its message', () => {
    expect(more(mount({ items: many(100) }).el)).toBeNull();
    const { el } = mount({ items: many(101), messages: { more: (n) => `${n} weitere` } });
    expect(more(el)?.textContent?.trim()).toBe('1 weitere');
  });

  it('keeps the arrow keys and Enter inside the rendered rows', () => {
    const items = many(250);
    const { input } = mount({ items });
    for (let i = 0; i < 300; i += 1) key(input, 'ArrowDown');
    expect(activeIndex(input)).toBe(99);
    key(input, 'Enter');
    expect(ran).toEqual([items[99]!.id]);
  });

  it('narrowing the query shows the matches beyond the cap', () => {
    const { el, input } = mount({ items: many(250) });
    type(input, 'Command 24');
    expect(cells(el)).toHaveLength(11); // 24, 240..249
    expect(more(el)).toBeNull();
  });

  it('calls the filter once per query, not once per key and render', () => {
    const filter = vi.fn((items: ReadonlyArray<CommandItem>, query: string) =>
      items.filter((item) => item.label.includes(query))
    );
    const { input } = mount({ filter, items: many(50) });
    const afterMount = filter.mock.calls.length;
    type(input, 'Command 4');
    expect(filter.mock.calls.length).toBe(afterMount + 1);
    key(input, 'ArrowDown');
    key(input, 'ArrowUp');
    key(input, 'Enter');
    expect(filter.mock.calls.length).toBe(afterMount + 1);
    type(input, 'Command 45');
    expect(filter.mock.calls.length).toBe(afterMount + 2);
  });

  it('refilters when a new items array arrives under the same query', async () => {
    const { el, input } = mount({ items: many(5) });
    type(input, 'Command 1');
    expect(cells(el)).toHaveLength(1);
    el.items = many(30);
    await el.updateComplete;
    expect(cells(el)).toHaveLength(11); // 1, 10..19
  });

  it('runs a row on a click anywhere inside it, from one handler on the grid', () => {
    const { el, items } = mount();
    cells(el)[1]!.querySelector('span')!.click();
    expect(ran).toEqual([items[1]!.id]);
    for (const cell of cells(el)) expect(cell.getAttribute('onclick')).toBeNull();
  });

  it('ignores a click on the "N more" line and on the grid itself', () => {
    const items = many(150);
    const { el } = mount({ items });
    more(el)!.click();
    grid(el).click();
    expect(ran).toEqual([]);
  });

  it('does not take a data-index on an ancestor of the grid for a row', () => {
    const items = many(5);
    const { el } = mount({ items });
    const wrapper = document.createElement('div');
    wrapper.dataset.index = '2';
    el.replaceWith(wrapper);
    wrapper.append(el);
    grid(el).click();
    expect(ran).toEqual([]);
  });

  it('moves the active row with the pointer through the same delegated handler', () => {
    const { el, input } = mount();
    input.focus();
    cells(el)[2]!
      .querySelector('span')!
      .dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: 1 }));
    expect(activeIndex(input)).toBe(2);
  });
});

describe('command() and mountCommand()', () => {
  const items = [makeItem('open', 'Open file'), makeItem('close', 'Close file')];

  it('command() reports the row and its position in `items`, whatever the query shows', () => {
    const activated: CommandItemActivateDetail[] = [];
    const queries: string[] = [];
    const template = command({
      items,
      label: 'Commands',
      onItemActivate: (detail) => activated.push(detail),
      onQueryChange: ({ query }) => queries.push(query),
    });
    render(template, document.body);
    const input = document.querySelector('input')!;
    type(input, 'close');
    key(input, 'Enter');
    expect(activated).toEqual([{ index: 1, item: items[1] }]);
    expect(queries).toEqual(['close']);
  });

  it('mountCommand() renders into the host itself and reports through its options', () => {
    const host = document.createElement('section');
    document.body.append(host);
    const onItemActivate = vi.fn();
    const onQueryChange = vi.fn();
    const options = {
      idPrefix: 'palette',
      items,
      label: 'Commands',
      onItemActivate,
      onQueryChange,
    };
    const handle = mountCommand(host, options);
    handle.focus();
    const input = host.querySelector('input')!;
    expect(document.activeElement).toBe(input);
    expect(host.querySelector('[role="grid"]')!.id).toBe('palette-grid');
    type(input, 'file');
    key(input, 'ArrowDown');
    key(input, 'Enter');
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith({ query: 'file' });
    expect(onItemActivate).toHaveBeenCalledExactlyOnceWith({ index: 1, item: items[1] });
    // The active row is clamped into the rows that are left, and the query stays.
    handle.configure({ ...options, items: items.slice(0, 1), label: 'Files' });
    expect(input.value).toBe('file');
    expect(input.getAttribute('aria-label')).toBe('Files');
    key(input, 'Enter');
    expect(onItemActivate).toHaveBeenLastCalledWith({ index: 0, item: items[0] });
  });
});
