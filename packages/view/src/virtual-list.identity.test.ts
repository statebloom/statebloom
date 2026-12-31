// Row DOM ids must be unique per list instance, not merely per position within one list.
//
// If ids were derived from the row's rank alone, two lists on one page would both emit the same
// ids, and `getElementById`/`aria-activedescendant` resolution would land on whichever came first
// in document order — the other grid.
//
// Within a single list, at most one element carries a given row id (a hidden pool host sheds the id
// it wore while visible); this file checks the same holds across lists.
//
// The assertions below deliberately never hardcode an id string. The id scheme is internal
// (`virtual-list.ts` says so: `data-rowindex` is the stable test selector, "decoupled from the id
// scheme"), so pinning a literal would couple the tests to it. What is pinned is the invariant: ids
// are unique document-wide, and each grid's `aria-activedescendant` resolves to a row inside that
// grid's own subtree.
import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { type VirtualListColumn, type VirtualList, createVirtualList } from './virtual-list.js';

interface Row {
  id: string;
  title: string;
}

const columns: VirtualListColumn<Row>[] = [
  { key: 'id', cell: (r) => r.id },
  { key: 'title', cell: (r) => r.title },
];

const ROW_H = 20;
const lists: VirtualList<Row>[] = [];
const containers: HTMLElement[] = [];

function mountGrid(): { container: HTMLElement; list: VirtualList<Row> } {
  const container = document.createElement('div');
  document.body.append(container);
  const list = createVirtualList<Row>({
    container,
    rowHeight: ROW_H,
    columns,
    viewportHeight: 100,
    overscan: 2,
  });
  lists.push(list);
  containers.push(container);
  return { container, list };
}

const mkRows = (n: number): Row[] =>
  Array.from({ length: n }, (_unused, i) => ({ id: `t${i}`, title: `Task ${i}` }));

const reset = (rows: Row[]): ProjectionDelta<Row> => ({
  kind: 'reset',
  result: { rows, start: 0, count: rows.length },
});

/** Every row-host id currently in the document, across all mounted grids. */
const allRowIds = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-rowindex]')].map((el) => el.id);

afterEach(() => {
  for (const l of lists.splice(0)) l.dispose();
  for (const c of containers.splice(0)) c.remove();
  for (const el of document.querySelectorAll('[aria-live="polite"]')) el.remove();
});

describe('two grids on one page', () => {
  it('emit no duplicate row ids', () => {
    const a = mountGrid();
    const b = mountGrid();
    a.list.apply(reset(mkRows(6)));
    b.list.apply(reset(mkRows(6)));

    const ids = allRowIds();
    // Guard against a vacuous pass: if the grids rendered nothing, "no duplicates" is trivially
    // true and this test would protect nothing.
    expect(ids.length).toBeGreaterThanOrEqual(12);
    expect(ids.every((id) => id !== '')).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("each grid's aria-activedescendant resolves inside its OWN subtree", () => {
    const a = mountGrid();
    const b = mountGrid();
    a.list.apply(reset(mkRows(6)));
    b.list.apply(reset(mkRows(6)));

    // Move each grid's cursor independently, so both carry a live activedescendant at once — the
    // state in which the collision actually misresolves.
    a.container.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    b.container.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));

    for (const { container } of [a, b]) {
      const aad = container.getAttribute('aria-activedescendant');
      expect(aad).toBeTruthy();
      // Resolution, not string equality. A colliding id still looks like a correct attribute
      // value; only resolving it shows that it points at the other grid's row.
      const globallyResolved = document.getElementById(aad!);
      expect(globallyResolved).not.toBeNull();
      expect(container.contains(globallyResolved)).toBe(true);
    }

    // And the two grids must not be naming the same node.
    expect(a.container.getAttribute('aria-activedescendant')).not.toBe(
      b.container.getAttribute('aria-activedescendant')
    );
  });

  it('keeps `data-rowindex` as the id-scheme-independent selector', () => {
    // `virtual-list.ts` documents `data-rowindex` as the stable test seam, so selectors on it keep
    // working whatever the id scheme is.
    const a = mountGrid();
    a.list.apply(reset(mkRows(6)));
    const row2 = a.container.querySelector<HTMLElement>('[data-rowindex="2"]');
    expect(row2).not.toBeNull();
    expect(row2!.id).not.toBe('');
  });
});
