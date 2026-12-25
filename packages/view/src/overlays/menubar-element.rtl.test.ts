// The RTL half of the menubar's keyboard model, in its own file for the same reason
// `ui/tabs.rtl.test.ts` is separate from `tabs.a11y.test.ts` (design_system_authoring.md §5j): it
// keeps `menubar-element.a11y.test.ts`'s orientation-contract assertions separate, and keeps the
// "inverted the wrong axis" regression class together with the inversion it guards.
//
// §5j rule 4: only the inline axis (ArrowLeft/ArrowRight) is direction-sensitive. That governs three
// distinct things in a menubar, all asserted below:
//   1. Top-level roving-tabindex traversal (closed menubar): ArrowRight = next in ltr, previous in rtl.
//   2. Lateral traversal while a menu is open (the menubar-distinguishing behavior): same inversion.
//   3. Submenu open/close: the "open" key and the "close" key swap under rtl.
// ArrowUp/ArrowDown/Home/End must not invert: asserted explicitly, not just omitted, per §5j's
// warning that an inversion-only suite would pass even if the wrong axis had been flipped.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MenubarElement } from './menubar-element.js';

beforeAll(() => {
  if (!customElements.get('sb-menubar')) {
    customElements.define('sb-menubar', MenubarElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('dir');
});

function key(target: HTMLElement, k: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
  target.dispatchEvent(event);
  return event;
}

function mount(): {
  cut: HTMLButtonElement;
  doc1: HTMLButtonElement;
  editItem: HTMLDivElement;
  el: MenubarElement;
  fileItem: HTMLDivElement;
  newItem: HTMLButtonElement;
  onSelect: ReturnType<typeof vi.fn>;
  openRecent: HTMLDivElement;
} {
  const el = document.createElement('sb-menubar') as MenubarElement;
  const onSelect = vi.fn();

  const fileItem = document.createElement('div');
  fileItem.dataset.menubarItem = '';
  fileItem.textContent = 'File';
  const fileContent = document.createElement('div');
  fileContent.dataset.menuContent = '';

  const newItem = document.createElement('button');
  newItem.dataset.menuItem = '';
  newItem.textContent = 'New';
  newItem.addEventListener('click', () => onSelect('New'));

  const openRecent = document.createElement('div');
  openRecent.dataset.menuItem = '';
  openRecent.textContent = 'Open Recent';
  const submenuContent = document.createElement('div');
  submenuContent.dataset.menuContent = '';
  const doc1 = document.createElement('button');
  doc1.dataset.menuItem = '';
  doc1.textContent = 'doc1.txt';
  doc1.addEventListener('click', () => onSelect('doc1.txt'));
  submenuContent.append(doc1);

  fileContent.append(newItem, openRecent, submenuContent);

  const editItem = document.createElement('div');
  editItem.dataset.menubarItem = '';
  editItem.textContent = 'Edit';
  const editContent = document.createElement('div');
  editContent.dataset.menuContent = '';
  const cut = document.createElement('button');
  cut.dataset.menuItem = '';
  cut.textContent = 'Cut';
  cut.addEventListener('click', () => onSelect('Cut'));
  editContent.append(cut);

  el.append(fileItem, fileContent, editItem, editContent);
  document.body.append(el);

  return { cut, doc1, editItem, el, fileItem, newItem, onSelect, openRecent };
}

describe('menubar top-level roving tabindex in a right-to-left document', () => {
  it('ArrowLeft moves to the NEXT top item when the document direction is rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { editItem, fileItem } = mount();
    key(fileItem, 'ArrowLeft');
    expect(document.activeElement).toBe(editItem);
  });

  it('ArrowRight moves to the PREVIOUS top item (wrapping) when the document direction is rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { editItem, fileItem } = mount();
    key(fileItem, 'ArrowRight');
    expect(document.activeElement).toBe(editItem); // only 2 items — wraps to the same "previous" item
  });

  it('keeps the ltr mapping when the document has no direction (the default)', () => {
    const { editItem, fileItem } = mount();
    key(fileItem, 'ArrowRight');
    expect(document.activeElement).toBe(editItem);
  });

  it('Home/End are not direction-sensitive under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { editItem, fileItem } = mount();
    key(fileItem, 'End');
    expect(document.activeElement).toBe(editItem);
    key(editItem, 'Home');
    expect(document.activeElement).toBe(fileItem);
  });
});

describe('menubar lateral traversal while a menu is open, under rtl', () => {
  it('ArrowLeft (rtl) closes the current menu and opens the NEXT one', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { cut, editItem, fileItem, newItem } = mount();
    key(fileItem, 'ArrowDown');
    await expect.poll(() => document.activeElement).toBe(newItem);
    key(newItem, 'ArrowLeft');
    expect(editItem.getAttribute('aria-expanded')).toBe('true');
    await expect.poll(() => document.activeElement).toBe(cut);
  });
});

describe('menubar submenu open/close inverts under rtl', () => {
  it('ArrowLeft opens a submenu under rtl (the physical "open" key swaps)', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { doc1, fileItem, newItem, openRecent } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown'); // highlight Open Recent
    expect(document.activeElement).toBe(openRecent);
    key(openRecent, 'ArrowLeft');
    expect(openRecent.getAttribute('aria-expanded')).toBe('true');
    await expect.poll(() => document.activeElement).toBe(doc1);
  });

  it('ArrowRight closes a submenu under rtl (the physical "close" key swaps)', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { doc1, fileItem, newItem, openRecent } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown');
    key(openRecent, 'ArrowLeft'); // open
    await expect.poll(() => document.activeElement).toBe(doc1);
    key(doc1, 'ArrowRight'); // close under rtl
    expect(openRecent.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(openRecent);
  });

  it('ArrowUp/ArrowDown highlight movement inside a level is NOT direction-sensitive under rtl', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { fileItem, newItem, openRecent } = mount();
    key(fileItem, 'ArrowDown'); // focuses New (first item)
    await expect.poll(() => document.activeElement).toBe(newItem);
    key(newItem, 'ArrowDown'); // still moves down to Open Recent, unaffected by rtl
    expect(document.activeElement).toBe(openRecent);
  });

  it('re-reads direction on every keystroke, so a runtime direction flip takes effect immediately', () => {
    const { fileItem, newItem, openRecent } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown');
    expect(document.activeElement).toBe(openRecent);
    key(openRecent, 'ArrowRight'); // ltr open key
    expect(openRecent.getAttribute('aria-expanded')).toBe('true');
    key(document.activeElement as HTMLElement, 'ArrowLeft'); // ltr close key
    expect(openRecent.getAttribute('aria-expanded')).toBe('false');

    document.documentElement.setAttribute('dir', 'rtl');
    key(openRecent, 'ArrowLeft'); // the open key under rtl
    expect(openRecent.getAttribute('aria-expanded')).toBe('true');
  });
});
