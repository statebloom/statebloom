// The three scenarios without a store: published components wired as an application wires them.
import { button } from '@statebloom/ui/button';
import { openDialog, type DialogHandle } from '@statebloom/ui/dialog';
import { defineInput, input } from '@statebloom/ui/input';
import { computed, effect, html, render, signal, type TemplateResult } from '@statebloom/view';
import { applyTableQuery, defineTable, type TableColumn } from '@statebloom/view/table';
import { DATA } from '../config.mjs';
import type { Scenario } from './page.js';
import { settle } from './probe.js';

/** Renders `view` into `main`, again after each change of a signal it reads. */
export function show(main: HTMLElement, view: () => TemplateResult): void {
  effect(() => {
    render(view(), main);
  });
}

/** The first cell of the first row under the header that is in view; empty when no row is. */
export function firstRow(): string {
  const grid = document.querySelector('sb-table [role="grid"]');
  const top = grid?.querySelector('[role="row"]')?.getBoundingClientRect().bottom;
  if (!grid || top === undefined) return '';
  let first: { readonly text: string; readonly y: number } | undefined;
  for (const cell of grid.querySelectorAll('[role="row"] > [role="gridcell"]:first-child')) {
    const { y } = cell.getBoundingClientRect();
    if (y >= top - 1 && (first === undefined || y < first.y)) {
      first = { text: cell.textContent.trim(), y };
    }
  }
  return first?.text ?? '';
}

export const status = (): string =>
  document.querySelector('main [role="status"]')?.textContent.trim() ?? '';

interface Item {
  readonly id: string;
  readonly name: string;
  readonly owner: string;
  readonly state: string;
}
const OWNERS = ['Ada', 'Grace', 'Katherine', 'Margaret', 'Radia'];
const STATES = ['Open', 'In review', 'Done'];
const itemId = (item: Item): string => item.id;

/** Types one more character in the filter over a grid of 10,000 rows. */
export function filterGrid(main: HTMLElement): Scenario {
  defineInput();
  defineTable();
  const items: readonly Item[] = Array.from({ length: DATA.filterRows }, (_, rank) => ({
    id: `i${rank}`,
    name: `Item ${rank}`,
    owner: OWNERS[rank % OWNERS.length]!,
    state: STATES[rank % STATES.length]!,
  }));
  const column = (key: keyof Item, header: string): TableColumn<Item> => ({
    key,
    header,
    cell: (item) => item[key],
    searchable: true,
    value: (item) => item[key],
  });
  const columns = [column('name', 'Name'), column('owner', 'Owner'), column('state', 'State')];
  const query = signal('');
  const shown = computed(() =>
    applyTableQuery(items, { columnFilters: {}, globalFilter: query(), sort: null }, columns)
  );
  show(
    main,
    () => html`
      ${input({ label: 'Filter', onInput: (text) => query.set(text), value: query() })}
      <p role="status">${shown().length} items</p>
      <sb-table
        caption="Items"
        row-height=${DATA.rowHeight}
        global-filter=${query()}
        .columns=${columns}
        .rows=${shown()}
        .rowId=${itemId}
      ></sb-table>
    `
  );
  const field = (): HTMLInputElement => document.querySelector('sb-input input')!;
  return {
    async prepare() {
      query.set('item 4');
      await settle();
      field().focus();
      field().setSelectionRange(field().value.length, field().value.length);
    },
    state: () => `"${field().value}": ${status()}, first ${firstRow()}`,
  };
}

/** Opens a dialog with a small form. */
export function openDialogScenario(main: HTMLElement): Scenario {
  defineInput();
  let handle: DialogHandle | undefined;
  const close = (): void => {
    handle?.destroy();
    handle = undefined;
  };
  const open = (): void => {
    handle = openDialog({
      heading: 'Edit item',
      body: html`
        ${input({ label: 'Name' })} ${input({ label: 'Owner' })} ${input({ label: 'State' })}
      `,
      actions: [
        { label: 'Cancel', onSelect: close, variant: 'outline' },
        { label: 'Save', onSelect: close, variant: 'primary' },
      ],
      onClose: close,
    });
  };
  show(main, () => html`${button({ onClick: open }, 'Edit')}`);
  return {
    async prepare() {
      close();
    },
    state() {
      const surface = document.querySelector('dialog');
      if (!surface?.open) return 'no dialog';
      const heading = surface.querySelector('h2')?.textContent.trim();
      const focus = surface.contains(document.activeElement) ? 'inside' : 'outside';
      return `"${heading}" with ${surface.querySelectorAll('input').length} fields, focus ${focus}`;
    },
  };
}

/** Scrolls a grid of 100,000 rows and 20 columns with the wheel. */
export function scrollRows(main: HTMLElement): Scenario {
  defineTable();
  interface Row {
    readonly id: string;
    readonly rank: number;
  }
  const rows: readonly Row[] = Array.from({ length: DATA.scrollRows }, (_, rank) => ({
    id: `r${rank}`,
    rank,
  }));
  const columns = Array.from({ length: DATA.scrollColumns }, (_, index): TableColumn<Row> => ({
    key: `c${index}`,
    header: `Column ${index + 1}`,
    cell: ({ rank }) => (index === 0 ? `Row ${rank}` : `${rank}:${index}`),
  }));
  show(
    main,
    () => html`
      <sb-table
        caption="Rows"
        row-height=${DATA.rowHeight}
        .columns=${columns}
        .rows=${rows}
        .rowId=${(row: Row) => row.id}
      ></sb-table>
    `
  );
  return {
    async prepare() {
      document.querySelector('sb-table [role="grid"]')!.scrollTop = 0;
    },
    state: () => `first in view ${firstRow()}`,
  };
}
