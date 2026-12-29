// Queries an author would carry over from Postgres, or write first, whose rows are not Postgres's. Each is
// asked of the same rows on each engine. `sqlite` is the Postgres text as it is unless a case says otherwise.
import {
  add,
  and,
  avg,
  concat,
  count,
  divide,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  type InitialQueryBuilder,
  isNull,
  length,
  like,
  lt,
  lte,
  max,
  min,
  not,
  type QueryBuilder,
  sum,
} from '@tanstack/db';
import type { CompiledQuery, Kysely } from 'kysely';
import type { Tables } from './tanstack/projections';

const id = (kind: string, at: number) => `${kind}00000${at}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
const WS = 'abcdef11-1111-4111-8111-111111111111';
const FOLDER = 'f0ade100-2222-4222-8222-222222222222';
const bookmark = (at: number, title: string, more: object) => ({
  deleted_at: null,
  due_on: null,
  folder_id: FOLDER,
  id: id('bb', at),
  pinned: false,
  priority: null,
  read_at: null,
  revision: 1,
  sort_order: at,
  title,
  url: '',
  workspace_id: WS,
  ...more,
});

export const TRAP_ROWS = {
  bookmarks: [
    bookmark(1, 'alpha', { due_on: '2026-01-02', pinned: true, priority: 3, read_at: '2026-01-01T08:00:00Z' }),
    bookmark(2, 'Beta', { priority: 2, read_at: '2026-01-01T09:30:00+02:00' }),
    bookmark(3, 'Éclair', { due_on: '2026-01-10' }),
    bookmark(4, '100% done', { pinned: true, priority: 3 }),
    bookmark(5, '～', { priority: 1 }),
    bookmark(6, '😀', { priority: 1 }),
  ],
  links: [
    { from_id: id('bb', 1), id: id('dd', 1), revision: 1, to_id: id('bb', 2), workspace_id: WS },
    { from_id: id('bb', 3), id: id('dd', 2), revision: 1, to_id: id('bb', 2), workspace_id: WS },
  ],
};

type Q = InitialQueryBuilder;
export interface TrapDb {
  bookmarks: { due_on: string | null; id: string; pinned: 0 | 1; title: string };
}
/** `same` rows as PGlite, `differs` with no error, or an `error`. */
export type Outcome = 'differs' | 'error' | 'same';
export interface Trap {
  /** What each engine does, and what it does with the prototype of guard.ts. */
  readonly expected: {
    readonly sqlite?: readonly [plain: Outcome, guarded: Outcome];
    readonly tanstack?: readonly [plain: Outcome, guarded: Outcome];
  };
  /** The query in Kysely, for a guard that reads what Kysely builds. */
  readonly kysely?: (qb: Kysely<TrapDb>) => { compile(): CompiledQuery };
  readonly name: string;
  readonly params?: ReadonlyArray<unknown>;
  readonly pg: string;
  readonly sqlite?: string;
  readonly tanstack?: (q: Q, tables: Tables) => QueryBuilder<any>;
}

const all = (q: Q, { bookmarks }: Tables) => q.from({ t: bookmarks });

export const TRAPS: ReadonlyArray<Trap> = [
  {
    expected: { sqlite: ['differs', 'same'], tanstack: ['differs', 'error'] },
    kysely: (qb) => qb.selectFrom('bookmarks').select('id').orderBy('due_on').orderBy('id'),
    name: 'ORDER BY a column with nulls',
    pg: 'SELECT id FROM bookmarks ORDER BY due_on, id',
    tanstack: (q, c) =>
      all(q, c).select(({ t }) => ({ id: t.id })).orderBy(({ t }) => t.due_on).orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['differs', 'same'], tanstack: ['same', 'same'] },
    kysely: (qb) => qb.selectFrom('bookmarks').select('id').orderBy('due_on', 'desc').orderBy('id'),
    name: 'ORDER BY … DESC a column with nulls',
    pg: 'SELECT id FROM bookmarks ORDER BY due_on DESC, id',
    tanstack: (q, c) =>
      all(q, c).select(({ t }) => ({ id: t.id })).orderBy(({ t }) => t.due_on, 'desc').orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'IN (subquery)',
    pg: 'SELECT id FROM bookmarks WHERE id IN (SELECT from_id FROM links) ORDER BY id',
    tanstack: (q, c) =>
      all(q, c)
        .where(({ t }) => inArray(t.id, q.from({ l: c.links }).select(({ l }) => l.from_id) as never))
        .select(({ t }) => ({ id: t.id }))
        .orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'NOT IN (subquery)',
    pg: 'SELECT id FROM bookmarks WHERE id NOT IN (SELECT from_id FROM links) ORDER BY id',
    tanstack: (q, c) =>
      all(q, c)
        .where(({ t }) => not(inArray(t.id, q.from({ l: c.links }).select(({ l }) => l.from_id) as never)))
        .select(({ t }) => ({ id: t.id }))
        .orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'LEFT JOIN … IS NULL',
    pg: 'SELECT t.id FROM bookmarks t LEFT JOIN links l ON l.from_id = t.id WHERE l.id IS NULL ORDER BY t.id',
    tanstack: (q, c) =>
      all(q, c)
        .leftJoin({ l: c.links }, ({ l, t }) => eq(l.from_id, t.id))
        .where(({ l }) => isNull(l.id))
        .select(({ t }) => ({ id: t.id }))
        .orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'LEFT JOIN … IS NOT NULL',
    pg: 'SELECT t.id FROM bookmarks t LEFT JOIN links l ON l.from_id = t.id WHERE l.id IS NOT NULL ORDER BY t.id',
    tanstack: (q, c) =>
      all(q, c)
        .leftJoin({ l: c.links }, ({ l, t }) => eq(l.from_id, t.id))
        .where(({ l }) => not(isNull(l.id)))
        .select(({ t }) => ({ id: t.id }))
        .orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'a column of a LEFT JOIN without a match',
    pg: 'SELECT t.id, l.id AS link FROM bookmarks t LEFT JOIN links l ON l.from_id = t.id ORDER BY t.id',
    tanstack: (q, c) =>
      all(q, c)
        .leftJoin({ l: c.links }, ({ l, t }) => eq(l.from_id, t.id))
        .select(({ l, t }) => ({ id: t.id, link: l.id }))
        .orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'avg of a column with nulls',
    pg: 'SELECT avg(priority)::float8 AS n FROM bookmarks',
    sqlite: 'SELECT avg(priority) AS n FROM bookmarks',
    tanstack: (q, c) => all(q, c).select(({ t }) => ({ n: avg(t.priority) })),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'min of a number column with nulls',
    pg: 'SELECT min(priority) AS n FROM bookmarks',
    tanstack: (q, c) => all(q, c).select(({ t }) => ({ n: min(t.priority) })),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['same', 'error'] },
    name: 'min of a date column with nulls',
    pg: 'SELECT min(due_on)::text AS n FROM bookmarks',
    sqlite: 'SELECT min(due_on) AS n FROM bookmarks',
    tanstack: (q, c) => all(q, c).select(({ t }) => ({ n: min(t.due_on) })),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'min of a date column whose first row is null',
    pg: "SELECT min(due_on)::text AS n FROM bookmarks WHERE title <> 'alpha'",
    sqlite: "SELECT min(due_on) AS n FROM bookmarks WHERE title <> 'alpha'",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => not(eq(t.title, 'alpha'))).select(({ t }) => ({ n: min(t.due_on) })),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['same', 'error'] },
    name: 'max of a date column with nulls',
    pg: 'SELECT max(due_on)::text AS n FROM bookmarks',
    sqlite: 'SELECT max(due_on) AS n FROM bookmarks',
    tanstack: (q, c) => all(q, c).select(({ t }) => ({ n: max(t.due_on) })),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'sum where every value is null',
    pg: "SELECT sum(priority) AS n FROM bookmarks WHERE title = 'Éclair'",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => eq(t.title, 'Éclair')).select(({ t }) => ({ n: sum(t.priority) })),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'differs'] },
    name: 'count over no rows',
    pg: "SELECT count(*) AS n FROM bookmarks WHERE title = 'none'",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => eq(t.title, 'none')).select(({ t }) => ({ n: count(t.id) })),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'arithmetic with a null',
    pg: 'SELECT id, priority + 1 AS n FROM bookmarks ORDER BY id',
    tanstack: (q, c) =>
      all(q, c).select(({ t }) => ({ id: t.id, n: add(t.priority, 1) })).orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'integer division',
    pg: "SELECT priority / 2 AS n FROM bookmarks WHERE title = 'alpha'",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => eq(t.title, 'alpha')).select(({ t }) => ({ n: divide(t.priority, 2) })),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'text joined with a null',
    pg: "SELECT id, due_on::text || '!' AS s FROM bookmarks ORDER BY id",
    sqlite: "SELECT id, due_on || '!' AS s FROM bookmarks ORDER BY id",
    tanstack: (q, c) =>
      all(q, c).select(({ t }) => ({ id: t.id, s: concat(t.due_on, '!') })).orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'error'] },
    name: 'length of a null',
    pg: 'SELECT id, length(due_on::text) AS n FROM bookmarks ORDER BY id',
    sqlite: 'SELECT id, length(due_on) AS n FROM bookmarks ORDER BY id',
    tanstack: (q, c) =>
      all(q, c).select(({ t }) => ({ id: t.id, n: length(t.due_on) })).orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'differs'] },
    name: 'length of an emoji',
    pg: "SELECT length(title) AS n FROM bookmarks WHERE title = '😀'",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => eq(t.title, '😀')).select(({ t }) => ({ n: length(t.title) })),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['differs', 'differs'] },
    name: 'text compared with <',
    pg: "SELECT id FROM bookmarks WHERE title < '😀' ORDER BY id",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => lt(t.title, '😀')).select(({ t }) => ({ id: t.id })).orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['differs', 'same'], tanstack: ['same', 'same'] },
    name: 'LIKE is case-sensitive',
    pg: "SELECT id FROM bookmarks WHERE title LIKE 'b%' ORDER BY id",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => like(t.title, 'b%')).select(({ t }) => ({ id: t.id })).orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['error', 'error'], tanstack: ['same', 'same'] },
    name: 'ILIKE',
    pg: "SELECT id FROM bookmarks WHERE title ILIKE 'é%' ORDER BY id",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => ilike(t.title, 'é%')).select(({ t }) => ({ id: t.id })).orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['differs', 'differs'] },
    name: 'ILIKE written as LIKE, with an accent',
    pg: "SELECT id FROM bookmarks WHERE title ILIKE 'é%' ORDER BY id",
    sqlite: "SELECT id FROM bookmarks WHERE title LIKE 'é%' ORDER BY id",
  },
  {
    expected: { sqlite: ['differs', 'same'], tanstack: ['differs', 'error'] },
    name: 'LIKE with an escaped %',
    pg: String.raw`SELECT id FROM bookmarks WHERE title LIKE '%\%%' ORDER BY id`,
    tanstack: (q, c) =>
      all(q, c)
        .where(({ t }) => like(t.title, String.raw`%\%%`))
        .select(({ t }) => ({ id: t.id }))
        .orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['differs', 'differs'], tanstack: ['differs', 'differs'] },
    name: 'a boolean compared with its text',
    pg: "SELECT id FROM bookmarks WHERE pinned = 'true' ORDER BY id",
    tanstack: (q, c) =>
      all(q, c)
        .where(({ t }) => eq(t.pinned, 'true' as never))
        .select(({ t }) => ({ id: t.id }))
        .orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['differs', 'differs'], tanstack: ['same', 'same'] },
    name: 'a boolean in the result',
    pg: "SELECT pinned FROM bookmarks WHERE title = 'alpha'",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => eq(t.title, 'alpha')).select(({ t }) => ({ pinned: t.pinned })),
  },
  {
    expected: { sqlite: ['differs', 'error'], tanstack: ['differs', 'error'] },
    name: 'a UUID in another spelling',
    params: [FOLDER.toUpperCase()],
    pg: 'SELECT count(*) AS n FROM bookmarks WHERE folder_id = $1',
    tanstack: (q, c) =>
      all(q, c)
        .where(({ t }) => eq(t.folder_id, FOLDER.toUpperCase()))
        .select(({ t }) => ({ n: count(t.id) })),
  },
  {
    expected: { sqlite: ['differs', 'error'], tanstack: ['differs', 'error'] },
    name: 'an instant with an offset',
    params: ['2026-01-01T09:45:00+02:00'],
    pg: 'SELECT id FROM bookmarks WHERE read_at > $1 ORDER BY id',
    tanstack: (q, c) =>
      all(q, c)
        .where(({ t }) => gt(t.read_at, '2026-01-01T09:45:00+02:00'))
        .select(({ t }) => ({ id: t.id }))
        .orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['same', 'same'], tanstack: ['same', 'error'] },
    name: 'a day compared with an instant',
    pg: "SELECT id FROM bookmarks WHERE read_at <= '2026-01-01T08:00:00Z' ORDER BY id",
    tanstack: (q, c) =>
      all(q, c)
        .where(({ t }) => and(lte(t.read_at, '2026-01-01T08:00:00Z'), gte(t.read_at, '')))
        .select(({ t }) => ({ id: t.id }))
        .orderBy(({ t }) => t.id),
  },
  {
    expected: { sqlite: ['differs', 'differs'], tanstack: ['differs', 'error'] },
    name: 'days added to a date',
    pg: "SELECT (due_on + 7)::text AS d FROM bookmarks WHERE title = 'alpha'",
    sqlite: "SELECT due_on + 7 AS d FROM bookmarks WHERE title = 'alpha'",
    tanstack: (q, c) =>
      all(q, c).where(({ t }) => eq(t.title, 'alpha')).select(({ t }) => ({ d: add(t.due_on, 7) })),
  },
  {
    expected: { sqlite: ['differs', 'error'], tanstack: ['error', 'error'] },
    kysely: (qb) =>
      qb.selectFrom('bookmarks').groupBy('pinned').select(['pinned', 'title']).orderBy('pinned'),
    name: 'a column that is neither grouped nor aggregated',
    pg: 'SELECT pinned, title FROM bookmarks GROUP BY pinned ORDER BY pinned',
    tanstack: (q, c) =>
      all(q, c)
        .groupBy(({ t }) => t.pinned)
        .select(({ t }) => ({ n: count(t.id), pinned: t.pinned, title: t.title })),
  },
  {
    expected: { sqlite: ['error', 'error'], tanstack: ['differs', 'differs'] },
    name: 'a column that does not exist',
    pg: "SELECT id FROM bookmarks WHERE titel = 'alpha'",
    tanstack: (q, c) =>
      all(q, c)
        .where(({ t }) => eq((t as unknown as { titel: string }).titel, 'alpha'))
        .select(({ t }) => ({ id: t.id })),
  },
  {
    expected: { sqlite: ['differs', 'differs'], tanstack: ['differs', 'differs'] },
    name: 'a number compared with its text, through an expression',
    pg: "SELECT id FROM (SELECT id, coalesce(priority, 0) AS p FROM bookmarks) AS t WHERE p = '3' ORDER BY id",
    tanstack: (q, c) =>
      all(q, c)
        .where(({ t }) => eq(t.priority, '3' as never))
        .select(({ t }) => ({ id: t.id }))
        .orderBy(({ t }) => t.id),
  },
];
