// `<sb-reorder-list>` in a real engine: the menu, the keys, what is announced, and where the focus is when
// the page moves, rewrites or replaces the items. Each list here belongs to the test, which shows the new
// order as an application would.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { unmountAnnouncer } from './announcer.js';
import { html } from './index.js';
import { messageLocale, provideMessages } from './messages.js';
import { defineToaster, toast } from './overlays/index.js';
import { pointerKind } from './pointer-kind.test.support.js';
import { render } from './render.js';
import { defineReorderList, reorderList, type ReorderListElement } from './reorder-list.js';
import { watchTints } from './reorder-tint.test.support.js';
import type { ItemMoveDetail } from './reorder-window.js';

beforeAll(() => {
  defineReorderList();
  defineToaster();
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  unmountAnnouncer();
});

const NAMES: Readonly<Record<string, string>> = {
  a: 'Apples',
  b: 'Bread',
  c: 'Cheese',
  d: 'Dates',
};

interface Mounted {
  readonly element: ReorderListElement;
  readonly list: HTMLElement;
  readonly moves: ItemMoveDetail[];
}

/** A plain page: markup, one listener, and the nodes moved by hand. */
function mount(ids = ['a', 'b', 'c'], answer: 'later' | 'now' = 'now'): Mounted {
  const host = document.createElement('div');
  const items = ids.map((id) => `<li data-reorder-list-item="${id}">${NAMES[id]}</li>`);
  host.innerHTML = `<sb-reorder-list><ul aria-label="Food">${items.join('')}</ul></sb-reorder-list>`;
  document.body.append(host);
  const element = host.querySelector('sb-reorder-list')!;
  const list = element.querySelector('ul')!;
  const moves: ItemMoveDetail[] = [];
  element.addEventListener('item-move', ({ detail }) => {
    moves.push(detail);
    if (answer === 'now') show(list, detail);
  });
  return { element, list, moves };
}

const itemOf = (list: Element, id: string): HTMLElement =>
  list.querySelector(`[data-reorder-list-item="${id}"]`)!;
const handleOf = (list: Element, id: string): HTMLButtonElement =>
  itemOf(list, id).querySelector('[data-reorder-list-handle]')!;
const orderOf = (list: Element): string =>
  [...list.children].map((item) => item.getAttribute('data-reorder-list-item')).join('');

/** What a page does with a move. */
function show(list: Element, { id, nextId }: ItemMoveDetail): void {
  list.insertBefore(itemOf(list, id), nextId == null ? null : itemOf(list, nextId));
}

const spoken = (): string =>
  document.querySelector('[data-sb-live-region="polite"]')?.textContent ?? '';
const mutationsSeen = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));
const item = (name: string) => page.getByRole('menuitem', { name });

