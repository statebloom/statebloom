// An in-memory stand-in for the "Marks" bookmark API — the server half of the reference consumer.
// It implements the kernel's `MutationSender` seam so the write path can be driven headless (no HTTP),
// and the `SyncSource` seam for the feed. fake-server.conformance.test.ts holds it to the rules of
// `expectSyncServer`; the ones the optimistic machine depends on most:
//
//   - optimistic locking: a PATCH or DELETE whose `expected_revision` no longer matches the stored
//     revision returns 409 with this app's `{ ok:false, reason:'stale_revision', head:{ rev, record } }`
//     envelope, so the client surfaces a conflict instead of silently clobbering (invariant I4);
//   - idempotency: a write replayed with the same `intent_id` returns the original response
//     rather than applying twice (invariant I3 replay-safety, e.g. after an offline reconnect). One it
//     refused, or answered with a conflict, changed nothing, so its replay is judged anew.
//
// It imports only the kernel's public transport types.
import type { MutationResponse, MutationSender, RowChange, SyncSource } from '@statebloom/store';

interface StoredBookmark {
  folder_id: string;
  id: string;
  rev: number;
  sort_order: number;
  title: string;
  url: string;
  workspace_id: string;
}

export interface FakeBookmarkServer {
  /** The feed: a snapshot of the bookmarks, then every change made to one. */
  feed: SyncSource;
  /** The current authoritative snapshot of a bookmark (for building the sync-back row). */
  head(id: string): { record: StoredBookmark; rev: number } | undefined;
  /** The `intent_id` of every request received, in order, idempotent replays included. */
  received(): ReadonlyArray<unknown>;
  /** Another client's rename: the bookmark's revision goes up. */
  rename(id: string, title: string): void;
  /** Every bookmark as a row of the sync feed. */
  rows(): ReadonlyArray<Record<string, unknown>>;
  /** The `MutationSender` the kernel's submit port calls. */
  send: MutationSender;
}

const CREATE_RE = /\/workspaces\/[^/]+\/folders\/[^/]+\/bookmarks$/;
const ITEM_RE = /\/workspaces\/[^/]+\/bookmarks\/([^/]+)$/;
const TABLE = 'bookmarks';

function asRecord(row: StoredBookmark): Record<string, unknown> {
  const { rev: _rev, ...fields } = row;
  return fields;
}

const syncedRow = (row: StoredBookmark): Record<string, unknown> => ({
  ...asRecord(row),
  revision: row.rev,
});

/** Build a fresh in-memory bookmark server. */
export function createFakeBookmarkServer(): FakeBookmarkServer {
  const store = new Map<string, StoredBookmark>();
  // An id used again goes on from the last revision of the deleted row, which the store's feed relies on.
  const deleted = new Map<string, number>();
  const idempotency = new Map<string, MutationResponse>();
  const received: unknown[] = [];
  const feeds = new Set<(change: RowChange) => void>();

  function publish(change: RowChange): void {
    for (const forward of feeds) forward(change);
  }

  function save(row: StoredBookmark): void {
    store.set(row.id, row);
    publish({ op: 'upsert', row: syncedRow(row) });
  }

  const ok = (status: number, rev: number): MutationResponse => ({
    status,
    body: { ok: true, bookmark: { rev } },
  });
  const refused = (status: number, reason: string): MutationResponse => ({
    status,
    body: { ok: false, reason },
  });

  function create(body: Record<string, unknown>): MutationResponse {
    const id = String(body['id']);
    if (store.has(id)) return refused(409, 'exists');
    const rev = (deleted.get(id) ?? 0) + 1;
    save({
      id,
      workspace_id: String(body['workspace_id']),
      folder_id: String(body['folder_id']),
      title: String(body['title']),
      url: String(body['url']),
      sort_order: Number(body['sort_order'] ?? 0),
      rev,
    });
    return ok(201, rev);
  }

  /** A PATCH or DELETE of the bookmark `id`. */
  function change(method: string, id: string, body: Record<string, unknown>): MutationResponse {
    const current = store.get(id);
    if (current === undefined) {
      // Nothing is left to delete, which is what the user asked for.
      return method === 'DELETE' ? { status: 204, body: undefined } : refused(404, 'not_found');
    }
    if (body['expected_revision'] !== current.rev) {
      // Optimistic-lock failure — surface the authoritative head so the client can diff (I4).
      return {
        status: 409,
        body: {
          ok: false,
          reason: 'stale_revision',
          head: { rev: current.rev, record: asRecord(current) },
        },
      };
    }
    if (method === 'DELETE') {
      store.delete(id);
      deleted.set(id, current.rev);
      publish({ key: { id }, op: 'delete' });
      return { status: 204, body: undefined };
    }
    const rev = current.rev + 1;
    save({
      ...current,
      ...(typeof body['title'] === 'string' ? { title: body['title'] } : {}),
      ...(typeof body['url'] === 'string' ? { url: body['url'] } : {}),
      rev,
    });
    return ok(200, rev);
  }

  const send: MutationSender = async ({ method, path, body }) => {
    received.push(body['intent_id']);
    const intentId = typeof body['intent_id'] === 'string' ? body['intent_id'] : undefined;
    if (intentId !== undefined) {
      const prior = idempotency.get(intentId);
      if (prior !== undefined) return prior;
    }

    let response = refused(404, 'not_found');
    if (method === 'POST') {
      if (CREATE_RE.test(path)) response = create(body);
    } else {
      const id = ITEM_RE.exec(path)?.[1];
      if (id !== undefined) response = change(method, id, body);
    }

    if (intentId !== undefined && response.status < 300) idempotency.set(intentId, response);
    return response;
  };

  const rows = () => [...store.values()].map(syncedRow);

  return {
    send,
    feed: {
      async start(sink) {
        // The snapshot is fixed here, and what changes from here on is sent after it.
        let sent = sink.applyChanges(TABLE, [
          { op: 'reset' },
          ...rows().map((row): RowChange => ({ op: 'upsert', row })),
          { op: 'snapshot-end' },
        ]);
        const forward = (it: RowChange): void => {
          sent = sent.then(() => sink.applyChanges(TABLE, [it]));
        };
        feeds.add(forward);
        await sent;
        return () => {
          feeds.delete(forward);
        };
      },
    },
    received: () => received,
    rename(id, title) {
      const record = store.get(id);
      if (record !== undefined) save({ ...record, rev: record.rev + 1, title });
    },
    rows,
    head(id) {
      const record = store.get(id);
      return record === undefined ? undefined : { record, rev: record.rev };
    },
  };
}
