// The `@statebloom/view/table` entry point: the headless Table (`createTable`) and its opt-in
// in-memory row model (`applyTableQuery`), and the element over it (`<sb-table>`), with the same names the root barrel exports for them.
// Its module graph is the table, the virtual list it composes and lit-html; it reaches neither
// `motion` nor `@floating-ui/dom`, so a no-build page loading it does not fetch either
// (`subpath-graph.node.test.ts`). `table.ts` does not import `table-query.ts`, so this file joins them.
export {
  createTable,
  type SortDirection,
  type TableColumn,
  type TableColumnFilters,
  type TableHandle,
  type TableOptions,
  type TableQuery,
  type TableSortState,
} from './table.js';
export { applyTableQuery } from './table-query.js';
export {
  TABLE_DEFAULT_TAG,
  TableElement,
  defineTable,
  table,
  type SortChangeDetail,
  type TableFactoryOptions,
} from './table-element.js';
