// The projections of ../pglite/projections.ts as TanStack DB queries. No SQL is left, so this is a rewrite.
import {
  and,
  caseWhen,
  coalesce,
  count,
  createLiveQueryCollection,
  divide,
  eq,
  gt,
  isNull,
  isUndefined,
  lte,
  max,
  min,
  not,
  or,
  sum,
  type Collection,
  type InitialQueryBuilder,
  type QueryBuilder,
} from '@tanstack/db';
import type { ProjectionDefinition } from '@statebloom/store';
import { sameRow, type Params, type ProjectionName } from '../projection-types';
import { BOOKMARK_COLUMNS, bookmarkOverlay, NOTE_COLUMNS, noteOverlay } from '../schema';
import { rowsOf, type Overlay, type Row, type TanStackEngine } from './engine';

interface Bookmark {
  deleted_at: string | null;
  due_on: string | null;
  folder_id: string;
  id: string;
  optimistic: boolean;
  pinned: boolean;
  priority: number | null;
  read_at: string | null;
  sort_order: number;
  title: string;
  url: string;
  workspace_id: string;
}
interface Note {
  bookmark_id: string;
  created_at: string;
  deleted_at: string | null;
  id: string;
}
interface Link {
  from_id: string;
  id: string;
  to_id: string;
}
interface Rule {
  folder_id: string;
  id: string;
  is_urgent: boolean;
  label: string;
  priority: number | null;
  sla_date: string | null;
}
export interface Tables {
  bookmarks: Collection<Bookmark, string>;
  links: Collection<Link, string>;
  notes: Collection<Note, string>;
  rules: Collection<Rule, string>;
}

/** The overlaid columns, which a query names in SQL and the engine has to know before the first one. */
export const OVERLAYS: Readonly<Record<string, Overlay>> = {
  bookmarks: { columns: BOOKMARK_COLUMNS, descriptor: bookmarkOverlay },
  notes: { columns: NOTE_COLUMNS, descriptor: noteOverlay },
};

/** Postgres puts nulls last, and first in a descending order. TanStack puts them first in both. */
export const nullsLast = { direction: 'asc', nulls: 'last' } as const;
export const nullsFirst = { direction: 'desc', nulls: 'first' } as const;

type Q = InitialQueryBuilder;

export const mine = (q: Q, { bookmarks }: Tables, { workspaceId }: Params) =>
  q
    .from({ t: bookmarks })
    .where(({ t }) => eq(t.workspace_id, workspaceId))
    .where(({ t }) => isNull(t.deleted_at));

// There is no EXISTS: each is the distinct ids of the rows that match, joined. An inner join is EXISTS and a
// left join with `isUndefined` is NOT EXISTS.
export const withOpenPrerequisites = (q: Q, { bookmarks, links }: Tables) =>
  q
    .from({ l: links })
    .innerJoin({ p: bookmarks }, ({ l, p }) => eq(p.id, l.to_id))
    .where(({ p }) => and(isNull(p.read_at), isNull(p.deleted_at)))
    .select(({ l }) => ({ id: l.from_id }))
    .distinct();
export const withNotes = (q: Q, { notes }: Tables) =>
  q
    .from({ n: notes })
    .where(({ n }) => isNull(n.deleted_at))
    .select(({ n }) => ({ id: n.bookmark_id }))
    .distinct();
export const linkedTo = (q: Q, { links }: Tables) =>
  q
    .from({ l: links })
    .select(({ l }) => ({ id: l.to_id }))
    .distinct();
const noteCounts = (q: Q, { notes }: Tables) =>
  q
    .from({ n: notes })
    .where(({ n }) => isNull(n.deleted_at))
    .groupBy(({ n }) => n.bookmark_id)
    .select(({ n }) => ({ id: n.bookmark_id, last: max(n.created_at), notes: count(n.id) }));

