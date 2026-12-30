// What a scroll costs a list. A trackpad sends several events while one row passes the edge, so a scroll that
// brings no other row into view must write nothing; what else can change under the same rows still has to
// reach them. Work is counted, never timed.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { enableGrowingRows } from './growing-rows.js';
import { type VirtualListColumn, createVirtualList, type VirtualList } from './virtual-list.js';

interface Task {
  readonly id: string;
  readonly status: string;
  readonly title: string;
}

const task = (id: number, title = `Task ${id}`): Task => ({ id: `t${id}`, status: 'open', title });
const rowId = (row: Task): string => row.id;
const TASKS = Array.from({ length: 200 }, (_, i) => task(i));
const title: VirtualListColumn<Task> = { cell: (row) => row.title, header: 'Task', key: 'title' };
const status: VirtualListColumn<Task> = {
  cell: (row) => row.status,
  edit: {
    options: [
      { label: 'Open', value: 'open' },
      { label: 'Done', value: 'done' },
    ],
    value: (row) => row.status,
  },
  header: 'Status',
  key: 'status',
};

let container: HTMLElement;
let list: VirtualList<Task>;

function mount(options: Partial<Parameters<typeof createVirtualList<Task>>[0]> = {}): void {
  container = document.createElement('div');
  container.style.cssText = 'font: 16px/20px monospace; height: 200px; width: 300px';
  document.body.append(container);
  list = createVirtualList<Task>({
    columns: [title, status],
    container,
    label: 'Tasks',
    overscan: 1,
    rowHeight: 20,
    ...options,
  });
  show(TASKS);
}
const show = (rows: readonly Task[]): void =>
  list.apply({ result: { count: rows.length, rows: [...rows], start: 0 }, kind: 'reset' });
const rowOf = (rank: number): HTMLElement =>
  container.querySelector<HTMLElement>(`[data-rowindex="${rank}"]`)!;
const frames = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
};

/** The next scroll event, after the list has heard it. */
const nextScroll = (): Promise<unknown> =>
  new Promise((done) => container.addEventListener('scroll', done, { once: true }));

