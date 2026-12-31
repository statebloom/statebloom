import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import {
  type VirtualListColumn,
  type VirtualList,
  type VirtualListOptions,
  createVirtualList,
} from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const ROW_H = 20;

/**
 * A controllable `ResizeObserver`: nothing fires on its own; `fire()` runs the callback the way a
 * browser does after a layout that changed an observed box (and once right after `observe()`).
 */
class StubResizeObserver {
  static instances: StubResizeObserver[] = [];
  readonly targets = new Set<Element>();
  disconnected = false;

  constructor(private readonly callback: ResizeObserverCallback) {
    StubResizeObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.targets.add(target);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }

  disconnect(): void {
    this.disconnected = true;
    this.targets.clear();
  }

  fire(): void {
    if (this.disconnected || this.targets.size === 0) return;
    const entries = [...this.targets].map((target) => ({ target }) as ResizeObserverEntry);
    this.callback(entries, this as unknown as ResizeObserver);
  }
}

const fireAll = (): void => {
  for (const observer of StubResizeObserver.instances) observer.fire();
};

const g = globalThis as { ResizeObserver?: unknown };
let savedResizeObserver: unknown;
let hadResizeObserver = false;
let container: HTMLElement;
let height = 0;
let currentList: VirtualList<Row> | undefined;

beforeEach(() => {
  hadResizeObserver = 'ResizeObserver' in g;
  savedResizeObserver = g.ResizeObserver;
  g.ResizeObserver = StubResizeObserver;
  StubResizeObserver.instances = [];
});

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
  if (hadResizeObserver) g.ResizeObserver = savedResizeObserver;
  else delete g.ResizeObserver;
});

