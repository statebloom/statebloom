import { describe, expect, it } from 'vitest';
import { applyTableQuery } from './table-query.js';
import type { TableColumn, TableQuery } from './table.js';

interface Row {
  name: string;
  size: number | null;
  team: string;
}
const rows: Row[] = [
  { name: 'alpha', size: 3, team: 'red' },
  { name: 'Beta', size: null, team: 'blue' },
  { name: 'gamma', size: 1, team: 'red' },
];
// `name` is searchable but not filterable; `team` is filterable but deliberately not searchable —
// that asymmetry is what makes the "searches only searchable columns" test below a real negative
// control (searching 'red', a `team` value, must find nothing) rather than one that happens to pass
// regardless of whether the searchable filter is applied.
const columns: Array<TableColumn<Row>> = [
  { key: 'name', header: 'Name', cell: (r) => r.name, searchable: true, value: (r) => r.name },
  { key: 'size', header: 'Size', cell: (r) => r.size, sortable: true, value: (r) => r.size },
  { key: 'team', header: 'Team', cell: (r) => r.team, filterable: true, value: (r) => r.team },
];
const q = (over: Partial<TableQuery>): TableQuery => ({
  columnFilters: {},
  globalFilter: '',
  sort: null,
  ...over,
});

describe('applyTableQuery', () => {
  it('returns rows unchanged for an empty query', () => {
    expect(applyTableQuery(rows, q({}), columns)).toEqual(rows);
  });

  it('searches only searchable columns, case-insensitively', () => {
    expect(applyTableQuery(rows, q({ globalFilter: 'BET' }), columns).map((r) => r.name)).toEqual([
      'Beta',
    ]);
    // 'red' is a `team` value, and `team` is not searchable — this must find nothing. If global
    // search scanned every column instead of only `searchable` ones, this would wrongly match
    // both red rows.
    expect(applyTableQuery(rows, q({ globalFilter: 'red' }), columns)).toEqual([]);
  });

  it('filters by column values', () => {
    expect(
      applyTableQuery(rows, q({ columnFilters: { team: ['red'] } }), columns).map((r) => r.name)
    ).toEqual(['alpha', 'gamma']);
  });

  it('treats an empty value list as unfiltered', () => {
    expect(applyTableQuery(rows, q({ columnFilters: { team: [] } }), columns)).toEqual(rows);
  });

  it('sorts ascending with NULLs last', () => {
    expect(
      applyTableQuery(
        rows,
        q({ sort: { columnKey: 'size', direction: 'ascending' } }),
        columns
      ).map((r) => r.size)
    ).toEqual([1, 3, null]);
  });

  it('sorts descending with NULLs STILL last', () => {
    expect(
      applyTableQuery(
        rows,
        q({ sort: { columnKey: 'size', direction: 'descending' } }),
        columns
      ).map((r) => r.size)
    ).toEqual([3, 1, null]);
  });

  it('sorts numeric values numerically, not lexicographically', () => {
    // '10' < '2' as strings — this fixture is a negative control against a lexicographic-fallback
    // implementation, which would sort 10 before 2.
    interface NumRow {
      n: number;
    }
    const numRows: NumRow[] = [{ n: 9 }, { n: 10 }, { n: 2 }];
    const numColumns: Array<TableColumn<NumRow>> = [
      { key: 'n', header: 'N', cell: (r) => r.n, sortable: true, value: (r) => r.n },
    ];
    expect(
      applyTableQuery(
        numRows,
        q({ sort: { columnKey: 'n', direction: 'ascending' } }),
        numColumns
      ).map((r) => r.n)
    ).toEqual([2, 9, 10]);
  });

  it('sorts numbers before text, whatever order the rows come in', () => {
    interface MixedRow {
      n: number | string;
    }
    const mixedColumns: Array<TableColumn<MixedRow>> = [
      { key: 'n', cell: (r) => r.n, sortable: true, value: (r) => r.n },
    ];
    const sorted = (values: readonly (number | string)[], direction: 'ascending' | 'descending') =>
      applyTableQuery(
        values.map((n) => ({ n })),
        q({ sort: { columnKey: 'n', direction } }),
        mixedColumns
      ).map(({ n }) => n);
    for (const values of [
      [9, 10, '5'],
      [9, '5', 10],
      [10, 9, '5'],
      [10, '5', 9],
      ['5', 9, 10],
      ['5', 10, 9],
    ]) {
      expect(sorted(values, 'ascending')).toEqual([9, 10, '5']);
      expect(sorted(values, 'descending')).toEqual(['5', 10, 9]);
    }
  });

  it('does not mutate the input array', () => {
    const copy = [...rows];
    applyTableQuery(rows, q({ sort: { columnKey: 'size', direction: 'ascending' } }), columns);
    expect(rows).toEqual(copy);
  });

  it('ignores a sort on a column with no value accessor', () => {
    const noValue: Array<TableColumn<Row>> = [
      { key: 'size', header: 'S', cell: (r) => r.size, sortable: true },
    ];
    expect(
      applyTableQuery(rows, q({ sort: { columnKey: 'size', direction: 'ascending' } }), noValue)
    ).toEqual(rows);
  });

  it('ignores a column filter on a column with no value accessor', () => {
    const noValue: Array<TableColumn<Row>> = [
      { key: 'team', header: 'Team', cell: (r) => r.team, filterable: true },
    ];
    expect(applyTableQuery(rows, q({ columnFilters: { team: ['red'] } }), noValue)).toEqual(rows);
  });

  it('ignores a search when no searchable column has a value accessor', () => {
    const noValue: TableColumn<Row> = { key: 'team', cell: (r) => r.team, searchable: true };
    const search = q({ globalFilter: 'alp' });
    expect(applyTableQuery(rows, search, [noValue])).toEqual(rows);
    // A column that can be searched still filters beside it.
    expect(applyTableQuery(rows, search, [noValue, ...columns])).toEqual([rows[0]]);
  });

  it('ignores a search when no column is searchable', () => {
    const plain = columns.map((column) => ({ ...column, searchable: false }));
    expect(applyTableQuery(rows, q({ globalFilter: 'alp' }), plain)).toEqual(rows);
  });
});

