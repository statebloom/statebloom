// What the types report of the traps, checked by `tsc -p .`: an error that is expected and does not come is one
// itself. Below each block are the traps that the types take.
import {
  add,
  avg,
  concat,
  eq,
  gt,
  inArray,
  type InitialQueryBuilder,
  isNull,
  length,
  min,
  not,
} from '@tanstack/db';
import type { Kysely } from 'kysely';
import type { Tables } from './tanstack/projections';

export const tanstack = (q: InitialQueryBuilder, c: Tables) => {
  const all = q.from({ t: c.bookmarks });
  const linked = all.leftJoin({ l: c.links }, ({ l, t }) => eq(l.from_id, t.id));
  const ids = q.from({ l: c.links }).select(({ l }) => l.from_id);
  return [
    // @ts-expect-error a subquery is no array
    all.where(({ t }) => inArray(t.id, ids)),
    // @ts-expect-error a boolean is no text
    all.where(({ t }) => eq(t.pinned, 'true')),
    // @ts-expect-error a number is no text
    all.where(({ t }) => eq(t.priority, '3')),
    // @ts-expect-error the column does not exist
    all.where(({ t }) => eq(t.titel, 'alpha')),

    linked.where(({ l }) => isNull(l.id)),
    linked.where(({ l }) => not(isNull(l.id))),
    all.orderBy(({ t }) => t.due_on),
    all.select(({ t }) => ({ average: avg(t.priority), first: min(t.due_on) })),
    all.select(({ t }) => ({ day: add(t.due_on, 7), next: add(t.priority, 1) })),
    all.select(({ t }) => ({ length: length(t.due_on), text: concat(t.due_on, '!') })),
    all.where(({ t }) => gt(t.read_at, '2026-01-01T09:45:00+02:00')),
  ];
};

interface Db {
  bookmarks: {
    due_on: string | null;
    id: string;
    pinned: 0 | 1;
    priority: number | null;
    read_at: string | null;
    title: string;
  };
}
export const sqlite = (qb: Kysely<Db>) => {
  const all = qb.selectFrom('bookmarks');
  return [
    // @ts-expect-error a boolean is 0 or 1
    all.where('pinned', '=', 'true'),
    // @ts-expect-error a number is no text
    all.where('priority', '=', '3'),
    // @ts-expect-error the column does not exist
    all.where('titel', '=', 'alpha'),
    // @ts-expect-error a day is text
    all.select((eb) => eb('due_on', '+', 7).as('day')),

    all.orderBy('due_on'),
    all.groupBy('pinned').select(['pinned', 'title']),
    all.where('title', 'like', 'b%'),
    all.where('read_at', '>', '2026-01-01T09:45:00+02:00'),
  ];
};