describe('the handle', () => {
  it('is a menu button named after its item, and the author’s markup stays', () => {
    const { list } = mount();
    const handle = handleOf(list, 'a');
    expect(handle).toHaveAccessibleName('Reorder Apples');
    expect(handle).toHaveAttribute('aria-haspopup', 'menu');
    expect(handle).toHaveAttribute('aria-expanded', 'false');
    expect(handle).toHaveAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
    expect(itemOf(list, 'a').lastChild!.nodeValue).toBe('Apples');
    expect(itemOf(list, 'a').getAttributeNames()).toEqual(['data-reorder-list-item']);
    expect(page.getByRole('list', { name: 'Food' }).query()).toBe(list);
  });

  it('takes its name from the text without controls, and follows a change of it', async () => {
    const { list } = mount();
    itemOf(list, 'b').innerHTML = '<b>Rye</b>\n bread <button>Delete</button><i hidden>x</i>';
    await mutationsSeen();
    expect(handleOf(list, 'b')).toHaveAccessibleName('Reorder Rye bread');
    expect(itemOf(list, 'b').firstChild).toBe(handleOf(list, 'b'));
  });

  it('is before the text for a mouse and after it for a finger, and follows a change', async () => {
    const change = pointerKind(false);
    const { list } = mount();
    const { firstChild: first, lastChild: text } = itemOf(list, 'a');
    expect(first).toBe(handleOf(list, 'a'));
    change(true);
    expect([...itemOf(list, 'a').childNodes]).toEqual([text, first]);
    change(false);
    expect([...itemOf(list, 'a').childNodes]).toEqual([first, text]);
    change(true);
    const later = document.createElement('li');
    later.dataset.reorderListItem = 'd';
    later.textContent = 'Dates';
    list.append(later);
    await mutationsSeen();
    expect(later.lastChild).toBe(handleOf(list, 'd'));
  });

  it('has the position for a name when the item has no text', () => {
    const host = document.createElement('div');
    host.innerHTML =
      '<sb-reorder-list><ol><li data-reorder-list-item="x"><img alt=""></li></ol></sb-reorder-list>';
    document.body.append(host);
    expect(handleOf(host, 'x')).toHaveAccessibleName('Reorder 1');
  });

  it('asks `itemLabel` first', async () => {
    const { element, list } = mount();
    element.itemLabel = (id) => `item ${id}`;
    await element.updateComplete;
    expect(handleOf(list, 'c')).toHaveAccessibleName('Reorder item c');
  });

  it('is the author’s where there is one, with the name the author gave it', async () => {
    const host = document.createElement('div');
    const own = '<button type="button" hidden data-reorder-list-handle';
    host.innerHTML = `<sb-reorder-list><ul>
      <li data-reorder-list-item="a">${own}></button> Apples</li>
      <li data-reorder-list-item="b">${own} aria-label="Sort bread"></button> Bread</li>
      <li data-reorder-list-item="c">${own}>Move</button> Cheese</li>
      <li data-reorder-list-item="d">Dates</li>
    </ul></sb-reorder-list>`;
    document.body.append(host);
    expect(host.querySelectorAll('button')).toHaveLength(3);
    expect(host.querySelectorAll('button[hidden]')).toHaveLength(0);
    expect(handleOf(host, 'a')).toHaveAccessibleName('Reorder Apples');
    expect(handleOf(host, 'b')).toHaveAccessibleName('Sort bread');
    expect(handleOf(host, 'c')).toHaveAccessibleName('Move');
    // A framework that rewrites the class does not take the look away.
    handleOf(host, 'a').className = 'mine';
    await mutationsSeen();
    expect(handleOf(host, 'a').classList.length).toBeGreaterThan(1);
  });

  it('is not put on a fixed item, which does not count either', async () => {
    const { list, moves } = mount(['a', 'b']);
    const fixed = document.createElement('li');
    fixed.textContent = 'Total';
    list.append(fixed);
    await mutationsSeen();
    expect(fixed.outerHTML).toBe('<li>Total</li>');
    handleOf(list, 'b').focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(moves).toEqual([]);
  });

  it('comes with an item and goes into another list with it', async () => {
    const first = mount(['a', 'b']);
    const second = mount(['c']);
    const handle = handleOf(first.list, 'a');
    second.list.append(itemOf(first.list, 'a'));
    await mutationsSeen();
    expect(second.list.querySelectorAll('button')).toHaveLength(2);
    handle.focus();
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(orderOf(second.list)).toBe('ac');
    expect(first.moves).toEqual([]);
  });
});

describe('Alt with an arrow', () => {
  it('moves the item, keeps the focus on its handle and says where it is', async () => {
    const { list, moves } = mount();
    handleOf(list, 'a').focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(moves).toEqual([{ from: 0, id: 'a', nextId: 'c', previousId: 'b', to: 1 }]);
    expect(orderOf(list)).toBe('bac');
    await vi.waitFor(() => expect(spoken()).toBe('Apples, moved to position 2 of 3'));
    expect(document.activeElement).toBe(handleOf(list, 'a'));

    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(moves[1]).toEqual({ from: 1, id: 'a', nextId: null, previousId: 'c', to: 2 });
    await vi.waitFor(() => expect(spoken()).toBe('Apples, moved to position 3 of 3'));
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(moves).toHaveLength(2);
    await vi.waitFor(() => expect(spoken()).toBe('Apples, position 3 of 3'));
  });

  it('means up and down from right to left too', async () => {
    const { element, list } = mount();
    element.parentElement!.dir = 'rtl';
    handleOf(list, 'b').focus();
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(orderOf(list)).toBe('bac');
  });

  it('is left alone in the controls of an item', async () => {
    const { list, moves } = mount();
    const input = document.createElement('input');
    itemOf(list, 'a').prepend(input);
    input.focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(moves).toEqual([]);
  });

  it('counts from the moves the page has not shown yet', async () => {
    const { list, moves } = mount(['a', 'b', 'c', 'd'], 'later');
    handleOf(list, 'a').focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{ArrowDown}{/Alt}');
    expect(moves.map(({ nextId, to }) => [to, nextId])).toEqual([
      [1, 'c'],
      [2, 'd'],
    ]);
    for (const move of moves) {
      show(list, move);
      await mutationsSeen();
    }
    expect(orderOf(list)).toBe('bcad');
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(moves[2]).toEqual({ from: 2, id: 'a', nextId: null, previousId: 'd', to: 3 });
  });
});

