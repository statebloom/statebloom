// End-to-end proof that a non-task entity (`bookmarks`) rides the full kernel path (descriptor →
// projection → optimism overlay → mutation adapter → coordinator), driven entirely through the
// kernel's public API for a second, hypothetical app ("Marks"). This goes beyond the synthetic
// overlay unit test (`@statebloom/local-first`'s `entity-overlay.test.ts`, raw SQL only): it exercises the write path
// (optimistic create + edit + conflict) against a fake server, and asserts the overlay projection
// reflects each optimistic state, then reconciles on the confirm→sync handoff.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import {
  createSyncBackSink,
  rowKey,
  SchemaDowngradeError,
  StoreOwnerError,
  type BootReport,
  type MutationResponse,
  type MutationSender,
} from '@statebloom/local-first';
import { openEngine, type PgliteEngine } from '@statebloom/local-first/internal';
import {
  bootFailureNotice,
  createBookmarkIntent,
  renameBookmarkIntent,
  unrestoredNotice,
} from './bookmark-app';
import { createReferenceConsumer, type ReferenceConsumer } from './bookmark-host';
import { createFakeBookmarkServer, type FakeBookmarkServer } from './fake-server';

const WS = '11111111-1111-1111-1111-111111111111';
const FOLDER = '22222222-2222-2222-2222-222222222222';
const B1 = '33333333-3333-3333-3333-333333333333';
const B2 = '44444444-4444-4444-4444-444444444444';
const B3 = '55555555-5555-5555-5555-555555555555';
const USER = 'user-1';

let consumer: ReferenceConsumer | undefined;
let engine: PgliteEngine | undefined;

afterEach(async () => {
  await consumer?.close();
  consumer = undefined;
  await engine?.close();
  engine = undefined;
});

/**
 * One data directory that each boot opens again, as a reload does: an in-memory engine whose
 * `close` is left to the test, so a later boot sees what an earlier one left.
 */
async function dataDir(): Promise<PgliteEngine> {
  engine = await openEngine({ dataDir: 'memory://' });
  return { ...engine, close: async () => {} };
}

