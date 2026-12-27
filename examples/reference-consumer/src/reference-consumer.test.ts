// End-to-end proof that a non-task entity (`bookmarks`) rides the full kernel path (descriptor →
// projection → optimism overlay → mutation adapter → coordinator), driven entirely through the
// kernel's public API for a second, hypothetical app ("Marks"). This goes beyond the synthetic
// overlay unit test (`@statebloom/local-first`'s `entity-overlay.test.ts`, raw SQL only): it exercises the write path
// (optimistic create + edit + conflict) against a fake server, and asserts the overlay projection
// reflects each optimistic state, then reconciles on the confirm→sync handoff.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import {
  SchemaDowngradeError,
  StoreOwnerError,
  type BootReport,
  type MutationResponse,
  type MutationSender,
  type RowChange,
  type StoreHandle,
} from '@statebloom/local-first';
import { openEngine, type PgliteEngine } from '@statebloom/local-first/internal';
import {
  bootFailureNotice,
  createBookmarkIntent,
  renameBookmarkIntent,
  unrestoredNotice,
  type BookmarkRow,
  type ConflictRow,
} from './bookmark-app';
import type { BookmarksParams } from './bookmark-store';
import { createFakeBookmarkServer, type FakeBookmarkServer } from './fake-server';
import { openBookmarks } from './in-process';
import type { ReferenceTable } from './schema';

const WS = '11111111-1111-1111-1111-111111111111';
const FOLDER = '22222222-2222-2222-2222-222222222222';
const B1 = '33333333-3333-3333-3333-333333333333';
const B2 = '44444444-4444-4444-4444-444444444444';
const B3 = '55555555-5555-5555-5555-555555555555';
const USER = 'user-1';

type Bookmarks = StoreHandle<ReferenceTable>;

let consumer: Bookmarks | undefined;
let engine: PgliteEngine | undefined;

afterEach(async () => {
  await consumer?.destroy();
  consumer = undefined;
  await engine?.close();
  engine = undefined;
});

/** The folder's window, read once. */
function shown(app: Bookmarks): Promise<{ readonly rows: ReadonlyArray<BookmarkRow> }> {
  return app
    .source<BookmarksParams, BookmarkRow>('bookmarks')
    .query({ folderId: FOLDER, limit: 100, start: 0, workspaceId: WS });
}

const conflictsOf = async (app: Bookmarks): Promise<ReadonlyArray<ConflictRow>> =>
  (await app.source<object, ConflictRow>('conflicts').query({})).rows;

/** The writes in the store's log. */
const intentsOf = async (app: Bookmarks) => (await app.inspect()).intents;

/** Sends the queued writes and waits until the server has answered each. */
async function flushed(app: Bookmarks): Promise<void> {
  app.flush();
  await vi.waitFor(async () => expect((await app.syncState()).pending).toBe(0));
}

const deliver = (app: Bookmarks, ...rows: Record<string, unknown>[]): Promise<void> =>
  app.applyChanges(
    'bookmarks',
    rows.map((row): RowChange => ({ op: 'upsert', row }))
  );

/**
 * One data directory that each boot opens again, as a reload does: an in-memory engine whose
 * `close` is left to the test, so a later boot sees what an earlier one left.
 */
async function dataDir(): Promise<PgliteEngine> {
  engine = await openEngine({ dataDir: 'memory://' });
  return { ...engine, close: async () => {} };
}

async function boot(): Promise<{ app: Bookmarks; server: FakeBookmarkServer }> {
  const server = createFakeBookmarkServer();
  const app = await openBookmarks({ userId: USER, workspaceId: WS, send: server.send });
  consumer = app;
  return { app, server };
}

/** An authoritative `bookmarks` row as the sync feed delivers it. */
function bookmarkRow(id: string, revision: number, title: string): Record<string, unknown> {
  return {
    id,
    workspace_id: WS,
    folder_id: FOLDER,
    title,
    url: 'https://example.test/docs',
    sort_order: 0,
    revision,
  };
}