describe('the menu', () => {
  it('moves the item and gives the focus back to its handle', async () => {
    const { element, list, moves } = mount(['a', 'b', 'c', 'd']);
    await userEvent.click(handleOf(list, 'b'));
    const menu = page.getByRole('menu', { name: 'Reorder Bread' });
    await expect.element(menu).toBeVisible();
    expect(handleOf(list, 'b')).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(item('Move to bottom'));
    expect(moves).toEqual([{ from: 1, id: 'b', nextId: null, previousId: 'd', to: 3 }]);
    await mutationsSeen();
    expect(orderOf(list)).toBe('acdb');
    expect(document.activeElement).toBe(handleOf(list, 'b'));
    expect(handleOf(list, 'b')).toHaveAttribute('aria-expanded', 'false');
    expect(menu.query()).toBeNull();
    expect(element.querySelectorAll('[role="menu"]')).toHaveLength(1);
  });

  it('works with the keyboard alone, and starts at the first choice there is', async () => {
    const { list } = mount();
    handleOf(list, 'a').focus();
    await userEvent.keyboard('{Enter}');
    expect(item('Move up').element()).toHaveAttribute('aria-disabled', 'true');
    expect(document.activeElement).toBe(item('Move down').element());
    await userEvent.keyboard('{End}{Enter}');
    await mutationsSeen();
    expect(orderOf(list)).toBe('bca');
    expect(document.activeElement).toBe(handleOf(list, 'a'));
    await userEvent.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(item('Move to top').element());
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(handleOf(list, 'a'));
  });

  it('has the name of each handle it is opened from', async () => {
    const { list } = mount();
    for (const id of ['a', 'c', 'b', 'a']) {
      await userEvent.click(handleOf(list, id));
      expect(page.getByRole('menu').element()).toHaveAccessibleName(`Reorder ${NAMES[id]}`);
      await userEvent.keyboard('{Escape}');
    }
    const ids = [...list.querySelectorAll('button')].map((button) => button.id);
    expect(new Set(ids).size).toBe(3);
  });

  it('shows the keys beside its choices, and leaves it to the handle to say them', async () => {
    const { list } = mount();
    await userEvent.click(handleOf(list, 'b'));
    const choices = page.getByRole('menuitem').elements();
    expect(choices.map((choice) => choice.hasAttribute('aria-keyshortcuts'))).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(choices[0]!.querySelector('[aria-hidden="true"]')!.textContent).not.toBe('');
    expect(handleOf(list, 'b')).toHaveAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
  });

  it('follows its item when the others change, and closes when the item goes', async () => {
    const { list } = mount();
    await userEvent.click(handleOf(list, 'b'));
    itemOf(list, 'a').remove();
    await mutationsSeen();
    await userEvent.click(item('Move to bottom'));
    await mutationsSeen();
    expect(orderOf(list)).toBe('cb');

    await userEvent.click(handleOf(list, 'c'));
    itemOf(list, 'c').remove();
    await mutationsSeen();
    expect(page.getByRole('menu').query()).toBeNull();
    // The focus was in the menu. It goes to the item that took the place.
    expect(document.activeElement).toBe(handleOf(list, 'b'));
  });

  it('opens below the handle at its end for a finger, also from right to left', async () => {
    pointerKind(true);
    const { element, list } = mount();
    element.parentElement!.style.width = '300px';
    // Where the stylesheet of the components puts it.
    itemOf(list, 'b').style.position = 'relative';
    handleOf(list, 'b').style.cssText = 'position: absolute; inset-inline-end: 0; top: 0';
    for (const dir of ['ltr', 'rtl']) {
      document.documentElement.dir = dir;
      await userEvent.click(handleOf(list, 'b'));
      const menu = page.getByRole('menu').element() as HTMLElement;
      menu.style.width = '150px';
      const end = dir === 'ltr' ? 'right' : 'left';
      await vi.waitFor(() => {
        const [menuBox, handleBox] = [menu, handleOf(list, 'b')].map((node) =>
          node.getBoundingClientRect()
        );
        expect(menuBox![end]).toBeCloseTo(handleBox![end], 0);
        expect(menuBox!.top).toBeGreaterThanOrEqual(handleBox!.bottom);
      });
      await userEvent.keyboard('{Escape}');
    }
    document.documentElement.dir = '';
  });
});

