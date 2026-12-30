// Integration coverage: mounts the unmodified `MenuElement`, `ContextMenuElement` and
// `MenubarElement` from `@statebloom/view/overlays` with the `menu.ts` class functions applied
// through `class`, and checks that the composition leaves the elements' roles, ARIA and keyboard
// untouched while the attributes the classes select (`data-state`, `data-highlighted`,
// `data-submenu`, `aria-disabled`) are the ones the elements write or read. The module is styling
// only (see `menu.ts`'s file header); `packages/view/src/overlays/*-element.a11y.test.ts` cover the
// elements themselves.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineContextMenu, defineMenu, defineMenubar } from '@statebloom/view/overlays';
import {
  contextMenuTriggerClass,
  menubarClass,
  menubarTriggerClass,
  menuContentClass,
  menuItemClass,
  menuLabelClass,
  menuSeparatorClass,
  menuTriggerClass,
} from './menu.js';

beforeAll(() => {
  // Distinct tags from the view package's own 'sb-*' registrations.
  defineMenu('sb-styled-menu');
  defineContextMenu('sb-styled-context-menu');
  defineMenubar('sb-styled-menubar');
});

afterEach(() => {
  document.body.replaceChildren();
});

function key(target: HTMLElement, k: string, opts: KeyboardEventInit = {}): void {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...opts })
  );
}

interface MountedMenu {
  readonly host: HTMLElement;
  readonly items: HTMLElement[];
  readonly trigger: HTMLElement;
}

function mountMenu(styled: boolean): MountedMenu {
  const c = (cls: string): string => (styled ? cls : '');
  const host = document.createElement('sb-styled-menu');
  host.innerHTML = `
    <button type="button" data-menu-trigger class="${c(menuTriggerClass())}">Actions</button>
    <div data-menu-content class="${c(menuContentClass())}">
      <div role="group" aria-labelledby="g1">
        <div id="g1" class="${c(menuLabelClass())}">File</div>
        <button type="button" data-menu-item class="${c(menuItemClass())}">Rename</button>
        <button type="button" data-menu-item class="${c(menuItemClass())}">Duplicate</button>
      </div>
      <div role="separator" class="${c(menuSeparatorClass())}"></div>
      <button type="button" data-menu-item aria-disabled="true" class="${c(menuItemClass())}">Archive</button>
    </div>`;
  document.body.append(host);
  return {
    host,
    items: Array.from(host.querySelectorAll<HTMLElement>('[data-menu-item]')),
    trigger: host.querySelector<HTMLElement>('[data-menu-trigger]')!,
  };
}

const ATTRS = ['role', 'aria-expanded', 'aria-haspopup', 'aria-disabled', 'tabindex', 'hidden'];

function attributesOf({ host, items, trigger }: MountedMenu): unknown[] {
  const content = host.querySelector<HTMLElement>('[data-menu-content]')!;
  return [trigger, content, ...items].map((el) => [
    ...ATTRS.map((attr) => el.getAttribute(attr)),
    el.hasAttribute('data-highlighted'),
  ]);
}

