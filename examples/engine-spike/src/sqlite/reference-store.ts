// reference-consumer's bookmark-store.ts on SQLite. The tests of that example run with this in its place.
import type { MutationSender, ProjectionDefinition } from '@statebloom/store';
import { createStoreCore, type StoreSession, type StoreTables } from '@statebloom/store/worker';
import {
  BOOKMARK_OVERLAY_COLUMNS,
  bookmarkOverlay,
  type BookmarkRow,
  type BookmarkValue,
  createBookmarkSubmitPort,
} from '../../../reference-consumer/src/bookmark-app';
import { bookmarkRows } from '../../../reference-consumer/src/bookmark-rows';
import { REFERENCE_SCHEMA, type ReferenceTable } from '../../../reference-consumer/src/schema';
import { sqliteBackend } from './backend';
import { openSqlite } from './engine';
import { optimisticEntity } from './overlay';
import { createQueryBuilder } from './query-builder';

export interface BookmarksParams {
  folderId: string;
  limit: number;
  start: number;
  workspaceId: string;
}

interface OverlaidBookmark {
  deleted_at: string | null;
  folder_id: string;
  id: string;
  optimistic: 0 | 1;
  sort_order: number | null;
  title: string | null;
  url: string | null;
  workspace_id: string;
}

const bookmarks: ProjectionDefinition<BookmarksParams, BookmarkRow> = {
  ...bookmarkRows,
  tables: ['bookmarks'],
  async query(engine, params, window = { end: params.start + params.limit, start: params.start }) {
    const qb = createQueryBuilder<object>();
    const overlaid = optimisticEntity(qb, bookmarkOverlay, BOOKMARK_OVERLAY_COLUMNS, ['sort_order']);
    const base = () =>
      qb
        .selectFrom(overlaid.$castTo<OverlaidBookmark>().as('t'))
        .where('t.workspace_id', '=', params.workspaceId)
        .where('t.folder_id', '=', params.folderId)
        .where('t.deleted_at', 'is', null);
    const rows = base()
      .select(['t.id', 't.title', 't.url', 't.sort_order', 't.optimistic'])
      .orderBy('t.sort_order', (it) => it.asc().nullsLast())
      .orderBy('t.id')
      .limit(window.end - window.start)
      .offset(window.start)
      .compile();
    const count = base()
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .compile();
    const [shown, counted] = await Promise.all([
      engine.query<Omit<BookmarkRow, 'optimistic'> & { optimistic: 0 | 1 }>(rows.sql, rows.parameters),
      engine.query<{ n: number }>(count.sql, count.parameters),
    ]);
    return {
      count: counted.rows[0]?.n ?? 0,
      rows: shown.rows.map((row) => ({ ...row, optimistic: row.optimistic === 1 })),
      start: window.start,
    };
  },
  rowEq: (a, b) =>
    a.id === b.id &&
    a.title === b.title &&
    a.url === b.url &&
    a.sort_order === b.sort_order &&
    a.optimistic === b.optimistic,
};

const TABLES = {
  bookmarks: {
    columns: ['title', 'url'],
    overlay: bookmarkOverlay,
    project: null,
    workspace: 'workspace_id',
  },
} satisfies StoreTables;

export function createBookmarkCore(send: (session: StoreSession) => MutationSender) {
  return createStoreCore<BookmarkValue, ReferenceTable>({
    backend: sqliteBackend(REFERENCE_SCHEMA),
    openEngine: openSqlite,
    projections: [bookmarks],
    schema: REFERENCE_SCHEMA,
    submit: (session) => createBookmarkSubmitPort(send(session), session.workspaceId),
    tables: TABLES,
  });
}