/** Scroll to `top`, and return what changed in the grid by the time the list has followed. */
async function scrollTo(top: number): Promise<string[]> {
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((delivered) => records.push(...delivered));
  observer.observe(container, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  container.scrollTop = top;
  await nextScroll();
  records.push(...observer.takeRecords());
  observer.disconnect();
  return records.map(({ attributeName, type }) => attributeName ?? type);
}

beforeAll(enableGrowingRows);
afterEach(() => {
  list.dispose();
  document.body.replaceChildren();
});

describe('a scroll by less than a row', () => {
  it.each([20, '1.25rem', 'auto'])(
    'changes nothing in a focused grid with the row height %s',
    async (rowHeight) => {
      mount({ rowHeight, rowId });
      container.focus();
      await userEvent.keyboard('{ArrowDown}');
      await frames();
      expect(container.getAttribute('aria-activedescendant')).toBe(rowOf(1).id);
      expect(rowOf(1).getAttribute('aria-labelledby')).toBe(rowOf(1).id);
      expect(await scrollTo(6)).toEqual([]);
      expect(await scrollTo(12)).toEqual([]);

      await userEvent.keyboard('{ArrowRight}');
      expect(await scrollTo(6)).toEqual([]);
      expect(container.getAttribute('aria-activedescendant')).toBe(rowOf(1).children[0]!.id);
    }
  );

  it('does not measure a row height that is a CSS length', async () => {
    mount({ rowHeight: '1.25rem' });
    await frames();
    const computed = vi.spyOn(globalThis, 'getComputedStyle');
    try {
      await scrollTo(6);
      await scrollTo(500);
      expect(computed).not.toHaveBeenCalled();
    } finally {
      computed.mockRestore();
    }
  });
});

it('reads the position and the height once for a scroll that brings rows into view', async () => {
  const onWindowChange = vi.fn();
  mount({ onWindowChange });
  await frames();
  const reads = { clientHeight: 0, scrollTop: 0 };
  for (const name of ['clientHeight', 'scrollTop'] as const) {
    const inherited = Object.getOwnPropertyDescriptor(Element.prototype, name)!;
    Object.defineProperty(container, name, {
      ...inherited,
      get() {
        reads[name] += 1;
        return inherited.get!.call(this) as number;
      },
    });
  }
  await scrollTo(500);
  expect(rowOf(25).textContent).toContain('Task 25');
  expect(onWindowChange).toHaveBeenLastCalledWith(24, 36);
  expect(reads).toEqual({ clientHeight: 1, scrollTop: 1 });
});

describe('under the same rows, after a scroll by less than a row, the list still shows', () => {
  it('new data', async () => {
    mount();
    await scrollTo(6);
    show(TASKS.map((row, i) => (i === 3 ? { ...row, title: 'Edited' } : row)));
    expect(rowOf(3).textContent).toContain('Edited');
    list.apply({ changes: [{ pos: 4, row: task(4, 'Patched') }], count: 200, kind: 'patch' });
    expect(rowOf(4).textContent).toContain('Patched');
    expect(await scrollTo(12)).toEqual([]);
    expect(rowOf(4).textContent).toContain('Patched');
  });

  it('an editor that opens, takes new data and closes with its row', async () => {
    const onEditCommit = vi.fn();
    mount({ onEditCommit });
    container.focus();
    await scrollTo(6);
    list.selectIndex(3);
    list.beginEdit('status');
    const editor = container.querySelector('select')!;
    expect(document.activeElement).toBe(editor);
    expect(await scrollTo(12)).toEqual([]);
    list.apply({ changes: [{ pos: 3, row: task(3, 'Edited') }], count: 200, kind: 'patch' });
    expect(rowOf(3).textContent).toContain('Edited');
    expect(document.activeElement).toBe(editor);
    list.apply({ changes: [{ pos: 3, row: null }], count: 200, kind: 'patch' });
    expect(list.editing).toBeNull();
    expect(document.activeElement).toBe(container);
    expect(onEditCommit).not.toHaveBeenCalled();
  });

  it('that a cell in use has another row', async () => {
    mount({
      columns: [title, { cell: () => document.createElement('button'), header: 'Go', key: 'go' }],
      rowId,
    });
    const button = rowOf(3).querySelector('button')!;
    button.focus();
    await scrollTo(6);
    expect(await scrollTo(12)).toEqual([]);
    expect(document.activeElement).toBe(button);
    show(TASKS.toSpliced(3, 1, task(900)));
    expect(rowOf(3).textContent).toContain('Task 900');
    expect(document.activeElement).toBe(container);
  });

  it('the columns that a scroll sideways brings into view', async () => {
    const columns = Array.from({ length: 20 }, (_, i) => ({
      cell: (row: Task) => `${row.title}, column ${i}`,
      header: `Column ${i}`,
      key: `c${i}`,
    }));
    mount({ columns });
    container.style.setProperty('--sb-virtual-list-columns', 'repeat(20, 100px)');
    await frames();
    await scrollTo(6);
    expect(rowOf(3).querySelector('.c12')).toBeNull();
    container.scrollLeft = 1100;
    await nextScroll();
    expect(rowOf(3).querySelector('.c12')?.textContent).toContain('column 12');
  });

  it('rows at their measured heights', async () => {
    const box = document.createElement('div');
    box.style.height = '30px';
    mount({
      columns: [{ cell: (row) => (row.id === 't2' ? box : row.title), key: 'title' }],
      rowHeight: 'auto',
      rowId,
    });
    await frames();
    await scrollTo(6);
    const top = (rank: number): number => rowOf(rank).getBoundingClientRect().top;
    expect(top(3) - top(2)).toBe(30);
    box.style.height = '45px';
    await frames();
    expect(top(3) - top(2)).toBe(45);
    expect(await scrollTo(12)).toEqual([]);
  });
});
