// a11y coverage for MenubarElement, following `menu-element.a11y.test.ts`'s structure (mount helper +
// plain DOM assertions), extended for the two things a single-level dropdown doesn't have: a
// horizontal roving-tabindex strip across top-level items, and recursive submenu open/close. See
// `menubar-element.ts`'s module header for the full DOM contract (`data-menubar-item` /
// `data-menu-content` / `data-menu-item`) and design rationale.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MenubarElement } from './menubar-element.js';

beforeAll(() => {
  if (!customElements.get('sb-menubar')) {
    customElements.define('sb-menubar', MenubarElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
});

function key(target: HTMLElement, k: string, opts: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...opts });
  target.dispatchEvent(event);
  return event;
}

/**
 * Builds a two-level-deep menubar: File[New, Open Recent > [doc1, doc2], Print(disabled)], Edit[Cut, Copy].
 * Matches the shape `menubar-element.ts`'s module header documents as the light-DOM contract. File
 * and Open Recent are real buttons, Edit a plain `<div>`: both can own a popup.
 */
function mount(): {
  copy: HTMLButtonElement;
  cut: HTMLButtonElement;
  doc1: HTMLButtonElement;
  doc2: HTMLButtonElement;
  editItem: HTMLDivElement;
  el: MenubarElement;
  fileItem: HTMLButtonElement;
  newItem: HTMLButtonElement;
  onSelect: ReturnType<typeof vi.fn>;
  openRecent: HTMLButtonElement;
  print: HTMLButtonElement;
} {
  const el = document.createElement('sb-menubar') as MenubarElement;
  const onSelect = vi.fn();

  const fileItem = document.createElement('button');
  fileItem.dataset.menubarItem = '';
  fileItem.textContent = 'File';
  const fileContent = document.createElement('div');
  fileContent.dataset.menuContent = '';

  const newItem = document.createElement('button');
  newItem.dataset.menuItem = '';
  newItem.textContent = 'New';
  newItem.addEventListener('click', () => onSelect('New'));

  const openRecent = document.createElement('button');
  openRecent.dataset.menuItem = '';
  openRecent.textContent = 'Open Recent';
  const submenuContent = document.createElement('div');
  submenuContent.dataset.menuContent = '';
  const doc1 = document.createElement('button');
  doc1.dataset.menuItem = '';
  doc1.textContent = 'doc1.txt';
  doc1.addEventListener('click', () => onSelect('doc1.txt'));
  const doc2 = document.createElement('button');
  doc2.dataset.menuItem = '';
  doc2.textContent = 'doc2.txt';
  doc2.addEventListener('click', () => onSelect('doc2.txt'));
  submenuContent.append(doc1, doc2);

  const print = document.createElement('button');
  print.dataset.menuItem = '';
  print.textContent = 'Print';
  print.setAttribute('aria-disabled', 'true');
  print.addEventListener('click', () => onSelect('Print'));

  fileContent.append(newItem, openRecent, submenuContent, print);

  const editItem = document.createElement('div');
  editItem.dataset.menubarItem = '';
  editItem.textContent = 'Edit';
  const editContent = document.createElement('div');
  editContent.dataset.menuContent = '';
  const cut = document.createElement('button');
  cut.dataset.menuItem = '';
  cut.textContent = 'Cut';
  cut.addEventListener('click', () => onSelect('Cut'));
  const copy = document.createElement('button');
  copy.dataset.menuItem = '';
  copy.textContent = 'Copy';
  copy.addEventListener('click', () => onSelect('Copy'));
  editContent.append(cut, copy);

  el.append(fileItem, fileContent, editItem, editContent);
  document.body.append(el);

  return { copy, cut, doc1, doc2, editItem, el, fileItem, newItem, onSelect, openRecent, print };
}