export const QUERIES = {
  window: (q: Q, c: Tables, p: Params) =>
    mine(q, c, p)
      .where(({ t }) => eq(t.folder_id, p.folderId))
      .select(({ t }) => ({
        id: t.id,
        optimistic: t.optimistic,
        sort_order: t.sort_order,
        title: t.title,
        url: t.url,
      }))
      .orderBy(({ t }) => t.sort_order)
      .orderBy(({ t }) => t.id),
  blocked: (q, c, p) =>
    mine(q, c, p)
      .innerJoin({ open: withOpenPrerequisites(q, c) }, ({ open, t }) => eq(open.id, t.id))
      .leftJoin({ noted: withNotes(q, c) }, ({ noted, t }) => eq(noted.id, t.id))
      .leftJoin({ linked: linkedTo(q, c) }, ({ linked, t }) => eq(linked.id, t.id))
      .select(({ linked, noted, t }) => ({
        blocks_others: not(isUndefined(linked.id)),
        due_on: t.due_on,
        has_notes: not(isUndefined(noted.id)),
        id: t.id,
        pinned: t.pinned,
        priority: t.priority,
        title: t.title,
      }))
      .orderBy(({ t }) => t.priority, nullsLast)
      .orderBy(({ t }) => t.due_on, nullsLast)
      .orderBy(({ t }) => t.id),
  ready: (q, c, p) =>
    mine(q, c, p)
      .where(({ t }) => isNull(t.read_at))
      .leftJoin({ open: withOpenPrerequisites(q, c) }, ({ open, t }) => eq(open.id, t.id))
      .where(({ open }) => isUndefined(open.id))
      .where(({ t }) => not(and(gt(t.priority, p.priority), eq(t.pinned, false))))
      .select(({ t }) => ({ id: t.id, priority: t.priority, title: t.title }))
      .orderBy(({ t }) => t.priority, nullsFirst)
      .orderBy(({ t }) => t.id),
  ruled: (q, c, p) =>
    mine(q, c, p)
      .leftJoin({ r: c.rules }, ({ r, t }) =>
        and(eq(r.folder_id, t.folder_id), eq(r.priority, t.priority))
      )
      .where(({ r, t }) => or(isUndefined(r.id), eq(r.is_urgent, false), eq(t.pinned, true)))
      // A row without a match has `undefined`, which the page would get as a missing column.
      .select(({ r, t }) => ({
        due_on: t.due_on,
        id: t.id,
        is_urgent: coalesce(r.is_urgent, null),
        label: coalesce(r.label, null),
        rule_id: coalesce(r.id, null),
        sla_date: coalesce(r.sla_date, null),
      }))
      .orderBy(({ r }) => r.sla_date, nullsLast)
      .orderBy(({ t }) => t.id)
      .orderBy(({ r }) => r.id, nullsLast),
  urgent: (q, c, p) =>
    mine(q, c, p)
      .innerJoin({ r: c.rules }, ({ r, t }) =>
        and(eq(r.folder_id, t.folder_id), eq(r.priority, t.priority))
      )
      .where(({ r }) => eq(r.is_urgent, true))
      .where(({ r, t }) => lte(t.due_on, r.sla_date))
      .select(({ r, t }) => ({
        due_on: t.due_on,
        id: t.id,
        is_urgent: r.is_urgent,
        label: r.label,
        rule_id: r.id,
        sla_date: r.sla_date,
      }))
      .orderBy(({ r }) => r.sla_date, nullsFirst)
      .orderBy(({ t }) => t.id)
      .orderBy(({ r }) => r.id),
  folders: (q, c, p) =>
    mine(q, c, p)
      .groupBy(({ t }) => t.folder_id)
      .select(({ t }) => ({
        // `avg` counts a null as a 0.
        average: divide(sum(coalesce(t.priority, 0)), count(t.priority)),
        dated: count(t.due_on),
        // `min` and `max` read a null as the number 0, and `sum` gives 0 where every value is null.
        first_due: caseWhen(gt(count(t.due_on), 0), min(coalesce(t.due_on, '~')), null),
        folder_id: t.folder_id,
        last_read: caseWhen(gt(count(t.read_at), 0), max(coalesce(t.read_at, '')), null),
        pinned: count(caseWhen(t.pinned, 1)),
        total: count(t.id),
        weight: caseWhen(gt(count(t.priority), 0), sum(coalesce(t.priority, 0)), null),
      }))
      .orderBy(({ t }) => t.folder_id),
  priorities: (q, c, p) =>
    mine(q, c, p)
      .groupBy(({ t }) => t.priority)
      .select(({ t }) => ({ priority: t.priority, total: count(t.id) }))
      .having(({ $selected }) => gt($selected.total, 1))
      .orderBy(({ $selected }) => $selected.total, 'desc')
      .orderBy(({ $selected }) => $selected.priority, nullsLast),
  agenda: (q, c, p) =>
    mine(q, c, p)
      .where(({ t }) => or(lte(t.due_on, p.until), isNull(t.due_on)))
      .select(({ t }) => ({
        due_on: t.due_on,
        id: t.id,
        optimistic: t.optimistic,
        pinned: t.pinned,
        read_at: t.read_at,
        title: t.title,
      }))
      .orderBy(({ t }) => t.due_on, nullsFirst)
      .orderBy(({ t }) => t.read_at, nullsLast)
      .orderBy(({ t }) => t.pinned, 'desc')
      .orderBy(({ t }) => t.title)
      .orderBy(({ t }) => t.id)
      .limit(8)
      .offset(2),
  search: (q, c, p) =>
    mine(q, c, p)
      // `ilike` has no escape for a `%` or `_` the user typed.
      .fn.where(({ t }) => t.title.toLowerCase().includes(p.search.toLowerCase()))
      .where(({ t }) => not(eq(t.priority, p.priority)))
      .select(({ t }) => ({ id: t.id, priority: t.priority, title: t.title }))
      .orderBy(({ t }) => t.title)
      .orderBy(({ t }) => t.id),
  noted: (q, c, p) =>
    mine(q, c, p)
      .leftJoin({ n: noteCounts(q, c) }, ({ n, t }) => eq(n.id, t.id))
      .select(({ n, t }) => ({
        id: t.id,
        last_note: coalesce(n.last, null),
        notes: coalesce(n.notes, 0),
      }))
      .orderBy(({ n }) => n.last, nullsFirst)
      .orderBy(({ t }) => t.id),
} satisfies Record<ProjectionName, (q: Q, tables: Tables, params: Params) => QueryBuilder<any>>;

