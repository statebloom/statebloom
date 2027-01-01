// Re-rank animation: a delta of any kind that reorders the rows on the screen (same row ids, new
// positions — e.g. an urgency-driven re-rank) commits at once and slides each moved row host from its
// old slot to its new one with a Web Animations transform. Gated behind `prefers-reduced-motion`, WAAPI
// support, and the host opting in via `rowId`.
//
// The re-rank does not use `document.startViewTransition`: for the whole transition the
// `::view-transition` overlay is the hit target, and named rows are not hit-testable while they take
// part in a transition, so a click on the list would be lost. These tests pin that no view
// transition is ever started, and that a press on a row that is still moving activates that
// row.
import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const columns: VirtualListColumn<Row>[] = [{ key: 'title', cell: (r) => r.title }];

const ROW_H = 20;
let container: HTMLElement;
// Undisposed instances leave their per-row effects and container listeners live for the rest of
// the file; disposing in afterEach keeps each test's VirtualList fully torn down.
let currentList: VirtualList<Row> | undefined;

interface AnimateCall {
  animation: { finish: Mock };
  host: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
}
let animateCalls: AnimateCall[];

beforeEach(() => {
  animateCalls = [];
  // A running animation that never finishes on its own: every assertion below observes the list
  // mid-animation, while a click must still reach the moving row.
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (
    this: Element,
    keyframes,
    options
  ) {
    const animation = { finish: vi.fn() };
    animateCalls.push({
      host: this,
      keyframes: keyframes as Keyframe[],
      options: options as KeyframeAnimationOptions,
      animation,
    });
    return animation as unknown as Animation;
  });
});

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
  Reflect.deleteProperty(document, 'startViewTransition');
  vi.restoreAllMocks();
});

function mount(
  opts: { onRowActivate?: (row: Row | null) => void; rowId?: (row: Row) => string } = {}
) {
  container = document.createElement('div');
  document.body.append(container);
  currentList = createVirtualList<Row>({
    container,
    rowHeight: ROW_H,
    columns,
    viewportHeight: 100,
    overscan: 0,
    ...(opts.rowId ? { rowId: opts.rowId } : {}),
    ...(opts.onRowActivate ? { onRowActivate: (_rank, row) => opts.onRowActivate?.(row) } : {}),
  });
  return currentList;
}

const byId = (r: Row) => r.id;

const reset = (rows: Row[]): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start: 0, count: rows.length },
});

const reorder = (rows: Row[]): ProjectionDelta<Row> => ({
  kind: 'patch',
  count: rows.length,
  changes: rows.map((row, pos) => ({ pos, row })),
});

const A = { id: 'a', title: 'A' };
const B = { id: 'b', title: 'B' };
const C = { id: 'c', title: 'C' };

const rowHost = (rank: number): HTMLElement => {
  const el = container.querySelector<HTMLElement>(`[data-rowindex="${rank}"]`);
  if (!el) throw new Error(`no row host rendered for rank ${rank}`);
  return el;
};

const visibleTitles = (): string[] =>
  [...container.querySelectorAll<HTMLElement>('[data-rowindex]')]
    .filter((el) => el.style.display !== 'none')
    .map((el) => el.querySelector('.cell')?.textContent ?? '');

/** A browser-shaped `startViewTransition` stub, so starting a view transition is observable. */
function stubStartViewTransition() {
  const startViewTransition = vi.fn((cb: () => void) => {
    cb();
    return {
      finished: Promise.resolve(),
      ready: Promise.resolve(),
      updateCallbackDone: Promise.resolve(),
      skipTransition: () => {},
    };
  });
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: startViewTransition,
  });
  return startViewTransition;
}

function withReducedMotion(run: () => void) {
  const realMatchMedia = window.matchMedia;
  window.matchMedia = ((query: string) =>
    ({
      matches: query.includes('prefers-reduced-motion'),
    }) as MediaQueryList) as typeof window.matchMedia;
  try {
    run();
  } finally {
    window.matchMedia = realMatchMedia;
  }
}

