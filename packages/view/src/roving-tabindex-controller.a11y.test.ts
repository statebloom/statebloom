// a11y coverage for the generic roving-tabindex listbox primitive. House style mirrors
// virtual-list.a11y.test.ts / CommandPaletteElement.a11y.test.ts: direct ARIA-attribute + focus
// assertions — "SR test" means asserting the ARIA state a screen reader consumes
// (role/aria-selected/tabindex), not driving literal assistive-tech software. The chosen pattern is
// listbox/option (rationale in the header of `roving-tabindex-controller.ts`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { MountHost } from './reactive-controller.js';
import {
  RovingTabindexController,
  type RovingTabindexOptions,
} from './roving-tabindex-controller.js';

let container: HTMLElement;
let items: HTMLElement[];

function scaffold(n: number): { container: HTMLElement; items: HTMLElement[] } {
  container = document.createElement('div');
  items = Array.from({ length: n }, (_, i) => {
    const el = document.createElement('div');
    el.textContent = `Option ${i}`;
    container.append(el);
    return el;
  });
  document.body.append(container);
  return { container, items };
}

function mount(n: number): {
  container: HTMLElement;
  controller: RovingTabindexController;
  host: MountHost;
  items: HTMLElement[];
} {
  const s = scaffold(n);
  const host = new MountHost(() => {});
  const controller = new RovingTabindexController(host, {
    container: () => s.container,
    items: () => s.items,
  });
  host.connect();
  return { ...s, host, controller };
}

const key = (target: HTMLElement, k: string): void =>
  void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

const tabindexes = (items: HTMLElement[]): (string | null)[] =>
  items.map((el) => el.getAttribute('tabindex'));

const selected = (items: HTMLElement[]): (string | null)[] =>
  items.map((el) => el.getAttribute('aria-selected'));

afterEach(() => {
  document.body.replaceChildren();
});

describe('RovingTabindexController — listbox roles + ARIA state', () => {
  it('applies listbox/option roles to the container and its items', () => {
    const { container, items } = mount(3);
    expect(container.getAttribute('role')).toBe('listbox');
    expect(items.map((el) => el.getAttribute('role'))).toEqual(['option', 'option', 'option']);
  });

  it('starts with exactly one active item: tabindex 0 on item 0, -1 on the rest', () => {
    const { items } = mount(3);
    expect(tabindexes(items)).toEqual(['0', '-1', '-1']);
    expect(selected(items)).toEqual(['true', 'false', 'false']);
  });
});

describe('RovingTabindexController — keyboard navigation', () => {
  it('ArrowDown moves the active item forward, updating tabindex, aria-selected, and focus', () => {
    const { container, items } = mount(3);
    key(container, 'ArrowDown');

    expect(tabindexes(items)).toEqual(['-1', '0', '-1']);
    expect(selected(items)).toEqual(['false', 'true', 'false']);
    expect(document.activeElement).toBe(items[1]); // focus actually moved, not just attributes
  });

  it('ArrowUp moves the active item backward and focuses it', () => {
    const { container, items } = mount(3);
    key(container, 'ArrowDown');
    key(container, 'ArrowDown');
    key(container, 'ArrowUp');

    expect(tabindexes(items)).toEqual(['-1', '0', '-1']);
    expect(document.activeElement).toBe(items[1]);
  });

  it('clamps at the ends — ArrowUp on the first item and ArrowDown on the last are no-ops', () => {
    const { container, items } = mount(3);
    key(container, 'ArrowUp'); // already first
    expect(tabindexes(items)).toEqual(['0', '-1', '-1']);
    expect(document.activeElement).toBe(items[0]);

    key(container, 'End');
    key(container, 'ArrowDown'); // already last
    expect(tabindexes(items)).toEqual(['-1', '-1', '0']);
    expect(document.activeElement).toBe(items[2]);
  });

  it('Home and End jump to the first and last item and focus them', () => {
    const { container, items } = mount(4);
    key(container, 'End');
    expect(tabindexes(items)).toEqual(['-1', '-1', '-1', '0']);
    expect(selected(items)).toEqual(['false', 'false', 'false', 'true']);
    expect(document.activeElement).toBe(items[3]);

    key(container, 'Home');
    expect(tabindexes(items)).toEqual(['0', '-1', '-1', '-1']);
    expect(document.activeElement).toBe(items[0]);
  });

  it('ignores unrelated keys and does not preventDefault them', () => {
    const { container, items } = mount(3);
    const ev = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
    container.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(tabindexes(items)).toEqual(['0', '-1', '-1']);
  });

  it('stops handling keys after hostDisconnected', () => {
    const { container, items, host } = mount(3);
    host.disconnect();
    key(container, 'ArrowDown');
    expect(tabindexes(items)).toEqual(['0', '-1', '-1']); // unchanged — listener detached
  });
});

