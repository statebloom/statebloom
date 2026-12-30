// End-to-end proof that a non-task entity (`bookmarks`) rides the full kernel path (overlay definition →
// projection → optimism overlay → mutation adapter → coordinator), driven entirely through the
// kernel's public API for a second, hypothetical app ("Marks"). This goes beyond the synthetic
// overlay unit test (`@statebloom/store`'s `entity-overlay.test.ts`, raw SQL only): it exercises the write path
// (optimistic create + edit + conflict) against a fake server, and asserts the overlay projection
// reflects each optimistic state, then reconciles on the confirm→sync handoff.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { type RowChange, type StoreHandle } from '@statebloom/store';
import {
  createBookmarkIntent,
  renameBookmarkIntent,
  type BookmarkRow,
  type BookmarkValue,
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

afterEach(async () => {
  await consumer?.dispose();
  consumer = undefined;
});

/** The folder's window, read once. */
function shown(app: Bookmarks): Promise<{ readonly rows: ReadonlyArray<BookmarkRow> }> {
  return app
    .source<BookmarksParams, BookmarkRow>('bookmarks')
    .query({ folderId: FOLDER, limit: 100, start: 0, workspaceId: WS });
}

const conflictsOf = async (app: Bookmarks) => (await app.syncState<BookmarkValue>()).conflicts;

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
      createdAt: 1,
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
        createdAt: 1,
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
        createdAt: 2,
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
        createdAt: 2,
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
        createdAt: 3,
      })
    );
    await flushed(app);

    const [conflict, ...others] = await conflictsOf(app);
    if (conflict === undefined) throw new Error('expected a surfaced conflict');
    expect(others).toEqual([]);
    expect(conflict).toMatchObject({
      serverRevision: 2,
      serverValue: { title: 'Renamed by peer' },
    });

    // The overlay shows the authoritative value, never the clobbering edit.
    const projected = await shown(app);
    expect(projected.rows[0]).toMatchObject({ title: 'Renamed by peer', optimistic: false });

    // Resolving the conflict clears it and GCs the rejected intent.
    app.clearConflict(conflict.intentId);
    expect(await conflictsOf(app)).toEqual([]);
    expect(await intentsOf(app)).toEqual([]);
  });
});

describe('reference consumer: a write whose response was lost', () => {
  const FIRST = asIntentId('bbbbbbbb-0000-0000-0000-000000000002');
  const SECOND = asIntentId('cccccccc-0000-0000-0000-000000000003');
  const rename = (id: typeof FIRST, title: string, createdAt: number) =>
    renameBookmarkIntent({ id, bookmarkId: asEntityId(B1), title, expectedRevision: 1, createdAt });

  /**
   * The fake server behind a network that the test controls: `loseNext` lets the server apply
   * the next request and then throws instead of answering, as a timeout after the write landed
   * does. `sent` records each request the
   * server received.
   */
  function flakyNetwork(server: FakeBookmarkServer) {
    const net = {
      loseNext: false,
      sent: [] as Array<{ expected: unknown; intent: unknown }>,
      send: (async (request) => {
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
});

describe('reference consumer: an acknowledged create the feed deletes before delivering it', () => {
  it('stops showing the row in the overlay and in the log', async () => {
    const { app } = await boot();
    await app.emit(
      createBookmarkIntent({
        id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
        bookmarkId: asEntityId(B1),
        workspaceId: WS,
        folderId: FOLDER,
        title: 'Moved away',
        url: 'https://example.test/moved',
        sortOrder: 0,
        createdAt: 1,
      })
    );
    await flushed(app);
    expect((await intentsOf(app)).map((it) => it.status)).toEqual(['confirmed']);
    expect((await shown(app)).rows).toMatchObject([{ id: B1, optimistic: true }]);

    await app.applyChanges('bookmarks', [{ op: 'delete', key: { id: B1 } }]);

    expect((await shown(app)).rows).toEqual([]);
    expect(await intentsOf(app)).toEqual([]);
  });
});

describe('reference consumer: an acknowledged create a completed snapshot omits', () => {
  it('stops showing the row at snapshot-end in the overlay and in the log', async () => {
    const { app } = await boot();
    await app.emit(
      createBookmarkIntent({
        id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
        bookmarkId: asEntityId(B1),
        workspaceId: WS,
        folderId: FOLDER,
        title: 'Moved away',
        url: 'https://example.test/moved',
        sortOrder: 0,
        createdAt: 1,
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

describe('reference consumer: losing access to the workspace', () => {
  it('deletes the unsent write and the bookmarks from the open store, and nothing is sent', async () => {
    const { app, server } = await boot();
    await deliver(app, bookmarkRow(B2, 1, 'synced'));
    await app.emit(
      createBookmarkIntent({
        id: asIntentId('aaaaaaaa-0000-0000-0000-000000000001'),
        bookmarkId: asEntityId(B1),
        workspaceId: WS,
        folderId: FOLDER,
        title: 'Unsent',
        url: 'https://example.test/docs',
        sortOrder: 0,
        createdAt: 1,
      })
    );
    expect((await shown(app)).rows).toHaveLength(2);

    await app.revokeWorkspace(asWorkspaceId(WS));

    expect(await intentsOf(app)).toEqual([]);
    expect((await shown(app)).rows).toEqual([]);
    await flushed(app);
    expect(server.received()).toEqual([]);
  });
});
