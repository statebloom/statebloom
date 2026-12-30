// The grid's `grid-key-handler` gate is the library's own: its time includes the adopter's
// `onRowActivate`, so it must not throw whatever the budget mode, including the strict mode of a
// development page, a `PERF_STRICT=1` test run or an unbundled import-map page. It reports the
// first overrun of each list as an SB601 warning instead. Uses the real `measureBudget`; the
// overrun comes from an `onRowActivate` that busy-waits past the 16 ms budget.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { LATENCY_BUDGET_EXCEEDED } from './diagnostic-registry.js';
import { capture, type DiagnosticEvent } from './diagnostics.js';
import { getBudgetMode, setBudgetMode, type BudgetMode } from './latency-budget.js';
import { type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
}

let container: HTMLElement;
let list: VirtualList<Row> | undefined;
let previousMode: BudgetMode;
let diagnostics: { readonly events: readonly DiagnosticEvent[]; stop(): void };

/** An `onRowActivate` that takes longer than the 16 ms keypress budget. */
const slowActivate = (): void => {
  const end = performance.now() + 25;
  while (performance.now() < end) {
    // busy-wait: the over-budget work an adopter's callback might do
  }
};

const mount = (onRowActivate: () => void): VirtualList<Row> => {
  container = document.createElement('div');
  document.body.append(container);
  list = createVirtualList<Row>({
    container,
    rowHeight: 20,
    viewportHeight: 100,
    columns: [{ key: 'id', cell: (r) => r.id }],
    onRowActivate,
  });
  const rows = [{ id: 'a' }, { id: 'b' }];
  const reset: ProjectionDelta<Row> = { kind: 'reset', result: { rows, start: 0, count: 2 } };
  list.apply(reset);
  return list;
};

/** Presses Enter on the grid and returns whatever escaped the keydown listener. */
const pressEnter = (): unknown[] => {
  const escaped: unknown[] = [];
  const onError = (e: ErrorEvent): void => {
    escaped.push(e.error);
    e.preventDefault();
  };
  window.addEventListener('error', onError);
  try {
    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  } catch (error) {
    escaped.push(error);
  } finally {
    window.removeEventListener('error', onError);
  }
  return escaped;
};

beforeEach(() => {
  previousMode = getBudgetMode();
  setBudgetMode('strict');
  diagnostics = capture();
});

afterEach(() => {
  diagnostics.stop();
  setBudgetMode(previousMode);
  list?.dispose();
  list = undefined;
  container?.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
});

describe('grid keypress budget in strict mode', () => {
  it('runs a slow onRowActivate without throwing and reports the overrun once per list', () => {
    let activations = 0;
    mount(() => {
      activations += 1;
      slowActivate();
    });

    expect(pressEnter()).toEqual([]);
    expect(pressEnter()).toEqual([]);

    expect(activations).toBe(2);
    expect(diagnostics.events).toHaveLength(1);
    const [event] = diagnostics.events;
    expect(event?.code).toBe(LATENCY_BUDGET_EXCEEDED.code);
    expect(event?.severity).toBe('warn');
    expect(event?.message).toContain('grid-key-handler');
    expect(event?.message).toContain('setBudgetMode');
  });

  it('reports nothing for a key press within budget', () => {
    mount(() => undefined);
    expect(pressEnter()).toEqual([]);
    expect(diagnostics.events).toEqual([]);
  });
});
