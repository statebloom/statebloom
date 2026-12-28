// Documented interactions of the menubar, driven with real input in each engine.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineMenubar } from './menubar-element.js';

beforeAll(() => {
  defineMenubar();
});
afterEach(async () => {
  document.body.replaceChildren();
  // Park the pointer, so that the next test starts with a move onto an item.
  const corner = document.createElement('div');
  document.body.append(corner);
  corner.style.cssText = 'position:fixed;right:0;bottom:0;width:4px;height:4px';
  await userEvent.hover(corner);
  corner.remove();
});

function mount(dir = 'ltr') {
  const chosen = vi.fn();
  document.body.innerHTML = `<sb-menubar dir="${dir}" aria-label="Document">
    <button type="button" data-menubar-item>File</button><div data-menu-content>
      <button type="button" data-menu-item>New</button>
      <button type="button" data-menu-item>Recent</button><div data-menu-content><button type="button" data-menu-item>Budget</button></div>
    </div>
    <button type="button" data-menubar-item>Edit</button><div data-menu-content>
      <button type="button" data-menu-item>Undo</button>
      <button type="button" data-menu-item>Redo</button>
    </div>
  </sb-menubar>`;
  const [file, edit] = [...document.querySelectorAll<HTMLElement>('[data-menubar-item]')];
  const item = (label: string): HTMLElement =>
    [...document.querySelectorAll<HTMLElement>('[data-menu-item]')].find((element) =>
      element.textContent!.trim().startsWith(label)
    )!;
  item('New').addEventListener('click', () => chosen('New'));
  const focused = (element: Element): Promise<void> =>
    vi.waitFor(() => expect(document.activeElement).toBe(element));
  const open = (element: HTMLElement, value: boolean): Promise<void> =>
    vi.waitFor(() => expect(element.getAttribute('aria-expanded')).toBe(String(value)));
  return { file: file!, edit: edit!, item, chosen, focused, open };
}

