// The projections as an application's author writes them today.
import { optimisticEntity, type ProjectionDefinition } from '@statebloom/store';
import { createQueryBuilder, type PgliteEngine } from '@statebloom/store/worker';
import { sql, type CompiledQuery, type Kysely } from 'kysely';
import type * as P from '../projection-types';
import { sameRow, type Params, type ProjectionName } from '../projection-types';
import { BOOKMARK_COLUMNS, bookmarkOverlay, NOTE_COLUMNS, noteOverlay } from '../schema';

interface Db {
  links: { from_id: string; id: string; to_id: string; workspace_id: string };
  rules: {
    folder_id: string;
    id: string;
    is_urgent: boolean;
    label: string;
    priority: number | null;
    sla_date: string | null;
    workspace_id: string;
  };
}
interface OverlaidBookmark {
  deleted_at: string | null;
  due_on: string | null;
  folder_id: string;
  id: string;
  optimistic: boolean;
  pinned: string;
  priority: string | null;
  read_at: string | null;
  sort_order: number;
  title: string;
  url: string;
  workspace_id: string;
}
interface OverlaidNote {
  body: string;
  bookmark_id: string;
  created_at: string;
  deleted_at: string | null;
  id: string;
  workspace_id: string;
}

const qb: Kysely<Db> = createQueryBuilder<Db>();

/** The bookmarks with the user's writes. The overlay gives its columns as text, so they are cast back. */
const bookmarks = () =>
  qb
    .selectFrom(
      optimisticEntity(qb, bookmarkOverlay, BOOKMARK_COLUMNS, ['sort_order'])
        .$castTo<OverlaidBookmark>()
        .as('o')
    )
    .select(['o.id', 'o.workspace_id', 'o.folder_id', 'o.title', 'o.url', 'o.sort_order'])
    .select(['o.due_on', 'o.read_at', 'o.optimistic'])
    .select(sql<boolean>`o.pinned::boolean`.as('pinned'))
    .select(sql<number | null>`o.priority::integer`.as('priority'))
    .where('o.deleted_at', 'is', null);
const notes = () =>
  qb
    .selectFrom(optimisticEntity(qb, noteOverlay, NOTE_COLUMNS).$castTo<OverlaidNote>().as('o'))
    .select(['o.id', 'o.bookmark_id', 'o.created_at'])
    .where('o.deleted_at', 'is', null);

/** Those of the workspace. */
const mine = ({ workspaceId }: Params) =>
  qb.selectFrom(bookmarks().as('t')).where('t.workspace_id', '=', workspaceId);
/** The unread bookmarks that `t` links to. */
const openPrerequisites = () =>
  qb
    .selectFrom('links as l')
    .innerJoin(bookmarks().as('p'), 'p.id', 'l.to_id')
    .select(sql`1`.as('one'))
    .where('l.from_id', '=', sql.ref<string>('t.id'))
    .where('p.read_at', 'is', null);

