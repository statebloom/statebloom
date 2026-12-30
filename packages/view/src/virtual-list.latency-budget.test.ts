// Verifies the grid keydown handler runs inside the 16 ms `grid-key-handler` latency budget via
// `measureBudget`. This mocks the internal `./latency-budget` module so the assertion is a
// deterministic call-args check, independent of real elapsed time; the gate itself (strict-mode
// throw / lenient-mode continue) is covered against the real `measureBudget` in
// `latency-budget.test.ts`.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

// vitest hoists `vi.mock` calls above imports at transform time, so this still intercepts the
// `./latency-budget` import `virtual-list.ts` makes internally, regardless of source order here.
const measureBudgetSpy = vi.fn((_name: string, _budgetMs: number, fn: () => unknown) => fn());
vi.mock('./latency-budget', () => ({
  measureBudget: (name: string, budgetMs: number, fn: () => unknown) =>
    measureBudgetSpy(name, budgetMs, fn),
}));

interface Row {
  id: string;
  title: string;
}

const columns: VirtualListColumn<Row>[] = [
  { key: 'id', cell: (r: Row) => r.id },
  { key: 'title', cell: (r: Row) => r.title },
];

const ROW_H = 20;
let container: HTMLElement;
// Undisposed instances leave their per-row effects and container listeners live for the rest of
// the file; disposing in afterEach (even when a test already calls dispose() itself)
// guards against a test throwing before reaching its own cleanup.
let currentList: VirtualList<Row> | undefined;

function mount() {
  container = document.createElement('div');
  document.body.append(container);
  currentList = createVirtualList<Row>({
    container,
    rowHeight: ROW_H,
    columns,
    viewportHeight: 100,
    overscan: 2,
  });
  return currentList;
}

function mkRows(n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` }));
}

const reset = (rows: Row[]): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start: 0, count: rows.length },
});

afterEach(() => {
  currentList?.dispose();
  currentList = undefined;
  container?.remove();
  // The announcer mounts as a sibling of the grid; clear stray live regions between tests.
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
  measureBudgetSpy.mockClear();
});

describe('grid keydown latency-budget wiring', () => {
  it('measures an ArrowDown selection-move under the "grid-key-handler" budget (16ms)', () => {
    const list = mount();
    list.apply(reset(mkRows(5)));

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));

    expect(measureBudgetSpy).toHaveBeenCalledTimes(1);
    expect(measureBudgetSpy).toHaveBeenCalledWith('grid-key-handler', 16, expect.any(Function));
    // The wrapped work still ran (cursor actually moved from its initial rank 0) — transparent wrap.
    expect(list.selectedRank).toBe(1);
    list.dispose();
  });

  it('still runs the wrapped selection logic even when the budget gate is bypassed by the mock', () => {
    const list = mount();
    list.apply(reset(mkRows(5)));
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(list.selectedRank).toBe(2);
    list.dispose();
  });
});