describe('VirtualList — re-rank animation', () => {
  it('commits a re-rank at once and slides each moved row from its old slot to its new one', () => {
    const list = mount({ rowId: byId });
    list.apply(reset([A, B, C]));

    list.apply(reorder([C, A, B]));

    expect(visibleTitles()).toEqual(['C', 'A', 'B']);
    expect(
      animateCalls.map(({ host, keyframes }) => ({
        rank: host.getAttribute('data-rowindex'),
        keyframes,
      }))
    ).toEqual([
      {
        rank: '0',
        keyframes: [{ transform: `translateY(${2 * ROW_H}px)` }, { transform: 'translateY(0px)' }],
      },
      {
        rank: '1',
        keyframes: [{ transform: 'translateY(0px)' }, { transform: `translateY(${ROW_H}px)` }],
      },
      {
        rank: '2',
        keyframes: [
          { transform: `translateY(${ROW_H}px)` },
          { transform: `translateY(${2 * ROW_H}px)` },
        ],
      },
    ]);
    // The base motion token (`--transition-duration-base`, `--ease-standard`).
    expect(animateCalls[0]?.options).toEqual({
      duration: 200,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
    });
  });

  it('never starts a view transition and gives rows no view-transition-name', () => {
    const startViewTransition = stubStartViewTransition();
    const list = mount({ rowId: byId });
    list.apply(reset([A, B, C]));

    list.apply(reorder([C, A, B]));

    expect(startViewTransition).not.toHaveBeenCalled();
    for (const rank of [0, 1, 2]) expect(rowHost(rank).style.viewTransitionName).toBe('');
  });

  it('a click mid re-rank animation activates the row under the pointer', () => {
    stubStartViewTransition();
    const activated: string[] = [];
    const list = mount({ rowId: byId, onRowActivate: (row) => activated.push(row?.id ?? 'null') });
    list.apply(reset([A, B, C]));

    list.apply(reorder([C, A, B]));

    // `c` now lives in rank 0's host but is still drawn at its old slot (rank 2) as the slide starts.
    // The browser hit-tests the moving host, so the pointer at rank 2's y lands on rank 0's host:
    // the click must open `c`, the row the user is pointing at, not whichever row's slot that y is.
    const cHost = rowHost(0);
    expect(cHost.querySelector('.cell')?.textContent).toBe('C');
    for (const type of ['pointerdown', 'pointerup']) {
      cHost.dispatchEvent(new PointerEvent(type, { bubbles: true }));
    }

    expect(activated).toEqual(['c']);
    expect(list.selectedRank).toBe(0);
  });

  it('applies the re-rank without animating when prefers-reduced-motion is set', () => {
    withReducedMotion(() => {
      const list = mount({ rowId: byId });
      list.apply(reset([A, B]));
      list.apply(reorder([B, A]));

      expect(visibleTitles()).toEqual(['B', 'A']);
      expect(animateCalls).toHaveLength(0);
    });
  });

  it('does not animate a plain field edit', () => {
    const list = mount({ rowId: byId });
    list.apply(reset([A, B]));

    list.apply({ kind: 'patch', count: 2, changes: [{ pos: 0, row: { id: 'a', title: 'A!' } }] });

    expect(visibleTitles()).toEqual(['A!', 'B']);
    expect(animateCalls).toHaveLength(0);
  });

  it('never animates when rowId is not provided, even for an apparent reorder', () => {
    const list = mount(); // no rowId — opts out
    list.apply(reset([A, B]));

    list.apply(reorder([B, A]));

    expect(visibleTitles()).toEqual(['B', 'A']);
    expect(animateCalls).toHaveLength(0);
  });

  it('slides for a reset that holds the shown rows in another order', () => {
    const list = mount({ rowId: byId });
    list.apply(reset([A, B, C]));
    expect(animateCalls).toHaveLength(0);

    list.apply(reset([C, A, B]));

    expect(visibleTitles()).toEqual(['C', 'A', 'B']);
    expect(animateCalls.map(({ keyframes }) => keyframes[0]?.transform)).toEqual([
      `translateY(${2 * ROW_H}px)`,
      'translateY(0px)',
      `translateY(${ROW_H}px)`,
    ]);
  });

  it('does not slide for a reset to a window that starts at another rank', () => {
    const list = mount({ rowId: byId });
    list.apply({ kind: 'reset', result: { rows: [A, B, C], start: 0, count: 9 } });
    list.apply({ kind: 'reset', result: { rows: [B, A, C], start: 1, count: 9 } });
    expect(animateCalls).toHaveLength(0);
  });

  it('a reset ends running slides only when it changes which row a host shows', () => {
    const list = mount({ rowId: byId });
    list.apply(reset([A, B, C]));
    list.apply(reset([C, A, B]));
    const slides = animateCalls.map((call) => call.animation);
    expect(slides).toHaveLength(3);

    list.apply(reset([C, { id: 'a', title: 'A!' }, B]));
    for (const animation of slides) expect(animation.finish).not.toHaveBeenCalled();

    list.apply(reset([A, B])); // a filter
    for (const animation of slides) expect(animation.finish).toHaveBeenCalledTimes(1);
    expect(animateCalls).toHaveLength(3);
  });

  it('a newer re-rank ends the slides still running from the previous one', () => {
    const list = mount({ rowId: byId });
    list.apply(reset([A, B, C]));
    list.apply(reorder([C, A, B]));
    const first = animateCalls.map((call) => call.animation);
    expect(first).toHaveLength(3);

    list.apply(reorder([A, B, C]));

    for (const animation of first) expect(animation.finish).toHaveBeenCalledTimes(1);
    expect(animateCalls).toHaveLength(6);
  });

  it('a field edit leaves running slides alone, a window move and destroy end them', () => {
    const list = mount({ rowId: byId });
    list.apply(reset([A, B, C]));
    list.apply(reorder([C, A, B]));
    const slides = animateCalls.map((call) => call.animation);

    list.apply({ kind: 'patch', count: 3, changes: [{ pos: 1, row: { id: 'a', title: 'A!' } }] });
    for (const animation of slides) expect(animation.finish).not.toHaveBeenCalled();

    list.apply({ kind: 'window', start: 1, rows: [A, B] });
    for (const animation of slides) expect(animation.finish).toHaveBeenCalledTimes(1);

    // The window now holds ranks 1..2 (a, b); re-rank them in place.
    list.apply({
      kind: 'patch',
      count: 3,
      changes: [
        { pos: 1, row: B },
        { pos: 2, row: A },
      ],
    });
    const late = animateCalls.slice(slides.length).map((call) => call.animation);
    expect(late).toHaveLength(2);
    list.dispose();
    currentList = undefined;
    for (const animation of late) expect(animation.finish).toHaveBeenCalledTimes(1);
  });
});