/** Create + flush + deliver an authoritative bookmark, leaving it synced at revision 1, no overlay. */
async function seedSyncedBookmark(app: Bookmarks, server: FakeBookmarkServer): Promise<void> {
  await app.emit(
    createBookmarkIntent({
      id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
      bookmarkId: asEntityId(B1),
      workspaceId: WS,
      folderId: FOLDER,
      title: 'Kernel docs',
      url: 'https://example.test/docs',
      sortOrder: 0,
      ts: 1,
    })
  );
  await flushed(app);
  const head = server.head(B1);
  expect(head?.rev).toBe(1);
  await deliver(app, {
    id: B1,
    workspace_id: WS,
    folder_id: FOLDER,
    title: 'Kernel docs',
    url: 'https://example.test/docs',
    sort_order: 0,
    revision: 1,
  });
}

describe('reference consumer: bookmarks through the kernel public API', () => {
  it('an optimistic create surfaces in the overlay projection before the server confirms', async () => {
    const { app, server } = await boot();

    await app.emit(
      createBookmarkIntent({
        id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
        bookmarkId: asEntityId(B1),
        workspaceId: WS,
        folderId: FOLDER,
        title: 'Kernel docs',
        url: 'https://example.test/docs',
        sortOrder: 0,
        ts: 1,
      })
    );

    // The overlay projection shows the not-yet-synced create as a synthesized optimistic row —
    // no base row exists yet, so this is the insert-overlay branch.
    const before = await shown(app);
    expect(before.rows).toHaveLength(1);
    expect(before.rows[0]).toMatchObject({ id: B1, title: 'Kernel docs', optimistic: true });

    // Server never saw it until flush.
    expect(server.head(B1)).toBeUndefined();
  });

  it('the create reconciles to exactly one authoritative row on the confirm→sync handoff', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);

    const after = await shown(app);
    expect(after.rows).toHaveLength(1);
    expect(after.rows[0]).toMatchObject({ id: B1, title: 'Kernel docs', optimistic: false });
    // The confirmed create intent was garbage-collected once base caught up (invariant I5).
    expect(await intentsOf(app)).toHaveLength(0);
  });

  it('an optimistic rename overlays the projected title until it syncs', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);

    await app.emit(
      renameBookmarkIntent({
        id: asIntentId('bbbbbbbb-0000-0000-0000-000000000002'),
        bookmarkId: asEntityId(B1),
        title: 'Kernel guide',
        expectedRevision: 1,
        ts: 2,
      })
    );

    const overlaid = await shown(app);
    expect(overlaid.rows[0]).toMatchObject({ title: 'Kernel guide', optimistic: true });

    await flushed(app);
    expect(server.head(B1)?.rev).toBe(2);
    await deliver(app, bookmarkRow(B1, 2, 'Kernel guide'));

    const settled = await shown(app);
    expect(settled.rows[0]).toMatchObject({ title: 'Kernel guide', optimistic: false });
    expect(await intentsOf(app)).toHaveLength(0);
  });

  it('a stale rename surfaces a conflict instead of clobbering, and resolves cleanly', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);

    // A first edit advances the server (and the synced base) to revision 2.
    await app.emit(
      renameBookmarkIntent({
        id: asIntentId('bbbbbbbb-0000-0000-0000-000000000002'),
        bookmarkId: asEntityId(B1),
        title: 'Renamed by peer',
        expectedRevision: 1,
        ts: 2,
      })
    );
    await flushed(app);
    await deliver(app, {
      id: B1,
      workspace_id: WS,
      folder_id: FOLDER,
      title: 'Renamed by peer',
      url: 'https://example.test/docs',
      sort_order: 0,
      revision: 2,
    });

    // A second edit computed against the now-stale revision 1 must not be silently applied (I4).
    await app.emit(
      renameBookmarkIntent({
        id: asIntentId('cccccccc-0000-0000-0000-000000000003'),
        bookmarkId: asEntityId(B1),
        title: 'Stale local edit',
        expectedRevision: 1,
        ts: 3,
      })
    );
    await flushed(app);

    const [conflict, ...others] = await conflictsOf(app);
    if (conflict === undefined) throw new Error('expected a surfaced conflict');
    expect(others).toEqual([]);
    expect(conflict).toMatchObject({ serverRevision: 2, serverTitle: 'Renamed by peer' });

    // The overlay shows the authoritative value, never the clobbering edit.
    const projected = await shown(app);
    expect(projected.rows[0]).toMatchObject({ title: 'Renamed by peer', optimistic: false });

    // Resolving the conflict clears it and GCs the rejected intent.
    app.resolveConflict(conflict.intentId);
    expect(await conflictsOf(app)).toEqual([]);
    expect(await intentsOf(app)).toEqual([]);
  });
});

