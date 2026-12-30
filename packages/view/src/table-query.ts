// The optional in-memory row model for Table. Pure and separately exported so a consumer whose data
// lives in a backend (sorting/filtering in SQL) never pays for it: with this package's
// `sideEffects: false` + ESM, an unused barrel export tree-shakes away under any modern bundler, so
// no subpath export is needed for that property.
//
// Table itself never calls this (see table.ts's module header): the primitive owns query state;
// resolving that state against in-memory data is the consumer's job. This module imports only
// types from table.ts (`import type`), so the dependency edge is erased at runtime, and table.ts
// must not import this file back. A value import cycle between the two would defeat
// tree-shaking; keeping this edge type-only and one-directional is what keeps `applyTableQuery`
// tree-shakeable.
import type { TableColumn, TableQuery } from './table.js';

/**
 * Column value as plain text, for filter matching only. `null` becomes `''`: a row with no value
 * for a filterable column never matches a non-empty filter value, which is the correct
 * no-op. Do not reuse this for sorting: see `compareValues`, which must keep `null` distinguishable
 * from `''` for NULLs-last to be decidable at all.
 */
const text = (value: string | number | null): string => (value === null ? '' : String(value));

/** A {@link TableColumn} whose `value` accessor is present; narrows it so call sites never need a
 *  non-null assertion to invoke it after filtering on this guard. */
type ValueColumn<Row> = TableColumn<Row> & { value: (row: Row) => string | number | null };
const hasValue = <Row>(column: TableColumn<Row>): column is ValueColumn<Row> =>
  column.value !== undefined;

/**
 * Direction-aware comparator with NULLs last in both directions, matching the SQL convention a
 * backend-resolved table gets from `NULLS LAST`. A naive
 * `descending ? -ascending(a, b) : ascending(a, b)` would move nulls from last to first on
 * descending (the same trap as Postgres's DESC-defaults-to-NULLS-FIRST); both branches must opt
 * out of that explicitly, which is why the null checks run before the direction
 * negation. `NaN` is a missing value too: `NaN - x` is `NaN`, which `Array#sort` reads as "equal",
 * so treating it as a value would make the comparator inconsistent and leave finite values
 * unsorted.
 *
 * Numeric-vs-numeric compares numerically (`10` sorts after `9`, never before it lexicographically).
 * Text-vs-text is a locale string compare (`collator`, the default-locale `Intl.Collator`, which is
 * what `localeCompare` uses). A column whose accessor returns a number for one row and a string for
 * another, which the `string | number | null` union on `TableColumn.value` allows, has its numbers
 * before its text. Comparing such a pair as text would be no order at all: `9 < 10`, `10 < '5'` and
 * `'5' < 9`.
 *
 * May return `-0` for an equal descending pair (`Object.is`-distinct from `0`, but every real
 * comparator consumer, `Array#sort` included, only tests `< 0` / `> 0`, so this is harmless).
 * Do not assert `toBe(0)` on that case; use `toBeGreaterThanOrEqual(0)`/looser equality instead.
 */
function compareValues(
  a: string | number | null,
  b: string | number | null,
  descending: boolean,
  collator: Intl.Collator
): number {
  // A missing key is `null`, or a `NaN` from e.g. `Number(blankCell)`.
  const aMissing = a === null || Number.isNaN(a);
  const bMissing = b === null || Number.isNaN(b);
  if (aMissing || bMissing) return aMissing === bMissing ? 0 : aMissing ? 1 : -1;
  const base =
    typeof a === 'number'
      ? typeof b === 'number'
        ? a - b
        : -1
      : typeof b === 'number'
        ? 1
        : collator.compare(a, b);
  return descending ? -base : base;
}

