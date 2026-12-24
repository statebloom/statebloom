// Checkbox/radio menu items and type-ahead, across the three menu elements that share `menu-level.ts`.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ContextMenuElement } from './context-menu-element.js';
import { MenubarElement } from './menubar-element.js';
import { MenuElement } from './menu-element.js';

beforeAll(() => {
  if (!customElements.get('sb-menu')) customElements.define('sb-menu', MenuElement);
  if (!customElements.get('sb-context-menu'))
    customElements.define('sb-context-menu', ContextMenuElement);
  if (!customElements.get('sb-menubar')) customElements.define('sb-menubar', MenubarElement);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function key(target: HTMLElement, k: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...init });
  target.dispatchEvent(event);
  return event;
}

function mountMenu(): { content: HTMLElement; items: HTMLElement[]; trigger: HTMLElement } {
  const el = document.createElement('sb-menu');
  el.innerHTML = `
    <button data-menu-trigger>Sort by</button>
    <div data-menu-content>
      <button data-menu-item role="menuitemradio" aria-checked="true">Name</button>
      <button data-menu-item role="menuitemradio" aria-checked="false">Date modified</button>
      <button data-menu-item role="menuitemcheckbox" aria-checked="false">Dates first</button>
      <button data-menu-item>Size</button>
    </div>`;
  document.body.append(el);
  const trigger = el.querySelector<HTMLElement>('[data-menu-trigger]')!;
  trigger.click();
  return {
    content: el.querySelector<HTMLElement>('[data-menu-content]')!,
    items: Array.from(el.querySelectorAll<HTMLElement>('[data-menu-item]')),
    trigger,
  };
}

describe('checkbox and radio items', () => {
  it('keep their role and, in a menu, stay open on click and on Space', () => {
    const { content, items } = mountMenu();
    expect(items.map((i) => i.getAttribute('role'))).toEqual([
      'menuitemradio',
      'menuitemradio',
      'menuitemcheckbox',
      'menuitem',
    ]);
    const clicks = vi.fn();
    items[1]!.addEventListener('click', clicks);
    items[1]!.focus();
    items[1]!.click();
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(content.hidden).toBe(false);
    expect(document.activeElement).toBe(items[1]);

    items[2]!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: 1 }));
    key(items[2]!, ' ');
    expect(content.hidden).toBe(false);
    expect(document.activeElement).toBe(items[2]);
  });

  it('a plain item still closes the menu and returns focus to the trigger', () => {
    const { content, items, trigger } = mountMenu();
    items[3]!.click();
    expect(content.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  it('keep their role and stay open in a context menu', () => {
    const el = document.createElement('sb-context-menu');
    el.innerHTML = `
      <div data-context-menu-trigger>Row</div>
      <div data-context-menu-content>
        <button data-context-menu-item role="menuitemcheckbox" aria-checked="true">Show grid</button>
        <button data-context-menu-item>Delete</button>
      </div>`;
    document.body.append(el);
    const trigger = el.querySelector<HTMLElement>('[data-context-menu-trigger]')!;
    key(trigger, 'Enter');
    const [grid] = Array.from(el.querySelectorAll<HTMLElement>('[data-context-menu-item]'));
    const content = el.querySelector<HTMLElement>('[data-context-menu-content]')!;
    expect(grid!.getAttribute('role')).toBe('menuitemcheckbox');
    grid!.click();
    expect(content.hidden).toBe(false);
  });

  it('keep their role and stay open in a menubar', () => {
    const el = document.createElement('sb-menubar');
    el.innerHTML = `
      <button data-menubar-item>View</button>
      <div data-menu-content>
        <button data-menu-item role="menuitemcheckbox" aria-checked="false">Grid</button>
        <button data-menu-item>Reset</button>
      </div>`;
    document.body.append(el);
    const top = el.querySelector<HTMLElement>('[data-menubar-item]')!;
    const content = el.querySelector<HTMLElement>('[data-menu-content]')!;
    const [grid, reset] = Array.from(el.querySelectorAll<HTMLElement>('[data-menu-item]'));
    key(top, 'Enter');
    expect(grid!.getAttribute('role')).toBe('menuitemcheckbox');
    key(grid!, ' ');
    expect(content.hidden).toBe(false);
    expect(document.activeElement).toBe(grid);
    reset!.click();
    expect(content.hidden).toBe(true);
  });
});

describe('type-ahead', () => {
  it('moves the highlight to the item whose label starts with the typed letter', () => {
    const { items } = mountMenu();
    const event = key(items[0]!, 'd');
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(items[1]);
    expect(items[1]!.getAttribute('tabindex')).toBe('0');
    expect(items[0]!.getAttribute('tabindex')).toBe('-1');
  });

  it('cycles on a repeated letter and wraps', () => {
    const { items } = mountMenu();
    key(items[0]!, 'd');
    expect(document.activeElement).toBe(items[1]);
    key(items[1]!, 'd');
    expect(document.activeElement).toBe(items[2]);
    key(items[2]!, 'D');
    expect(document.activeElement).toBe(items[1]);
  });

  it('matches a typed prefix and starts a new run after a pause', () => {
    const { items } = mountMenu();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    key(items[0]!, 'd');
    now += 100;
    key(items[1]!, 'a');
    now += 100;
    key(items[1]!, 't');
    now += 100;
    key(items[1]!, 'e');
    now += 100;
    key(items[1]!, 's');
    expect(document.activeElement).toBe(items[2]);
    now += 2000;
    key(items[2]!, 's');
    expect(document.activeElement).toBe(items[3]);
  });

  it('ignores modifier chords and unmatched letters', () => {
    const { items } = mountMenu();
    items[0]!.focus();
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const event = key(items[0]!, 'd', init);
      expect(event.defaultPrevented).toBe(false);
    }
    key(items[0]!, 'q');
    expect(document.activeElement).toBe(items[0]);
  });

  it('works in a context menu and a menubar', () => {
    const ctx = document.createElement('sb-context-menu');
    ctx.innerHTML = `
      <div data-context-menu-trigger>Row</div>
      <div data-context-menu-content>
        <button data-context-menu-item>Rename</button>
        <button data-context-menu-item>Delete</button>
      </div>`;
    const bar = document.createElement('sb-menubar');
    bar.innerHTML = `
      <button data-menubar-item>File</button>
      <div data-menu-content>
        <button data-menu-item>New</button>
        <button data-menu-item>Open Recent</button>
        <div data-menu-content><button data-menu-item>zeta.txt</button></div>
        <button data-menu-item>Print</button>
      </div>`;
    document.body.append(ctx, bar);

    key(ctx.querySelector<HTMLElement>('[data-context-menu-trigger]')!, 'Enter');
    const [rename, del] = Array.from(ctx.querySelectorAll<HTMLElement>('[data-context-menu-item]'));
    key(rename!, 'd');
    expect(document.activeElement).toBe(del);

    key(bar.querySelector<HTMLElement>('[data-menubar-item]')!, 'Enter');
    const first = bar.querySelector<HTMLElement>('[data-menu-item]')!;
    key(first, 'p');
    expect(document.activeElement?.textContent?.trim()).toBe('Print');
    // "zeta.txt" is in the closed submenu, not in this level.
    key(document.activeElement as HTMLElement, 'z');
    expect(document.activeElement?.textContent?.trim()).toBe('Print');
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
    key(document.activeElement as HTMLElement, 'o');
    expect(document.activeElement?.textContent?.trim()).toBe('Open Recent');
  });
});