describe('applyTableQuery — NaN sort keys and accessor cost', () => {
  interface NumRow {
    id: string;
    n: number | null;
  }
  const sortBy = (direction: 'ascending' | 'descending'): TableQuery =>
    q({ sort: { columnKey: 'n', direction } });

  it('sorts finite values in both directions with any number of NaN rows, which come last', () => {
    const numColumns: Array<TableColumn<NumRow>> = [
      { key: 'n', cell: (r) => String(r.n), sortable: true, value: (r) => r.n },
    ];
    const input: NumRow[] = [
      { id: 'a', n: 3 },
      { id: 'b', n: Number.NaN },
      { id: 'c', n: 1 },
      { id: 'd', n: null },
      { id: 'e', n: Number.NaN },
      { id: 'f', n: 2 },
    ];
    const ids = (direction: 'ascending' | 'descending'): string[] =>
      applyTableQuery(input, sortBy(direction), numColumns).map((r) => r.id);
    // Finite values in order, then the missing ones (NaN and null alike) in input order.
    expect(ids('ascending')).toEqual(['c', 'f', 'a', 'b', 'd', 'e']); //
    expect(ids('descending')).toEqual(['a', 'f', 'c', 'b', 'd', 'e']); //
  });

  it('reads the sort accessor at most once per row per call', () => {
    let calls = 0;
    const N = 10_000;
    const numColumns: Array<TableColumn<NumRow>> = [
      {
        key: 'n',
        cell: (r) => String(r.n),
        sortable: true,
        value: (r) => {
          calls++;
          return r.n;
        },
      },
    ];
    // Deterministic scrambled order (no Math.random).
    const input: NumRow[] = Array.from({ length: N }, (_, i) => ({
      id: `r${i}`,
      n: (i * 7919) % N,
    }));
    const sorted = applyTableQuery(input, sortBy('ascending'), numColumns);
    expect(calls).toBeLessThanOrEqual(N); //
    expect(sorted.map((r) => r.n)).toEqual(Array.from({ length: N }, (_, i) => i));
  });
});