describe('MenubarElement a11y — structure', () => {
  it('wires role=menubar on the container and role=menuitem + aria-haspopup/aria-expanded on top items', () => {
    const { el, editItem, fileItem } = mount();
    expect(el.getAttribute('role')).toBe('menubar');
    for (const item of [fileItem, editItem]) {
      expect(item.getAttribute('role')).toBe('menuitem');
      expect(item.getAttribute('aria-haspopup')).toBe('menu');
      expect(item.getAttribute('aria-expanded')).toBe('false');
      expect(item.hasAttribute('aria-controls')).toBe(true);
    }
  });

  it('exactly one top-level item is tabindex=0 initially (roving tabindex), and carries data-highlighted', () => {
    const { editItem, fileItem } = mount();
    expect(fileItem.getAttribute('tabindex')).toBe('0');
    expect(fileItem.hasAttribute('data-highlighted')).toBe(true);
    expect(editItem.getAttribute('tabindex')).toBe('-1');
    expect(editItem.hasAttribute('data-highlighted')).toBe(false);
  });

  it('marks an owned menu content role=menu, hidden, and closed', () => {
    const { fileItem } = mount();
    const content = fileItem.nextElementSibling as HTMLElement;
    expect(content.getAttribute('role')).toBe('menu');
    expect(content.hidden).toBe(true);
    expect(content.getAttribute('data-state')).toBe('closed');
  });

  it('marks a submenu-owning item role=menuitem + aria-haspopup=menu, and a leaf item role=menuitem only', () => {
    const { newItem, openRecent } = mount();
    expect(openRecent.getAttribute('role')).toBe('menuitem');
    expect(openRecent.getAttribute('aria-haspopup')).toBe('menu');
    expect(newItem.getAttribute('role')).toBe('menuitem');
    expect(newItem.hasAttribute('aria-haspopup')).toBe(false);
  });

  it('exposes data-state on every opener and data-submenu on a submenu owner only', () => {
    const { editItem, fileItem, newItem, openRecent } = mount();
    const states = (): (string | null)[] =>
      [fileItem, editItem, openRecent, newItem].map((item) => item.getAttribute('data-state'));
    expect(states()).toEqual(['closed', 'closed', 'closed', null]);
    expect(fileItem.hasAttribute('data-submenu')).toBe(false);
    expect(openRecent.hasAttribute('data-submenu')).toBe(true);
    expect(newItem.hasAttribute('data-submenu')).toBe(false);
    fileItem.click();
    openRecent.click();
    expect(states()).toEqual(['open', 'closed', 'open', null]);
    editItem.click();
    expect(states()).toEqual(['closed', 'open', 'closed', null]);
  });
});

describe('MenubarElement a11y — opening a top-level menu', () => {
  it('ArrowDown on a top item opens its menu and focuses the first item', async () => {
    const { fileItem, newItem } = mount();
    key(fileItem, 'ArrowDown');
    expect(fileItem.getAttribute('aria-expanded')).toBe('true');
    await expect.poll(() => document.activeElement).toBe(newItem);
    expect(newItem.getAttribute('tabindex')).toBe('0');
  });

  it('ArrowUp on a top item opens its menu focused on the LAST item', async () => {
    const { fileItem, print } = mount();
    key(fileItem, 'ArrowUp');
    await expect.poll(() => document.activeElement).toBe(print);
  });

  it('Enter and Space on a top item also open the menu to the first item', async () => {
    for (const k of ['Enter', ' ']) {
      const { fileItem, newItem } = mount();
      key(fileItem, k);
      await expect.poll(() => document.activeElement).toBe(newItem);
    }
  });

  it('click on a top item opens its menu', async () => {
    const { fileItem, newItem } = mount();
    fileItem.click();
    expect(fileItem.getAttribute('aria-expanded')).toBe('true');
    await expect.poll(() => document.activeElement).toBe(newItem);
  });
});

