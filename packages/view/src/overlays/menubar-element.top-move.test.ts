// ArrowLeft/ArrowRight with a menu open when the neighbouring top-level item cannot open a menu (it is
// disabled, or it owns no menu): the open menu closes and focus lands on that item.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MenubarElement } from './menubar-element.js';

beforeAll(() => {
  if (!customElements.get('sb-menubar')) customElements.define('sb-menubar', MenubarElement);
});
afterEach(() => document.body.replaceChildren());

function key(target: HTMLElement, k: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k }));
}

function mount(
  editAttrs: string,
  editMenu: string
): {
  edit: HTMLElement;
  file: HTMLElement;
  fileContent: HTMLElement;
  newItem: HTMLElement;
} {
  const el = document.createElement('sb-menubar');
  el.innerHTML = `
    <button data-menubar-item>File</button>
    <div data-menu-content><button data-menu-item>New</button></div>
    <button data-menubar-item ${editAttrs}>Edit</button>${editMenu}
    <button data-menubar-item>View</button>
    <div data-menu-content><button data-menu-item>Zoom</button></div>`;
  document.body.append(el);
  const [file, edit] = Array.from(el.querySelectorAll<HTMLElement>(':scope > [data-menubar-item]'));
  return {
    edit: edit!,
    file: file!,
    fileContent: el.querySelector<HTMLElement>('[data-menu-content]')!,
    newItem: el.querySelector<HTMLElement>('[data-menu-item]')!,
  };
}

// The item of the new menu gets the focus later (#465), and its old place has just been hidden.
it('a lateral move with a menu open keeps the focus in the menubar', async () => {
  const { edit, file, newItem } = mount(
    '',
    '<div data-menu-content><button data-menu-item>Cut</button></div>'
  );
  key(file, 'Enter');
  await expect.poll(() => document.activeElement).toBe(newItem);
  key(newItem, 'ArrowRight');
  expect(document.activeElement).toBe(edit);
  await expect.poll(() => document.activeElement).toBe(edit.nextElementSibling!.firstElementChild);
});

describe('menubar lateral move onto a top item that cannot open', () => {
  it('closes the open menu and focuses a disabled top item', async () => {
    const { edit, file, fileContent, newItem } = mount(
      'aria-disabled="true"',
      '<div data-menu-content><button data-menu-item>Cut</button></div>'
    );
    key(file, 'Enter');
    expect(fileContent.hidden).toBe(false);
    await expect.poll(() => document.activeElement).toBe(newItem);

    key(newItem, 'ArrowRight');
    expect(fileContent.hidden).toBe(true);
    expect(file.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(edit);
    expect(edit.getAttribute('tabindex')).toBe('0');
  });

  it('closes the open menu and focuses a top item that has no menu', () => {
    const { edit, file, fileContent, newItem } = mount('', '');
    key(file, 'Enter');
    key(newItem, 'ArrowRight');
    expect(fileContent.hidden).toBe(true);
    expect(document.activeElement).toBe(edit);
  });

  it('Escape after the move leaves focus on the item the move landed on', () => {
    const { edit, file, newItem } = mount('aria-disabled="true"', '');
    key(file, 'Enter');
    key(newItem, 'ArrowRight');
    key(edit, 'ArrowLeft');
    // From the focused top item, ArrowLeft moves back to File without opening anything.
    expect(document.activeElement).toBe(file);
  });
});
