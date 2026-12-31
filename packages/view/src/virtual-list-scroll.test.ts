// A list of more rows than a browser can lay out keeps a scroll position of its own (virtual-list-scroll.ts).
// Here: what must not move that position, and that a shorter list has none. The wheel, the scrollbar and
// the keys are in virtual-list-scroll.browser.test.ts. No test holds millions of rows: the lists get a window.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { defineTable, type TableElement } from './table-element.js';
import { createVirtualList, type VirtualList, type VirtualListOptions } from './virtual-list.js';
import { SPACER_LIMIT } from './virtual-list-scroll.js';

interface Task {
  readonly rank: number;
}

const ROW = 40;
const HEIGHT = 400;
const COUNT = 5_000_000;
/** The most rows whose spacer is as high as they are. */
const FITS = SPACER_LIMIT / ROW;
const columns = [{ cell: (row: Task) => `Task ${row.rank}`, header: 'Task', key: 'title' }];
const windowOf = (start: number, end: number): Task[] =>
  Array.from({ length: Math.max(0, end - start) }, (_, i) => ({ rank: start + i }));

const frame = (): Promise<unknown> => new Promise(requestAnimationFrame);
/** Lets the browser report its scrolls, then the time pass that the list waits, and draws. */
const quiet = async (): Promise<void> => {
  await frame();
  await frame();
  vi.advanceTimersByTime(1000);
  await frame();
  await frame();
};

const gridOf = (root: Element): HTMLElement =>
  root.matches('[role="grid"]')
    ? (root as HTMLElement)
    : root.querySelector<HTMLElement>('[role="grid"]')!;
const rowOf = (root: Element, rank: number): HTMLElement =>
  root.querySelector<HTMLElement>(`[data-rowindex="${rank}"]`)!;

/** The pixels of the row's transform, which Chromium writes with an exponent from a million on. */
const drawnAt = (row: HTMLElement): number =>
  Number.parseFloat(row.style.transform.slice('translateY('.length));

/** How far the rows are scrolled, in rows, from where the first one in view is drawn. */
function place(root: Element): number {
  const header = gridOf(root).querySelector('[role="columnheader"]')!.parentElement!;
  const { bottom, top } = header.getBoundingClientRect();
  expect(top).toBeCloseTo(gridOf(root).getBoundingClientRect().top, 0);
  const row = [...root.querySelectorAll<HTMLElement>('[data-rowindex]')]
    .toSorted((a, b) => Number(a.dataset['rowindex']) - Number(b.dataset['rowindex']))
    .find((host) => host.getBoundingClientRect().bottom > bottom + 0.5)!;
  const box = row.getBoundingClientRect();
  return Number(row.dataset['rowindex']) + (bottom - box.top) / box.height;
}

/** The rows are scrolled by `rows`, to less than a pixel. */
const expectPlace = (root: Element, rows: number): void =>
  expect(Math.abs(place(root) - rows)).toBeLessThan(0.02);

let list: VirtualList<Task> | undefined;
let asked: { end: number; start: number } | undefined;

/** A list whose host answers each request for a window at once. */
function mount(
  count: number,
  options: Partial<VirtualListOptions<Task>> = {}
): { container: HTMLElement; list: VirtualList<Task>; resize(count: number): void } {
  const container = document.createElement('div');
  container.style.height = `${HEIGHT}px`;
  document.body.append(container);
  let size = count;
  const made = createVirtualList<Task>({
    columns,
    container,
    label: 'Tasks',
    onWindowChange: (start, end) => {
      asked = { end, start };
      made.apply({ rows: windowOf(start, Math.min(end, size)), start, kind: 'window' });
    },
    rowHeight: ROW,
    rowId: (row) => `t${row.rank}`,
    ...options,
  });
  list = made;
  made.apply({
    result: { count, rows: windowOf(0, Math.min(40, count)), start: 0 },
    kind: 'reset',
  });
  return {
    container,
    list: made,
    resize(next) {
      size = next;
      const { end, start } = asked ?? { end: 40, start: 0 };
      const from = Math.min(start, next);
      made.apply({
        result: { count: next, rows: windowOf(from, Math.min(end, next)), start: from },
        kind: 'reset',
      });
    },
  };
}

