import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MenuElement } from './menu.js';

beforeAll(() => {
  if (!customElements.get('zz-menu-dyn')) customElements.define('zz-menu-dyn', MenuElement);
});
afterEach(() => document.body.replaceChildren());

describe('menu items rendered after connect', () => {
  it('an item added after connect gets role=menuitem when the menu opens', () => {
    const el = document.createElement('zz-menu-dyn') as MenuElement;
    el.innerHTML = `<button data-menu-trigger>…</button><div data-menu-content><button data-menu-item>Rename</button></div>`;
    document.body.append(el);
    const late = document.createElement('button');
    late.setAttribute('data-menu-item', '');
    late.textContent = 'Delete';
    el.querySelector('[data-menu-content]')!.append(late);
    el.querySelector<HTMLElement>('[data-menu-trigger]')!.click();
    expect(late.getAttribute('role')).toBe('menuitem');
    expect(late.getAttribute('tabindex')).toBe('-1');
  });
});
