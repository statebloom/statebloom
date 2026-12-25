// a11y coverage for `ContextMenuElement`, in the same plain-DOM-assertion, mount-and-assert shape as
// `menu-element.a11y.test.ts`, because both primitives share the dropdown behavior/a11y contract
// (roving-tabindex menuitems, Escape/outside-click/Tab dismissal, activate-runs-then-closes); only the
// open trigger and the anchor reference differ. See packages/view/DESIGN.md, `overlays/context-menu-element.ts`, for why
// those two differ.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ContextMenuElement } from './context-menu-element.js';

beforeAll(() => {
  if (!customElements.get('sb-context-menu')) {
    customElements.define('sb-context-menu', ContextMenuElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  content: HTMLElement;
  disabledItem: HTMLButtonElement;
  items: HTMLButtonElement[];
  onSelect: ReturnType<typeof vi.fn>;
  trigger: HTMLDivElement;
}

function mount(labels: string[] = ['Rename', 'Duplicate', 'Delete']): Mounted {
  const el = document.createElement('sb-context-menu');
  // A plain, non-natively-focusable `<div>`, not a `<button>`, so the suite proves the
  // primitive makes an arbitrary target area keyboard-reachable itself (tabindex), rather than relying
  // on the caller happening to pick a focusable element.
  const trigger = document.createElement('div');
  trigger.dataset.contextMenuTrigger = '';
  trigger.textContent = 'Right-click this row';
  const content = document.createElement('div');
  content.dataset.contextMenuContent = '';
  const onSelect = vi.fn();
  const items = labels.map((label) => {
    const item = document.createElement('button');
    item.dataset.contextMenuItem = '';
    item.textContent = label;
    item.addEventListener('click', () => onSelect(label));
    content.append(item);
    return item;
  });
  // A disabled row carries `aria-disabled`, never the native `disabled` attribute.
  const disabledItem = document.createElement('button');
  disabledItem.dataset.contextMenuItem = '';
  disabledItem.setAttribute('aria-disabled', 'true');
  disabledItem.textContent = 'Archive (unavailable)';
  disabledItem.addEventListener('click', () => onSelect('Archive'));
  content.append(disabledItem);
  el.append(trigger, content);
  document.body.append(el);
  return { content, disabledItem, items, onSelect, trigger };
}

function contextMenuEvent(x: number, y: number): MouseEvent {
  return new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y });
}

function keydown(target: EventTarget, key: string, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, shiftKey });
  target.dispatchEvent(event);
  return event;
}