beforeAll(() => defineTable());
// Only the clock of the late correction: frames and scroll events are the browser's.
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => {
  vi.useRealTimers();
  list?.dispose();
  list = asked = undefined;
  document.body.replaceChildren();
  document.documentElement.style.removeProperty('font-size');
});

/** Scrolls by steps, which leaves a correction to do. */
async function drift(container: HTMLElement, pixels = 900): Promise<void> {
  for (let i = 0; i < 3; i++) {
    container.scrollTop += pixels / 3;
    await frame();
  }
}

describe('the place in a list that passes the limit', () => {
  it.each([
    ['the start', 0],
    ['the middle', FITS / 2],
    ['the end', FITS - 10],
  ])('stays when rows are added and removed, at %s', async (_, rank) => {
    const { container, resize } = mount(FITS);
    container.scrollTop = rank * ROW + 10;
    await quiet();
    const before = place(container);
    expectPlace(container, rank + 0.25);
    for (const count of [COUNT, 2 * COUNT, FITS + 1, COUNT, FITS]) {
      resize(count);
      expectPlace(container, before);
      expect(container.getAttribute('aria-rowcount')).toBe(String(count + 1));
      await quiet(); // nor does the late correction move a row
      expectPlace(container, before);
    }
    // Under the limit again, so the rows are where they lie.
    // Firefox keeps a quarter of a pixel at this height.
    expect(container.scrollTop).toBeCloseTo(rank * ROW + 10, 0);
    expect(drawnAt(rowOf(container, rank + 1))).toBe((rank + 1) * ROW);
  });

  it('goes to the last row when the rows end before it', async () => {
    const { container, list: made, resize } = mount(COUNT);
    made.selectIndex(COUNT - 1);
    await quiet();
    for (const count of [COUNT / 2, FITS / 2]) {
      resize(count);
      await quiet();
      expectPlace(container, count - (HEIGHT - ROW) / ROW);
      expect(rowOf(container, count - 1).getBoundingClientRect().bottom).toBeCloseTo(
        container.getBoundingClientRect().bottom,
        0
      );
    }
  });

  it.each([0, 30_000, 59_000])('stays when the font grows and shrinks, at row %i', async (rank) => {
    // 2.5rem is 40 px, so 60,000 rows pass the limit at twice the size.
    const { container, list: made } = mount(60_000, { rowHeight: '2.5rem' });
    container.scrollTop = rank * ROW + 10;
    await quiet();
    const before = place(container);
    expectPlace(container, rank + 0.25);
    for (const [size, height] of [
      ['200%', 80],
      ['400%', 160],
      ['200%', 80],
      ['', 40],
    ] as const) {
      document.documentElement.style.fontSize = size;
      await expect
        .poll(() => container.querySelector<HTMLElement>('[data-rowindex]')!.offsetHeight)
        .toBe(height);
      expectPlace(container, before);
      await quiet();
      expectPlace(container, before);
    }
    made.setRowHeight(100);
    expectPlace(container, before);
  });
});

