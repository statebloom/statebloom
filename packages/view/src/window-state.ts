// Shared window arithmetic for folding a `ProjectionDelta` into an in-memory row window. Both
// `coalesce.ts` (folding deltas after a reset into one synthetic state) and `virtual-list.ts`
// (`apply()`, folding one live delta into the rendered window) use this one reducer for the
// reset/window/patch/count arithmetic, so the two call sites cannot drift apart (a drift would, for
// example, let a stale tombstone survive a coalesce fold). Do not re-implement it inline.
import type { ProjectionDelta } from '@statebloom/boundaries';

export interface WindowState<Row> {
  readonly count: number;
  readonly rows: ReadonlyArray<Row | null>;
  readonly start: number;
}

// Pure: always returns a fresh state (the `rows` array is never the same reference as
// `state.rows`, even for a 'patch'). Callers that need a pre-delta snapshot can therefore keep the
// old `rows` reference; see `virtual-list.ts`'s `applyDelta`.
export function applyDeltaToWindow<Row>(
  state: WindowState<Row>,
  delta: ProjectionDelta<Row>
): WindowState<Row> {
  switch (delta.kind) {
    case 'reset':
      return {
        count: delta.result.count,
        rows: [...delta.result.rows],
        start: delta.result.start,
      };
    case 'window':
      // `count` is untouched by a window delta; a window only replaces the visible rows/offset.
      return { count: state.count, rows: [...delta.rows], start: delta.start };
    case 'patch': {
      const rows: Array<Row | null> = [...state.rows];
      for (const change of delta.changes) {
        const idx = change.pos - state.start;
        // Out-of-window changes are dropped; `change.row: null` (a tombstone) is written through
        // unfiltered exactly like every other row. Filtering it out would let a deleted row survive.
        if (idx >= 0 && idx < rows.length) rows[idx] = change.row;
      }
      return { count: delta.count, rows, start: state.start };
    }
    case 'count':
      return { ...state, count: delta.count };
  }
}
