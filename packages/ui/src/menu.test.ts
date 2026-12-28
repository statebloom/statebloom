// Pure unit coverage for `menu.ts`'s class-string functions. No DOM here (see `menu.a11y.test.ts`
// for the mounted-element integration coverage).
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { describe, expect, it } from 'vitest';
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

const ALL = [
  menuTriggerClass,
  contextMenuTriggerClass,
  menubarClass,
  menubarTriggerClass,
  menuContentClass,
  menuItemClass,
  menuSeparatorClass,
  menuLabelClass,
];

describe('menuItemClass', () => {
  it('styles the highlight off data-highlighted and disabled off aria-disabled, the hooks the elements read', () => {
    const cls = menuItemClass();
    expect(cls).toContain('data-[highlighted]:bg-accent-soft');
    expect(cls).toContain('aria-disabled:text-text-muted');
    expect(cls).not.toContain('state-');
  });

  it('marks the highlighted row with a Highlight outline under forced colors, not colour alone', () => {
    const cls = menuItemClass();
    expect(cls).toContain('forced-colors:data-[highlighted]:outline-solid');
    expect(cls).toContain('forced-colors:data-[highlighted]:outline-2');
    expect(cls).toContain('forced-colors:data-[highlighted]:[outline-color:Highlight]');
  });

  it('a disabled row is muted, GrayText and struck through under forced colors, never faded', () => {
    const cls = menuItemClass();
    expect(cls).toContain('forced-colors:aria-disabled:[color:GrayText]');
    expect(cls).toContain('forced-colors:aria-disabled:line-through');
    // A highlighted disabled row keeps the muted text instead of the accent text.
    expect(cls).toContain('aria-disabled:data-[highlighted]:text-text-muted');
    expect(cls).not.toContain('opacity-');
  });

  it('a submenu-owning item draws an inline-end chevron that mirrors under rtl', () => {
    const cls = menuItemClass();
    expect(cls).toContain('data-[submenu]:after:-rotate-45');
    expect(cls).toContain(
      '[[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:data-[submenu]:after:rotate-[135deg]'
    );
    expect(cls).toContain('data-[submenu]:after:border-current');
  });

  it('replaces the user agent button face and keeps the target floor', () => {
    const cls = menuItemClass();
    expect(cls).toContain('bg-transparent');
    expect(cls).toContain('border-0');
    expect(cls).toContain('font-[family-name:inherit]');
    expect(cls).toContain('min-h-[var(--sb-target-min,24px)]');
  });
});

describe('triggers', () => {
  it('the dropdown trigger is the outline button with an open state and a chevron that turns', () => {
    const cls = menuTriggerClass();
    expect(cls).toContain('border-border-strong');
    expect(cls).toContain('bg-transparent');
    expect(cls).toContain('data-[state=open]:bg-surface-muted');
    expect(cls).toContain('after:rotate-45');
    expect(cls).toContain('data-[state=open]:after:rotate-[225deg]');
    expect(cls).toContain('motion-reduce:after:transition-none');
  });

  it('the menubar item never styles data-highlighted, which the menubar keeps on one item while closed', () => {
    const cls = menubarTriggerClass();
    expect(cls).not.toContain('data-[highlighted]');
    expect(cls).toContain('data-[state=open]:bg-surface-muted');
    expect(cls).toContain('forced-colors:data-[state=open]:[outline-color:Highlight]');
    expect(cls).toContain('focus-visible:ring-focus');
  });

  it('the context target turns its dashed border solid while open, a change forced colors keeps', () => {
    const cls = contextMenuTriggerClass();
    expect(cls).toContain('border-dashed');
    expect(cls).toContain('data-[context-menu-open]:border-solid');
    expect(cls).toContain('focus-visible:ring-focus');
  });
});

describe('popup, separator and label', () => {
  it('the popup is a bordered surface with the overlay shadow and sets no display', () => {
    const cls = menuContentClass();
    expect(cls).toContain('shadow-overlay');
    expect(cls).toContain('bg-surface');
    expect(cls).toContain('rounded-control');
    expect(cls).not.toMatch(/(^|\s)(block|flex|grid|inline-flex|inline-block)(\s|$)/);
  });

  it('the separator is a border, which forced colors keeps, not a background', () => {
    const cls = menuSeparatorClass();
    expect(cls).toContain('border-t');
    expect(cls).not.toMatch(/(^|\s)bg-/);
  });

  it('no part sets a fixed height', () => {
    for (const fn of ALL) {
      expect(fn()).not.toMatch(/(^|\s)h-(\d|\[)/);
    }
  });

  it('every part merges a caller class last', () => {
    expect(menuItemClass({ class: 'px-4' })).not.toMatch(/(^|\s)px-2(\s|$)/);
    expect(menuContentClass({ class: 'min-w-56' })).not.toContain('min-w-40');
    expect(menuTriggerClass({ class: 'after:hidden' })).toMatch(/after:hidden$/);
    expect(menubarClass({ class: 'gap-2' })).not.toContain('gap-1');
    expect(menubarTriggerClass({ class: 'px-2' })).not.toContain('px-3');
    expect(contextMenuTriggerClass({ class: 'p-8' })).not.toContain('p-6');
    expect(menuSeparatorClass({ class: 'my-2' })).not.toContain('my-1');
    expect(menuLabelClass({ class: 'text-sm' })).not.toContain('text-xs');
  });
});
