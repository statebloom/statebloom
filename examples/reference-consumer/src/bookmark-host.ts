// ─────────────────────────────────────────────────────────────────────────────
// The reference consumer's composition root. A real second app has exactly one layer that opens
// the engine, loads its schema, and authors its Kysely projections, typically a store worker
// plus its projection modules. Those build on `@statebloom/local-first/internal` (the
// documented composition seam that exposes the PGlite engine handle + query builder); ordinary
// feature code and the whole write path use the stable `@statebloom/local-first` barrel (see
// bookmark-app.ts). @statebloom/local-first/internal.ts names this file as an intended consumer of
// that seam.
//
// This host wires the `bookmarks` overlay projection (descriptor → projection → overlay) and the
// sync-back, then hands back a small facade the end-to-end test drives, with `evict` for leaving
// the workspace and `wipe` for sign-out.
// ─────────────────────────────────────────────────────────────────────────────

import { asWorkspaceId } from '@statebloom/core';
import {
  createBaseTableSink,
  createEngineSource,
  createSyncBackSink,
  optimisticEntity,
  wipeStore,
  type BaseRow,
  type BootReport,
  type EvictReason,
  type MutationSender,
  type ProjectionDefinition,
  type ProjectionResult,
  type OverlayIntentsTable,
  type RowChange,
  type WritePathCoordinator,
} from '@statebloom/local-first';
import {
  createQueryBuilder,
  openEngine,
  revokeWorkspace,
  type PgliteEngine,
} from '@statebloom/local-first/internal';
import {
  bookmarkOverlay,
  bootBookmarkWritePath,
  BOOKMARK_OVERLAY_COLUMNS,
  type BookmarkRow,
  type BookmarkValue,
} from './bookmark-app';
import { REFERENCE_SCHEMA } from './schema';

export interface BookmarksParams {
  folderId: string;
  limit: number;
  start: number;
  workspaceId: string;
}

/**
 * The consumer's own client DB shape for its Kysely query builder. `createQueryBuilder<DB>()`
 * is generic over the caller's table map; the only table `optimisticEntity` needs typed access to is
 * the kernel's shared `intents` log (its `baseTable`, `bookmarks`, is reached purely through raw SQL),
 * so this app names just that. A real consumer would list its own domain tables here too.
 */
interface ReferenceDB {
  intents: OverlayIntentsTable;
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
  params: BookmarksParams
): Promise<ProjectionResult<BookmarkRow>> {
  const qb = createQueryBuilder<ReferenceDB>();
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
    .limit(params.limit)
    .offset(params.start)
    .compile();
  const countQuery = base()
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .compile();
  const [windowRes, countRes] = await Promise.all([
    engine.query<BookmarkRow>(windowQuery.sql, windowQuery.parameters),
    engine.query<{ n: number }>(countQuery.sql, countQuery.parameters),
  ]);
  return { rows: windowRes.rows, start: params.start, count: Number(countRes.rows[0]?.n ?? 0) };
}

export const bookmarksProjection: ProjectionDefinition<BookmarksParams, BookmarkRow> = {
  name: 'bookmarks',
  query: queryBookmarks,
  rowEq: (a, b) =>
    a.id === b.id &&
    a.title === b.title &&
    a.url === b.url &&
    a.sort_order === b.sort_order &&
    a.optimistic === b.optimistic,
};

/** The end-to-end facade the reference-consumer test drives. */
export interface ReferenceConsumer {
  /** Dispose the underlying engine. */
  close(): Promise<void>;
  /** The optimistic write-path machine (create/edit/conflict). */
  readonly coordinator: WritePathCoordinator<BookmarkValue>;
  /**
   * Simulate the sync layer delivering one batch of `bookmarks` changes (upsert, delete, reset,
   * snapshot-end).
   */
  deliverBookmarkChanges(changes: ReadonlyArray<RowChange>): Promise<void>;
  /** Simulate the sync layer delivering authoritative bookmark rows (base upsert + confirm→sync handoff). */
  deliverBookmarks(rows: ReadonlyArray<Record<string, unknown>>): Promise<void>;
  /**
   * Leave the workspace, as a store core handles an `evict` request. `'teardown'` stops the write
   * path serving the workspace and keeps its intents, unsent writes included, and its bookmarks, so
   * the next boot sends those writes. `'revoked'` deletes its intents, unsent writes included, and
   * its bookmarks.
   */
  evict(reason: EvictReason): Promise<void>;
  /** Run the overlay projection for a folder window. */
  queryBookmarks(
    params: { folderId: string; workspaceId: string } & Partial<
      Pick<BookmarksParams, 'limit' | 'start'>
    >
  ): Promise<ProjectionResult<BookmarkRow>>;
  /**
   * Sign-out: delete the store's bookmarks and intents, unsent ones included, and its owner, then
   * close the engine. The next user to boot the store starts empty. The engine is in memory, so
   * nothing stays on disk; a host with a durable `dataDir` calls `removeDataDir` next.
   */
  wipe(): Promise<void>;
}