function mkRows(n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` }));
}

const reset = (rows: Row[]): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start: 0, count: rows.length },
});

/** Mounts a list whose container reports `initialHeight` as its `clientHeight` until `height`
 * changes. `cell` is a spy so a test can count row renders. */
function mount(initialHeight: number, extra: Partial<VirtualListOptions<Row>> = {}) {
  height = initialHeight;
  container = document.createElement('div');
  Object.defineProperty(container, 'clientHeight', { configurable: true, get: () => height });
  document.body.append(container);
  const idCell = vi.fn((r: Row) => r.id);
  const columns: VirtualListColumn<Row>[] = [{ key: 'id', cell: idCell }];
  const list = createVirtualList<Row>({
    container,
    rowHeight: ROW_H,
    columns,
    overscan: 2,
    ...extra,
  });
  currentList = list;
  return { idCell, list };
}

/** The ranks of the shown row hosts, in DOM order. */
const visibleRanks = (): number[] =>
  [...container.querySelectorAll<HTMLElement>('[data-rowindex]')]
    .filter((el) => el.style.display !== 'none')
    .map((el) => Number(el.dataset.rowindex));

const range = (start: number, end: number): number[] =>
  Array.from({ length: end - start }, (_, i) => start + i);

describe('VirtualList — container resize', () => {
  it('renders more rows when the container grows without a scroll event', () => {
    const { list } = mount(100);
    list.apply(reset(mkRows(1000)));
    // 80px below the 20px header: 4 rows + 1 partial + 2 overscan each side.
    expect(visibleRanks()).toEqual(range(0, 9));

    height = 600;
    fireAll();
    // 580px below the header: 29 rows + 1 partial + 2 overscan each side.
    expect(visibleRanks()).toEqual(range(0, 34));
  });

  it('re-emits onWindowChange when the viewport grows', () => {
    const windows: Array<[number, number]> = [];
    const { list } = mount(100, { onWindowChange: (start, end) => windows.push([start, end]) });
    list.apply(reset(mkRows(1000)));

    height = 600;
    fireAll();
    expect(windows).toEqual([[0, 32]]);
  });

  it('a container that starts at height 0 renders only a viewport slice once it gains height', () => {
    const { list } = mount(0);
    list.apply(reset(mkRows(3000)));
    // Unmeasured: a bounded fallback window, never the whole dataset.
    const hidden = visibleRanks();
    expect(hidden.length).toBeGreaterThan(0);
    expect(hidden.length).toBeLessThan(100);
    expect(container.querySelectorAll('[data-rowindex]').length).toBeLessThan(100);

    height = 100;
    fireAll();
    expect(visibleRanks()).toEqual(range(0, 9));
  });

  it('destroy disconnects the observer', () => {
    const { list } = mount(100);
    expect(StubResizeObserver.instances).toHaveLength(1);
    const observer = StubResizeObserver.instances[0];
    expect(observer?.targets.has(container)).toBe(true);

    list.dispose();
    currentList = undefined;
    expect(observer?.disconnected).toBe(true);
  });

  it("the observer's first callback after observe() does not emit the host-owned initial window", () => {
    const windows: Array<[number, number]> = [];
    const { list } = mount(100, { onWindowChange: (start, end) => windows.push([start, end]) });
    expect(StubResizeObserver.instances[0]?.targets.has(container)).toBe(true);
    // The browser delivers one callback right after observe(), before any size change.
    fireAll();
    list.apply(reset(mkRows(1000)));
    fireAll();
    expect(windows).toEqual([]);
    expect(visibleRanks()).toEqual(range(0, 9));
  });

  it('a repeated callback for the same size re-renders no row and re-emits no window', () => {
    const windows: Array<[number, number]> = [];
    const { idCell, list } = mount(100, {
      onWindowChange: (start, end) => windows.push([start, end]),
    });
    list.apply(reset(mkRows(1000)));
    height = 600;
    fireAll();
    expect(windows).toHaveLength(1);

    idCell.mockClear();
    fireAll();
    fireAll();
    expect(idCell).not.toHaveBeenCalled();
    expect(windows).toHaveLength(1);
    expect(visibleRanks()).toEqual(range(0, 34));
  });

  it('grows only the hosts for ranks that entered the viewport', () => {
    const { idCell, list } = mount(100);
    list.apply(reset(mkRows(1000)));
    idCell.mockClear();

    height = 120; // one more row on screen
    fireAll();
    expect(idCell.mock.calls.map(([row]) => row.id)).toEqual(['t9']);
  });

  it('hides the surplus pooled hosts when the container shrinks, as a scroll-driven shrink does', () => {
    const { list } = mount(600);
    list.apply(reset(mkRows(1000)));
    expect(visibleRanks()).toEqual(range(0, 34));
    const pooled = container.querySelectorAll('[role="row"]:not([aria-rowindex="1"])').length;

    height = 100;
    fireAll();
    expect(visibleRanks()).toEqual(range(0, 9));
    // The pool keeps its hosts; the surplus ones are hidden and carry no row identity.
    const hosts = [
      ...container.querySelectorAll<HTMLElement>('[role="row"]:not([aria-rowindex="1"])'),
    ];
    expect(hosts).toHaveLength(pooled);
    const hiddenHosts = hosts.filter((el) => el.style.display === 'none');
    expect(hiddenHosts).toHaveLength(pooled - 9);
    for (const el of hiddenHosts) {
      expect(el.id).toBe('');
      expect(el.dataset.rowindex).toBeUndefined();
    }
  });

  it('degrades silently without ResizeObserver', () => {
    delete g.ResizeObserver;
    const { list } = mount(100);
    list.apply(reset(mkRows(1000)));
    expect(visibleRanks()).toEqual(range(0, 9));
    // A scroll still re-slices; destroy has nothing to disconnect.
    height = 600;
    container.dispatchEvent(new Event('scroll'));
    expect(visibleRanks()).toEqual(range(0, 34));
    expect(() => list.dispose()).not.toThrow();
    currentList = undefined;
  });

  it('an explicit viewportHeight is not overridden by the container size', () => {
    const windows: Array<[number, number]> = [];
    const { list } = mount(600, {
      viewportHeight: 100,
      onWindowChange: (start, end) => windows.push([start, end]),
    });
    list.apply(reset(mkRows(1000)));
    expect(visibleRanks()).toEqual(range(0, 9));

    height = 900;
    fireAll();
    expect(visibleRanks()).toEqual(range(0, 9));
    expect(windows).toEqual([]);
  });
});