describe('a move the page does not make', () => {
  it('is refused by cancelling the event', async () => {
    const { element, list, moves } = mount(['a', 'b', 'c'], 'later');
    element.addEventListener('item-move', (event) => event.preventDefault(), { once: true });
    handleOf(list, 'a').focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await vi.waitFor(() =>
      expect(spoken()).toBe('Apples could not be moved. It is at position 1 of 3')
    );
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(moves[1]).toEqual(moves[0]);
  });

  it('is refused when `commit` throws, and `commit` does not run for a cancelled one', async () => {
    const { element, list, moves } = mount(['a', 'b', 'c'], 'later');
    const commit = vi.fn(() => {
      throw new Error('not allowed');
    });
    element.commit = commit;
    element.addEventListener('item-move', (event) => event.preventDefault(), { once: true });
    handleOf(list, 'a').focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(commit).not.toHaveBeenCalled();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(commit).toHaveBeenCalledExactlyOnceWith(moves[1]);
    await vi.waitFor(() =>
      expect(spoken()).toContain('Apples could not be moved. It is at position 1 of 3')
    );
    expect(spoken()).not.toContain('moved to position');
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(moves[2]).toEqual(moves[0]);
  });
});

describe('`commit`', () => {
  /** A list whose commits the test settles, and which shows nothing by itself. */
  function mountCommitting(): Mounted & { readonly commits: PromiseWithResolvers<void>[] } {
    const mounted = mount(['a', 'b', 'c', 'd'], 'later');
    const commits: PromiseWithResolvers<void>[] = [];
    mounted.element.commit = () => {
      const commit = Promise.withResolvers<void>();
      commits.push(commit);
      return commit.promise;
    };
    return { ...mounted, commits };
  }
  const down = (): Promise<void> => userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');

  it('that rejects undoes the move and says so', async () => {
    const { commits, list, moves } = mountCommitting();
    handleOf(list, 'a').focus();
    await down();
    await vi.waitFor(() => expect(spoken()).toBe('Apples, moved to position 2 of 4'));
    commits[0]!.reject(new Error('offline'));
    await vi.waitFor(() =>
      expect(spoken()).toBe('Apples could not be moved. It is at position 1 of 4')
    );
    await down();
    expect(moves[1]).toEqual(moves[0]);
  });

  it('that resolves does not end the move: the page has to show it', async () => {
    const { commits, list, moves } = mountCommitting();
    handleOf(list, 'a').focus();
    await down();
    commits[0]!.resolve();
    await mutationsSeen();
    await down();
    expect(moves[1]).toMatchObject({ from: 1, to: 2 });
    show(list, moves[1]!);
    await mutationsSeen();
    // Seen in place: another user's move of the item is now where the next one counts from.
    list.prepend(itemOf(list, 'a'));
    await mutationsSeen();
    await down();
    expect(moves[2]).toMatchObject({ from: 0, to: 1 });
  });

  it('runs at once for a second move, and the last one decides when the first rejects later', async () => {
    const { commits, list, moves } = mountCommitting();
    handleOf(list, 'a').focus();
    await down();
    await down();
    expect(commits).toHaveLength(2);
    await vi.waitFor(() => expect(spoken()).toContain('position 3 of 4'));
    commits[1]!.resolve();
    commits[0]!.reject(new Error('late'));
    await mutationsSeen();
    await down();
    // Still held at the third place, and nobody was told of a failure.
    expect(moves[2]).toMatchObject({ from: 2, to: 3 });
    await vi.waitFor(() => expect(spoken()).toContain('position 4 of 4'));
    expect(spoken()).not.toContain('could not');
  });

  it('that rejects the last move undoes the earlier one with it, whose own rejection is then silent', async () => {
    const { commits, list, moves } = mountCommitting();
    handleOf(list, 'a').focus();
    await down();
    await down();
    commits[1]!.reject(new Error('first to arrive'));
    await vi.waitFor(() =>
      expect(spoken()).toContain('Apples could not be moved. It is at position 1 of 4')
    );
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
    await vi.waitFor(() => expect(spoken()).toBe('Apples, position 1 of 4'));
    commits[0]!.reject(new Error('second to arrive'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(spoken()).toBe('Apples, position 1 of 4');
    await down();
    expect(moves[2]).toEqual(moves[0]);
  });

  it('that rejects after the item is gone says nothing', async () => {
    const { commits, list } = mountCommitting();
    handleOf(list, 'a').focus();
    await down();
    await vi.waitFor(() => expect(spoken()).toBe('Apples, moved to position 2 of 4'));
    itemOf(list, 'a').remove();
    commits[0]!.reject(new Error('late'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(spoken()).toBe('Apples, moved to position 2 of 4');
  });
});

describe('the focus', () => {
  it('follows the item when a framework writes the new order into the same nodes', async () => {
    const { list } = mount(['a', 'b', 'c'], 'later');
    const write = (ids: readonly string[]): void =>
      ids.forEach((id, index) => {
        const node = list.children[index]!;
        node.setAttribute('data-reorder-list-item', id);
        node.lastChild!.nodeValue = NAMES[id]!;
      });
    handleOf(list, 'a').focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    write(['b', 'a', 'c']);
    await mutationsSeen();
    expect(document.activeElement).toBe(handleOf(list, 'a'));
    expect(document.activeElement).toBe(list.children[1]!.firstChild);
    expect(document.activeElement).toHaveAccessibleName('Reorder Apples');
  });

  it('follows it into new nodes, and when another user moves it', async () => {
    const { list } = mount();
    handleOf(list, 'a').focus();
    list.innerHTML = ['c', 'b', 'a']
      .map((id) => `<li data-reorder-list-item="${id}">${NAMES[id]}</li>`)
      .join('');
    await mutationsSeen();
    expect(document.activeElement).toBe(handleOf(list, 'a'));
  });

  it('stays where the user took it', async () => {
    const { list } = mount(['a', 'b', 'c'], 'later');
    const outside = document.createElement('button');
    outside.textContent = 'Elsewhere';
    document.body.append(outside);
    handleOf(list, 'a').focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await userEvent.click(outside);
    list.append(itemOf(list, 'a'));
    await mutationsSeen();
    expect(document.activeElement).not.toBe(handleOf(list, 'a'));
  });
});

describe('the built-in text', () => {
  it('follows the catalog and the messages of one element', async () => {
    const { element, list } = mount();
    provideMessages((locale) =>
      locale === 'nl'
        ? {
            reorderList: {
              handle: (name) => `${name} verplaatsen`,
              moveDown: 'Omlaag',
              moveToBottom: 'Naar onderen',
              moveToTop: 'Naar boven',
              moveUp: 'Omhoog',
              moved: (name, position) => `${name} op plaats ${position}`,
              notMoved: (name) => `${name} niet verplaatst`,
              position: (name, position) => `${name} op plaats ${position}`,
              sorted: 'Hef de sortering op',
            },
          }
        : undefined
    );
    messageLocale.set('nl');
    await element.updateComplete;
    expect(handleOf(list, 'a')).toHaveAccessibleName('Apples verplaatsen');
    element.messages = { handle: (name) => `Zet ${name} ergens anders` };
    await element.updateComplete;
    expect(handleOf(list, 'a')).toHaveAccessibleName('Zet Apples ergens anders');
    messageLocale.set(undefined);
  });
});

describe('reorderList()', () => {
  it('renders the list and calls back with the move', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const onItemMove = vi.fn();
    render(
      reorderList(
        { onItemMove },
        html`<ul>
          ${['a', 'b'].map((id) => html`<li data-reorder-list-item=${id}>${NAMES[id]}</li>`)}
        </ul>`
      ),
      host
    );
    await mutationsSeen();
    handleOf(host, 'b').focus();
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(onItemMove).toHaveBeenCalledWith(
      { from: 1, id: 'b', nextId: 'a', previousId: null, to: 0 },
      expect.any(CustomEvent)
    );
  });
});

/** The keyframes of `kind` that play on `element`: its tint has an outline, a slide a `translate`. */
const playing = (element: Element, kind: 'outlineStyle' | 'translate'): ComputedKeyframe[] =>
  element
    .getAnimations()
    .map((animation) => (animation.effect as KeyframeEffect).getKeyframes())
    .find((keyframes) => kind in keyframes[0]!) ?? [];
const isTinted = (element: Element): boolean => playing(element, 'outlineStyle').length > 0;

describe('a move that could not be stored', () => {
  function mountFailing(answer: 'later' | 'now' = 'now'): Mounted & {
    readonly commits: PromiseWithResolvers<void>[];
  } {
    const mounted = mount(['a', 'b', 'c'], answer);
    const commits: PromiseWithResolvers<void>[] = [];
    mounted.element.commit = () => {
      const commit = Promise.withResolvers<void>();
      commits.push(commit);
      return commit.promise;
    };
    return { ...mounted, commits };
  }
  const restore = (list: Element): void => {
    for (const id of ['a', 'b', 'c']) list.append(itemOf(list, id));
  };
  const down = (): Promise<void> => userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
  const byMenu = async (): Promise<void> => {
    await userEvent.keyboard('{Enter}');
    await item('Move down').click();
  };

  it.each([
    ['Alt with an arrow', down],
    ['the menu', byMenu],
  ] as const)(
    'by %s slides back and is tinted when the page restores the order first',
    async (_way, move) => {
      const { commits, list } = mountFailing();
      handleOf(list, 'a').focus();
      await move();
      await mutationsSeen();
      const row = itemOf(list, 'a');
      const moved = row.getBoundingClientRect().top;
      const attributes = row.getAttributeNames();
      restore(list);
      const old = row.getBoundingClientRect().top;
      commits[0]!.reject(new Error('offline'));
      await vi.waitFor(() => expect(isTinted(row)).toBe(true));
      const [, from] = String(playing(row, 'translate')[0]!['translate']).split(' ');
      expect(Number.parseFloat(from!)).toBeCloseTo(moved - old, 2);
      expect(playing(itemOf(list, 'b'), 'translate')).not.toEqual([]);
      expect(isTinted(itemOf(list, 'b'))).toBe(false);
      expect(row.getAttributeNames()).toEqual(attributes);
      // Nothing stays.
      await vi.waitFor(() => expect(list.getAnimations({ subtree: true })).toEqual([]));
    }
  );

  it('waits with the tint for a page that restores the order after the rejection', async () => {
    const { commits, list } = mountFailing();
    handleOf(list, 'a').focus();
    await down();
    await mutationsSeen();
    commits[0]!.reject(new Error('offline'));
    await vi.waitFor(() => expect(spoken()).toContain('could not be moved'));
    const row = itemOf(list, 'a');
    expect(isTinted(row)).toBe(false);
    await mutationsSeen();
    restore(list);
    await vi.waitFor(() => expect(isTinted(row)).toBe(true));
    expect(playing(row, 'translate')).not.toEqual([]);
  });

  it('is tinted where it is when the page never showed the move', async () => {
    const { commits, list } = mountFailing('later');
    handleOf(list, 'a').focus();
    await down();
    commits[0]!.reject(new Error('offline'));
    await vi.waitFor(() => expect(isTinted(itemOf(list, 'a'))).toBe(true));
    expect(playing(itemOf(list, 'a'), 'translate')).toEqual([]);
  });

  it('is tinted when `commit` throws, and not when `item-move` is cancelled', async () => {
    const { element, list } = mount(['a', 'b', 'c'], 'later');
    element.commit = () => {
      throw new Error('not allowed');
    };
    element.addEventListener('item-move', (event) => event.preventDefault(), { once: true });
    handleOf(list, 'a').focus();
    const tints = watchTints();
    await down();
    expect(tints()).toEqual([]);
    await down();
    expect(tints()).toEqual([itemOf(list, 'a')]);
  });

  // The example of the component page.
  it('can say why in a toast that offers to try again', async () => {
    const toaster = document.createElement('sb-toaster');
    document.body.append(toaster);
    const { element, list } = mount(['a', 'b', 'c'], 'now');
    const save = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('You are offline.'))
      .mockResolvedValue();
    const store = async (move: ItemMoveDetail): Promise<void> => {
      try {
        await save();
      } catch (error) {
        restore(list);
        toast.error(`The order was not saved. ${(error as Error).message}`, {
          action: {
            label: 'Try again',
            onClick: () => {
              show(list, move);
              void store(move).catch(() => {});
            },
          },
        });
        throw error;
      }
    };
    element.commit = store;
    handleOf(list, 'a').focus();
    const tints = watchTints();
    await down();
    // In the toast: the assertive live region says it as well.
    await expect
      .element(page.getByTestId('toast').getByText('You are offline.', { exact: false }))
      .toBeVisible();
    expect(orderOf(list)).toBe('abc');
    expect(tints()).toEqual([itemOf(list, 'a')]);
    await page.getByRole('button', { name: 'Try again' }).click();
    expect(orderOf(list)).toBe('bac');
    expect(save).toHaveBeenCalledTimes(2);
  });
});
