// The opt-in checkbox column of `createVirtualList` (`selectionColumn`), before those of the application.
//
// It is an ordinary column to the layout and the keyboard, with a native checkbox in each cell. The
// selection is the state and the boxes show it: a box that changed toggles its row, and is then set to
// what the row's `aria-selected` says. The state of a box is written as a property after the row has
// rendered, never through the template, which would not notice that the user changed it.
//
// The header's box selects or clears every row of the result. It is checked for a select-all without
// exceptions, or when every row is loaded and selected: a count of selected ids proves nothing, since one
// of them may have left the result while it was out of view.
import { html } from 'lit-html';
import { SELECTION_COLUMN_SETUP } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { render } from './render.js';
import { effect, unowned } from './signals.js';
import { styleProperties, type StyleProperties } from './style-properties.js';
import { addHeaderControl } from './virtual-list-header.js';
import { selectionHas } from './virtual-list-identity.js';
import { countRanks } from './virtual-list-ranks.js';
import { SELECTION_COLUMN_KEY } from './virtual-list-scaffold.js';
import { clearSelection, selectAll, toggleSelection } from './virtual-list-selection.js';
import { gridTag, gridText, type VirtualListState } from './virtual-list-state.js';
import type { VirtualListColumn } from './virtual-list-types.js';

/** What the list calls on its selection column. */
export interface SelectionColumn<Row> {
  /** Show the selection in the header's box, after the rows changed. */
  sync(): void;
  /** Name and set the box of a row that has just rendered into `host`. */
  updateRow(host: HTMLElement, row: Row, rank: number, selected: boolean): void;
}

/** The label fills its cell, so a press beside the box does not open the row. */
const LABEL_STYLE: StyleProperties = {
  'align-items': 'center',
  display: 'flex',
  height: '100%',
  'justify-content': 'center',
};

const boxTemplate = () =>
  html`<label ${styleProperties(LABEL_STYLE)}><input type="checkbox" /></label>`;

/** The column, put before those of the application. */
export const SELECTION_COLUMN: VirtualListColumn<unknown> = {
  cell: boxTemplate,
  key: SELECTION_COLUMN_KEY,
};

const reported = {
  multiselectable: new WeakSet<HTMLElement>(),
  rowLabel: new WeakSet<HTMLElement>(),
};

function reportSetup(container: HTMLElement, missing: keyof typeof reported): void {
  // By container, which `sb-table` and `sb-virtual-list` keep when they create their list again.
  if (reported[missing].has(container)) return;
  reported[missing].add(container);
  const tag = gridTag(container);
  emitDiagnostic({
    code: SELECTION_COLUMN_SETUP.code,
    message:
      (missing === 'multiselectable'
        ? `<${tag}> has selectionColumn without multiselectable, so it shows no checkboxes. Fix: set ` +
          'multiselectable too. '
        : `<${tag}> has a selection column but no rowLabel, or one that returned no text, so a ` +
          'checkbox is named by the number of its row. Fix: set rowLabel: (row) => row.title. ') +
      `See: ${SELECTION_COLUMN_SETUP.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}

// As in virtual-list-input.ts: only the bare `process.env.NODE_ENV` read folds in a production bundle, and
// with no `process` at all the page takes the development posture.
/** {@link reportSetup} where development checks run. */
export let selectionColumnReport: typeof reportSetup | undefined;
try {
  if (process.env.NODE_ENV !== 'production') selectionColumnReport = reportSetup;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  selectionColumnReport = reportSetup;
}

/** How much of the result is selected. */
function selectedPart<Row>(s: VirtualListState<Row>): 'all' | 'none' | 'some' {
  const sel = s.selection.peek();
  const keys = sel.ids.size + countRanks(sel.ranks);
  if (keys === 0) return sel.all ? 'all' : 'none';
  // Too few keys to cover the result, so its rows need no look.
  if (s.count === 0 || keys < s.count || s.windowStart > 0 || s.rows.length < s.count)
    return 'some';
  const { rowId } = s.options;
  const uniform = s.rows.every(
    (row, rank) => row !== null && selectionHas(sel, rank, rowId?.(row)) !== sel.all
  );
  if (!uniform) return 'some';
  return sel.all ? 'none' : 'all';
}

/** Set a box. The default goes along, so that resetting a form around the grid changes no box. */
function setBox(box: HTMLInputElement, checked: boolean): void {
  box.defaultChecked = checked;
  box.checked = checked;
}

/** Let the control in `cell` fill it: a press on the padding of a theme would miss it. */
export function fillCell(cell: HTMLElement): void {
  cell.style.alignSelf = 'stretch';
  cell.style.padding = '0';
}

/** The cell of the column in `row`. It is before those of the application, where no other has its class. */
const selectionCell = (row: HTMLElement): HTMLElement =>
  row.getElementsByClassName(SELECTION_COLUMN_KEY)[0] as HTMLElement;

/** Per-process sequence for the DOM ids of the header boxes. */
let boxSeq = 0;

/** Set up the column on a list that has {@link SELECTION_COLUMN} among its columns. */
export function mountSelectionColumn<Row>(s: VirtualListState<Row>): SelectionColumn<Row> {
  const headerCell = selectionCell(s.header);
  fillCell(headerCell);
  render(boxTemplate(), headerCell);
  const headerBox = headerCell.querySelector('input')!;
  // Not the prefix of the rows' ids, which the list takes for a reference of its own.
  headerBox.id = `sb-virtual-list-select-all-${(boxSeq += 1)}`;
  headerBox.tabIndex = -1;

  const sync = (): void => {
    const part = selectedPart(s);
    setBox(headerBox, part === 'all');
    headerBox.indeterminate = part === 'some';
  };
  unowned(() => {
    s.disposers.push(
      effect(() => {
        s.selection();
        sync();
      }),
      effect(() =>
        headerBox.setAttribute('aria-label', gridText.read(s.options.messages).selectAll)
      )
    );
  });
  addHeaderControl(s, {
    cell: headerCell,
    press() {
      if (selectedPart(s) === 'all') clearSelection(s);
      else selectAll(s);
      sync(); // also when nothing changed, since a click changed the box
    },
    target: headerBox,
  });

  // The layer is the list's own and goes with it, so this needs no removal.
  s.layer.addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement;
    const host = box.closest<HTMLElement>('[data-rowindex]');
    if (!host || !selectionCell(host).contains(box)) return;
    toggleSelection(s, Number(host.dataset.rowindex));
    // The row has not rendered again if a listener undid the change.
    setBox(box, host.hasAttribute('data-selected'));
  });

  return {
    sync,
    updateRow(host, row, rank, selected) {
      const cell = selectionCell(host);
      // A cell that sticks or stops doing so gets, or loses, an alignment of its own.
      if (cell.style.alignSelf === '' || cell.style.padding === '') fillCell(cell);
      const box = cell.querySelector('input')!;
      setBox(box, selected);
      const label = s.options.rowLabel?.(row);
      if (!label) selectionColumnReport?.(s.container, 'rowLabel');
      const name = gridText.read(s.options.messages).selectRow(label || String(rank + 1));
      if (box.getAttribute('aria-label') !== name) box.setAttribute('aria-label', name);
    },
  };
}
