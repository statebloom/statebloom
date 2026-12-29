// The comparison has to fail for a version that is broken on purpose: in the overlay, the sink, an eviction
// or a query. Several of the queries are the ones an author would write first.
import {
  and,
  avg,
  caseWhen,
  count,
  eq,
  gt,
  inArray,
  isNull,
  isUndefined,
  max,
  min,
  not,
  sum,
} from '@tanstack/db';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { StoreBackend } from '@statebloom/store/internal';
import { report } from './harness/report';
import { PGLITE, SQLITE, TANSTACK } from './engines';
import { Difference, newTally, runSequence } from './harness/sequence';
import type { EngineVersion } from './harness/store';
import { SCHEMA } from './schema';
import { tanstackBackend } from './tanstack/backend';
import {
  linkedTo,
  mine,
  nullsFirst,
  nullsLast,
  OVERLAYS,
  projectionsOf,
  QUERIES,
  type Queries,
  withNotes,
  withOpenPrerequisites,
} from './tanstack/projections';

beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

/** SQLite with the SQL of its projections changed by `edit`. */
const withSql = (edit: (sql: string) => string): EngineVersion => ({
  ...SQLITE,
  projections: SQLITE.projections.map((it) => ({
    ...it,
    query: (engine, params, window) =>
      it.query(
        { ...engine, query: (sql, values) => engine.query(edit(sql), values) },
        params,
        window
      ),
  })),
});
const withBackend = (version: EngineVersion, change: (it: StoreBackend) => Partial<StoreBackend>) =>
  ({ ...version, backend: { ...version.backend, ...change(version.backend!) } }) as EngineVersion;
const withQueries = (queries: Partial<Queries>): EngineVersion => ({
  ...TANSTACK,
  fresh: async () => undefined as never,
  projections: projectionsOf({ ...QUERIES, ...queries } as Queries),
});
const withoutNotes: (it: StoreBackend) => Partial<StoreBackend> = (it) => ({
  async deleteProject(tx, id, { notes: _, ...tables }) {
    return it.deleteProject(tx, id, tables);
  },
});
/** SQLite's own order for nulls in place of the one a query names. */
const NULLS = / nulls (?:first|last)/g;

/** `blocked` with its test for a match and its order of the priorities as parameters. */
const blocked =
  (isFound: (id: never) => unknown, byPriority: 'asc' | typeof nullsLast): Queries['blocked'] =>
  (q, c, p) =>
    mine(q, c, p)
      .innerJoin({ open: withOpenPrerequisites(q, c) }, ({ open, t }) => eq(open.id, t.id))
      .leftJoin({ noted: withNotes(q, c) }, ({ noted, t }) => eq(noted.id, t.id))
      .leftJoin({ linked: linkedTo(q, c) }, ({ linked, t }) => eq(linked.id, t.id))
      .select(({ linked, noted, t }) => ({
        blocks_others: isFound(linked.id as never) as boolean,
        due_on: t.due_on,
        has_notes: isFound(noted.id as never) as boolean,
        id: t.id,
        pinned: t.pinned,
        priority: t.priority,
        title: t.title,
      }))
      .orderBy(({ t }) => t.priority, byPriority)
      .orderBy(({ t }) => t.due_on, nullsLast)
      .orderBy(({ t }) => t.id);

