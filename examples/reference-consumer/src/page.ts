// The page of `reference-consumer.browser.test.ts`: one tab of the app. It opens the store in a worker
// of its own, shows the folder's bookmarks and the conflicts, and writes; it knows nothing of the engine
// or of the other tabs.
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import {
  createOptimisticStore,
  listStores,
  wipeUser,
  type ProjectionDelta,
  type ProjectionSource,
  type RowChange,
  type StoreHandle,
} from '@statebloom/local-first';
import {
  createBookmarkIntent,
  renameBookmarkIntent,
  type BookmarkRow,
  type ConflictRow,
} from './bookmark-app';
import { bookmarkRows } from './bookmark-rows';
import type { BookmarksParams } from './bookmark-store';
import type { ReferenceTable } from './schema';

const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const FOLDER = '22222222-2222-4222-8222-222222222222';
const API = `/api/v1/workspaces/${WORKSPACE}`;

let store: StoreHandle<ReferenceTable> | undefined;
let signedIn = '';
let isLeader = false;
const errors: string[] = [];
/** Every state of the page, in order. */
const history: string[] = [];
const shown: { bookmarks: ReadonlyArray<BookmarkRow>; conflicts: ReadonlyArray<ConflictRow> } = {
  bookmarks: [],
  conflicts: [],
};

function opened(): StoreHandle<ReferenceTable> {
  if (store === undefined) throw new Error('the page has no open store');
  return store;
}

/** The rows of a window after `delta`. */
function applied<Row>(rows: ReadonlyArray<Row>, delta: ProjectionDelta<Row>): ReadonlyArray<Row> {
  if (delta.type === 'reset') return delta.result.rows;
  if (delta.type !== 'patch') return rows;
  const next = [...rows];
  for (const { pos, row } of delta.changes) if (row !== null) next[pos] = row;
  return next;
}

function show<Params, Row>(
  source: ProjectionSource<Params, Row>,
  params: Params,
  update: (change: (rows: ReadonlyArray<Row>) => ReadonlyArray<Row>) => void
): void {
  source.subscribe(params, (delta) => {
    update((rows) => applied(rows, delta));
    document.body.textContent = JSON.stringify(shown);
    history.push(document.body.textContent);
  });
}

const app = {
  async open(userId: string, token: string): Promise<void> {
    signedIn = userId;
    store = await createOptimisticStore<ReferenceTable>({
      optimistic: [bookmarkRows],
      userId,
      worker: new Worker('/worker.js', { type: 'module' }),
      workspaceId: asWorkspaceId(WORKSPACE),
    });
    store.onWorkerError((message) => errors.push(message));
    store.onRole((leads) => {
      isLeader = leads;
    });
    // In every tab: the one that leads sends the writes of all, and any of them may lead later.
    store.setAuth({ apiBaseUrl: '', token, userId, workspaceId: WORKSPACE });
    store.flush(); // what an earlier session left
    show(
      store.source<BookmarksParams, BookmarkRow>('bookmarks'),
      { folderId: FOLDER, limit: 50, start: 0, workspaceId: WORKSPACE },
      (change) => {
        shown.bookmarks = change(shown.bookmarks);
      }
    );
    show(store.source<object, ConflictRow>('conflicts'), {}, (change) => {
      shown.conflicts = change(shown.conflicts);
    });
  },
  async create(bookmarkId: string, title: string): Promise<void> {
    await opened().emit(
      createBookmarkIntent({
        bookmarkId: asEntityId(bookmarkId),
        folderId: FOLDER,
        id: asIntentId(crypto.randomUUID()),
        sortOrder: 0,
        title,
        ts: Date.now(),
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
        ts: Date.now(),
      })
    );
    opened().flush();
  },
  /** Reads the server's bookmarks into the store, as the leader's feed does. */
  async sync(): Promise<void> {
    const rows = (await (await fetch(`${API}/bookmarks`)).json()) as Record<string, unknown>[];
    await opened().applyChanges('bookmarks', [
      { op: 'reset' },
      ...rows.map((row): RowChange => ({ op: 'upsert', row })),
      { op: 'snapshot-end' },
    ]);
  },
  close: () => opened().destroy(),
  errors: () => errors,
  history: () => history,
  isLeader: () => isLeader,
  /** Removes the user's stores of every workspace, and closes them in every tab. */
  async signOut(): Promise<void> {
    try {
      await wipeUser(signedIn);
    } finally {
      await opened().destroy();
    }
  },
  shown: () => shown,
  stores: () => listStores(),
};

export type App = typeof app;

Object.assign(globalThis, { app });