describe('reference consumer: a write whose response was lost', () => {
  const FIRST = asIntentId('bbbbbbbb-0000-0000-0000-000000000002');
  const SECOND = asIntentId('cccccccc-0000-0000-0000-000000000003');
  const rename = (id: typeof FIRST, title: string, ts: number) =>
    renameBookmarkIntent({ id, bookmarkId: asEntityId(B1), title, expectedRevision: 1, ts });

  let engine: PgliteEngine | undefined;
  afterEach(async () => {
    await engine?.close();
    engine = undefined;
  });

  /**
   * The fake server behind a network that the test controls: `loseNext` lets the server apply
   * the next request and then throws instead of answering, as a timeout after the write landed
   * does; `offline` throws before the server sees anything. `sent` records each request the
   * server received.
   */
  function flakyNetwork(server: FakeBookmarkServer) {
    const net = {
      loseNext: false,
      offline: false,
      refused: 0,
      sent: [] as Array<{ expected: unknown; intent: unknown }>,
      send: (async (request) => {
        if (net.offline) {
          net.refused += 1;
          throw new TypeError('Failed to fetch');
        }
        net.sent.push({
          intent: request.body['intent_id'],
          expected: request.body['expected_revision'],
        });
        const response = await server.send(request);
        if (net.loseNext) {
          net.loseNext = false;
          throw new TypeError('network timeout');
        }
        return response;
      }) as FakeBookmarkServer['send'],
    };
    return net;
  }

  /** Flushes into a response that is lost, and waits until the write is queued again. */
  async function loseResponse(app: Bookmarks, net: ReturnType<typeof flakyNetwork>): Promise<void> {
    net.loseNext = true;
    app.flush();
    await vi.waitFor(async () => {
      expect(net.loseNext).toBe(false);
      expect((await intentsOf(app)).map((it) => it.status)).toEqual(['queued']);
    });
  }

  it('the next edit of the field queues behind it: the server sees it replayed, then the edit at the revision it produced', async () => {
    const server = createFakeBookmarkServer();
    const net = flakyNetwork(server);
    const app = await openBookmarks({ userId: USER, workspaceId: WS, send: net.send });
    consumer = app;
    await seedSyncedBookmark(app, server);
    net.sent.length = 0;

    await app.emit(rename(FIRST, 'First', 2));
    await loseResponse(app, net);
    expect(server.head(B1)?.record.title).toBe('First'); // applied; the client never heard

    await app.emit(rename(SECOND, 'Second', 3));
    await flushed(app);

    expect(net.sent).toEqual([
      { intent: FIRST, expected: 1 },
      { intent: FIRST, expected: 1 },
      { intent: SECOND, expected: 2 },
    ]);
    expect(await conflictsOf(app)).toEqual([]);
    expect(server.head(B1)).toMatchObject({ rev: 3, record: { title: 'Second' } });
    const projected = await shown(app);
    expect(projected.rows[0]).toMatchObject({ title: 'Second', optimistic: true });
  });

  it('the same across a reload between the lost response and the next flush', async () => {
    engine = await openEngine({ dataDir: 'memory://' });
    const store: PgliteEngine = { ...engine, close: async () => {} };
    const server = createFakeBookmarkServer();
    const net = flakyNetwork(server);
    const first = await openBookmarks({
      engine: store,
      userId: USER,
      workspaceId: WS,
      send: net.send,
    });
    await seedSyncedBookmark(first, server);
    await first.emit(rename(FIRST, 'First', 2));
    await loseResponse(first, net);
    net.sent.length = 0;

    // Reload while offline: the boot's own flush fails, and the edit is made after it.
    net.offline = true;
    const app = await openBookmarks({
      engine: store,
      userId: USER,
      workspaceId: WS,
      send: net.send,
    });
    await vi.waitFor(async () => {
      expect(net.refused).toBe(1);
      expect((await intentsOf(app)).map((it) => it.status)).toEqual(['queued']);
    });
    await app.emit(rename(SECOND, 'Second', 3));
    expect((await intentsOf(app)).map((it) => it.status)).toEqual(['queued', 'queued']);

    net.offline = false;
    await flushed(app);

    expect(net.sent).toEqual([
      { intent: FIRST, expected: 1 },
      { intent: SECOND, expected: 2 },
    ]);
    expect(await conflictsOf(app)).toEqual([]);
    expect(server.head(B1)).toMatchObject({ rev: 3, record: { title: 'Second' } });
  });
});