describe('MenubarElement a11y — roving tabindex across top-level items', () => {
  it('ArrowRight/ArrowLeft move the active top item WITHOUT opening a menu, and WRAP', () => {
    const { editItem, fileItem } = mount();
    key(fileItem, 'ArrowRight');
    expect(editItem.getAttribute('tabindex')).toBe('0');
    expect(fileItem.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(editItem);
    expect(editItem.getAttribute('aria-expanded')).toBe('false');

    key(editItem, 'ArrowRight'); // wraps past the end back to File
    expect(fileItem.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(fileItem);

    key(fileItem, 'ArrowLeft'); // wraps the other way back to Edit
    expect(editItem.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(editItem);
  });

  it('Home/End jump to the first/last top item', () => {
    const { editItem, fileItem } = mount();
    key(fileItem, 'End');
    expect(document.activeElement).toBe(editItem);
    key(editItem, 'Home');
    expect(document.activeElement).toBe(fileItem);
  });

  it('calls preventDefault for the bound keys', () => {
    const { fileItem } = mount();
    expect(key(fileItem, 'ArrowRight').defaultPrevented).toBe(true);
    expect(key(fileItem, 'Home').defaultPrevented).toBe(true);
  });
});

describe('MenubarElement a11y — the menubar-distinguishing behavior: lateral traversal while open', () => {
  it('ArrowRight with a menu open closes it and opens the ADJACENT top-level menu', async () => {
    const { cut, editItem, fileItem, newItem } = mount();
    key(fileItem, 'ArrowDown'); // opens File, focuses New
    await expect.poll(() => document.activeElement).toBe(newItem);

    key(newItem, 'ArrowRight'); // New owns no submenu + depth 0 -> move to Edit, open it
    expect(fileItem.getAttribute('aria-expanded')).toBe('false');
    expect(editItem.getAttribute('aria-expanded')).toBe('true');
    await expect.poll(() => document.activeElement).toBe(cut);
    // roving tabindex on the strip followed too
    expect(editItem.getAttribute('tabindex')).toBe('0');
    expect(fileItem.getAttribute('tabindex')).toBe('-1');
  });

  it('ArrowLeft with a menu open closes it and opens the PREVIOUS top-level menu (wrapping)', async () => {
    const { cut, editItem, fileItem } = mount();
    key(fileItem, 'ArrowDown');
    key(document.activeElement as HTMLElement, 'ArrowLeft'); // wraps to Edit (the only other item)
    expect(editItem.getAttribute('aria-expanded')).toBe('true');
    await expect.poll(() => document.activeElement).toBe(cut);
  });
});

describe('MenubarElement a11y — submenu open/close (recursive)', () => {
  it('ArrowRight on a submenu-owning item opens the submenu and focuses its first item', async () => {
    const { doc1, fileItem, newItem, openRecent } = mount();
    key(fileItem, 'ArrowDown'); // open File, focus New
    key(newItem, 'ArrowDown'); // move highlight to Open Recent
    expect(document.activeElement).toBe(openRecent);
    key(openRecent, 'ArrowRight'); // open submenu
    expect(openRecent.getAttribute('aria-expanded')).toBe('true');
    await expect.poll(() => document.activeElement).toBe(doc1);
    // the parent level's own expanded state is untouched — only the submenu opened
    expect(fileItem.getAttribute('aria-expanded')).toBe('true');
  });

  it('Enter/Space on a submenu-owning item also opens the submenu (not activation)', () => {
    const { fileItem, newItem, onSelect, openRecent } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown');
    key(openRecent, 'Enter');
    expect(openRecent.getAttribute('aria-expanded')).toBe('true');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('ArrowLeft on an item inside an open submenu closes ONE level and returns focus to the owning item', async () => {
    const { doc1, fileItem, newItem, openRecent } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown');
    key(openRecent, 'ArrowRight');
    await expect.poll(() => document.activeElement).toBe(doc1);

    key(doc1, 'ArrowLeft');
    expect(openRecent.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(openRecent);
    // the parent (File) dropdown itself must still be open — only one level closed
    expect(fileItem.getAttribute('aria-expanded')).toBe('true');
  });

  it('Escape closes ONE level at a time: submenu first, then the top-level dropdown', async () => {
    const { doc1, fileItem, newItem, openRecent } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown');
    key(openRecent, 'ArrowRight');
    await expect.poll(() => document.activeElement).toBe(doc1);

    key(doc1, 'Escape');
    expect(openRecent.getAttribute('aria-expanded')).toBe('false');
    expect(fileItem.getAttribute('aria-expanded')).toBe('true'); // one level only
    expect(document.activeElement).toBe(openRecent);

    key(openRecent, 'Escape');
    expect(fileItem.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(fileItem);
  });

  it('activating a leaf item deep in a submenu closes the ENTIRE tree and restores focus to the top-level item', () => {
    const { doc2, fileItem, newItem, onSelect, openRecent } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown');
    key(openRecent, 'ArrowRight');
    key(document.activeElement as HTMLElement, 'ArrowDown'); // move to doc2
    expect(document.activeElement).toBe(doc2);
    key(doc2, 'Enter');
    expect(onSelect).toHaveBeenCalledWith('doc2.txt');
    expect(openRecent.getAttribute('aria-expanded')).toBe('false');
    expect(fileItem.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(fileItem);
  });

  it('closes after activating a leaf item with a pointer click, restoring focus to the top item', () => {
    const { fileItem, newItem, onSelect } = mount();
    fileItem.click();
    newItem.click();
    expect(onSelect).toHaveBeenCalledWith('New');
    expect(fileItem.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(fileItem);
  });
});

describe('MenubarElement a11y — disabled items', () => {
  it('a disabled item carries aria-disabled, never the native disabled attribute', () => {
    const { print } = mount();
    expect(print.getAttribute('aria-disabled')).toBe('true');
    expect(print.hasAttribute('disabled')).toBe(false);
  });

  it('a disabled item stays in the roving-tabindex sequence (focusable/discoverable)', () => {
    const { fileItem, newItem, openRecent, print } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown'); // Open Recent
    key(openRecent, 'ArrowDown'); // Print — disabled, but still reachable
    expect(document.activeElement).toBe(print);
  });

  it('Enter/Space on a disabled item does not activate it', () => {
    const { fileItem, newItem, onSelect, openRecent, print } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown');
    key(openRecent, 'ArrowDown');
    expect(document.activeElement).toBe(print);
    key(print, 'Enter');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('a pointer click on a disabled item does not activate it', () => {
    const { fileItem, onSelect, print } = mount();
    fileItem.click();
    print.click();
    expect(onSelect).not.toHaveBeenCalledWith('Print');
  });
});

describe('MenubarElement a11y — Escape and Tab at the top-level dropdown', () => {
  it('Escape at depth 0 closes the dropdown and keeps focus on the SAME top item (no lateral move)', () => {
    const { fileItem, newItem } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'Escape');
    expect(fileItem.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(fileItem);
  });

  it('Tab closes the whole open tree (dismiss-before-leaving), and does not preventDefault', async () => {
    const { doc1, fileItem, newItem, openRecent } = mount();
    key(fileItem, 'ArrowDown');
    key(newItem, 'ArrowDown');
    key(openRecent, 'ArrowRight');
    await expect.poll(() => document.activeElement).toBe(doc1);
    const event = key(doc1, 'Tab');
    expect(fileItem.getAttribute('aria-expanded')).toBe('false');
    expect(openRecent.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(fileItem);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('MenubarElement a11y — outside pointer close', () => {
  it('closes the open menu on an outside pointerdown without stealing focus back', async () => {
    const { fileItem, newItem } = mount();
    const outside = document.createElement('button');
    document.body.append(outside);
    key(fileItem, 'ArrowDown');
    await expect.poll(() => document.activeElement).toBe(newItem);
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(fileItem.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).not.toBe(fileItem);
  });
});

describe('MenubarElement a11y — hover follows highlight within an open level', () => {
  it('hovering an item in an open level highlights AND focuses it', async () => {
    const { fileItem, newItem, print } = mount();
    key(fileItem, 'ArrowDown');
    await expect.poll(() => document.activeElement).toBe(newItem);
    print.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: 1 }));
    expect(print.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(print);
  });
});

describe('MenubarElement a11y — reconnect resync', () => {
  it('resets to fully closed after a disconnect while open, and opens correctly on the next interaction', async () => {
    const { el, fileItem, newItem } = mount();
    key(fileItem, 'ArrowDown');
    await expect.poll(() => document.activeElement).toBe(newItem);

    el.remove();
    document.body.append(el);

    const reFile = el.querySelector<HTMLElement>('[data-menubar-item]')!;
    expect(reFile.getAttribute('aria-expanded')).toBe('false');
    key(reFile, 'ArrowDown');
    expect(reFile.getAttribute('aria-expanded')).toBe('true');
  });
});

// A click on non-item content inside a dropdown (a separator, a label, padding) is on no item: it must
// not close the menu, or re-open it and reset the highlight to the first item.
describe('MenubarElement — a click on non-item content inside an open dropdown', () => {
  it('keeps the menu open and the highlighted item highlighted', () => {
    const el = document.createElement('sb-menubar') as MenubarElement;
    el.innerHTML = `<button data-menubar-item>File</button><div data-menu-content>
      <button data-menu-item>New</button><hr data-sep><button data-menu-item>Open</button></div>`;
    document.body.append(el);
    const top = el.querySelector<HTMLElement>('[data-menubar-item]')!;
    const [newItem, openItem] = Array.from(el.querySelectorAll<HTMLElement>('[data-menu-item]'));
    top.click(); // open File
    expect(top.getAttribute('aria-expanded')).toBe('true');
    openItem!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: 1 }));
    expect(openItem!.hasAttribute('data-highlighted')).toBe(true);

    el.querySelector<HTMLElement>('[data-sep]')!.click();

    expect(top.getAttribute('aria-expanded')).toBe('true');
    expect(openItem!.hasAttribute('data-highlighted')).toBe(true);
    expect(newItem!.hasAttribute('data-highlighted')).toBe(false);
  });
});

describe('MenubarElement a11y — grouped items', () => {
  const markup = `<button data-menubar-item>File</button><div data-menu-content>
    <div role="group"><button data-menu-item>New</button><button data-menu-item>Open</button></div>
    <hr>
    <div role="group">
      <button data-menu-item>Recent</button><div data-menu-content>
        <div role="group"><button data-menu-item>a.txt</button></div>
        <div role="group"><button data-menu-item>b.txt</button></div>
      </div>
    </div>
  </div>`;

  function mountGrouped(): (text: string) => HTMLElement {
    const el = document.createElement('sb-menubar');
    el.innerHTML = markup;
    document.body.append(el);
    const items = [...el.querySelectorAll<HTMLElement>('[data-menubar-item], [data-menu-item]')];
    return (text) => items.find((item) => item.firstChild!.textContent!.trim() === text)!;
  }

  it('gives grouped items roles at every level', () => {
    const $ = mountGrouped();
    for (const text of ['New', 'Open', 'Recent', 'a.txt', 'b.txt']) {
      expect($(text).getAttribute('role'), text).toBe('menuitem');
      expect($(text).getAttribute('tabindex'), text).toBe('-1');
    }
  });

  it('arrows across groups without leaking between levels', async () => {
    const $ = mountGrouped();
    key($('File'), 'ArrowDown');
    // The last press stays on the level's last item.
    for (const text of ['Open', 'Recent', 'Recent']) {
      key(document.activeElement as HTMLElement, 'ArrowDown');
      expect(document.activeElement).toBe($(text));
    }
    key($('Recent'), 'ArrowRight');
    await expect.poll(() => document.activeElement).toBe($('a.txt'));
    for (const text of ['b.txt', 'b.txt']) {
      key(document.activeElement as HTMLElement, 'ArrowDown');
      expect(document.activeElement).toBe($(text));
    }
  });
});

describe('MenubarElement a11y — an owner and its popup wrapped for layout', () => {
  it('works at both levels and gives a wrapper without a role role=none', async () => {
    const el = document.createElement('sb-menubar');
    el.innerHTML = `
      <li><button data-menubar-item>File</button>
        <ul data-menu-content>
          <li><button data-menu-item>Recent</button>
            <div data-menu-content><button data-menu-item>a.txt</button></div></li>
        </ul></li>
      <div role="group"><button data-menubar-item>Edit</button>
        <div data-menu-content><button data-menu-item>Cut</button></div></div>`;
    document.body.append(el);
    const [file, edit] = [...el.querySelectorAll<HTMLElement>('[data-menubar-item]')];
    const [recent, doc, cut] = [...el.querySelectorAll<HTMLElement>('[data-menu-item]')];
    expect(file!.parentElement!.getAttribute('role')).toBe('none');
    expect(recent!.parentElement!.getAttribute('role')).toBe('none');
    expect(edit!.parentElement!.getAttribute('role')).toBe('group');
    expect(el.getAttribute('role')).toBe('menubar');

    key(file!, 'ArrowRight');
    expect(document.activeElement).toBe(edit);
    key(edit!, 'ArrowDown');
    await expect.poll(() => document.activeElement).toBe(cut);
    key(cut!, 'ArrowRight');
    await expect.poll(() => document.activeElement).toBe(recent);
    key(recent!, 'ArrowRight');
    await expect.poll(() => document.activeElement).toBe(doc);
    key(doc!, 'ArrowLeft');
    expect(document.activeElement).toBe(recent);
  });
});
