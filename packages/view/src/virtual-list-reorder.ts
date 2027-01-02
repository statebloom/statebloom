// What a list needs to know of the code that lets the user move its rows. That code is in reorderable-rows.ts,
// which no list imports: an application that wants it hands it over (`provideRowReorder`), as it does with the
// code for rows that grow.
import { REORDER_COLUMN_SETUP } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { gridTag, type VirtualListState } from './virtual-list-state.js';
import type { VirtualListColumn, VirtualListOptions } from './virtual-list-types.js';

/** What a list calls on the code that moves its rows. */
export interface RowReorder<Row> {
  /** Whether rows can be moved now. They cannot while the table is sorted. */
  allow(allowed: boolean): void;
  dispose(): void;
  /** The rows or their count changed and are still to be rendered. */
  follow(): void;
  /** The list is done with a change of the rows: the last thing it does. */
  followed(): void;
  /** Rows were assigned to hosts, which may render them only at the end of a batch. */
  rendered(): void;
  /** Name and set the handle of a row that has just rendered into `host`. */
  updateRow(host: HTMLElement, row: Row, rank: number): void;
}

/** The code that moves rows. */
export interface RowReorderSource {
  /** Set it up on a list that has these columns. */
  mount<Row>(s: VirtualListState<Row>, rowId: (row: Row) => string): RowReorder<Row>;
  /** `columns` with that of the handles at its side. */
  withHandles<Row>(
    columns: ReadonlyArray<VirtualListColumn<Row>>
  ): ReadonlyArray<VirtualListColumn<Row>>;
}

let source: RowReorderSource | undefined;

/** Let the lists created from now on have rows that the user can move. */
export function provideRowReorder(next: RowReorderSource): void {
  source = next;
}

// not-ui-text: a diagnostic
const PROBLEMS = {
  module: [
    'the page has not loaded the code for it',
    "call enableReorderableRows() from '@statebloom/view/reorderable-rows' before the grid is created",
  ],
  rowId: ['it has no rowId to tell the rows apart by', 'pass rowId: (row) => row.id'],
} as const;

// By container, which `sb-table` and `sb-virtual-list` keep when they create their list again.
const reported = new WeakSet<HTMLElement>();

function reportSetup(container: HTMLElement, problem: keyof typeof PROBLEMS): void {
  if (reported.has(container)) return;
  reported.add(container);
  const tag = gridTag(container);
  const [cause, fix] = PROBLEMS[problem];
  emitDiagnostic({
    code: REORDER_COLUMN_SETUP.code,
    message:
      `<${tag}> has reorderColumn but shows no handles: ${cause}. Fix: ${fix}. ` +
      `See: ${REORDER_COLUMN_SETUP.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}

// As in virtual-list-input.ts: only the bare `process.env.NODE_ENV` read folds in a production bundle, and
// with no `process` at all the page takes the development posture.
let setupReport: typeof reportSetup | undefined;
try {
  if (process.env.NODE_ENV !== 'production') setupReport = reportSetup;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  setupReport = reportSetup;
}

/** The code that moves the rows of a list with these options, if it is to have it and can. */
export function rowReorderFor<Row>({
  container,
  reorderColumn,
  rowId,
}: VirtualListOptions<Row>): RowReorderSource | undefined {
  if (!reorderColumn) return undefined;
  if (source !== undefined && rowId !== undefined) return source;
  setupReport?.(container, source === undefined ? 'module' : 'rowId');
  return undefined;
}