describe('the late correction', () => {
  it('moves `scrollTop` and no row, and leaves a tap a tap', async () => {
    const activated: number[] = [];
    const { container, list: made } = mount(COUNT, {
      onRowActivate: (rank) => activated.push(rank),
    });
    made.selectIndex(COUNT / 2);
    await quiet();
    const start = place(container);
    await drift(container);
    const { scrollTop } = container;
    const row = rowOf(container, COUNT / 2 + 10);
    const { left, top } = row.getBoundingClientRect();
    const at = { clientX: left + 20, clientY: top + 20 };
    const touch = { bubbles: true, isPrimary: true, pointerId: 7, pointerType: 'touch', ...at };
    row.dispatchEvent(new PointerEvent('pointerdown', touch));
    await quiet();
    expect(Math.abs(container.scrollTop - scrollTop)).toBeGreaterThan(500);
    expectPlace(container, start + 900 / ROW);
    expect(row.getBoundingClientRect().top).toBe(top);
    row.dispatchEvent(new PointerEvent('pointerup', touch));
    expect(activated).toEqual([COUNT / 2 + 10]);

    // A scroll of the user's own is still no tap.
    row.dispatchEvent(new PointerEvent('pointerdown', touch));
    container.scrollTop += 30;
    row.dispatchEvent(new PointerEvent('pointerup', touch));
    expect(activated).toHaveLength(1);
  });

  it('waits for a finger that rests on the rows', async () => {
    const { container, list: made } = mount(COUNT);
    made.selectIndex(COUNT / 2);
    await quiet();
    const row = rowOf(container, COUNT / 2);
    // Not a `TouchEvent`, which a desktop browser may not have.
    const touch = (type: string, fingers: number): Event =>
      Object.assign(new Event(type, { bubbles: true }), { targetTouches: { length: fingers } });
    row.dispatchEvent(touch('touchstart', 1));
    await drift(container);
    const { scrollTop } = container;
    await quiet();
    expect(container.scrollTop).toBe(scrollTop);
    row.dispatchEvent(touch('touchend', 0));
    await quiet();
    expect(container.scrollTop).not.toBe(scrollTop);
  });

  it('takes a fast flick in a low grid for steps, and a drag for a jump', async () => {
    const { container, list: made } = mount(COUNT);
    made.selectIndex(COUNT / 2);
    await quiet();
    const before = place(container);
    container.dispatchEvent(new WheelEvent('wheel', { deltaY: 4000 }));
    container.scrollTop += 4000; // more than four times the height
    await frame();
    expectPlace(container, before + 100);
    await quiet();
    container.scrollTop += 4000;
    await frame();
    expect(place(container)).toBeGreaterThan(before + 5000);
  });
});