describe('ContextMenuElement a11y', () => {
  it('wires menu-button ARIA and menuitem roles, makes the trigger focusable, starts closed', () => {
    const { content, items, trigger } = mount();
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBe(content.id);
    // The target is a plain `<div>` — the primitive must make it keyboard-reachable itself, since the
    // Shift+F10 / ContextMenu-key path requires DOM focus on it.
    expect(trigger.tabIndex).toBe(0);
    expect(content.getAttribute('role')).toBe('menu');
    expect(content.hidden).toBe(true);
    for (const item of items) expect(item.getAttribute('role')).toBe('menuitem');
  });

  it('does not override an already-focusable trigger’s tabindex', () => {
    const el = document.createElement('sb-context-menu');
    const trigger = document.createElement('button');
    trigger.dataset.contextMenuTrigger = '';
    const content = document.createElement('div');
    content.dataset.contextMenuContent = '';
    el.append(trigger, content);
    document.body.append(el);
    // A native `<button>` is focusable with no explicit `tabindex` attribute (IDL `.tabIndex` is `0`);
    // the primitive must not add a redundant attribute over that.
    expect(trigger.hasAttribute('tabindex')).toBe(false);
    expect(trigger.tabIndex).toBe(0);
  });

  it('contextmenu opens the menu, anchored at the pointer, and suppresses the native menu', () => {
    const { content, items, trigger } = mount();
    const event = contextMenuEvent(240, 80);
    trigger.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(content.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(content.getAttribute('data-state')).toBe('open');
    expect(document.activeElement).toBe(items[0]);
    expect(items[0]!.hasAttribute('data-highlighted')).toBe(true);
  });

  it('a contextmenu dispatched on an unrelated element is left alone (native menu not suppressed)', () => {
    const { trigger } = mount();
    const outside = document.createElement('div');
    document.body.append(outside);
    const event = contextMenuEvent(10, 10);
    outside.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('Shift+F10 opens the menu, anchored to the trigger (no pointer position available)', () => {
    const { content, items, trigger } = mount();
    trigger.focus();
    const event = keydown(trigger, 'F10', true);
    expect(event.defaultPrevented).toBe(true);
    expect(content.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items[0]);
  });

  it('the ContextMenu key opens the menu', () => {
    const { content, trigger } = mount();
    trigger.focus();
    const event = keydown(trigger, 'ContextMenu');
    expect(event.defaultPrevented).toBe(true);
    expect(content.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('F10 without Shift does not open the menu', () => {
    const { content, trigger } = mount();
    trigger.focus();
    keydown(trigger, 'F10', false);
    expect(content.hidden).toBe(true);
  });

  it('moves the roving highlight with ArrowDown/ArrowUp/Home/End (clamped)', () => {
    const { content, items, trigger } = mount();
    trigger.dispatchEvent(contextMenuEvent(0, 0)); // opens on item 0
    const key = (k: string): void =>
      void content.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: k }));

    key('ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    key('ArrowUp');
    key('ArrowUp'); // clamps at the top
    expect(document.activeElement).toBe(items[0]);
    key('End'); // lands on the trailing disabled row — still navigable, just not activatable
    key('ArrowUp');
    expect(document.activeElement).toBe(items[2]);
    key('Home');
    expect(document.activeElement).toBe(items[0]);
  });

  it('activates the highlighted item on Enter, then closes and restores focus to the trigger', () => {
    const { content, onSelect, trigger } = mount();
    trigger.dispatchEvent(contextMenuEvent(0, 0));
    content.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    content.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    expect(onSelect).toHaveBeenCalledWith('Duplicate');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('closes after activating an item with a pointer click', () => {
    const { items, onSelect, trigger } = mount();
    trigger.dispatchEvent(contextMenuEvent(0, 0));
    items[2]?.click();
    expect(onSelect).toHaveBeenCalledWith('Delete');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on Escape and restores focus to the trigger', () => {
    const { content, trigger } = mount();
    trigger.dispatchEvent(contextMenuEvent(0, 0));
    content.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    expect(content.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('Tab closes the menu', () => {
    const { content, trigger } = mount();
    trigger.dispatchEvent(contextMenuEvent(0, 0));
    content.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab' }));
    expect(content.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on an outside pointer press without stealing focus back', () => {
    const { content, trigger } = mount();
    const outside = document.createElement('button');
    document.body.append(outside);
    trigger.dispatchEvent(contextMenuEvent(0, 0));
    expect(content.hidden).toBe(false);
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(content.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).not.toBe(trigger);
  });

  it('a primary pointerdown on the trigger closes the open menu without stealing focus back ', () => {
    const { content, trigger } = mount();
    trigger.dispatchEvent(contextMenuEvent(0, 0));
    expect(content.hidden).toBe(false);
    trigger.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(content.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).not.toBe(trigger);
  });

  it('a right-click on the trigger still closes and reopens the menu', () => {
    const { content, trigger } = mount();
    trigger.dispatchEvent(contextMenuEvent(0, 0));
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 2 }));
    trigger.dispatchEvent(contextMenuEvent(40, 50));
    expect(content.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('a disabled item exposes aria-disabled (not the native attribute), stays navigable, and never activates', () => {
    const { content, disabledItem, items, onSelect, trigger } = mount();
    trigger.dispatchEvent(contextMenuEvent(0, 0));
    expect(disabledItem.getAttribute('aria-disabled')).toBe('true');
    expect(disabledItem.hasAttribute('disabled')).toBe(false);
    expect(disabledItem.getAttribute('role')).toBe('menuitem');

    // Keyboard: navigate onto it and press Enter — no activation, menu stays open.
    for (let i = 0; i < items.length; i += 1) {
      content.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    }
    expect(document.activeElement).toBe(disabledItem);
    content.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(content.hidden).toBe(false);

    // Pointer: a direct click on the disabled item must not run its own handler or close the menu.
    disabledItem.click();
    expect(onSelect).not.toHaveBeenCalled();
    expect(content.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('never touches item classes (no injected fixed-height class) — role/tabindex/data-* only', () => {
    // Set the caller's classes before the element connects (mounting/`connectedCallback` is the only
    // place the primitive could inject a class), then assert they survive byte-for-byte, proving the
    // primitive never adds a fixed `h-*` (or any other) class of its own, unlike a primitive that
    // renders its own item markup (`command-element.ts`'s rows, which own their sizing deliberately).
    const el = document.createElement('sb-context-menu');
    const trigger = document.createElement('div');
    trigger.dataset.contextMenuTrigger = '';
    const content = document.createElement('div');
    content.dataset.contextMenuContent = '';
    const item = document.createElement('button');
    item.dataset.contextMenuItem = '';
    item.className = 'caller-owned-class no-fixed-height';
    content.append(item);
    el.append(trigger, content);
    document.body.append(el); // fires connectedCallback
    expect(item.className).toBe('caller-owned-class no-fixed-height');
  });

  it('re-right-clicking while open repositions rather than leaving a stale open menu behind', () => {
    const { content, items, trigger } = mount();
    trigger.dispatchEvent(contextMenuEvent(10, 10));
    expect(document.activeElement).toBe(items[0]);
    const second = contextMenuEvent(300, 300);
    trigger.dispatchEvent(second);
    expect(second.defaultPrevented).toBe(true);
    expect(content.hidden).toBe(false);
    expect(document.activeElement).toBe(items[0]);
  });
});

// The trigger must carry a role that permits `aria-haspopup`/`aria-expanded`. A bare `<div>`'s
// implicit role is `generic`, and neither attribute is global, so neither is permitted there: axe
// reports `aria-allowed-attr` at impact critical, and to a screen reader the state is invalid markup
// to be ignored.
describe('ContextMenuElement — trigger role supports its ARIA attributes', () => {
  it('gives a role-less trigger role="button", so aria-haspopup/aria-expanded are allowed', () => {
    const { trigger } = mount();
    expect(trigger.getAttribute('role')).toBe('button');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('does not clobber a role the caller chose', () => {
    const el = document.createElement('sb-context-menu');
    const trigger = document.createElement('div');
    trigger.dataset.contextMenuTrigger = '';
    trigger.setAttribute('role', 'gridcell');
    const content = document.createElement('div');
    content.dataset.contextMenuContent = '';
    const item = document.createElement('button');
    item.dataset.contextMenuItem = '';
    content.append(item);
    el.append(trigger, content);
    document.body.append(el);
    expect(trigger.getAttribute('role')).toBe('gridcell');
  });

  it('leaves a native <button> trigger without an explicit role attribute', () => {
    const el = document.createElement('sb-context-menu');
    const trigger = document.createElement('button');
    trigger.dataset.contextMenuTrigger = '';
    const content = document.createElement('div');
    content.dataset.contextMenuContent = '';
    const item = document.createElement('button');
    item.dataset.contextMenuItem = '';
    content.append(item);
    el.append(trigger, content);
    document.body.append(el);
    expect(trigger.hasAttribute('role')).toBe(false);
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
  });

  const CONTENT = `<div data-context-menu-content><button data-context-menu-item>Rename</button></div>`;
  /** `markup` holds the trigger, marked `data-context-menu-trigger`. */
  function mountTrigger(markup: string) {
    document.body.innerHTML = `<sb-context-menu>${markup}${CONTENT}</sb-context-menu>`;
    const el = document.querySelector<ContextMenuElement>('sb-context-menu')!;
    return { el, trigger: el.querySelector<HTMLElement>('[data-context-menu-trigger]')! };
  }
  const popupState = (trigger: Element): (string | null)[] =>
    ['role', 'aria-haspopup', 'aria-expanded'].map((name) => trigger.getAttribute(name));

  it.each([
    ['a table row', '<table><tbody><tr data-context-menu-trigger><td>A</td></tr></tbody></table>'],
    ['a list item', '<ul><li data-context-menu-trigger>A</li></ul>'],
    ['a card with a link', '<div data-context-menu-trigger><a href="#a">A</a></div>'],
    ['a card with a button', '<div data-context-menu-trigger>A <button>More</button></div>'],
    ['a card with a focusable', '<div data-context-menu-trigger><i tabindex="0">A</i></div>'],
    ['a custom element', '<x-card data-context-menu-trigger>A</x-card>'],
  ])('%s keeps its role, is focusable, and never gets popup ARIA', (_name, markup) => {
    const { el, trigger } = mountTrigger(markup);
    expect(popupState(trigger)).toEqual([null, null, null]);
    expect(trigger.tabIndex).toBe(0);
    el.show();
    expect(popupState(trigger)).toEqual([null, null, null]);
    expect(trigger.hasAttribute('data-context-menu-open')).toBe(true);
    el.close();
    expect(popupState(trigger)).toEqual([null, null, null]);
    expect(trigger.hasAttribute('data-context-menu-open')).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('leaves the aria-expanded of a treegrid row, which describes its child rows, alone', () => {
    const { el, trigger } = mountTrigger(
      '<div role="treegrid"><div role="row" aria-expanded="true" data-context-menu-trigger><span role="gridcell">A</span></div></div>'
    );
    expect(popupState(trigger)).toEqual(['row', null, 'true']);
    el.show();
    el.close();
    expect(popupState(trigger)).toEqual(['row', null, 'true']);
  });

  it('writes the popup state on an authored role that supports it', () => {
    const { el, trigger } = mountTrigger('<div role="gridcell" data-context-menu-trigger>A</div>');
    expect(popupState(trigger)).toEqual(['gridcell', 'menu', 'false']);
    el.show();
    expect(popupState(trigger)).toEqual(['gridcell', 'menu', 'true']);
  });

  it('follows controls that come and go in a plain trigger, also across a reconnect', async () => {
    const { el, trigger } = mountTrigger('<div data-context-menu-trigger>A <span>B</span></div>');
    const plain = ['button', 'menu', 'false'];
    expect(popupState(trigger)).toEqual(plain);
    const button = document.createElement('button');
    trigger.append(button);
    await vi.waitFor(() => expect(popupState(trigger)).toEqual([null, null, null]));
    button.remove();
    await vi.waitFor(() => expect(popupState(trigger)).toEqual(plain));
    // A nested custom element that becomes focusable when it upgrades.
    trigger.querySelector('span')!.setAttribute('tabindex', '0');
    await vi.waitFor(() => expect(popupState(trigger)).toEqual([null, null, null]));
    trigger.querySelector('span')!.removeAttribute('tabindex');
    await vi.waitFor(() => expect(popupState(trigger)).toEqual(plain));

    el.remove();
    trigger.append(button);
    document.body.append(el);
    expect(popupState(trigger)).toEqual([null, null, null]);
  });

  it('keeps a role="button" the author set, whatever the trigger holds', () => {
    const { trigger } = mountTrigger(
      '<div role="button" data-context-menu-trigger>A <button>More</button></div>'
    );
    expect(popupState(trigger)).toEqual(['button', 'menu', 'false']);
  });
});

// Taking `role="button"` obliges button behavior. It is also the substance of WCAG 2.1.1 here:
// Shift+F10 and the ContextMenu key are correct but obscure and missing from most laptop keyboards.
describe('ContextMenuElement — Enter/Space open the menu', () => {
  it('opens on Enter and focuses the first item', () => {
    const { content, items, trigger } = mount();
    const event = keydown(trigger, 'Enter');
    expect(event.defaultPrevented).toBe(true);
    expect(content.hidden).toBe(false);
    expect(document.activeElement).toBe(items[0]);
  });

  it('opens on Space and prevents the default page scroll', () => {
    const { content, trigger } = mount();
    const event = keydown(trigger, ' ');
    expect(event.defaultPrevented).toBe(true);
    expect(content.hidden).toBe(false);
  });

  it('ignores Enter with a modifier held', () => {
    const { content, trigger } = mount();
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: 'Enter',
    });
    trigger.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(content.hidden).toBe(true);
  });

  // Enter/Space from controls nested inside the trigger belong to those controls.
  describe('keys originating from controls nested in the trigger', () => {
    function mountNested(): {
      button: HTMLButtonElement;
      content: HTMLElement;
      input: HTMLInputElement;
      trigger: HTMLElement;
    } {
      const { content, trigger } = mount();
      const input = document.createElement('input');
      const button = document.createElement('button');
      trigger.append(input, button);
      return { button, content, input, trigger };
    }
    const key = (k: string, init: KeyboardEventInit = {}): KeyboardEvent =>
      new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });

    it('does not swallow Space/Enter from a nested input/button nor open the menu', () => {
      const { button, content, input } = mountNested();
      const space = key(' ');
      input.dispatchEvent(space);
      expect(space.defaultPrevented).toBe(false);
      const enter = key('Enter');
      button.dispatchEvent(enter);
      expect(enter.defaultPrevented).toBe(false);
      expect(content.hidden).toBe(true);
    });

    it('Enter/Space on the trigger itself still opens the menu', () => {
      const { content, trigger } = mountNested();
      const enter = key('Enter');
      trigger.dispatchEvent(enter);
      expect(enter.defaultPrevented).toBe(true);
      expect(content.hidden).toBe(false);
    });

    it('ContextMenu key and Shift+F10 still open it from a focused descendant', () => {
      const first = mountNested();
      const ctxKey = key('ContextMenu');
      first.input.dispatchEvent(ctxKey);
      expect(ctxKey.defaultPrevented).toBe(true);
      expect(first.content.hidden).toBe(false);
      document.body.replaceChildren();
      const second = mountNested();
      second.button.dispatchEvent(key('F10', { shiftKey: true }));
      expect(second.content.hidden).toBe(false);
    });
  });
});

describe('ContextMenuElement show() and close()', () => {
  it('opens at the trigger or at a point, repositions, and returns focus to the trigger', async () => {
    const { content, items, trigger } = mount();
    const el = trigger.closest('sb-context-menu')!;
    // Clear of the viewport edges, so collision padding does not move the menu. Unstyled, the menu
    // is as wide as the fonts make it and could be shifted back from a point further right.
    trigger.style.margin = '40px';
    content.style.width = '120px';
    // The anchor leaves a 4px gap below its reference.
    const at = (x: number, y: number): Promise<void> =>
      vi.waitFor(() => {
        const rect = content.getBoundingClientRect();
        expect([rect.left, rect.top].map(Math.round)).toEqual([x, y + 4].map(Math.round));
      });

    el.show();
    expect(content.hidden).toBe(false);
    expect(content.getAttribute('data-state')).toBe('open');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items[0]);
    const box = trigger.getBoundingClientRect();
    await at(box.left, box.bottom);

    el.show({ x: 40, y: 60 });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items[0]);
    await at(40, 60);
    el.show({ x: 50, y: 120 });
    await at(50, 120);

    el.close();
    el.close();
    expect(content.hidden).toBe(true);
    expect(content.getAttribute('data-state')).toBe('closed');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('close(false) leaves focus alone, and a closed menu does not take it', () => {
    const { trigger } = mount();
    const el = trigger.closest('sb-context-menu')!;
    const outside = document.createElement('input');
    document.body.append(outside);
    el.show();
    el.close(false);
    expect(document.activeElement).not.toBe(trigger);
    outside.focus();
    el.close();
    expect(document.activeElement).toBe(outside);
  });

  it('does nothing before connect or without a trigger', () => {
    const detached = new ContextMenuElement();
    detached.innerHTML =
      '<div data-context-menu-trigger></div><div data-context-menu-content></div>';
    detached.show();
    detached.close();
    expect(detached.querySelector('[aria-expanded], [data-state]')).toBeNull();

    const partial = new ContextMenuElement();
    partial.innerHTML = '<div data-context-menu-content></div>';
    document.body.append(partial);
    partial.show();
    partial.close();
    expect(partial.querySelector('[data-state]')).toBeNull();
  });
});

// Submenus: the shared behavior is covered in `menu-element.a11y.test.ts`; this covers the
// `data-context-menu-*` selector family and the ways a context menu opens and closes.
describe('ContextMenuElement submenus', () => {
  afterEach(() => document.documentElement.removeAttribute('dir'));

  function mountTree() {
    const el = document.createElement('sb-context-menu');
    el.innerHTML = `<div data-context-menu-trigger>report.pdf</div>
      <div data-context-menu-content>
        <button data-context-menu-item>Open</button>
        <button data-context-menu-item>Share</button>
        <div data-context-menu-content><button data-context-menu-item>Email</button></div>
      </div>`;
    document.body.append(el);
    const [open, share, email] = [
      ...el.querySelectorAll<HTMLElement>('[data-context-menu-item]'),
    ] as [HTMLElement, HTMLElement, HTMLElement];
    const submenu = share.nextElementSibling as HTMLElement;
    const trigger = el.querySelector<HTMLElement>('[data-context-menu-trigger]')!;
    return { el, email, open, share, submenu, trigger };
  }

  it('opens a submenu from the keyboard, steps out, and closes to the trigger', async () => {
    const { el, email, open, share, submenu, trigger } = mountTree();
    el.show();
    keydown(open, 'ArrowDown');
    keydown(share, 'ArrowRight');
    await expect.poll(() => document.activeElement).toBe(email);
    expect(submenu.getAttribute('role')).toBe('menu');
    expect(submenu.getAttribute('aria-labelledby')).toBe(share.id);
    keydown(email, 'ArrowLeft');
    expect(document.activeElement).toBe(share);
    expect(submenu.hidden).toBe(true);
    keydown(share, 'Escape');
    expect(document.activeElement).toBe(trigger);
  });

  it('show(point), close() and a right click start again with submenus closed', () => {
    const { el, open, share, submenu, trigger } = mountTree();
    el.show({ x: 20, y: 20 });
    share.click();
    expect(submenu.hidden).toBe(false);
    el.show({ x: 60, y: 60 });
    expect(submenu.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
    share.click();
    el.close();
    expect(submenu.hidden).toBe(true);
    expect(share.getAttribute('aria-expanded')).toBe('false');
    trigger.dispatchEvent(contextMenuEvent(30, 30));
    expect(submenu.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
  });

  it('activating a submenu item runs it and closes every level', () => {
    const { el, email, share, submenu, trigger } = mountTree();
    let ran = 0;
    email.addEventListener('click', () => (ran += 1));
    el.show();
    share.click();
    email.click();
    expect(ran).toBe(1);
    expect(submenu.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('swaps the submenu arrows under rtl', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { el, email, open, share } = mountTree();
    el.show();
    keydown(open, 'ArrowDown');
    keydown(share, 'ArrowLeft');
    await expect.poll(() => document.activeElement).toBe(email);
    keydown(email, 'ArrowRight');
    expect(document.activeElement).toBe(share);
  });
});