const READS: Readonly<Record<ProjectionName, ReadonlyArray<string>>> = {
  agenda: ['bookmarks'],
  blocked: ['bookmarks', 'links', 'notes'],
  folders: ['bookmarks'],
  noted: ['bookmarks', 'notes'],
  priorities: ['bookmarks'],
  ready: ['bookmarks', 'links'],
  ruled: ['bookmarks', 'rules'],
  search: ['bookmarks'],
  urgent: ['bookmarks', 'rules'],
  window: ['bookmarks'],
};

export const tablesOf = (engine: TanStackEngine): Tables =>
  Object.fromEntries([...engine.tables].map(([name, it]) => [name, it.collection])) as unknown as Tables;

export type Queries = Readonly<
  Record<ProjectionName, (q: Q, tables: Tables, params: Params) => QueryBuilder<any>>
>;

export const projectionsOf = (queries: Queries) =>
  Object.entries(queries).map(
    ([name, build]): ProjectionDefinition<Params, object> => ({
      name,
      tables: READS[name as ProjectionName],
      async query(given, params) {
        const engine = given as unknown as TanStackEngine;
        const tables = tablesOf(engine);
        const rows = await engine.live(JSON.stringify([name, params]), (q) =>
          build(q, tables, params) as QueryBuilder<never>
        );
        return { count: rows.length, rows, start: 0 };
      },
      rowEq: sameRow,
    })
  );
export const projections = projectionsOf(QUERIES);

/** The rows of a query that was made now, to compare with those of the live one. */
export async function fresh(
  engine: TanStackEngine,
  name: ProjectionName,
  params: Params,
  queries: Queries = QUERIES
): Promise<ReadonlyArray<Row>> {
  const query = createLiveQueryCollection({
    gcTime: 0,
    query: ((q: Q) => queries[name](q, tablesOf(engine), params)) as never,
    startSync: true,
  }) as unknown as Collection<Row, string>;
  await query.preload();
  const rows = rowsOf(query);
  await query.cleanup();
  return rows;
}