describe('RovingTabindexController — data-highlighted (ADR-0008)', () => {
  const highlighted = (list: HTMLElement[]): boolean[] =>
    list.map((el) => el.hasAttribute('data-highlighted'));

  it('marks only the active item, as a bare attribute that follows the keys', () => {
    const { container, items } = mount(3);
    expect(highlighted(items)).toEqual([true, false, false]);
    key(container, 'ArrowDown');
    expect(highlighted(items)).toEqual([false, true, false]);
    expect(items[1]!.getAttribute('data-highlighted')).toBe('');
  });

  it('takes the mark off an item that leaves the set, even the last one', () => {
    const { items, host } = mount(2);
    const all = [...items];
    items.splice(0, 1);
    host.requestUpdate();
    host.flush();
    expect(highlighted(all)).toEqual([false, true]);
    items.splice(0, 1);
    host.requestUpdate();
    host.flush();
    expect(highlighted(all)).toEqual([false, false]);
  });
});

describe('RovingTabindexController — hostUpdated re-syncs to a re-rendered item set', () => {
  it('applies role/tabindex to items added after connect, on the next host update', () => {
    const { container, items, host } = mount(2);

    // Simulate a re-render that appended two new items: real DOM nodes + the mutable array the
    // `items()` accessor closes over both need to reflect the new set before `hostUpdated` fires.
    const added = Array.from({ length: 2 }, (_, i) => {
      const el = document.createElement('div');
      el.textContent = `Option ${items.length + i}`;
      container.append(el);
      return el;
    });
    items.push(...added);

    host.requestUpdate(); // synchronous scheduler → flushes now → fans hostUpdated

    expect(items.map((el) => el.getAttribute('role'))).toEqual([
      'option',
      'option',
      'option',
      'option',
    ]);
    // Exactly one tabindex="0" — the new items must not become extra Tab stops.
    expect(tabindexes(items).filter((t) => t === '0')).toHaveLength(1);
    expect(tabindexes(items)).toEqual(['0', '-1', '-1', '-1']);
  });

  it('re-clamps activeIndex when the item set shrinks below it, on the next host update', () => {
    const { container, items, host, controller } = mount(4);
    key(container, 'End'); // activeIndex -> 3 (last item)
    expect(tabindexes(items)).toEqual(['-1', '-1', '-1', '0']);

    // Simulate a re-render that dropped the two trailing items (the one that was active included).
    const removed = items.splice(2, 2);
    for (const el of removed) el.remove();

    host.requestUpdate();

    expect(items).toHaveLength(2);
    expect(tabindexes(items).filter((t) => t === '0')).toHaveLength(1);
    expect(controller.active).toBeLessThanOrEqual(1);
  });

  it('does not move focus or fire onActiveChange from a host update (only real key moves do)', () => {
    const onActiveChange = vi.fn();
    const s = scaffold(3);
    const host = new MountHost(() => {});
    new RovingTabindexController(host, {
      container: () => s.container,
      items: () => s.items,
      onActiveChange,
    });
    host.connect();

    s.items[0]?.focus();
    expect(document.activeElement).toBe(s.items[0]);

    host.requestUpdate();

    expect(onActiveChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(s.items[0]); // unmoved by the update
  });
});

// The tab stop follows the active item, not its index: after a reorder or filter it stays on the
// item the user was on rather than moving to whichever item now sits at the old index.
describe('RovingTabindexController — the active ITEM survives a reorder or filter', () => {
  it('keeps the tab stop on the same item when it moves, and re-resolves its index', () => {
    const { container, items, host, controller } = mount(3);
    const [a, b, c] = items as [HTMLElement, HTMLElement, HTMLElement];
    key(container, 'ArrowDown'); // b is active
    expect(b.getAttribute('tabindex')).toBe('0');

    items.splice(0, 3, c, a, b); // reorder: b moves to index 2
    host.requestUpdate();
    expect(tabindexes(items)).toEqual(['-1', '-1', '0']);
    expect(b.getAttribute('aria-selected')).toBe('true');
    expect(controller.active).toBe(2);

    items.splice(0, 1); // filter c out: b moves to index 1
    host.requestUpdate();
    expect(controller.active).toBe(1);
    expect(b.getAttribute('tabindex')).toBe('0');

    key(container, 'ArrowUp'); // a keyboard move starts from b's current place
    expect(a.getAttribute('tabindex')).toBe('0');
  });
});

// Focus entering an item by pointer or `.focus()` must move the tab stop, not only keys.
describe('RovingTabindexController — the active item follows focus', () => {
  it('ArrowDown after focusing item 2 lands on item 3 and survives a re-render', async () => {
    const { items, host } = mount(5);
    items[2]?.focus();
    key(items[2] as HTMLElement, 'ArrowDown');

    expect(document.activeElement).toBe(items[3]);
    expect(tabindexes(items)).toEqual(['-1', '-1', '-1', '0', '-1']);

    host.requestUpdate();
    await Promise.resolve();
    expect(items[3]?.getAttribute('tabindex')).toBe('0');
    expect(items[3]?.getAttribute('aria-selected')).toBe('true');
  });

  it('focus on an item descendant selects that item; a non-item inside the container changes nothing', () => {
    const { container, items } = mount(4);
    const child = document.createElement('button');
    items[2]?.append(child);
    child.focus();
    expect(tabindexes(items)).toEqual(['-1', '-1', '0', '-1']);
    expect(selected(items)).toEqual(['false', 'false', 'true', 'false']);

    const stray = document.createElement('button');
    container.append(stray);
    stray.focus();
    expect(document.activeElement).toBe(stray);
    expect(tabindexes(items)).toEqual(['-1', '-1', '0', '-1']);
  });

  it('does not fire onActiveChange for focus-driven changes', () => {
    const onActiveChange = vi.fn();
    const s = scaffold(3);
    const host = new MountHost(() => {});
    new RovingTabindexController(host, {
      container: () => s.container,
      items: () => s.items,
      onActiveChange,
    });
    host.connect();
    s.items[1]?.focus();
    expect(onActiveChange).not.toHaveBeenCalled();
  });

  it('removes the focusin listener on hostDisconnected', () => {
    const { items, host } = mount(3);
    host.disconnect();
    items[2]?.focus();
    expect(tabindexes(items)).toEqual(['0', '-1', '-1']);
  });
});

describe('RovingTabindexController — replaced container', () => {
  it('keyboard handling follows a replaced container; disconnect detaches from it', () => {
    const make = (): { items: HTMLElement[]; list: HTMLElement } => {
      const list = document.createElement('ul');
      const items = [0, 1, 2].map(() => {
        const li = document.createElement('li');
        list.append(li);
        return li;
      });
      document.body.append(list);
      return { list, items };
    };
    let current = make();
    const old = current;
    const host = new MountHost(() => {});
    new RovingTabindexController(host, {
      container: () => current.list,
      items: () => current.items,
    });
    host.connect();

    old.list.remove();
    current = make();
    host.requestUpdate(); // hostUpdated sees the new container
    key(current.items[0]!, 'ArrowDown');
    expect(tabindexes(current.items)).toEqual(['-1', '0', '-1']);

    const oldSpy = vi.spyOn(old.list, 'removeEventListener');
    const newSpy = vi.spyOn(current.list, 'removeEventListener');
    host.disconnect();
    expect(oldSpy).not.toHaveBeenCalled();
    expect(newSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
    key(current.items[1]!, 'ArrowDown');
    expect(tabindexes(current.items)).toEqual(['-1', '0', '-1']);
    key(old.items[0]!, 'ArrowDown');
    expect(tabindexes(old.items)).toEqual(['0', '-1', '-1']);
  });
});

describe('RovingTabindexController — onActivate (Enter and Space)', () => {
  function mountActivatable(n: number) {
    const s = scaffold(n);
    const host = new MountHost(() => {});
    const onActivate = vi.fn();
    new RovingTabindexController(host, {
      container: () => s.container,
      items: () => s.items,
      onActivate,
    });
    host.connect();
    return { ...s, host, onActivate };
  }
  const press = (target: HTMLElement, k: string, init: KeyboardEventInit = {}): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', {
      key: k,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  };

  it.each(['Enter', ' '])('%j on an item calls onActivate with that item and its index', (k) => {
    const { items, onActivate } = mountActivatable(3);
    const event = press(items[2]!, k);
    expect(onActivate).toHaveBeenCalledOnce();
    expect(onActivate).toHaveBeenCalledWith(2, items[2]);
    expect(event.defaultPrevented).toBe(true); // Space must not scroll the page
  });

  it('activates the item the key was pressed on, after arrow navigation', () => {
    const { items, onActivate } = mountActivatable(3);
    press(items[0]!, 'ArrowDown');
    press(items[1]!, 'Enter');
    expect(onActivate).toHaveBeenCalledWith(1, items[1]);
  });

  it('does not fire again on key repeat, but still cancels the default', () => {
    const { items, onActivate } = mountActivatable(2);
    press(items[0]!, ' ');
    const repeat = press(items[0]!, ' ', { repeat: true });
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(repeat.defaultPrevented).toBe(true);
  });

  it('leaves a key pressed in a control nested in an item, or on the container, alone', () => {
    const { container, items, onActivate } = mountActivatable(2);
    const inner = document.createElement('button');
    items[0]!.append(inner);
    expect(press(inner, 'Enter').defaultPrevented).toBe(false);
    expect(press(container, ' ').defaultPrevented).toBe(false);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('ignores Enter with a Ctrl, Meta or Alt modifier', () => {
    const { items, onActivate } = mountActivatable(2);
    press(items[0]!, 'Enter', { ctrlKey: true });
    press(items[0]!, 'Enter', { metaKey: true });
    press(items[0]!, 'Enter', { altKey: true });
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('leaves Enter and Space untouched when no onActivate is given', () => {
    const { items } = mount(2);
    expect(press(items[0]!, 'Enter').defaultPrevented).toBe(false);
    expect(press(items[0]!, ' ').defaultPrevented).toBe(false);
  });

  it('stops activating after hostDisconnected', () => {
    const { items, host, onActivate } = mountActivatable(2);
    host.disconnect();
    press(items[0]!, 'Enter');
    expect(onActivate).not.toHaveBeenCalled();
  });
});

// Everything but a listbox: the roles, the attribute on the active item and the arrow axis are options.
describe('RovingTabindexController — role, selection attribute and orientation options', () => {
  function mountWith(
    options: Partial<RovingTabindexOptions>,
    tag: 'button' | 'div' | 'a' = 'button'
  ): { container: HTMLElement; host: MountHost; items: HTMLElement[] } {
    const container = document.createElement('div');
    const items = Array.from({ length: 3 }, (_, i) => {
      const el = document.createElement(tag);
      el.textContent = `Item ${i}`;
      container.append(el);
      return el;
    });
    document.body.append(container);
    const host = new MountHost(() => {});
    new RovingTabindexController(host, {
      container: () => container,
      items: () => items,
      ...options,
    });
    host.connect();
    return { container, host, items };
  }

  const activeIndex = (items: HTMLElement[]): number =>
    items.indexOf(document.activeElement as HTMLElement);

  it('role: "toolbar" alone keeps the item roles, marks no selection and moves on Left and Right', async () => {
    const { container, host, items } = mountWith({ role: 'toolbar' });
    expect(container.getAttribute('role')).toBe('toolbar');
    expect(tabindexes(items)).toEqual(['0', '-1', '-1']);

    items[0]!.focus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(activeIndex(items)).toBe(2);
    await userEvent.keyboard('{ArrowRight}'); // clamps, as in a listbox
    expect(activeIndex(items)).toBe(2);
    await userEvent.keyboard('{ArrowLeft}');
    expect(activeIndex(items)).toBe(1);
    await userEvent.keyboard('{Home}');
    expect(activeIndex(items)).toBe(0);
    await userEvent.keyboard('{End}');
    expect(activeIndex(items)).toBe(2);

    host.requestUpdate();
    for (const item of items) {
      expect(item.hasAttribute('role')).toBe(false);
      expect(item.hasAttribute('aria-selected')).toBe(false);
    }
  });

  it('a horizontal set leaves Up and Down to the page, a vertical one Left and Right', () => {
    for (const [orientation, keys] of [
      ['horizontal', ['ArrowUp', 'ArrowDown']],
      ['vertical', ['ArrowLeft', 'ArrowRight']],
    ] as const) {
      const { items } = mountWith({ orientation });
      items[1]!.focus();
      for (const name of keys) {
        const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: name });
        items[1]!.dispatchEvent(event);
        expect(event.defaultPrevented, `${orientation} ${name}`).toBe(false);
        expect(activeIndex(items)).toBe(1);
      }
    }
  });

  it('swaps Left and Right in a right-to-left container, read at each key press', async () => {
    const { container, items } = mountWith({ role: 'toolbar' });
    items[0]!.focus();
    container.dir = 'rtl';
    await userEvent.keyboard('{ArrowLeft}');
    expect(activeIndex(items)).toBe(1);
    await userEvent.keyboard('{ArrowRight}');
    expect(activeIndex(items)).toBe(0);
    await userEvent.keyboard('{End}'); // Home and End follow reading order
    expect(activeIndex(items)).toBe(2);
    container.dir = 'ltr';
    await userEvent.keyboard('{ArrowLeft}');
    expect(activeIndex(items)).toBe(1);
  });

  it('writes aria-orientation for a role that supports it, only when orientation is given', () => {
    expect(mountWith({}).container.hasAttribute('aria-orientation')).toBe(false);
    expect(mountWith({ role: 'toolbar' }).container.hasAttribute('aria-orientation')).toBe(false);
    const horizontal = mountWith({ orientation: 'horizontal' }).container;
    expect(horizontal.getAttribute('role')).toBe('listbox');
    expect(horizontal.getAttribute('aria-orientation')).toBe('horizontal');
    const vertical = mountWith({ orientation: 'vertical', role: 'toolbar' }).container;
    expect(vertical.getAttribute('aria-orientation')).toBe('vertical');
    const list = mountWith({ orientation: 'horizontal', role: 'list' }).container;
    expect(list.hasAttribute('aria-orientation')).toBe(false);
  });

  it('role: null keeps the semantics of native list markup and moves on Up and Down', async () => {
    const { container, items } = mountWith({ role: null }, 'a');
    expect(container.hasAttribute('role')).toBe(false);
    items[0]!.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(activeIndex(items)).toBe(1);
    for (const item of items) {
      expect(item.hasAttribute('role')).toBe(false);
      expect(item.hasAttribute('aria-selected')).toBe(false);
    }
  });

  it('itemRole and selectionAttribute override what the role implies', () => {
    const tabs = mountWith({
      itemRole: 'tab',
      role: 'tablist',
      selectionAttribute: 'aria-selected',
    });
    expect(tabs.items.map((el) => el.getAttribute('role'))).toEqual(['tab', 'tab', 'tab']);
    expect(selected(tabs.items)).toEqual(['true', 'false', 'false']);

    // A listbox whose selection is not its focus: the view writes `aria-selected`, not the controller.
    const { host, items } = mountWith({ selectionAttribute: null }, 'div');
    items[2]!.setAttribute('aria-selected', 'true');
    host.requestUpdate();
    expect(items.map((el) => el.getAttribute('role'))).toEqual(['option', 'option', 'option']);
    expect(selected(items)).toEqual([null, null, 'true']);
  });

  it('leaves the caret keys of a text field in a horizontal set to the field', async () => {
    const { container, items } = mountWith({ role: 'toolbar' });
    const field = document.createElement('input');
    field.value = 'abc';
    container.append(field);
    field.focus();
    field.setSelectionRange(3, 3);
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(2);
    await userEvent.keyboard('{Home}');
    expect(document.activeElement).toBe(field);
    expect(tabindexes(items)).toEqual(['0', '-1', '-1']);
  });
});

describe('RovingTabindexController — listbox type-ahead', () => {
  function mountLabelled(labels: string[], options: Partial<RovingTabindexOptions> = {}) {
    const s = scaffold(labels.length);
    s.items.forEach((el, i) => (el.textContent = labels[i] ?? ''));
    const host = new MountHost(() => {});
    new RovingTabindexController(host, {
      container: () => s.container,
      items: () => s.items,
      ...options,
    });
    host.connect();
    s.items[0]?.focus();
    return s;
  }
  const fruit = ['Apple', 'Banana', 'New Jersey', 'New York', 'Blueberry'];

  afterEach(() => vi.restoreAllMocks());

  it('moves to the next match and cycles when a character is repeated', async () => {
    const { items } = mountLabelled(fruit);
    await userEvent.keyboard('b');
    expect(document.activeElement).toBe(items[1]);
    expect(selected(items)).toEqual(['false', 'true', 'false', 'false', 'false']);
    await userEvent.keyboard('b');
    expect(document.activeElement).toBe(items[4]);
    await userEvent.keyboard('b');
    expect(document.activeElement).toBe(items[1]);
  });

  it('matches a prefix with spaces in it, where Space does not activate', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const onActivate = vi.fn();
    const { items } = mountLabelled(fruit, { onActivate });
    await userEvent.keyboard('new y');
    expect(document.activeElement).toBe(items[3]);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('starts a new search after a pause, and Space activates again', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const onActivate = vi.fn();
    const { items } = mountLabelled(fruit, { onActivate });
    await userEvent.keyboard('n');
    now.mockReturnValue(20_000);
    await userEvent.keyboard(' ');
    expect(onActivate).toHaveBeenCalledWith(2, items[2]);
    await userEvent.keyboard('a');
    expect(document.activeElement).toBe(items[0]);
  });

  it('leaves typing in a text field inside the listbox, and a key already handled, alone', async () => {
    const { container, items } = mountLabelled(fruit);
    const field = document.createElement('input');
    container.prepend(field);
    field.focus();
    await userEvent.keyboard('ban');
    expect(field.value).toBe('ban');
    expect(document.activeElement).toBe(field);

    items[0]?.addEventListener('keydown', (e) => e.preventDefault());
    items[0]?.focus();
    await userEvent.keyboard('b');
    expect(document.activeElement).toBe(items[0]);
  });

  it('has no type-ahead outside the listbox role', async () => {
    const { items } = mountLabelled(fruit, { role: 'toolbar' });
    await userEvent.keyboard('b');
    expect(document.activeElement).toBe(items[0]);
  });
});
