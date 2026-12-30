// SB404: an `sb-menu` in a menu popup is reported; submenus and a menu on its own are not.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { capture } from './diagnostics.js';
import { defineContextMenu } from './overlays/context-menu.js';
import { defineMenu } from './overlays/menu.js';
import { defineMenubar } from './overlays/menubar.js';

let diagnostics: ReturnType<typeof capture>;

beforeAll(() => {
  defineMenu();
  defineContextMenu();
  defineMenubar();
});
beforeEach(() => {
  diagnostics = capture();
});
afterEach(() => {
  diagnostics.stop();
  document.body.replaceChildren();
});

const NESTED =
  '<sb-menu><button data-menu-trigger>More</button><div data-menu-content><button data-menu-item>Inner</button></div></sb-menu>';

// `inner` goes into the popup, after an item.
const HOSTS: Record<string, (inner: string) => string> = {
  'sb-menu': (inner) =>
    `<sb-menu><button data-menu-trigger>A</button><div data-menu-content><button data-menu-item>New</button>${inner}</div></sb-menu>`,
  'sb-context-menu': (inner) =>
    `<sb-context-menu><div data-context-menu-trigger>A</div><div data-context-menu-content><button data-context-menu-item>New</button>${inner}</div></sb-context-menu>`,
  'sb-menubar': (inner) =>
    `<sb-menubar aria-label="A"><button data-menubar-item>File</button><div data-menu-content><button data-menu-item>New</button>${inner}</div></sb-menubar>`,
  'a submenu': (inner) =>
    `<sb-menu><button data-menu-trigger>A</button><div data-menu-content><button data-menu-item>Share</button><div data-menu-content>${inner}</div></div></sb-menu>`,
};

const codes = (): string[] => diagnostics.events.map((event) => event.code);

describe('nested menu diagnostic', () => {
  it.each(Object.keys(HOSTS))('reports an sb-menu in the popup of %s, once', (host) => {
    document.body.innerHTML = HOSTS[host]!(NESTED);
    const nested = document.querySelector(
      '[data-menu-item] ~ sb-menu, [data-context-menu-item] ~ sb-menu, [data-menu-content] > sb-menu'
    )!;
    // A reorder reconnects the element: still one report.
    nested.parentElement!.prepend(nested);
    expect(codes()).toEqual(['SB404']);
    expect(diagnostics.events[0]!.message).toContain('Make it a submenu');
  });

  it('reports nothing for submenus or for menus outside a popup', () => {
    document.body.innerHTML = [
      HOSTS['sb-menu']!(
        '<button data-menu-item>Share</button><div data-menu-content><button data-menu-item>Email</button></div>'
      ),
      HOSTS['sb-context-menu']!(
        '<button data-context-menu-item>Share</button><div data-context-menu-content><button data-context-menu-item>Email</button></div>'
      ),
      HOSTS['sb-menubar']!(
        '<button data-menu-item>Share</button><div data-menu-content><button data-menu-item>Email</button></div>'
      ),
      NESTED,
    ].join('');
    expect(codes()).toEqual([]);
  });
});
