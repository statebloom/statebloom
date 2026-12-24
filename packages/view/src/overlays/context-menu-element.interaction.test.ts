// Documented interactions of the context menu, driven with real input in each engine.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { defineContextMenu } from './context-menu-element.js';

beforeAll(() => defineContextMenu());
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
  document.body.innerHTML = `<sb-context-menu><div data-context-menu-trigger>report.pdf</div><div data-context-menu-content>
    <button type="button" data-context-menu-item>Open</button>
    <button type="button" data-context-menu-item>Rename</button>
    <button type="button" data-context-menu-item aria-disabled="true">Delete</button>
  </div></sb-context-menu>`;
  const target = document.querySelector<HTMLElement>('[data-context-menu-trigger]')!;
  const content = document.querySelector<HTMLElement>('[data-context-menu-content]')!;
  const [first, second, last] = [
    ...document.querySelectorAll<HTMLButtonElement>('[data-context-menu-item]'),
  ];
  for (const item of [first!, second!, last!]) {
    item.addEventListener('click', () => chosen(item.textContent));
  }
  const open = (value: boolean): Promise<void> =>
    vi.waitFor(() => expect(content.checkVisibility({ visibilityProperty: true })).toBe(value));
  const focused = (element: Element): Promise<void> =>
    vi.waitFor(() => expect(document.activeElement).toBe(element));
  return {
    target,
    first: first!,
    second: second!,
    last: last!,
    chosen,
    open,
    focused,
  };
}