describe('reference consumer: an acknowledged create the feed deletes before delivering it', () => {
  let engine: PgliteEngine | undefined;
  afterEach(async () => {
    await engine?.close();
    engine = undefined;
  });

  it('stops showing the row, in the overlay, in the log and after a reload', async () => {
    engine = await openEngine({ dataDir: 'memory://' });
    const store: PgliteEngine = { ...engine, close: async () => {} };
    const server = createFakeBookmarkServer();
    const boot = () =>
      openBookmarks({ engine: store, send: server.send, userId: USER, workspaceId: WS });
    const app = await boot();
    await app.emit(
      createBookmarkIntent({
        id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
        bookmarkId: asEntityId(B1),
        workspaceId: WS,
        folderId: FOLDER,
        title: 'Moved away',
        url: 'https://example.test/moved',
        sortOrder: 0,
        ts: 1,
      })
    );
    await flushed(app);
    expect((await intentsOf(app)).map((it) => it.status)).toEqual(['confirmed']);
    expect((await shown(app)).rows).toMatchObject([{ id: B1, optimistic: true }]);

    await app.applyChanges('bookmarks', [{ op: 'delete', key: { id: B1 } }]);

    expect((await shown(app)).rows).toEqual([]);
    expect(await intentsOf(app)).toEqual([]);
    const reloaded = await boot();
    expect(await intentsOf(reloaded)).toEqual([]);
    expect((await shown(reloaded)).rows).toEqual([]);
  });
});

describe('reference consumer: an acknowledged create a completed snapshot omits', () => {
  let engine: PgliteEngine | undefined;
  afterEach(async () => {
    await engine?.close();
    engine = undefined;
  });

  it('stops showing the row at snapshot-end, in the overlay, in the log and after a reload', async () => {
    engine = await openEngine({ dataDir: 'memory://' });
    const store: PgliteEngine = { ...engine, close: async () => {} };
    const server = createFakeBookmarkServer();
    const boot = () =>
      openBookmarks({ engine: store, send: server.send, userId: USER, workspaceId: WS });
    const app = await boot();
    await app.emit(
      createBookmarkIntent({
        id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
        bookmarkId: asEntityId(B1),
        workspaceId: WS,
        folderId: FOLDER,
        title: 'Moved away',
        url: 'https://example.test/moved',
        sortOrder: 0,
        ts: 1,
      })
    );
    await flushed(app);
    const shownIds = async (from: Bookmarks) =>
      (await shown(from)).rows.map((row) => row.id).sort();

    // docgen-example:start snapshot-end
    // The snapshot spans two batches; the first does not settle whether the row is in it.
    await app.applyChanges('bookmarks', [
      { op: 'reset' },
      { op: 'upsert', row: bookmarkRow(B2, 1, 'Second') },
    ]);
    expect(await shownIds(app)).toEqual([B1, B2]);
    await app.applyChanges('bookmarks', [
      { op: 'upsert', row: bookmarkRow(B3, 1, 'Third') },
      { op: 'snapshot-end' },
    ]);

    // B1 was created here and confirmed, but the completed snapshot did not deliver it.
    expect(await shownIds(app)).toEqual([B2, B3]);
    // docgen-example:end snapshot-end
    expect(await intentsOf(app)).toEqual([]);
    const reloaded = await boot();
    expect(await intentsOf(reloaded)).toEqual([]);
    expect(await shownIds(reloaded)).toEqual([B2, B3]);
  });
});

