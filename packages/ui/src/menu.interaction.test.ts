// Documented interactions of a menu, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineMenu } from '@statebloom/view/overlays';
import { between } from './tab.test.support.js';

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

function mount() {
  const chosen = vi.fn();
  document.body.innerHTML = `<sb-menu><button type="button" data-menu-trigger>Actions</button><div data-menu-content>
    <button type="button" data-menu-item>Rename</button>
    <button type="button" data-menu-item>Duplicate</button>
    <button type="button" data-menu-item aria-disabled="true">Archive</button>
  </div></sb-menu>`;
  const trigger = document.querySelector<HTMLButtonElement>('[data-menu-trigger]')!;
  const [rename, duplicate, archive] = [
    ...document.querySelectorAll<HTMLButtonElement>('[data-menu-item]'),
  ];
  for (const item of [rename!, duplicate!, archive!]) {
    item.addEventListener('click', () => chosen(item.textContent));
  }
  const open = (value: boolean): Promise<void> =>
    vi.waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe(String(value)));
  const focused = (element: Element): Promise<void> =>
    vi.waitFor(() => expect(document.activeElement).toBe(element));
  return {
    trigger,
    rename: rename!,
    duplicate: duplicate!,
    archive: archive!,
    chosen,
    open,
    focused,
  };
}

describe('menu with real input', () => {
  it('a click opens it and a click on an item runs the item and closes', async () => {
    const { trigger, duplicate, chosen, open } = mount();
    await userEvent.click(trigger);
    await open(true);
    await userEvent.click(duplicate);
    await open(false);
    expect(chosen).toHaveBeenCalledExactlyOnceWith('Duplicate');
  });

  it.each(['{Enter}', ' ', '{ArrowDown}'])('%j opens it on the first item', async (key) => {
    const { trigger, rename, open, focused } = mount();
    trigger.focus();
    await userEvent.keyboard(key);
    await open(true);
    await focused(rename);
  });

  it('Arrow Up opens on the last item; arrows, Home, End and typing move', async () => {
    const { trigger, rename, duplicate, archive, focused } = mount();
    trigger.focus();
    await userEvent.keyboard('{ArrowUp}');
    await focused(archive);
    await userEvent.keyboard('{Home}');
    await focused(rename);
    await userEvent.keyboard('{ArrowUp}');
    await focused(rename);
    await userEvent.keyboard('{ArrowDown}');
    await focused(duplicate);
    await userEvent.keyboard('{End}');
    await focused(archive);
    await userEvent.keyboard('r');
    await focused(rename);
  });

  it('Escape closes it and returns focus, and Tab closes it and moves on', async () => {
    const { trigger, open, focused } = mount();
    const { after } = between(document.querySelector('sb-menu')!);
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await open(true);
    await userEvent.keyboard('{Escape}');
    await open(false);
    await focused(trigger);
    await userEvent.keyboard('{Enter}');
    await open(true);
    await userEvent.tab();
    await open(false);
    await focused(after);
  });

  it('a disabled item does nothing from the keyboard or the pointer', async () => {
    const { trigger, archive, chosen, open, focused } = mount();
    trigger.focus();
    await userEvent.keyboard('{ArrowUp}');
    await focused(archive);
    await userEvent.keyboard('{Enter} ');
    await userEvent.click(archive, { force: true });
    await open(true);
    expect(chosen).not.toHaveBeenCalled();
  });

  it('typing a letter again cycles through the matching items', async () => {
    const { trigger, rename, duplicate, focused } = mount();
    duplicate.textContent = 'Reveal';
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await focused(rename);
    await userEvent.keyboard('r');
    await focused(duplicate);
    await userEvent.keyboard('r');
    await focused(rename);
  });

  it.each(['menuitemcheckbox', 'menuitemradio'])(
    'Enter, Space and a click run a %s item and keep the menu open',
    async (role) => {
      document.body.innerHTML = `<sb-menu><button type="button" data-menu-trigger>View</button><div data-menu-content>
        <button type="button" data-menu-item role="${role}" aria-checked="false">Grid</button></div></sb-menu>`;
      const trigger = document.querySelector<HTMLButtonElement>('[data-menu-trigger]')!;
      const item = document.querySelector<HTMLButtonElement>('[data-menu-item]')!;
      const run = vi.fn();
      item.addEventListener('click', run);
      trigger.focus();
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(document.activeElement).toBe(item));
      await userEvent.keyboard('{Enter}');
      await userEvent.keyboard(' ');
      await userEvent.click(item);
      expect(run).toHaveBeenCalledTimes(3);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
    }
  );
});