const QUERIES = {
  window: (p: Params) =>
    mine(p)
      .where('t.folder_id', '=', p.folderId)
      .select(['t.id', 't.title', 't.url', 't.sort_order', 't.optimistic'])
      .orderBy('t.sort_order')
      .orderBy('t.id')
      .$castTo<P.WindowRow>()
      .compile(),
  blocked: (p) =>
    mine(p)
      .where((eb) => eb.exists(openPrerequisites()))
      .select(['t.id', 't.title', 't.pinned', 't.priority', 't.due_on'])
      .select((eb) => [
        eb
          .exists(
            qb
              .selectFrom(notes().as('n'))
              .select(sql`1`.as('one'))
              .where('n.bookmark_id', '=', sql.ref<string>('t.id'))
          )
          .as('has_notes'),
        eb
          .exists(
            qb
              .selectFrom('links as l')
              .select(sql`1`.as('one'))
              .where('l.to_id', '=', sql.ref<string>('t.id'))
          )
          .as('blocks_others'),
      ])
      .orderBy('t.priority')
      .orderBy('t.due_on')
      .orderBy('t.id')
      .$castTo<P.BlockedRow>()
      .compile(),
  ready: (p) =>
    mine(p)
      .where('t.read_at', 'is', null)
      .where((eb) => eb.not(eb.exists(openPrerequisites())))
      .where((eb) => eb.not(eb.and([eb('t.priority', '>', p.priority), eb('t.pinned', '=', false)])))
      .select(['t.id', 't.title', 't.priority'])
      .orderBy('t.priority', 'desc')
      .orderBy('t.id')
      .$castTo<P.ReadyRow>()
      .compile(),
  ruled: (p) =>
    mine(p)
      .leftJoin('rules as r', (join) =>
        join.onRef('r.folder_id', '=', 't.folder_id').onRef('r.priority', '=', 't.priority')
      )
      .where((eb) => eb.or([eb('r.id', 'is', null), eb('r.is_urgent', '=', false), eb('t.pinned', '=', true)]))
      .select(['t.id', 't.due_on', 'r.id as rule_id', 'r.label', 'r.is_urgent'])
      .select(sql<string | null>`r.sla_date::text`.as('sla_date'))
      .orderBy('r.sla_date')
      .orderBy('t.id')
      .orderBy('r.id')
      .$castTo<P.RuledRow>()
      .compile(),
  urgent: (p) =>
    mine(p)
      .innerJoin('rules as r', (join) =>
        join.onRef('r.folder_id', '=', 't.folder_id').onRef('r.priority', '=', 't.priority')
      )
      .where('r.is_urgent', '=', true)
      .where(sql<boolean>`t.due_on::date <= r.sla_date`)
      .select(['t.id', 't.due_on', 'r.id as rule_id', 'r.label', 'r.is_urgent'])
      .select(sql<string | null>`r.sla_date::text`.as('sla_date'))
      .orderBy('r.sla_date', 'desc')
      .orderBy('t.id')
      .orderBy('r.id')
      .$castTo<P.RuledRow>()
      .compile(),
  folders: (p) =>
    mine(p)
      .groupBy('t.folder_id')
      .select((eb) => [
        't.folder_id',
        eb.fn.countAll<number>().as('total'),
        eb.fn.count<number>('t.due_on').as('dated'),
        eb.fn.countAll<number>().filterWhere('t.pinned', '=', true).as('pinned'),
        eb.fn.min('t.due_on').as('first_due'),
        eb.fn.max('t.read_at').as('last_read'),
        eb.fn.sum<number | null>('t.priority').as('weight'),
        sql<number | null>`avg(t.priority::float8)`.as('average'),
      ])
      .orderBy('t.folder_id')
      .$castTo<P.FolderRow>()
      .compile(),
  priorities: (p) =>
    mine(p)
      .groupBy('t.priority')
      .select((eb) => ['t.priority', eb.fn.countAll<number>().as('total')])
      .having((eb) => eb(eb.fn.countAll(), '>', 1))
      .orderBy('total', 'desc')
      .orderBy('t.priority')
      .$castTo<P.PriorityRow>()
      .compile(),
  agenda: (p) =>
    mine(p)
      .where((eb) => eb.or([eb('t.due_on', '<=', p.until), eb('t.due_on', 'is', null)]))
      .select(['t.id', 't.title', 't.due_on', 't.read_at', 't.pinned', 't.optimistic'])
      .orderBy('t.due_on', 'desc')
      .orderBy('t.read_at')
      .orderBy('t.pinned', 'desc')
      .orderBy('t.title')
      .orderBy('t.id')
      .limit(8)
      .offset(2)
      .$castTo<P.AgendaRow>()
      .compile(),
  search: (p) =>
    mine(p)
      .where('t.title', 'ilike', `%${p.search.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`)
      .where((eb) => eb.not(eb('t.priority', '=', p.priority)))
      .select(['t.id', 't.title', 't.priority'])
      .orderBy('t.title')
      .orderBy('t.id')
      .$castTo<P.SearchRow>()
      .compile(),
  noted: (p) =>
    mine(p)
      .select('t.id')
      .select([
        qb
          .selectFrom(notes().as('n'))
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .where('n.bookmark_id', '=', sql.ref<string>('t.id'))
          .as('notes'),
        qb
          .selectFrom(notes().as('n'))
          .select((eb) => eb.fn.max('n.created_at').as('last'))
          .where('n.bookmark_id', '=', sql.ref<string>('t.id'))
          .as('last_note'),
      ])
      .orderBy('last_note', 'desc')
      .orderBy('t.id')
      .$castTo<P.NotedRow>()
      .compile(),
} satisfies Record<ProjectionName, (params: Params) => CompiledQuery>;

/** The tables each query reads. */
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

export const projections = Object.entries(QUERIES).map(
  ([name, query]): ProjectionDefinition<Params, object> => ({
    name,
    tables: READS[name as ProjectionName],
    async query(engine: PgliteEngine, params) {
      const compiled = query(params);
      const { rows } = await engine.query<object>(compiled.sql, compiled.parameters);
      return { count: rows.length, rows, start: 0 };
    },
    rowEq: sameRow,
  })
);
