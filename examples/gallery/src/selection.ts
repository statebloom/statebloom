import type { VirtualListOptions } from '@statebloom/view/virtual-list';
import type { Task } from './tasks.js';

type SelectionReport = Parameters<NonNullable<VirtualListOptions<Task>['onSelectionChange']>>;

/** What a grid reports as selected, for a readout. A range in `pending` is of rows not loaded yet. */
export function selectionText(...[, , ids = [], all, pending]: SelectionReport): string {
  if (all) return 'every row';
  return `${pending.reduce((sum, { end, start }) => sum + end - start, ids.length)} rows`;
}