const BROKEN: ReadonlyArray<readonly [string, EngineVersion]> = [
  [
    'SQLite: a cleared column shows the old value',
    withSql((sql) =>
      sql.replaceAll(
        /CASE WHEN json_type\(o\.change, ('[^']+')\) IS NULL THEN (.+?) ELSE o\.change ->> '[^']+' END/g,
        'coalesce(o.change ->> $1, $2)'
      )
    ),
  ],
  [
    'SQLite: a deleted row shows until the server answers',
    withSql((sql) => sql.replaceAll('o.is_deleted IS NOT TRUE', 'TRUE')),
  ],
  [
    'SQLite: the overlay ignores which write is newest',
    withSql((sql) => sql.replaceAll('ORDER BY a.ts DESC', 'ORDER BY a.ts ASC')),
  ],
  ['SQLite: ORDER BY without the place of the nulls', withSql((sql) => sql.replaceAll(NULLS, ''))],
  [
    'SQLite: a join on one of its two columns',
    withSql((sql) => sql.replaceAll(' and "r"."priority" = "t"."priority"', '')),
  ],
  [
    'SQLite: the inner condition of the EXISTS is left out',
    withSql((sql) => sql.replaceAll(' and "p"."read_at" is null', '')),
  ],
  ['SQLite: a revocation leaves the notes', withBackend(SQLITE, withoutNotes)],
  [
    'SQLite: an older revision replaces a newer row',
    withBackend(SQLITE, (it) => ({
      sink: (engine, entries) =>
        it.sink(
          {
            ...engine,
            transaction: (fn) =>
              engine.transaction((tx) =>
                fn({
                  exec: (sql) => tx.exec(sql),
                  query: (sql, params) => tx.query(sql.replace(/ WHERE "\w+"\."revision" <=.*$/, ''), params),
                })
              ),
          },
          entries
        ),
    })),
  ],
  [
    'TanStack DB: a cleared column shows the old value',
    { ...TANSTACK, ...tanstackBackend(SCHEMA, OVERLAYS, { ignoresClears: true }) },
  ],
  [
    'TanStack DB: a deleted row shows until the server answers',
    { ...TANSTACK, ...tanstackBackend(SCHEMA, OVERLAYS, { ignoresDeletes: true }) },
  ],
  ['TanStack DB: a revocation leaves the notes', withBackend(TANSTACK, withoutNotes)],
  [
    'TanStack DB: NOT EXISTS as not(inArray(id, subquery))',
    withQueries({
      ready: (q, c, p) =>
        mine(q, c, p)
          .where(({ t }) => isNull(t.read_at))
          .where(({ t }) => not(inArray(t.id, withOpenPrerequisites(q, c) as never)))
          .where(({ t }) => not(and(gt(t.priority, p.priority), eq(t.pinned, false))))
          .select(({ t }) => ({ id: t.id, priority: t.priority, title: t.title }))
          .orderBy(({ t }) => t.priority, nullsFirst)
          .orderBy(({ t }) => t.id),
    }),
  ],
  [
    'TanStack DB: a missing match as isNull',
    withQueries({
      ready: (q, c, p) =>
        mine(q, c, p)
          .where(({ t }) => isNull(t.read_at))
          .leftJoin({ open: withOpenPrerequisites(q, c) }, ({ open, t }) => eq(open.id, t.id))
          .where(({ open }) => isNull(open.id))
          .where(({ t }) => not(and(gt(t.priority, p.priority), eq(t.pinned, false))))
          .select(({ t }) => ({ id: t.id, priority: t.priority, title: t.title }))
          .orderBy(({ t }) => t.priority, nullsFirst)
          .orderBy(({ t }) => t.id),
    }),
  ],
  [
    'TanStack DB: a found match as not(isNull)',
    withQueries({ blocked: blocked((it) => not(isNull(it)), nullsLast) }),
  ],
  [
    'TanStack DB: the aggregates as they are',
    withQueries({
      folders: (q, c, p) =>
        mine(q, c, p)
          .groupBy(({ t }) => t.folder_id)
          .select(({ t }) => ({
            average: avg(t.priority),
            dated: count(t.due_on),
            first_due: min(t.due_on),
            folder_id: t.folder_id,
            last_read: max(t.read_at),
            pinned: count(caseWhen(t.pinned, 1)),
            total: count(t.id),
            weight: sum(t.priority),
          }))
          .orderBy(({ t }) => t.folder_id),
    }),
  ],
  [
    'TanStack DB: an ascending order without the place of the nulls',
    withQueries({ blocked: blocked((it) => not(isUndefined(it)), 'asc') }),
  ],
  [
    'TanStack DB: a projection that does not declare a table it reads',
    {
      ...TANSTACK,
      projections: TANSTACK.projections.map((it) =>
        it.name === 'noted' ? { ...it, tables: ['bookmarks'] } : it
      ),
    },
  ],
];

describe('the comparison fails for a version broken on purpose', () => {
  it('and passes for the same query without the fault', () =>
    runSequence(
      [PGLITE, withQueries({ blocked: blocked((it) => not(isUndefined(it)), nullsLast) }), withSql((sql) => sql)],
      { seed: 1, steps: 30, tally: newTally() }
    ));


  it.each(BROKEN)('%s', async (_, version) => {
    let found: unknown;
    for (let seed = 1; seed <= 12 && found === undefined; seed += 1) {
      const run = runSequence([PGLITE, version], { seed, steps: 30, tally: newTally() });
      found = await run.then(
        () => undefined,
        (error: unknown) => error
      );
    }
    expect(found).toBeInstanceOf(Difference);
    const { seed, step, what } = (found as Difference).where;
    report(`broken | ${_} | ${what} | seed ${seed} | step ${step}`);
  });
});