/**
 * Resolve a {@link TableQuery} against in-memory rows: global search over `searchable` columns
 * first, then per-column value filters over `filterable` columns, then the sort. Pure: `rows` is
 * never mutated; every branch returns a freshly filtered (and, when sorting, freshly sorted) array,
 * never `rows` itself or an alias of it.
 *
 * A column participating in search, a value filter, or the active sort but missing `value` is
 * skipped rather than throwing: that column does not filter or sort, so a partially configured
 * table degrades instead of breaking every render. A search has no effect when no column can be
 * searched, because none is `searchable` or none of those has a `value`.
 *
 * Ties: `Array#sort` has been spec-guaranteed stable since ES2019, so rows that compare equal keep
 * their relative input order; that is the only tiebreak this primitive offers. `applyTableQuery` is
 * generic over `Row` and has no `id` to tie-break on (as a SQL keyset cursor would); a consumer
 * that needs a specific tie order should pre-sort `rows` by that key before calling this.
 *
 * ## What this does not do
 *
 * This is a scope boundary and lists no backlog. The positive job is narrow: an adopter whose data is
 * already in memory gets a working sorted/filtered/searched table without writing sort, filter, or
 * search logic, which is the right trade for a small table, where a general row-model library would
 * be overkill. Everything past that trade is out of scope, and this primitive will not grow toward
 * it:
 *
 * - **No column resize or reorder.** Those are header/layout state and fall outside a row model, and
 *   `createTable`'s header is deliberately minimal (sort affordance + `data-filtered` only). Pinning is
 *   `VirtualListColumn.pinned`, which the list lays out.
 * - **No grouping or aggregation.** No group rows, no subtotals, no aggregate accessors. The output
 *   is always a flat `Row[]` drawn from the input, never a synthesized row.
 * - **No cell selection or cell spanning.** `createTable` delegates row selection to `virtual-list`
 *   (`TableHandle.list`); rectangular cell ranges, drag-select, and row/column spans have no
 *   representation here at all.
 * - **No server-side row-model contract.** There is no pagination cursor, no page count, no
 *   fetch/refetch protocol, no async state. `TableQuery` is a plain value a consumer hands to
 *   whatever data layer it already has; resolving it remotely is the consumer's job. `createTable`
 *   deliberately has no explicit page controls either.
 *
 * **An adopter who needs any of the above should use a purpose-built row model; on Lit, that is
 * `@tanstack/lit-table`** (TanStack Table v9's Lit adapter, a `TableController` reactive
 * controller), composed with `createTable`'s accessible sortable header and `virtual-list`'s
 * rendering. `packages/view/README.md` ("Beyond `applyTableQuery`") describes which layer owns
 * what. StateBloom composes with a row model; it does not compete with one.
 */
export function applyTableQuery<Row>(
  rows: readonly Row[],
  query: TableQuery,
  columns: ReadonlyArray<TableColumn<Row>>
): Row[] {
  const byKey = new Map(columns.map((column) => [column.key, column]));
  const needle = query.globalFilter.trim().toLowerCase();
  const searchable = columns.filter(
    (column): column is ValueColumn<Row> => column.searchable === true && hasValue(column)
  );
  const activeFilters = Object.entries(query.columnFilters).filter(
    ([, values]) => values.length > 0
  );

  const filtered = rows.filter((row) => {
    if (
      needle !== '' &&
      searchable.length > 0 &&
      !searchable.some((column) => text(column.value(row)).toLowerCase().includes(needle))
    ) {
      return false;
    }
    for (const [key, values] of activeFilters) {
      const column = byKey.get(key);
      if (!column || column.filterable !== true || !hasValue(column)) continue;
      if (!values.includes(text(column.value(row)))) return false;
    }
    return true;
  });

  const sort = query.sort;
  if (sort === null) return filtered;
  const sortColumn = byKey.get(sort.columnKey);
  if (!sortColumn || !hasValue(sortColumn)) return filtered;
  const accessor = sortColumn.value;
  const descending = sort.direction === 'descending';
  const collator = new Intl.Collator();
  // Decorate–sort–undecorate: each row's key is read once, not twice per comparison. The
  // decorated array is fresh, so `rows` stays untouched; `Array#sort` is stable, so ties keep their
  // input order.
  return filtered
    .map((row) => ({ key: accessor(row), row }))
    .sort((a, b) => compareValues(a.key, b.key, descending, collator))
    .map((entry) => entry.row);
}