async function boot(): Promise<{ app: ReferenceConsumer; server: FakeBookmarkServer }> {
  const server = createFakeBookmarkServer();
  const app = await createReferenceConsumer({ userId: USER, workspaceId: WS, send: server.send });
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
async function seedSyncedBookmark(
  app: ReferenceConsumer,
  server: FakeBookmarkServer
): Promise<void> {
  await app.coordinator.emit(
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
  await app.coordinator.flush();
  const head = server.head(B1);
  expect(head?.rev).toBe(1);
  await app.deliverBookmarks([
    {
      id: B1,
      workspace_id: WS,
      folder_id: FOLDER,
      title: 'Kernel docs',
      url: 'https://example.test/docs',
      sort_order: 0,
      revision: 1,
    },
  ]);
}

describe('reference consumer: bookmarks through the kernel public API', () => {
  it('an optimistic create surfaces in the overlay projection before the server confirms', async () => {
    const { app, server } = await boot();

    await app.coordinator.emit(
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
    const before = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(before.rows).toHaveLength(1);
    expect(before.rows[0]).toMatchObject({ id: B1, title: 'Kernel docs', optimistic: true });

    // The coordinator's in-memory projection agrees.
    const projected = app.coordinator.project('bookmarks', asEntityId(B1));
    expect(projected?.optimistic).toBe(true);
    expect(projected?.value.title).toBe('Kernel docs');

    // Server never saw it until flush.
    expect(server.head(B1)).toBeUndefined();
  });

  it('the create reconciles to exactly one authoritative row on the confirm→sync handoff', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);

    const after = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(after.rows).toHaveLength(1);
    expect(after.rows[0]).toMatchObject({ id: B1, title: 'Kernel docs', optimistic: false });
    // The confirmed create intent was garbage-collected once base caught up (invariant I5).
    expect(app.coordinator.snapshot().intents).toHaveLength(0);
  });

  it('an optimistic rename overlays the projected title until it syncs', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);

    await app.coordinator.emit(
      renameBookmarkIntent({
        id: asIntentId('bbbbbbbb-0000-0000-0000-000000000002'),
        bookmarkId: asEntityId(B1),
        title: 'Kernel guide',
        expectedRevision: 1,
        ts: 2,
      })
    );

    const overlaid = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(overlaid.rows[0]).toMatchObject({ title: 'Kernel guide', optimistic: true });

    await app.coordinator.flush();
    expect(server.head(B1)?.rev).toBe(2);
    await app.deliverBookmarks([
      {
        id: B1,
        workspace_id: WS,
        folder_id: FOLDER,
        title: 'Kernel guide',
        url: 'https://example.test/docs',
        sort_order: 0,
        revision: 2,
      },
    ]);

    const settled = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(settled.rows[0]).toMatchObject({ title: 'Kernel guide', optimistic: false });
    expect(app.coordinator.snapshot().intents).toHaveLength(0);
  });

  it('a stale rename surfaces a conflict instead of clobbering, and resolves cleanly', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);

    // A first edit advances the server (and the synced base) to revision 2.
    await app.coordinator.emit(
      renameBookmarkIntent({
        id: asIntentId('bbbbbbbb-0000-0000-0000-000000000002'),
        bookmarkId: asEntityId(B1),
        title: 'Renamed by peer',
        expectedRevision: 1,
        ts: 2,
      })
    );
    await app.coordinator.flush();
    await app.deliverBookmarks([
      {
        id: B1,
        workspace_id: WS,
        folder_id: FOLDER,
        title: 'Renamed by peer',
        url: 'https://example.test/docs',
        sort_order: 0,
        revision: 2,
      },
    ]);

    // A second edit computed against the now-stale revision 1 must not be silently applied (I4).
    await app.coordinator.emit(
      renameBookmarkIntent({
        id: asIntentId('cccccccc-0000-0000-0000-000000000003'),
        bookmarkId: asEntityId(B1),
        title: 'Stale local edit',
        expectedRevision: 1,
        ts: 3,
      })
    );
    await app.coordinator.flush();

    expect(app.coordinator.hasConflict()).toBe(true);
    const conflicts = app.coordinator.listConflicts();
    expect(conflicts).toHaveLength(1);
    const conflict = conflicts[0];
    if (conflict === undefined) throw new Error('expected a surfaced conflict');
    expect(conflict.serverRevision).toBe(2);
    expect((conflict.serverValue as { title?: string }).title).toBe('Renamed by peer');

    // The overlay shows the authoritative value, never the clobbering edit.
    const projected = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(projected.rows[0]).toMatchObject({ title: 'Renamed by peer', optimistic: false });

    // Resolving the conflict clears it and GCs the rejected intent.
    await app.coordinator.resolveConflict(conflict.intentId);
    expect(app.coordinator.hasConflict()).toBe(false);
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

  it('the next edit of the field queues behind it: the server sees it replayed, then the edit at the revision it produced', async () => {
    const server = createFakeBookmarkServer();
    const net = flakyNetwork(server);
    const app = await createReferenceConsumer({ userId: USER, workspaceId: WS, send: net.send });
    consumer = app;
    await seedSyncedBookmark(app, server);
    net.sent.length = 0;

    await app.coordinator.emit(rename(FIRST, 'First', 2));
    net.loseNext = true;
    await app.coordinator.flush();
    expect(server.head(B1)?.record.title).toBe('First'); // applied; the client never heard

    await app.coordinator.emit(rename(SECOND, 'Second', 3));
    await app.coordinator.flush();

    expect(net.sent).toEqual([
      { intent: FIRST, expected: 1 },
      { intent: FIRST, expected: 1 },
      { intent: SECOND, expected: 2 },
    ]);
    expect(app.coordinator.hasConflict()).toBe(false);
    expect(server.head(B1)).toMatchObject({ rev: 3, record: { title: 'Second' } });
    const projected = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(projected.rows[0]).toMatchObject({ title: 'Second', optimistic: true });
  });

  it('the same across a reload between the lost response and the next flush', async () => {
    engine = await openEngine({ dataDir: 'memory://' });
    const store: PgliteEngine = { ...engine, close: async () => {} };
    const server = createFakeBookmarkServer();
    const net = flakyNetwork(server);
    const first = await createReferenceConsumer({
      engine: store,
      userId: USER,
      workspaceId: WS,
      send: net.send,
    });
    await seedSyncedBookmark(first, server);
    await first.coordinator.emit(rename(FIRST, 'First', 2));
    net.loseNext = true;
    await first.coordinator.flush();
    net.sent.length = 0;

    // Reload while offline: the boot's own flush fails, and the edit is made after it.
    net.offline = true;
    const app = await createReferenceConsumer({
      engine: store,
      userId: USER,
      workspaceId: WS,
      send: net.send,
    });
    await vi.waitFor(() => {
      expect(net.refused).toBe(1);
      expect(app.coordinator.snapshot().intents.map((it) => it.status)).toEqual(['queued']);
    });
    await app.coordinator.emit(rename(SECOND, 'Second', 3));
    expect(app.coordinator.snapshot().intents.map((it) => it.status)).toEqual(['queued', 'queued']);

    net.offline = false;
    await app.coordinator.flush();

    expect(net.sent).toEqual([
      { intent: FIRST, expected: 1 },
      { intent: SECOND, expected: 2 },
    ]);
    expect(app.coordinator.hasConflict()).toBe(false);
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
      createReferenceConsumer({ engine: store, send: server.send, userId: USER, workspaceId: WS });
    const app = await boot();
    await app.coordinator.emit(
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
    await app.coordinator.flush();
    expect(app.coordinator.snapshot().intents.map((it) => it.status)).toEqual(['confirmed']);
    const query = { workspaceId: WS, folderId: FOLDER };
    expect((await app.queryBookmarks(query)).rows).toMatchObject([{ id: B1, optimistic: true }]);

    // The feed's hard delete of the row, through the public sync-back sink.
    const feed = createSyncBackSink({ applyChanges: async () => {} }, app.coordinator, {
      overlayTable: 'bookmarks',
    });
    await feed.applyChanges('bookmarks', [{ op: 'delete', key: { id: B1 } }]);

    expect((await app.queryBookmarks(query)).rows).toEqual([]);
    expect(app.coordinator.snapshot().intents).toEqual([]);
    const reloaded = await boot();
    expect(reloaded.coordinator.snapshot().intents).toEqual([]);
    expect((await reloaded.queryBookmarks(query)).rows).toEqual([]);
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
      createReferenceConsumer({ engine: store, send: server.send, userId: USER, workspaceId: WS });
    const app = await boot();
    await app.coordinator.emit(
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
    await app.coordinator.flush();
    const query = { workspaceId: WS, folderId: FOLDER };
    const shownIds = async (consumer: ReferenceConsumer) =>
      (await consumer.queryBookmarks(query)).rows.map((row) => row.id).sort();

    // docgen-example:start snapshot-end
    // The snapshot spans two batches; the first does not settle whether the row is in it.
    await app.deliverBookmarkChanges([
      { op: 'reset' },
      { op: 'upsert', row: bookmarkRow(B2, 1, 'Second') },
    ]);
    expect(await shownIds(app)).toEqual([B1, B2]);
    await app.deliverBookmarkChanges([
      { op: 'upsert', row: bookmarkRow(B3, 1, 'Third') },
      { op: 'snapshot-end' },
    ]);

    // B1 was created here and confirmed, but the completed snapshot did not deliver it.
    expect(await shownIds(app)).toEqual([B2, B3]);
    // docgen-example:end snapshot-end
    expect(app.coordinator.snapshot().intents).toEqual([]);
    const reloaded = await boot();
    expect(reloaded.coordinator.snapshot().intents).toEqual([]);
    expect(await shownIds(reloaded)).toEqual([B2, B3]);
  });
});

describe('reference consumer: the synced table follows the feed', () => {
  it('a row delivered late at an older revision does not regress the table', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);
    await app.deliverBookmarks([bookmarkRow(B1, 2, 'Kernel guide')]);

    // A replay of revision 1, as a feed that resumes from an older cursor delivers it.
    await app.deliverBookmarks([bookmarkRow(B1, 1, 'Kernel docs')]);

    const rows = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(rows.rows).toEqual([
      expect.objectContaining({ id: B1, title: 'Kernel guide', optimistic: false }),
    ]);
    expect(app.coordinator.snapshot().base.get(rowKey('bookmarks', B1))?.revision).toBe(2);
  });

  it('a server delete removes the row, and a reset leaves only the rows of the new snapshot', async () => {
    const { app, server } = await boot();
    await seedSyncedBookmark(app, server);
    await app.deliverBookmarks([bookmarkRow(B2, 1, 'Second')]);

    await app.deliverBookmarkChanges([{ op: 'delete', key: { id: B1 } }]);
    const afterDelete = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(afterDelete.rows.map((row) => row.id)).toEqual([B2]);
    expect(app.coordinator.project('bookmarks', asEntityId(B1))).toBeUndefined();

    await app.deliverBookmarkChanges([
      { op: 'reset' },
      { op: 'upsert', row: bookmarkRow(B3, 1, 'Third') },
    ]);
    const afterReset = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(afterReset.rows.map((row) => row.id)).toEqual([B3]);
    expect([...app.coordinator.snapshot().base.values()].map((it) => it.entityId)).toEqual([B3]);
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
    const app = await createReferenceConsumer({
      engine: store,
      send: server.send,
      userId: USER,
      workspaceId: WS,
    });
    const shown = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(shown.rows).toEqual([
      expect.objectContaining({ id: B1, title: 'Made offline', optimistic: true }),
    ]);

    await app.coordinator.flush();
    await vi.waitFor(() =>
      expect(app.coordinator.snapshot().intents.map((it) => it.status)).toEqual(['confirmed'])
    );
    expect(server.received()).toEqual([createIntent.id]);

    await app.deliverBookmarks([bookmarkRow(B1, 1, 'Made offline')]);
    const synced = await app.queryBookmarks({ workspaceId: WS, folderId: FOLDER });
    expect(synced.rows).toEqual([
      expect.objectContaining({ id: B1, title: 'Made offline', optimistic: false }),
    ]);
    expect(app.coordinator.snapshot().intents).toEqual([]);
  }

  it('a write made offline is sent once after the app is rebuilt on the same store', async () => {
    const store = await dataDir();
    const offline = await createReferenceConsumer({
      engine: store,
      send: async () => {
        throw new Error('offline');
      },
      userId: USER,
      workspaceId: WS,
    });
    await offline.coordinator.emit(createIntent);

    await reloadAndSend(store);
  });

  it('a write in flight when the app died is sent again once after the reload', async () => {
    const store = await dataDir();
    const dying = await createReferenceConsumer({
      engine: store,
      send: () => new Promise(() => {}),
      userId: USER,
      workspaceId: WS,
    });
    await dying.coordinator.emit(createIntent);
    void dying.coordinator.flush();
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
      createReferenceConsumer({ engine: store, send: server.send, userId, workspaceId: WS });
    await (await boot(USER)).coordinator.emit(createIntent);

    const error: unknown = await boot('user-2').catch((e) => e);
    expect(error).toBeInstanceOf(StoreOwnerError);
    expect(bootFailureNotice(error)).toMatch(/another account/);
    expect(bootFailureNotice(new Error('engine failed to open'))).toBeUndefined();
    expect(server.head(B1)).toBeUndefined(); // the refused boot sent nothing

    const again = await boot(USER);
    expect(again.coordinator.snapshot().intents.map((it) => it.id)).toEqual([createIntent.id]);
  });

  it("B, refused, takes the store over: it boots empty and A's unsent write is never sent", async () => {
    const store = await dataDir();
    const server = createFakeBookmarkServer();
    const boot = (userId: string, takeOver?: true) =>
      createReferenceConsumer({
        engine: store,
        send: server.send,
        userId,
        workspaceId: WS,
        ...(takeOver === undefined ? {} : { takeOver }),
      });
    await (await boot(USER)).coordinator.emit(createIntent);

    await expect(boot('user-2')).rejects.toBeInstanceOf(StoreOwnerError);
    const taken = await boot('user-2', true);
    expect(taken.coordinator.snapshot().intents).toEqual([]);
    expect((await taken.queryBookmarks({ workspaceId: WS, folderId: FOLDER })).rows).toEqual([]);
    await taken.coordinator.flush();
    expect(server.head(B1)).toBeUndefined();
    // A, coming back, is refused: the store is B's, and A's write is gone, never sent.
    await expect(boot(USER)).rejects.toBeInstanceOf(StoreOwnerError);
    expect(server.head(B1)).toBeUndefined();
  });

  it('sign-out wipes the store, unsent writes included, and the next user starts empty', async () => {
    const store = await dataDir();
    const server = createFakeBookmarkServer();
    const boot = (userId: string) =>
      createReferenceConsumer({ engine: store, send: server.send, userId, workspaceId: WS });
    const first = await boot(USER);
    await first.coordinator.emit(createIntent);
    await first.deliverBookmarks([
      {
        id: B1,
        workspace_id: WS,
        folder_id: FOLDER,
        title: 't',
        url: 'u',
        sort_order: 0,
        revision: 1,
      },
    ]);

    await first.wipe();

    const next = await boot('user-2');
    expect(next.coordinator.snapshot().intents).toEqual([]);
    expect((await next.queryBookmarks({ workspaceId: WS, folderId: FOLDER })).rows).toEqual([]);
    expect(server.head(B1)).toBeUndefined();
  });

  it('a store a newer version of the app wrote is refused with a notice and kept as it was', async () => {
    const store = await dataDir();
    const server = createFakeBookmarkServer();
    const reports: BootReport[] = [];
    const boot = () =>
      createReferenceConsumer({
        engine: store,
        onBootReport: (report) => reports.push(report),
        send: server.send,
        userId: USER,
        workspaceId: WS,
      });
    await (await boot()).coordinator.emit(createIntent);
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
    const link = { online: false };
    const send: MutationSender = async (request) => {
      if (!link.online) throw new TypeError('Failed to fetch');
      sent.push(request.body['intent_id']);
      return server.send(request);
    };
    return { link, send, sent, server };
  }

  it('a teardown keeps the unsent write, and the next boot of the workspace sends it', async () => {
    const store = await dataDir();
    const { link, send, server, sent } = connection();
    const boot = () =>
      createReferenceConsumer({ engine: store, send, userId: USER, workspaceId: WS });
    const first = await boot();
    await first.coordinator.emit(createIntent);
    await first.coordinator.flush(); // offline: stays queued

    await first.evict('teardown');
    expect(first.coordinator.snapshot().intents).toEqual([]);

    link.online = true;
    await boot(); // its boot flush sends the rehydrated write
    await vi.waitFor(() => expect(server.head(B1)?.record.title).toBe('Saved offline'));
    expect(sent).toEqual([createIntent.id]);
  });

  it('a revoked eviction deletes the unsent write and the bookmarks; the next boot sends nothing', async () => {
    const store = await dataDir();
    const { link, send, server } = connection();
    const boot = () =>
      createReferenceConsumer({ engine: store, send, userId: USER, workspaceId: WS });
    const first = await boot();
    await first.coordinator.emit(createIntent);
    await first.deliverBookmarks([
      {
        id: '44444444-4444-4444-4444-444444444444',
        workspace_id: WS,
        folder_id: FOLDER,
        title: 'synced',
        url: 'u',
        sort_order: 1,
        revision: 1,
      },
    ]);

    await first.evict('revoked');

    link.online = true;
    const next = await boot();
    await next.coordinator.flush();
    expect(next.coordinator.snapshot().intents).toEqual([]);
    expect((await next.queryBookmarks({ workspaceId: WS, folderId: FOLDER })).rows).toEqual([]);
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
    const first = await createReferenceConsumer({
      engine: store,
      send: parked,
      userId: USER,
      workspaceId: WS,
    });
    await first.coordinator.emit(createIntent);
    const flushing = first.coordinator.flush();
    await vi.waitFor(() => expect(sent).toHaveLength(1));

    await first.evict('teardown');
    answer.resolve();
    await flushing;
    await first.coordinator.flush();
    expect(sent).toHaveLength(1); // the released coordinator sends nothing more

    const next = await createReferenceConsumer({
      engine: store,
      send,
      userId: USER,
      workspaceId: WS,
    });
    await vi.waitFor(() =>
      expect(next.coordinator.snapshot().intents[0]?.status).toBe('confirmed')
    );
    expect(sent).toEqual([createIntent.id, createIntent.id]); // the boot resends it once
    expect(server.head(B1)?.rev).toBe(1); // and the server applied it once
  });
});