describe('menu styling', () => {
  it('a styled and a plain menu expose the same roles and ARIA, closed and open; only class differs', () => {
    const styled = mountMenu(true);
    const plain = mountMenu(false);
    expect(attributesOf(styled)).toEqual(attributesOf(plain));
    styled.trigger.click();
    const open = attributesOf(styled);
    // Opening this one takes the focus, which closes the other.
    plain.trigger.click();
    expect(plain.trigger.getAttribute('aria-expanded')).toBe('true');
    expect(open).toEqual(attributesOf(plain));
    expect(styled.trigger.className).not.toBe('');
    expect(plain.trigger.className).toBe('');
  });

  it('opening sets data-state on the trigger and data-highlighted on the first item: the selected hooks', () => {
    const { trigger, items } = mountMenu(true);
    trigger.click();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('data-state')).toBe('open');
    expect(trigger.className).toContain('sb:data-[state=open]:after:rotate-[225deg]');
    expect(items[0]!.hasAttribute('data-highlighted')).toBe(true);
    expect(items[0]!.className).toContain('sb:data-[highlighted]:bg-accent-soft');
    expect(document.activeElement).toBe(items[0]);
  });

  it('the highlight follows the keyboard through the group and onto the disabled item, which does not activate', () => {
    const { trigger, items } = mountMenu(true);
    let archived = 0;
    items[2]!.addEventListener('click', () => (archived += 1));
    trigger.click();
    key(items[0]!, 'End');
    expect(items[2]!.hasAttribute('data-highlighted')).toBe(true);
    expect(items[2]!.className).toContain('sb:aria-disabled:data-[highlighted]:text-text-muted');
    key(items[2]!, 'Enter');
    expect(archived).toBe(0);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('Escape closes and returns focus to the trigger', () => {
    const { trigger, items } = mountMenu(true);
    trigger.click();
    key(items[0]!, 'Escape');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });
});

describe('context menu styling', () => {
  function mountContext(): { items: HTMLElement[]; trigger: HTMLElement } {
    const host = document.createElement('sb-styled-context-menu');
    host.innerHTML = `
      <div data-context-menu-trigger class="${contextMenuTriggerClass()}">Report.pdf</div>
      <div data-context-menu-content class="${menuContentClass()}">
        <button type="button" data-context-menu-item class="${menuItemClass()}">Open</button>
        <button type="button" data-context-menu-item class="${menuItemClass()}">Delete</button>
      </div>`;
    document.body.append(host);
    return {
      items: Array.from(host.querySelectorAll<HTMLElement>('[data-context-menu-item]')),
      trigger: host.querySelector<HTMLElement>('[data-context-menu-trigger]')!,
    };
  }

  it('the target area becomes a focusable button whose data-context-menu-state drives the open border', () => {
    const { trigger, items } = mountContext();
    expect(trigger.getAttribute('role')).toBe('button');
    expect(trigger.getAttribute('tabindex')).toBe('0');
    trigger.focus();
    key(trigger, 'Enter');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger).toHaveAttribute('data-context-menu-state', 'open');
    expect(trigger.className).toContain('sb:data-[context-menu-state=open]:border-solid');
    expect(items[0]!.hasAttribute('data-highlighted')).toBe(true);
  });
});

describe('menubar styling', () => {
  function mountMenubar(): HTMLElement {
    const bar = document.createElement('sb-styled-menubar');
    bar.setAttribute('aria-label', 'Editor');
    bar.className = menubarClass();
    const t = menubarTriggerClass();
    const content = menuContentClass();
    const item = menuItemClass();
    bar.innerHTML = `
      <button type="button" data-menubar-item class="${t}">File</button>
      <div data-menu-content class="${content}">
        <button type="button" data-menu-item class="${item}">New</button>
        <button type="button" data-menu-item class="${item}">Open recent</button>
        <div data-menu-content class="${content}">
          <button type="button" data-menu-item class="${item}">notes.txt</button>
        </div>
      </div>
      <button type="button" data-menubar-item class="${t}">Edit</button>
      <div data-menu-content class="${content}">
        <button type="button" data-menu-item class="${item}">Undo</button>
      </div>`;
    document.body.append(bar);
    return bar;
  }

  it('a submenu-owning item carries data-submenu, which draws its chevron', () => {
    const bar = mountMenubar();
    const owner = bar.querySelectorAll<HTMLElement>('[data-menu-item]')[1]!;
    expect(owner.getAttribute('aria-haspopup')).toBe('menu');
    expect(owner.hasAttribute('data-submenu')).toBe(true);
    expect(owner.className).toContain('sb:data-[submenu]:after:-rotate-45');
    const leaf = bar.querySelectorAll<HTMLElement>('[data-menu-item]')[0]!;
    expect(leaf.hasAttribute('aria-haspopup')).toBe(false);
    expect(leaf.hasAttribute('data-submenu')).toBe(false);
  });

  it('a closed menubar keeps data-highlighted on one top item, so its open look is data-state', () => {
    const bar = mountMenubar();
    const [file, edit] = Array.from(bar.querySelectorAll<HTMLElement>('[data-menubar-item]'));
    expect(file!.hasAttribute('data-highlighted')).toBe(true);
    expect(file!.getAttribute('data-state')).toBe('closed');
    expect(file!.className).not.toContain('data-[highlighted]');
    edit!.click();
    expect(edit!.getAttribute('data-state')).toBe('open');
    expect(file!.getAttribute('data-state')).toBe('closed');
  });

  it('ArrowRight on a submenu owner opens the submenu and the owner stays highlighted', () => {
    const bar = mountMenubar();
    const file = bar.querySelector<HTMLElement>('[data-menubar-item]')!;
    file.click();
    const [newItem, owner] = Array.from(bar.querySelectorAll<HTMLElement>('[data-menu-item]'));
    key(newItem!, 'ArrowDown');
    key(owner!, 'ArrowRight');
    expect(owner!.getAttribute('aria-expanded')).toBe('true');
    expect(owner!.hasAttribute('data-highlighted')).toBe(true);
  });
});
