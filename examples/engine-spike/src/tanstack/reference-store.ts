// reference-consumer's bookmark-store.ts on TanStack DB. The tests of that example run with this in its place.
import { type Collection, eq, isNull } from '@tanstack/db';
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
import { tanstackBackend } from './backend';
import type { TanStackEngine } from './engine';

export interface BookmarksParams {
  folderId: string;
  limit: number;
  start: number;
  workspaceId: string;
}

type OverlaidBookmark = BookmarkRow & {
  deleted_at: string | null;
  folder_id: string;
  workspace_id: string;
};

const bookmarks: ProjectionDefinition<BookmarksParams, BookmarkRow> = {
  ...bookmarkRows,
  tables: ['bookmarks'],
  async query(given, params, window = { end: params.start + params.limit, start: params.start }) {
    const engine = given as unknown as TanStackEngine;
    const { folderId, workspaceId } = params;
    const table = engine.table('bookmarks').collection as unknown as Collection<OverlaidBookmark, string>;
    // The live query has the whole folder: its number of rows is the count the page asks for too.
    const rows = (await engine.live(
      JSON.stringify(['bookmarks', folderId, workspaceId]),
      (q) =>
        q
          .from({ t: table })
          .where(({ t }) => eq(t.workspace_id, workspaceId))
          .where(({ t }) => eq(t.folder_id, folderId))
          .where(({ t }) => isNull(t.deleted_at))
          .select(({ t }) => ({
            id: t.id,
            optimistic: t.optimistic,
            sort_order: t.sort_order,
            title: t.title,
            url: t.url,
          }))
          .orderBy(({ t }) => t.sort_order, { direction: 'asc', nulls: 'last' })
          .orderBy(({ t }) => t.id) as never
    )) as unknown as ReadonlyArray<BookmarkRow>;
    return { count: rows.length, rows: rows.slice(window.start, window.end), start: window.start };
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
    ...tanstackBackend(REFERENCE_SCHEMA, {
      bookmarks: { columns: BOOKMARK_OVERLAY_COLUMNS, descriptor: bookmarkOverlay },
    }),
    projections: [bookmarks],
    schema: REFERENCE_SCHEMA,
    submit: (session) => createBookmarkSubmitPort(send(session), session.workspaceId),
    tables: TABLES,
  });
}