describe('reference consumer: the synced table follows the feed', () => {
  it('a row delivered late at an older revision does not regress the table', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);
    await deliver(app, bookmarkRow(B1, 2, 'Kernel guide'));

    // A replay of revision 1, as a feed that resumes from an older cursor delivers it.
    await deliver(app, bookmarkRow(B1, 1, 'Kernel docs'));

    const rows = await shown(app);
    expect(rows.rows).toEqual([
      expect.objectContaining({ id: B1, title: 'Kernel guide', optimistic: false }),
    ]);
  });

  it('a server delete removes the row, and a reset leaves only the rows of the new snapshot', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);
    await deliver(app, bookmarkRow(B2, 1, 'Second'));

    await app.applyChanges('bookmarks', [{ op: 'delete', key: { id: B1 } }]);
    const afterDelete = await shown(app);
    expect(afterDelete.rows.map((row) => row.id)).toEqual([B2]);

    await app.applyChanges('bookmarks', [
      { op: 'reset' },
      { op: 'upsert', row: bookmarkRow(B3, 1, 'Third') },
    ]);
    const afterReset = await shown(app);
    expect(afterReset.rows.map((row) => row.id)).toEqual([B3]);
  });
});

describe('reference consumer: unsent writes survive a reload', () => {
  const createIntent = createBookmarkIntent({
    id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
    bookmarkId: asEntityId(B1),
    workspaceId: WS,
    folderId: FOLDER,
    title: 'Made offline',
    url: 'https://example.test/docs',
    sortOrder: 0,
    ts: 1,
  });

  /**
   * Boot the app again on `store` with a reachable server, flush, and check that the write made
   * before the reload is sent exactly once and that its overlay clears once its row syncs.
   */
  async function reloadAndSend(store: PgliteEngine): Promise<void> {
    const server = createFakeBookmarkServer();
    const app = await openBookmarks({
      engine: store,
      send: server.send,
      userId: USER,
      workspaceId: WS,
    });
    const restored = await shown(app);
    expect(restored.rows).toEqual([
      expect.objectContaining({ id: B1, title: 'Made offline', optimistic: true }),
    ]);

    await flushed(app);
    await vi.waitFor(async () =>
      expect((await intentsOf(app)).map((it) => it.status)).toEqual(['confirmed'])
    );
    expect(server.received()).toEqual([createIntent.id]);

    await deliver(app, bookmarkRow(B1, 1, 'Made offline'));
    const synced = await shown(app);
    expect(synced.rows).toEqual([
      expect.objectContaining({ id: B1, title: 'Made offline', optimistic: false }),
    ]);
    expect(await intentsOf(app)).toEqual([]);
  }

  it('a write made offline is sent once after the app is rebuilt on the same store', async () => {
    const store = await dataDir();
    const offline = await openBookmarks({
      engine: store,
      send: async () => {
        throw new Error('offline');
      },
      userId: USER,
      workspaceId: WS,
    });
    await offline.emit(createIntent);

    await reloadAndSend(store);
  });

  it('a write in flight when the app died is sent again once after the reload', async () => {
    const store = await dataDir();
    const dying = await openBookmarks({
      engine: store,
      send: () => new Promise(() => {}),
      userId: USER,
      workspaceId: WS,
    });
    await dying.emit(createIntent);
    dying.flush();
    await vi.waitFor(async () => {
      const persisted = await store.query<{ status: string }>('SELECT status FROM intents');
      expect(persisted.rows).toEqual([{ status: 'pending' }]);
    });

    await reloadAndSend(store);
  });
});

