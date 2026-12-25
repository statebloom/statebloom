// Submenus of the dropdown menu, driven with real input in each engine.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineMenu } from './menu-element.js';

beforeAll(() => defineMenu());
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
  // The trigger sits mid-viewport with narrow popups, so a submenu fits on either side.
  document.body.innerHTML = `<sb-menu dir="${dir}" style="position:fixed;top:20px;left:170px">
    <button type="button" data-menu-trigger>Actions</button>
    <div data-menu-content style="margin:0;width:80px">
      <button type="button" data-menu-item>Rename</button>
      <button type="button" data-menu-item>Share</button>
      <div data-menu-content style="margin:0;width:80px"><button type="button" data-menu-item>Email</button></div>
    </div>
  </sb-menu>`;
  const trigger = document.querySelector<HTMLElement>('[data-menu-trigger]')!;
  const [rename, share, email] = [
    ...document.querySelectorAll<HTMLElement>('[data-menu-item]'),
  ] as [HTMLElement, HTMLElement, HTMLElement];
  const submenu = share.nextElementSibling as HTMLElement;
  email.addEventListener('click', () => chosen('Email'));
  const focused = (element: Element): Promise<void> =>
    vi.waitFor(() => expect(document.activeElement).toBe(element));
  return { chosen, email, focused, rename, share, submenu, trigger };
}

describe('menu submenus with real input', () => {
  it('a click opens a submenu and a click in it runs the item and closes', async () => {
    const { trigger, share, email, submenu, chosen, focused } = mount();
    await userEvent.click(trigger);
    await userEvent.click(share);
    await focused(email);
    await userEvent.click(email);
    await focused(trigger);
    expect(submenu.checkVisibility()).toBe(false);
    expect(chosen).toHaveBeenCalledExactlyOnceWith('Email');
  });

  it('a key pressed right after the one that opened the submenu acts in it', async () => {
    const { trigger, share, chosen, focused } = mount();
    trigger.focus();
    await userEvent.keyboard('{Enter}{ArrowDown}');
    await focused(share);
    await userEvent.keyboard('{ArrowRight}{Enter}');
    await focused(trigger);
    expect(chosen).toHaveBeenCalledExactlyOnceWith('Email');
  });

  it('hovering an owner highlights it without opening', async () => {
    const { trigger, share, submenu, focused } = mount();
    await userEvent.click(trigger);
    await userEvent.hover(share);
    await focused(share);
    expect(submenu.checkVisibility()).toBe(false);
  });

  it.each(['ltr', 'rtl'])('%s: the submenu opens toward the inline end', async (dir) => {
    const { trigger, share, email, focused } = mount(dir);
    trigger.focus();
    await userEvent.keyboard('{Enter}{ArrowDown}');
    await focused(share);
    await userEvent.keyboard(dir === 'rtl' ? '{ArrowLeft}' : '{ArrowRight}');
    await focused(email);
    await vi.waitFor(() => {
      const owner = share.getBoundingClientRect();
      const item = email.getBoundingClientRect();
      if (dir === 'rtl') expect(item.right).toBeLessThanOrEqual(owner.left + 1);
      else expect(item.left).toBeGreaterThanOrEqual(owner.right - 1);
    });
  });
});