describe('a grid of 5,000,000 rows', () => {
  async function table(): Promise<TableElement<Task>> {
    const element = document.createElement('sb-table') as TableElement<Task>;
    element.style.height = `${HEIGHT}px`;
    Object.assign(element, {
      caption: 'Tasks',
      columns,
      count: COUNT,
      multiselectable: true,
      rowHeight: ROW,
      rowId: (row: Task) => `t${row.rank}`,
      rowLabel: (row: Task) => `Task ${row.rank}`,
      rows: windowOf(0, 40),
      selectionColumn: true,
    });
    element.addEventListener('window-change', ({ detail: { end, start } }) => {
      asked = { end, start };
      element.start = start;
      element.rows = windowOf(start, Math.min(end, COUNT));
    });
    document.body.append(element);
    await element.updateComplete;
    element.selectIndex(COUNT / 2);
    await element.updateComplete;
    await quiet();
    expectPlace(element, COUNT / 2 + 1 - (HEIGHT - ROW) / ROW);
    return element;
  }

  it.each([
    ['quiet', false],
    ['about to correct its position', true],
  ])('keeps its place when it is created again or moved while %s', async (_, drifted) => {
    const element = await table();
    const scroll = async (): Promise<number> => {
      if (drifted) await drift(gridOf(element));
      return place(element);
    };

    let before = await scroll();
    const windows: Array<{ end: number; start: number }> = [];
    const heard = ({ detail }: CustomEvent<{ end: number; start: number }>): void =>
      void windows.push(detail);
    element.addEventListener('window-change', heard);
    element.overscan = 3; // what the list reads once
    await element.updateComplete;
    expectPlace(element, before);
    expect(windows.at(-1)!.start).toBeLessThanOrEqual(Math.floor(before));
    expect(windows.at(-1)!.end).toBeGreaterThan(before + (HEIGHT - ROW) / ROW);
    element.removeEventListener('window-change', heard);
    await quiet();
    expectPlace(element, before);

    before = await scroll();
    const section = document.createElement('section');
    document.body.append(section);
    section.append(element);
    await quiet();
    expectPlace(element, before);

    // Moved together with a change, which the element shows before it has its position back.
    before = await scroll();
    element.remove();
    element.rowTestId = () => 'row';
    document.body.append(element);
    await quiet();
    expectPlace(element, before);

    before = await scroll();
    element.remove();
    await Promise.resolve();
    expect(element.querySelector('[role="grid"]')).toBeNull();
    document.body.append(element);
    await quiet();
    expectPlace(element, before);
  });

  it('stays where it is when a checkbox is ticked', async () => {
    const element = await table();
    await drift(gridOf(element));
    const before = place(element);
    const rank = COUNT / 2 + 20;
    const box = (): HTMLInputElement => rowOf(element, rank).querySelector('input')!;
    // The window the drift asked for is drawn, and the box is what a click on it would hit.
    await element.updateComplete;
    await expect
      .poll(() => {
        const { left, top, width, height } = box().getBoundingClientRect();
        return document.elementFromPoint(left + width / 2, top + height / 2) === box();
      })
      .toBe(true);
    await userEvent.click(page.elementLocator(box()));
    await expect.poll(() => element.selection).toEqual([`t${rank}`]);
    await quiet();
    expectPlace(element, before);
  });

  // The checkbox gets focus after the press, and the release follows within the same frame.
  it('ticks a checkbox when its position is corrected between the press and the release', async () => {
    const element = await table();
    const grid = gridOf(element);
    await drift(grid);
    const { scrollTop } = grid;
    const rank = COUNT / 2 + 20;
    grid.addEventListener('focusin', () => vi.advanceTimersByTime(1000), { once: true });
    await userEvent.click(page.elementLocator(rowOf(element, rank).querySelector('input')!));
    expect(Math.abs(grid.scrollTop - scrollTop)).toBeGreaterThan(500);
    expect(element.selection).toEqual([`t${rank}`]);
  });

  // Each event of a click on a row, heard before the table hears it (#1018).
  it.each(['pointermove', 'pointerdown', 'mousedown', 'pointerup'])(
    'toggles the row that is clicked when its position is corrected at the %s',
    async (type) => {
      const element = await table();
      const grid = gridOf(element);
      await drift(grid);
      await element.updateComplete;
      const { scrollTop } = grid;
      element.selection = { except: [] };
      await element.updateComplete;
      const correct = (): void => void vi.advanceTimersByTime(1000);
      window.addEventListener(type, correct, { capture: true, once: true });
      const rank = COUNT / 2 + 20;
      await userEvent.click(page.elementLocator(rowOf(element, rank)), {
        modifiers: ['ControlOrMeta'],
      });
      window.removeEventListener(type, correct, true);
      expect(Math.abs(grid.scrollTop - scrollTop)).toBeGreaterThan(500);
      expect(element.selection).toEqual({ except: [`t${rank}`], pending: [] });
    }
  );

  it('goes to a row at once in a container that scrolls smoothly', async () => {
    const element = await table();
    gridOf(element).style.scrollBehavior = 'smooth';
    element.selectIndex(COUNT - 1);
    await quiet();
    expectPlace(element, COUNT - (HEIGHT - ROW) / ROW);
    element.selectIndex(COUNT / 4);
    await quiet();
    expectPlace(element, COUNT / 4);
  });
});

describe('a list up to the limit', () => {
  it('has the position of the browser, and listens to nothing more', async () => {
    const listen = vi.spyOn(EventTarget.prototype, 'addEventListener');
    const { container, list: made, resize } = mount(FITS);
    try {
      made.selectIndex(FITS - 1);
      await quiet();
      expect(container.scrollTop).toBe(SPACER_LIMIT + ROW - HEIGHT);
      expect(drawnAt(rowOf(container, FITS - 1))).toBe((FITS - 1) * ROW);
      const heard = (): string[] => listen.mock.calls.map(([type]) => type);
      expect(heard()).not.toContain('wheel');
      expect(heard()).not.toContain('touchstart');
      expect(container.style.overflowAnchor).toBe('');
      resize(FITS + 1);
      expect(heard()).toContain('wheel');
    } finally {
      listen.mockRestore();
    }
  });
});