describe('reference consumer: one store per user', () => {
  const createIntent = createBookmarkIntent({
    id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
    bookmarkId: asEntityId(B1),
    workspaceId: WS,
    folderId: FOLDER,
    title: 'Unsent at sign-out',
    url: 'https://example.test/docs',
    sortOrder: 0,
    ts: 1,
  });

  it("refuses another user on the same store with a notice, and keeps the first user's unsent write", async () => {
    const store = await dataDir();
    const server = createFakeBookmarkServer();
    const boot = (userId: string) =>
      openBookmarks({ engine: store, send: server.send, userId, workspaceId: WS });
    await (await boot(USER)).emit(createIntent);

    const error: unknown = await boot('user-2').catch((e) => e);
    expect(error).toBeInstanceOf(StoreOwnerError);
    expect(bootFailureNotice(error)).toMatch(/another account/);
    expect(bootFailureNotice(new Error('engine failed to open'))).toBeUndefined();
    expect(server.head(B1)).toBeUndefined(); // the refused boot sent nothing

    const again = await boot(USER);
    consumer = again;
    expect((await intentsOf(again)).map((it) => it.id)).toEqual([createIntent.id]);
  });

  it("B, refused, takes the store over: it boots empty and A's unsent write is never sent", async () => {
    const store = await dataDir();
    const server = createFakeBookmarkServer();
    const boot = (userId: string, takeOver?: true) =>
      openBookmarks({
        engine: store,
        send: server.send,
        userId,
        workspaceId: WS,
        ...(takeOver === undefined ? {} : { takeOver }),
      });
    await (await boot(USER)).emit(createIntent);

    await expect(boot('user-2')).rejects.toBeInstanceOf(StoreOwnerError);
    const taken = await boot('user-2', true);
    expect(await intentsOf(taken)).toEqual([]);
    expect((await shown(taken)).rows).toEqual([]);
    await flushed(taken);
    expect(server.head(B1)).toBeUndefined();
    // A, coming back, is refused: the store is B's, and A's write is gone, never sent.
    await expect(boot(USER)).rejects.toBeInstanceOf(StoreOwnerError);
    expect(server.head(B1)).toBeUndefined();
  });

  it('sign-out wipes the store, unsent writes included, and the next user starts empty', async () => {
    const store = await dataDir();
    const server = createFakeBookmarkServer();
    const boot = (userId: string) =>
      openBookmarks({ engine: store, send: server.send, userId, workspaceId: WS });
    const first = await boot(USER);
    await first.emit(createIntent);
    await deliver(first, {
      id: B1,
      workspace_id: WS,
      folder_id: FOLDER,
      title: 't',
      url: 'u',
      sort_order: 0,
      revision: 1,
    });

    await first.wipe();

    const next = await boot('user-2');
    expect(await intentsOf(next)).toEqual([]);
    expect((await shown(next)).rows).toEqual([]);
    expect(server.head(B1)).toBeUndefined();
  });

  it('a store a newer version of the app wrote is refused with a notice and kept as it was', async () => {
    const store = await dataDir();
    const server = createFakeBookmarkServer();
    const reports: BootReport[] = [];
    const boot = () =>
      openBookmarks({
        engine: store,
        onBootReport: (report) => reports.push(report),
        send: server.send,
        userId: USER,
        workspaceId: WS,
      });
    await (await boot()).emit(createIntent);
    expect(reports.map(unrestoredNotice)).toEqual([undefined]);
    // What a later release leaves behind: the same store stamped with its higher schema version.
    await store.exec("UPDATE statebloom_meta SET value = '2' WHERE key = 'schema_version';");

    const error: unknown = await boot().catch((e) => e);
    expect(error).toBeInstanceOf(SchemaDowngradeError);
    expect(bootFailureNotice(error)).toMatch(/newer version/);
    expect(server.head(B1)).toBeUndefined(); // the refused boot sent nothing
    const kept = await store.query<{ id: string }>('SELECT id::text AS id FROM intents');
    expect(kept.rows.map((row) => row.id)).toEqual([createIntent.id]);
  });
});