describe('context menu with real input', () => {
  it('a right click opens it and a click on an item runs it and closes', async () => {
    const { target, second, chosen, open } = mount();
    await open(false);
    await userEvent.click(target, { button: 'right' });
    await open(true);
    await userEvent.click(second);
    await open(false);
    expect(chosen).toHaveBeenCalledExactlyOnceWith('Rename');
  });

  it.each(['{Enter}', ' ', '{Shift>}{F10}{/Shift}', '{ContextMenu}'])(
    '%j opens it from the focused target',
    async (key) => {
      const { target, first, open, focused } = mount();
      target.focus();
      await userEvent.keyboard(key);
      await open(true);
      await focused(first);
    }
  );

  it('a row with a link keeps its semantics; keyboard, click and its menu button open the menu', async () => {
    document.body.innerHTML = `<sb-context-menu><table><tbody>
      <tr data-context-menu-trigger>
        <td style="padding:20px">report.pdf</td>
        <td><a href="#report">Preview</a> <button type="button" aria-haspopup="menu">Actions</button></td>
      </tr></tbody></table>
      <div data-context-menu-content><button type="button" data-context-menu-item>Open</button></div>
    </sb-context-menu>`;
    const row = page.getByRole('row', { name: 'report.pdf Preview Actions' });
    const menu = page.getByRole('menu');
    const actions = row.getByRole('button', { name: 'Actions' });
    actions.element().addEventListener('click', () => {
      document.querySelector('sb-context-menu')!.show();
    });
    await expect.element(row.getByRole('link', { name: 'Preview' })).toBeVisible();

    const openers = [
      () => userEvent.keyboard('{Enter}'),
      () => userEvent.keyboard(' '),
      () => userEvent.keyboard('{Shift>}{F10}{/Shift}'),
      () => userEvent.keyboard('{ContextMenu}'),
      () => userEvent.click(row.getByText('report.pdf')),
      () => userEvent.click(row.getByText('report.pdf'), { button: 'right' }),
      () => userEvent.click(actions),
    ];
    (row.element() as HTMLElement).focus();
    for (const openMenu of openers) {
      await openMenu();
      await expect.element(menu).toBeVisible();
      await expect.element(page.getByRole('menuitem', { name: 'Open' })).toHaveFocus();
      await userEvent.keyboard('{Escape}');
      await expect.element(menu).not.toBeInTheDocument();
      await expect.element(row).toHaveFocus();
    }
  });

  it('a link trigger follows the link on Enter and click; the menu keys and right click open it', async () => {
    document.body.innerHTML = `<sb-context-menu><a href="#followed" data-context-menu-trigger>report.pdf</a>
      <div data-context-menu-content><button type="button" data-context-menu-item>Open</button></div>
    </sb-context-menu>`;
    const link = document.querySelector<HTMLAnchorElement>('a')!;
    const menu = page.getByRole('menu');
    const before = location.href;
    try {
      for (const follow of [() => userEvent.keyboard('{Enter}'), () => userEvent.click(link)]) {
        history.replaceState(null, '', before);
        link.focus();
        await follow();
        await vi.waitFor(() => expect(location.hash).toBe('#followed'));
        await expect.element(menu).not.toBeInTheDocument();
      }
      for (const openMenu of [
        () => userEvent.keyboard('{Shift>}{F10}{/Shift}'),
        () => userEvent.keyboard('{ContextMenu}'),
        () => userEvent.click(link, { button: 'right' }),
      ]) {
        link.focus();
        await openMenu();
        await expect.element(menu).toBeVisible();
        await userEvent.keyboard('{Escape}');
        await expect.element(menu).not.toBeInTheDocument();
      }
    } finally {
      history.replaceState(null, '', before);
    }
  });

  it('a click on a label inside the target acts on its control only', async () => {
    document.body.innerHTML = `<sb-context-menu><div data-context-menu-trigger>
      report.pdf <label for="pin">Pin</label> <input type="checkbox" id="pin">
      <label><input type="checkbox"> <span>Star</span></label></div>
      <div data-context-menu-content><button type="button" data-context-menu-item>Open</button></div>
    </sb-context-menu>`;
    for (const name of ['Pin', 'Star']) {
      await userEvent.click(page.getByText(name, { exact: true }));
      await expect.element(page.getByRole('checkbox', { name })).toBeChecked();
      await expect.element(page.getByRole('menu')).not.toBeInTheDocument();
    }
  });

  it('arrows, Home, End and typing move; Escape returns focus to the target', async () => {
    const { target, first, second, last, open, focused } = mount();
    target.focus();
    await userEvent.keyboard('{Enter}');
    await focused(first);
    await userEvent.keyboard('{ArrowUp}');
    await focused(first);
    await userEvent.keyboard('{ArrowDown}');
    await focused(second);
    await userEvent.keyboard('{End}');
    await focused(last);
    await userEvent.keyboard('{Home}');
    await focused(first);
    await userEvent.keyboard('r');
    await focused(second);
    await userEvent.keyboard('{Escape}');
    await open(false);
    await focused(target);
  });

  it('a button click opens it with show(), Escape returns to the target, and it reopens', async () => {
    const { target, first, open, focused } = mount();
    const menu = document.querySelector('sb-context-menu')!;
    const kebab = document.createElement('button');
    kebab.textContent = 'Actions';
    kebab.addEventListener('click', () => menu.show());
    document.body.append(kebab);
    for (let time = 0; time < 2; time += 1) {
      await userEvent.click(kebab);
      await open(true);
      await focused(first);
      expect(target.getAttribute('aria-expanded')).toBe('true');
      await userEvent.keyboard('{Escape}');
      await open(false);
      await focused(target);
      expect(target.getAttribute('aria-expanded')).toBe('false');
    }
  });

  it('Tab closes it and moves on from the target', async () => {
    const { target, open, focused } = mount();
    const after = document.createElement('input');
    document.body.append(after);
    target.focus();
    await userEvent.keyboard('{Enter}');
    await open(true);
    await userEvent.tab();
    await open(false);
    await focused(after);
  });

  it('a disabled item does nothing from the keyboard or the pointer', async () => {
    const { target, last, chosen, open, focused } = mount();
    target.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{End}');
    await focused(last);
    await userEvent.keyboard('{ArrowDown}');
    await focused(last);
    await userEvent.keyboard('{Enter} ');
    await userEvent.click(last, { force: true });
    await open(true);
    expect(chosen).not.toHaveBeenCalled();
  });
});
