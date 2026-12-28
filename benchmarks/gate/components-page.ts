// The count gate's second page: published components used as an application uses them, a table of
// 20 columns and 100,000 rows, a validated form and a dialog. The page hands the gate
// `window.workCounts`: how often a cell function ran, and how often the page and each component
// rendered. A render that changes nothing leaves no trace in the DOM, so it is counted here.
// `window.widenTable()` gives the table 200 columns that are together wider than it.
import {
  declarativeForm,
  DeclarativeFormElement,
  defineDeclarativeForm,
} from '@statebloom/ui/forms';
import { InputElement } from '@statebloom/ui/input';
import { effect, html, render } from '@statebloom/view';
import type { FormSchemaResult } from '@statebloom/view/forms';
import { defineOverlay, OverlayElement } from '@statebloom/view/overlays';
import { defineTable, type TableColumn, TableElement } from '@statebloom/view/table';

const ROWS = 100_000;
const COLUMNS = 20;
const WIDE_COLUMNS = 200;

let cells = 0;
const renders = { page: 0, table: 0, form: 0, field: 0, dialog: 0 };

/** Counts the calls of the method that `prototype` renders through, and runs it. */
function countRenders(prototype: object, method: string, name: keyof typeof renders): void {
  const original = Reflect.get(prototype, method) as ((this: unknown) => void) | undefined;
  if (original === undefined) throw new Error(`no ${method}() to count for the ${name}`);
  Reflect.set(prototype, method, function counted(this: unknown) {
    renders[name] += 1;
    original.call(this);
  });
}
countRenders(TableElement.prototype, 'updated', 'table');
countRenders(DeclarativeFormElement.prototype, 'requestRender', 'form');
countRenders(InputElement.prototype, 'updated', 'field');
countRenders(OverlayElement.prototype, 'updated', 'dialog');

interface Item {
  readonly id: string;
  readonly rank: number;
}
const rows: readonly Item[] = Array.from({ length: ROWS }, (_, rank) => ({ id: `r${rank}`, rank }));
const columnsOf = (length: number): ReadonlyArray<TableColumn<Item>> =>
  Array.from({ length }, (_, column) => ({
    key: `c${column}`,
    header: `Column ${column + 1}`,
    cell: (row: Item) => {
      cells += 1;
      return `${row.rank}:${column}`;
    },
  }));
const columns = columnsOf(COLUMNS);
const rowId = (row: Item): string => row.id;

function parse(draft: Record<string, boolean | string | string[]>): FormSchemaResult<string> {
  const title = String(draft.title);
  return title.length >= 3
    ? { data: title, success: true }
    : {
        error: { issues: [{ message: 'Write at least 3 characters.', path: ['title'] }] },
        success: false,
      };
}

defineTable();
defineDeclarativeForm();
defineOverlay();

const body = html`<p>The details of one item.</p>`;

// 33 rows of 32 px: the header and 20 rows of data.
const page = () => {
  renders.page += 1;
  return html`
    <sb-table
      style="height: 672px; width: 800px"
      caption="Items"
      row-height="32"
      .columns=${columns}
      .rows=${rows}
      .rowId=${rowId}
    ></sb-table>
    ${declarativeForm({
      fields: [{ kind: 'input', label: 'Title', name: 'title', liveValidate: true }],
      hideCancel: true,
      initialValues: { title: '' },
      parse,
      commit: () => {},
      submitLabel: 'Save',
    })}
    <button
      id="open"
      type="button"
      @click=${() => (document.querySelector('sb-overlay')!.open = true)}
    >
      Open
    </button>
    <sb-overlay heading="Details" .body=${body}></sb-overlay>
  `;
};

effect(() => {
  render(page(), document.body.querySelector('main')!);
});

const workCounts = {
  reset(): void {
    cells = 0;
    for (const name of Object.keys(renders) as Array<keyof typeof renders>) renders[name] = 0;
  },
  read: () => ({ cells, renders: { ...renders } }),
};

const widenTable = (): void => {
  Object.assign(document.querySelector('sb-table')!, {
    columns: columnsOf(WIDE_COLUMNS),
    gridTemplateColumns: `repeat(${WIDE_COLUMNS}, 120px)`,
  });
};

Object.assign(globalThis, { widenTable, workCounts });