// Leaving a workspace (a workspace switch, an app dispose) keeps its unsent writes for its next
// boot; only a confirmed access withdrawal deletes them.
describe('reference consumer: leaving a workspace', () => {
  const createIntent = createBookmarkIntent({
    id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
    bookmarkId: asEntityId(B1),
    workspaceId: WS,
    folderId: FOLDER,
    title: 'Saved offline',
    url: 'https://example.test/docs',
    sortOrder: 0,
    ts: 1,
  });

  let engine: PgliteEngine | undefined;
  afterEach(async () => {
    await engine?.close();
    engine = undefined;
  });

  /** One data directory that each boot opens again, as a reload does (see above). */
  async function dataDir(): Promise<PgliteEngine> {
    engine = await openEngine({ dataDir: 'memory://' });
    return { ...engine, close: async () => {} };
  }

  /** The fake server behind a connection the test turns on, recording each intent sent. */
  function connection() {
    const server = createFakeBookmarkServer();
    const sent: unknown[] = [];
    const link = { online: false, refused: 0 };
    const send: MutationSender = async (request) => {
      if (!link.online) {
        link.refused += 1;
        throw new TypeError('Failed to fetch');
      }
      sent.push(request.body['intent_id']);
      return server.send(request);
    };
    return { link, send, sent, server };
  }

  it('a teardown keeps the unsent write, and the next boot of the workspace sends it', async () => {
    const store = await dataDir();
    const { link, send, server, sent } = connection();
    const boot = () => openBookmarks({ engine: store, send, userId: USER, workspaceId: WS });
    const first = await boot();
    await first.emit(createIntent);
    first.flush();
    await vi.waitFor(async () => {
      expect(link.refused).toBeGreaterThan(0);
      expect((await intentsOf(first)).map((it) => it.status)).toEqual(['queued']); // offline
    });

    await first.evict(asWorkspaceId(WS), 'teardown');
    expect(await intentsOf(first)).toEqual([]);

    link.online = true;
    await boot(); // its boot flush sends the rehydrated write
    await vi.waitFor(() => expect(server.head(B1)?.record.title).toBe('Saved offline'));
    expect(sent).toEqual([createIntent.id]);
  });

  it('a revoked eviction deletes the unsent write and the bookmarks; the next boot sends nothing', async () => {
    const store = await dataDir();
    const { link, send, server } = connection();
    const boot = () => openBookmarks({ engine: store, send, userId: USER, workspaceId: WS });
    const first = await boot();
    await first.emit(createIntent);
    await deliver(first, {
      id: '44444444-4444-4444-4444-444444444444',
      workspace_id: WS,
      folder_id: FOLDER,
      title: 'synced',
      url: 'u',
      sort_order: 1,
      revision: 1,
    });

    await first.evict(asWorkspaceId(WS), 'revoked');

    link.online = true;
    const next = await boot();
    await flushed(next);
    expect(await intentsOf(next)).toEqual([]);
    expect((await shown(next)).rows).toEqual([]);
    expect(server.head(B1)).toBeUndefined();
  });

  it('a write on the wire during a teardown is applied once: not lost, and its resend is the same write', async () => {
    const store = await dataDir();
    const { link, send, server, sent } = connection();
    link.online = true;
    const answer = Promise.withResolvers<void>();
    const parked: MutationSender = async (request) => {
      const response: MutationResponse = await send(request);
      await answer.promise;
      return response;
    };
    const first = await openBookmarks({
      engine: store,
      send: parked,
      userId: USER,
      workspaceId: WS,
    });
    await first.emit(createIntent);
    first.flush();
    await vi.waitFor(() => expect(sent).toHaveLength(1));

    await first.evict(asWorkspaceId(WS), 'teardown');
    answer.resolve();
    first.flush();
    await first.syncState();
    expect(sent).toHaveLength(1); // the released store sends nothing more

    const next = await openBookmarks({
      engine: store,
      send,
      userId: USER,
      workspaceId: WS,
    });
    await vi.waitFor(async () => expect((await intentsOf(next))[0]?.status).toBe('confirmed'));
    expect(sent).toEqual([createIntent.id, createIntent.id]); // the boot resends it once
    expect(server.head(B1)?.rev).toBe(1); // and the server applied it once
  });
});
