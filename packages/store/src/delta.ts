// Pure incremental delta: lets the worker send minimal changes instead of re-pushing the
// whole window. Returns null for a no-op so the caller can skip the postMessage entirely.
import type { ProjectionDelta, ProjectionResult } from '@statebloom/boundaries';

export function diffWindows<Row>(
  prev: ProjectionResult<Row> | null,
  next: ProjectionResult<Row>,
  rowEq: (a: Row, b: Row) => boolean
): ProjectionDelta<Row> | null {
  if (!prev || prev.start !== next.start || prev.rows.length !== next.rows.length) {
    return { type: 'reset', result: next };
  }
  const changes: Array<{ pos: number; row: Row }> = [];
  for (let i = 0; i < next.rows.length; i++) {
    const a = prev.rows[i];
    const b = next.rows[i];
    if (a === undefined || b === undefined || !rowEq(a, b)) {
      if (b !== undefined) changes.push({ pos: next.start + i, row: b });
    }
  }
  if (changes.length === 0 && prev.count === next.count) return null;
  return { type: 'patch', changes, count: next.count };
}
