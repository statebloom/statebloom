// ─────────────────────────────────────────────────────────────────────────────
// The reference consumer's store: what a second app gives the default store core. An app has one such
// module, which its store worker loads (store.worker.ts). It builds on
// `@statebloom/local-first/internal`, the documented seam with the store core and the query builder;
// feature code and the write path use the stable `@statebloom/local-first` barrel (see bookmark-app.ts).
//
// The app says what is its own: its schema, its table with the overlay, its projections and how a write
// reaches its server. Booting, sync, eviction, sign-out and the open subscriptions are the core's.
// ─────────────────────────────────────────────────────────────────────────────

import { optimisticEntity } from '@statebloom/local-first';
import type {
  CoordinatorProjectionDefinition,
  MutationSender,
  ProjectionDefinition,
  ProjectionResult,
  ProjectionWindow,
  WritePathCoordinator,
} from '@statebloom/local-first';
import {
  createQueryBuilder,
  createStoreCore,
  type PgliteEngine,
  type StoreCoreOptions,
  type StoreSession,
  type StoreTables,
} from '@statebloom/local-first/internal';
import {
  bookmarkOverlay,
  BOOKMARK_OVERLAY_COLUMNS,
  createBookmarkSubmitPort,
  type BookmarkRow,
  type BookmarkValue,
  type ConflictRow,
} from './bookmark-app';
import { bookmarkRows } from './bookmark-rows';
import { REFERENCE_SCHEMA, type ReferenceTable } from './schema';

export interface BookmarksParams {
  folderId: string;
  limit: number;
  start: number;
  workspaceId: string;
}

/** The overlaid `bookmarks` subquery row shape (base columns + the `optimistic` flag). */
interface OverlaidBookmark {
  deleted_at: string | null;
  folder_id: string;
  id: string;
  optimistic: boolean;
  sort_order: number | null;
  title: string | null;
  url: string | null;
  workspace_id: string;
}

/**
 * Desktop engine: the `bookmarks` window, read through `optimisticEntity` so an in-flight intent
 * overlays the displayed title/url and a not-yet-synced create surfaces as a synthesized row. This
 * is the generic overlay from bookmark-app.ts's descriptor — no bookmark-specific SQL is forked.
 */
async function queryBookmarks(
  engine: PgliteEngine,
  params: BookmarksParams,
  window: ProjectionWindow = { end: params.start + params.limit, start: params.start }
): Promise<ProjectionResult<BookmarkRow>> {
  // The app's own tables would be typed here. It reads none but through the overlay, whose
  // descriptor names its table and columns.
  const qb = createQueryBuilder<object>();
  const overlaid = optimisticEntity(qb, bookmarkOverlay, BOOKMARK_OVERLAY_COLUMNS, [
    'sort_order',
  ]).$castTo<OverlaidBookmark>();
  const base = () =>
    qb
      .selectFrom(overlaid.as('t'))
      .where('t.workspace_id', '=', params.workspaceId)
      .where('t.folder_id', '=', params.folderId)
      .where('t.deleted_at', 'is', null);
  const windowQuery = base()
    .select([
      't.id as id',
      't.title as title',
      't.url as url',
      't.sort_order as sort_order',
      't.optimistic as optimistic',
    ])
    .orderBy('t.sort_order')
    .orderBy('t.id')
    .limit(window.end - window.start)
    .offset(window.start)
    .compile();
  const countQuery = base()
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .compile();
  const [windowRes, countRes] = await Promise.all([
    engine.query<BookmarkRow>(windowQuery.sql, windowQuery.parameters),
    engine.query<{ n: number }>(countQuery.sql, countQuery.parameters),
  ]);
  return { rows: windowRes.rows, start: window.start, count: Number(countRes.rows[0]?.n ?? 0) };
}

const bookmarksProjection: ProjectionDefinition<BookmarksParams, BookmarkRow> = {
  ...bookmarkRows,
  tables: ['bookmarks'],
  query: queryBookmarks,
  rowEq: (a, b) =>
    a.id === b.id &&
    a.title === b.title &&
    a.url === b.url &&
    a.sort_order === b.sort_order &&
    a.optimistic === b.optimistic,
};

/** The conflicts waiting for the user, read from the coordinator: they are in no table of the app. */
const conflictsProjection: CoordinatorProjectionDefinition<
  WritePathCoordinator<BookmarkValue>,
  ConflictRow
> = {
  kind: 'coordinator',
  name: 'conflicts',
  tables: ['bookmarks'],
  project(coordinator) {
    const rows = coordinator.listConflicts().map((it) => ({
      bookmarkId: it.entityId,
      intentId: it.intentId,
      serverRevision: it.serverRevision,
      serverTitle: it.serverValue.title,
    }));
    return { count: rows.length, rows, start: 0 };
  },
  rowEq: (a, b) => a.intentId === b.intentId,
};

/**
 * All the core has to know of the app's tables. What the sync feed writes, what a revoked workspace
 * deletes and what the overlay reads come from this one entry.
 */
const TABLES = {
  bookmarks: {
    columns: ['title', 'url'],
    overlay: bookmarkOverlay,
    project: null,
    workspace: 'workspace_id',
  },
} satisfies StoreTables;

export interface BookmarkCoreOptions extends Pick<
  StoreCoreOptions<BookmarkValue, ReferenceTable>,
  'onBootReport' | 'openEngine'
> {
  /** The transport to the app's bookmark API, for one booted store. */
  send: (session: StoreSession) => MutationSender;
}

/** The app's store core, for `createMultiTabRuntime`'s `createCore`. */
export function createBookmarkCore({ send, ...options }: BookmarkCoreOptions) {
  return createStoreCore<BookmarkValue, ReferenceTable>({
    ...options,
    projections: [bookmarksProjection, conflictsProjection],
    schema: REFERENCE_SCHEMA,
    submit: (session) => createBookmarkSubmitPort(send(session), session.workspaceId),
    tables: TABLES,
  });
}
