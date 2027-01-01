// The page of the browser tests: one tab of the app. It opens the store in a worker of its own, shows the
// folder's bookmarks, lets the user settle the conflicts, and writes; it knows nothing of the engine.
//
// Its server is the one that served it, whose rows a test asks for with `sync()`, or, when `open` gets an
// address, examples/reference-server there, whose feed the page follows.
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import {
  createOptimisticStore,
  describeConflict,
  type IntentConflict,
  type ProjectionDelta,
  type ProjectionSource,
  type RowChange,
  type StoreHandle,
} from '@statebloom/store';
import { conflictNotice } from '@statebloom/ui/conflict-notice';
import { render } from '@statebloom/view';
import {
  BOOKMARK_RENAME_LABEL,
  createBookmarkIntent,
  renameBookmarkIntent,
  type BookmarkRow,
  type BookmarkValue,
} from './bookmark-app';
import { bookmarkRows } from './bookmark-rows';
import type { BookmarksParams } from './bookmark-store';
import { createBookmarkFeed } from './feed';
import type { ReferenceTable } from './schema';

const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const FOLDER = '22222222-2222-4222-8222-222222222222';
const API = `/api/v1/workspaces/${WORKSPACE}`;

let store: StoreHandle<ReferenceTable> | undefined;
let stopFeed: (() => void) | undefined;
const errors: string[] = [];
/** Every state of the page, in order. */
const history: string[] = [];
let bookmarks: ReadonlyArray<BookmarkRow> = [];

const list = document.createElement('output');
const conflicts = document.createElement('section');
document.body.append(list, conflicts);

function opened(): StoreHandle<ReferenceTable> {
  if (store === undefined) throw new Error('the page has no open store');
  return store;
}

/** The rows of a window after `delta`. */
function applied<Row>(rows: ReadonlyArray<Row>, delta: ProjectionDelta<Row>): ReadonlyArray<Row> {
  if (delta.kind === 'reset') return delta.result.rows;
  if (delta.kind !== 'patch') return rows;
  const next = [...rows];
  for (const { pos, row } of delta.changes) if (row !== null) next[pos] = row;
  return next;
}

function showBookmarks(source: ProjectionSource<BookmarksParams, BookmarkRow>): void {
  const window = { folderId: FOLDER, limit: 50, start: 0, workspaceId: WORKSPACE };
  source.subscribe(window, (delta) => {
    bookmarks = applied(bookmarks, delta);
    list.textContent = JSON.stringify(bookmarks);
    history.push(list.textContent);
  });
}

/** Each write that lost against a newer bookmark, for the user to choose the version to keep. */
function showConflicts(listed: ReadonlyArray<IntentConflict<BookmarkValue>>): void {
  render(
    conflictNotice({
      conflicts: listed.map((it) => describeConflict(it)),
      describe: ({ fields }) =>
        `The ${fields.map(({ field }) => field).join(' and ')} of a bookmark was changed by somebody else.`,
      keepMine: ({ change, entityId, intentId, serverRevision }) =>
        opened().emit({
          auditLabel: BOOKMARK_RENAME_LABEL,
          change,
          conflictIntentId: intentId,
          entityId,
          entityTable: 'bookmarks',
          expectedRevision: serverRevision,
          id: crypto.randomUUID(),
          op: 'update',
          createdAt: Date.now(),
        }),
      store: opened(),
    }),
    conflicts
  );
}

const app = {
  async open(userId: string, token: string, apiBaseUrl = ''): Promise<void> {
    store = await createOptimisticStore<ReferenceTable>({
      optimistic: [bookmarkRows],
      userId,
      worker: new Worker('/worker.js', { type: 'module' }),
      workspaceId: asWorkspaceId(WORKSPACE),
    });
    store.onWorkerError((message) => errors.push(message));
    store.setAuth({ apiBaseUrl, token, userId, workspaceId: WORKSPACE });
    showBookmarks(store.source<BookmarksParams, BookmarkRow>('bookmarks'));
    store.subscribeSyncState<BookmarkValue>((state) => showConflicts(state.conflicts));
    if (apiBaseUrl === '') return;
    const feed = createBookmarkFeed({
      apiBaseUrl,
      onConnected: () => opened().flush(), // the writes made while there was no connection
      token,
      workspaceId: WORKSPACE,
    });
    stopFeed = await feed.start(store);
  },
  async create(bookmarkId: string, title: string): Promise<void> {
    await opened().emit(
      createBookmarkIntent({
        bookmarkId: asEntityId(bookmarkId),
        folderId: FOLDER,
        id: asIntentId(crypto.randomUUID()),
        sortOrder: 0,
        title,
        createdAt: Date.now(),
        url: 'https://example.test/',
        workspaceId: WORKSPACE,
      })
    );
    opened().flush();
  },
  async rename(bookmarkId: string, title: string, expectedRevision: number): Promise<void> {
    await opened().emit(
      renameBookmarkIntent({
        bookmarkId: asEntityId(bookmarkId),
        expectedRevision,
        id: asIntentId(crypto.randomUUID()),
        title,
        createdAt: Date.now(),
      })
    );
    opened().flush();
  },
  /** Reads the server's bookmarks into the store, as a feed does. */
  async sync(): Promise<void> {
    const rows = (await (await fetch(`${API}/bookmarks`)).json()) as Record<string, unknown>[];
    await opened().applyChanges('bookmarks', [
      { op: 'reset' },
      ...rows.map((row): RowChange => ({ op: 'upsert', row })),
      { op: 'snapshot-end' },
    ]);
  },
  close(): Promise<void> {
    stopFeed?.();
    return opened().dispose();
  },
  errors: () => errors,
  history: () => history,
  shown: () => bookmarks,
};

export type App = typeof app;

Object.assign(globalThis, { app });