describe('menubar with real input', () => {
  it('arrows, Home and End move between menubar items', async () => {
    const { file, edit, focused } = mount();
    file.focus();
    await userEvent.keyboard('{ArrowRight}');
    await focused(edit);
    await userEvent.keyboard('{ArrowRight}');
    await focused(file);
    await userEvent.keyboard('{End}');
    await focused(edit);
    await userEvent.keyboard('{Home}');
    await focused(file);
    expect(edit.tabIndex).toBe(-1);
  });

  it('swaps the horizontal arrows in right-to-left', async () => {
    const { file, edit, focused } = mount('rtl');
    file.focus();
    await userEvent.keyboard('{ArrowLeft}');
    await focused(edit);
  });

  it.each(['{Enter}', ' '])('%j on a button that owns a submenu opens it once', async (key) => {
    const { file, item, focused, open } = mount();
    file.focus();
    await userEvent.keyboard(key);
    await focused(item('New'));
    await userEvent.keyboard('{ArrowDown}');
    await focused(item('Recent'));
    await userEvent.keyboard(key);
    await focused(item('Budget'));
    await open(item('Recent'), true);
    await open(file, true);
  });

  it('opens a menu and a submenu from the keyboard, and Escape steps back out', async () => {
    const { file, item, focused, open } = mount();
    file.focus();
    await userEvent.keyboard('{Enter}');
    await focused(item('New'));
    await userEvent.keyboard('{ArrowDown}{ArrowRight}');
    await focused(item('Budget'));
    await userEvent.keyboard('{ArrowLeft}');
    await focused(item('Recent'));
    await userEvent.keyboard('{Escape}');
    await focused(file);
    await open(file, false);
  });

  it('Arrow Up opens on the last item, and Arrow Right moves to the next menu', async () => {
    const { file, edit, item, focused, open } = mount();
    edit.focus();
    await userEvent.keyboard('{ArrowUp}');
    await focused(item('Redo'));
    await userEvent.keyboard('{ArrowRight}');
    await open(file, true);
    await focused(item('New'));
  });

  it('a click opens a menu and a click on an item runs it and closes', async () => {
    const { file, item, chosen, open } = mount();
    await userEvent.click(file);
    await open(file, true);
    await userEvent.click(item('New'));
    await open(file, false);
    expect(chosen).toHaveBeenCalledExactlyOnceWith('New');
  });

  it('a second click on a menubar item closes its menu and keeps focus there (#928)', async () => {
    const { file, item, focused, open } = mount();
    await userEvent.click(file);
    await focused(item('New'));
    await userEvent.click(file);
    await open(file, false);
    expect(document.activeElement).toBe(file);
    await userEvent.click(file);
    await open(file, true);
  });

  it('a click on another menubar item switches to its menu, and the next click closes it (#928)', async () => {
    const { file, edit, open } = mount();
    await userEvent.click(file);
    // The pointer moves onto the item first, which opens the menu already.
    await userEvent.click(edit);
    await open(edit, true);
    await open(file, false);
    await userEvent.click(edit);
    await open(edit, false);
    expect(document.activeElement).toBe(edit);
  });

  it('a click closes a menu that the keyboard opened, also after hovering its item earlier (#928)', async () => {
    const { file, edit, open } = mount();
    await userEvent.click(file);
    await userEvent.hover(edit);
    await open(edit, true);
    await userEvent.keyboard('{Escape}{ArrowDown}');
    await open(edit, true);
    await userEvent.click(edit);
    await open(edit, false);
    expect(document.activeElement).toBe(edit);
  });

  it.each([' ', '{ArrowDown}'])('%j opens a menu on its first item', async (key) => {
    const { file, item, focused } = mount();
    file.focus();
    await userEvent.keyboard(key);
    await focused(item('New'));
  });

  it('typing and Home and End move within a menu, stopping at the ends', async () => {
    const { edit, item, focused } = mount();
    edit.focus();
    await userEvent.keyboard('{Enter}');
    await focused(item('Undo'));
    await userEvent.keyboard('r');
    await focused(item('Redo'));
    await userEvent.keyboard('{ArrowDown}');
    await focused(item('Redo'));
    await userEvent.keyboard('{Home}');
    await focused(item('Undo'));
    await userEvent.keyboard('{ArrowUp}');
    await focused(item('Undo'));
    await userEvent.keyboard('{End}');
    await focused(item('Redo'));
  });

  it('a disabled item does nothing from the keyboard or the pointer', async () => {
    const { edit, item, chosen, focused, open } = mount();
    const redo = item('Redo');
    redo.setAttribute('aria-disabled', 'true');
    redo.addEventListener('click', () => chosen('Redo'));
    edit.focus();
    await userEvent.keyboard('{ArrowUp}');
    await focused(redo);
    await userEvent.keyboard('{Enter} ');
    await userEvent.click(redo, { force: true });
    await open(edit, true);
    expect(chosen).not.toHaveBeenCalled();
  });

  it.each(['{Enter}', ' '])(
    '%j on a top item with no menu runs it once per press, unless it is disabled',
    async (key) => {
      document.body.innerHTML = `<sb-menubar aria-label="Document">
        <button type="button" data-menubar-item>Help</button>
        <button type="button" data-menubar-item aria-disabled="true">Share</button>
      </sb-menubar>`;
      const [help, share] = [...document.querySelectorAll<HTMLElement>('[data-menubar-item]')];
      const chosen = vi.fn();
      help!.addEventListener('click', () => chosen('Help'));
      share!.addEventListener('click', () => chosen('Share'));
      help!.focus();
      await userEvent.keyboard(key);
      expect(chosen.mock.calls).toEqual([['Help']]);
      await userEvent.keyboard(key);
      expect(chosen).toHaveBeenCalledTimes(2);
      // Held down, the key auto-repeats: still one activation.
      await userEvent.keyboard(key === ' ' ? '[Space>3/]' : '{Enter>3/}');
      expect(chosen).toHaveBeenCalledTimes(3);
      await userEvent.keyboard('{ArrowRight}');
      expect(document.activeElement).toBe(share);
      await userEvent.keyboard(key);
      expect(chosen).toHaveBeenCalledTimes(3);
    }
  );

  it('swaps the submenu arrows in right-to-left', async () => {
    const { file, item, focused } = mount('rtl');
    file.focus();
    await userEvent.keyboard('{Enter}');
    await focused(item('New'));
    await userEvent.keyboard('{ArrowDown}{ArrowLeft}');
    await focused(item('Budget'));
    await userEvent.keyboard('{ArrowRight}');
    await focused(item('Recent'));
  });

  it('a press on a separator or padding keeps focus in the menus, so the keys still work', async () => {
    const { file, item, focused, open } = mount();
    const submenu = item('Recent').nextElementSibling as HTMLElement;
    item('New').insertAdjacentHTML('afterend', '<hr style="height:10px">');
    submenu.style.padding = '20px';
    await userEvent.click(file);
    await focused(item('New'));
    await userEvent.click(document.querySelector('hr')!);
    expect(document.activeElement).toBe(item('New'));
    await userEvent.keyboard('{ArrowDown}{ArrowRight}');
    await focused(item('Budget'));
    await userEvent.click(submenu, { position: { x: 5, y: 5 } });
    expect(document.activeElement).toBe(item('Budget'));
    await userEvent.keyboard('{Escape}');
    await focused(item('Recent'));
    await open(file, true);
  });

  it('a press on a control in a popup still reaches it', async () => {
    const { file, item, focused } = mount();
    item('New').insertAdjacentHTML(
      'afterend',
      `<input aria-label="Filter"><div class="shadow"></div><p contenteditable>Note</p>`
    );
    const shadow = document.querySelector('.shadow')!.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<input aria-label="Shadow">';
    await userEvent.click(file);
    await focused(item('New'));
    for (const selector of ['input', '[contenteditable]']) {
      const control = document.querySelector(selector)!;
      await userEvent.click(control);
      await focused(control);
    }
    await userEvent.click(shadow.querySelector('input')!);
    await vi.waitFor(() => expect(shadow.activeElement).toBe(shadow.querySelector('input')));
  });

  // The control's keydown bubbles on to the menubar, which must not act on it a second time.
  it.each(['{ArrowDown}', '{ArrowUp}', '{Enter}', ' '])(
    '%j handled by a control in a popup is that control’s key alone',
    async (key) => {
      const { file, item, chosen, focused, open } = mount();
      item('New').insertAdjacentHTML('afterend', '<button type="button" class="own">Own</button>');
      const control = document.querySelector<HTMLElement>('.own')!;
      const handled = vi.fn((event: Event) => event.preventDefault());
      control.addEventListener('keydown', handled);
      file.focus();
      await userEvent.keyboard('{Enter}');
      await focused(item('New'));
      control.focus();
      await userEvent.keyboard(key);
      expect(handled).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(control);
      await open(file, true);
      expect(item('New').hasAttribute('data-highlighted')).toBe(true);
      expect(chosen).not.toHaveBeenCalled();
    }
  );

  it('is one tab stop, and Tab closes the open menu and moves on', async () => {
    const { file, edit, item, focused, open } = mount();
    const bar = file.parentElement!;
    const before = document.createElement('input');
    const after = document.createElement('input');
    bar.before(before);
    bar.after(after);
    before.focus();
    await userEvent.tab();
    await focused(file);
    await userEvent.tab();
    await focused(after);
    await userEvent.tab({ shift: true });
    await focused(file);
    await userEvent.keyboard('{ArrowRight}{Enter}');
    await focused(item('Undo'));
    await userEvent.tab();
    await open(edit, false);
    await focused(after);
  });
});