export interface ReferenceConsumerOptions {
  base?: Readonly<Record<string, BaseRow<BookmarkValue>>>;
  /**
   * The store to boot on. Absent: a fresh in-memory one. Given, it stays open if the boot fails,
   * so a test can boot one engine again as it would reopen one data directory after a reload.
   */
  engine?: PgliteEngine;
  /** Told what the boot preserved and quarantined, for `unrestoredNotice`. */
  onBootReport?: (report: BootReport) => void;
  send: MutationSender;
  /** Replace a store of another user, as the user chose after `StoreOwnerError`. */
  takeOver?: true;
  /** The signed-in user. */
  userId: string;
  workspaceId: string;
}

/**
 * Boot a full reference consumer: an engine booted with the consumer's own schema for the signed-in
 * user, the public-API write path, the overlay projection source, and a sync-back sink that writes
 * authoritative rows into `bookmarks` (`createBaseTableSink`) and drives the confirm→sync handoff
 * (`createSyncBackSink`).
 * A store that belongs to another user rejects with `StoreOwnerError`, and one a newer version of
 * the app wrote with `SchemaDowngradeError`, which the app turns into `bootFailureNotice`.
 */
export async function createReferenceConsumer(
  options: ReferenceConsumerOptions
): Promise<ReferenceConsumer> {
  const engine = options.engine ?? (await openEngine({ dataDir: 'memory://' }));
  let coordinator: WritePathCoordinator<BookmarkValue>;
  try {
    coordinator = await bootBookmarkWritePath({
      engine,
      send: options.send,
      userId: options.userId,
      workspaceId: options.workspaceId,
      ...(options.base === undefined ? {} : { base: options.base }),
      ...(options.onBootReport === undefined ? {} : { onBootReport: options.onBootReport }),
      ...(options.takeOver === undefined ? {} : { takeOver: options.takeOver }),
    });
  } catch (error) {
    if (options.engine === undefined) await engine.close();
    throw error;
  }

  const source = createEngineSource<BookmarksParams, BookmarkRow>(engine, bookmarksProjection);

  // The base SyncSink writes each batch into `bookmarks` in one transaction: an upsert older than
  // the stored revision is ignored, and deletes and resets are applied. `createSyncBackSink` wraps
  // it so the same batch then reconciles the coordinator's base and GCs the confirmed intent
  // (invariant I5).
  const baseSink = createBaseTableSink(engine, [
    {
      table: 'bookmarks',
      columns: ['workspace_id', 'folder_id', 'title', 'url', 'sort_order', 'deleted_at'],
    },
  ]);
  const syncSink = createSyncBackSink<BookmarkValue>(baseSink, coordinator, {
    overlayTable: 'bookmarks',
  });

  return {
    coordinator,
    queryBookmarks(params) {
      return source.query({
        limit: params.limit ?? 100,
        start: params.start ?? 0,
        workspaceId: params.workspaceId,
        folderId: params.folderId,
      });
    },
    deliverBookmarkChanges(changes) {
      return syncSink.applyChanges('bookmarks', changes);
    },
    deliverBookmarks(rows) {
      return syncSink.applyChanges(
        'bookmarks',
        rows.map((row) => ({ op: 'upsert', row }))
      );
    },
    async evict(reason) {
      const workspaceId = asWorkspaceId(options.workspaceId);
      if (reason === 'revoked') {
        await revokeWorkspace({
          coordinator,
          engine,
          schema: REFERENCE_SCHEMA,
          scopedTables: { bookmarks: 'workspace_id' },
          workspaceId,
        });
      } else {
        // The synced rows on a teardown are this host's choice: it keeps them for the next boot.
        await coordinator.evictWorkspace(workspaceId);
      }
    },
    async wipe() {
      await wipeStore({
        coordinator,
        engine,
        schema: REFERENCE_SCHEMA,
      });
      await engine.close();
    },
    close() {
      return engine.close();
    },
  };
}
