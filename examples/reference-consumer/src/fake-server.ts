// An in-memory stand-in for the "Marks" bookmark API — the server half of the reference consumer.
// It implements the kernel's `MutationSender` seam so the write path can be driven headless (no HTTP),
// while faithfully modeling the two behaviors the optimistic machine depends on:
//
//   - optimistic locking: a PATCH whose `expected_revision` no longer matches the stored revision
//     returns 409 with this app's `{ ok:false, reason:'stale_revision', head:{ rev, record } }`
//     envelope, so the client surfaces a conflict instead of silently clobbering (invariant I4);
//   - idempotency: a create/update replayed with the same `intent_id` returns the original response
//     rather than applying twice (invariant I3 replay-safety, e.g. after an offline reconnect). One it
//     refused, or answered with a conflict, changed nothing, so its replay is judged anew.
//
// It imports only the kernel's public transport types.
import type { MutationResponse, MutationSender } from '@statebloom/store';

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
const UPDATE_RE = /\/workspaces\/[^/]+\/bookmarks\/([^/]+)$/;

function asRecord(row: StoredBookmark): Record<string, unknown> {
  const { rev: _rev, ...fields } = row;
  return fields;
}

/** Build a fresh in-memory bookmark server. */
export function createFakeBookmarkServer(): FakeBookmarkServer {
  const store = new Map<string, StoredBookmark>();
  const idempotency = new Map<string, MutationResponse>();
  const received: unknown[] = [];

  const ok = (rev: number): MutationResponse => ({
    status: 200,
    body: { ok: true, bookmark: { rev } },
  });

  const send: MutationSender = async ({ method, path, body }) => {
    received.push(body['intent_id']);
    const intentId = typeof body['intent_id'] === 'string' ? body['intent_id'] : undefined;
    if (intentId !== undefined) {
      const prior = idempotency.get(intentId);
      if (prior !== undefined) return prior;
    }

    let response: MutationResponse;

    if (method === 'POST' && CREATE_RE.test(path)) {
      const id = String(body['id']);
      const record: StoredBookmark = {
        id,
        workspace_id: String(body['workspace_id']),
        folder_id: String(body['folder_id']),
        title: String(body['title']),
        url: String(body['url']),
        sort_order: Number(body['sort_order'] ?? 0),
        rev: 1,
      };
      store.set(id, record);
      response = { status: 201, body: { ok: true, bookmark: { rev: 1 } } };
    } else {
      const match = method === 'PATCH' ? UPDATE_RE.exec(path) : null;
      const id = match?.[1];
      const current = id === undefined ? undefined : store.get(id);
      if (current === undefined) {
        response = { status: 404, body: { ok: false, reason: 'not_found' } };
      } else if (body['expected_revision'] !== current.rev) {
        // Optimistic-lock failure — surface the authoritative head so the client can diff (I4).
        response = {
          status: 409,
          body: {
            ok: false,
            reason: 'stale_revision',
            head: { rev: current.rev, record: asRecord(current) },
          },
        };
      } else {
        const next: StoredBookmark = {
          ...current,
          ...(typeof body['title'] === 'string' ? { title: body['title'] } : {}),
          ...(typeof body['url'] === 'string' ? { url: body['url'] } : {}),
          rev: current.rev + 1,
        };
        store.set(current.id, next);
        response = ok(next.rev);
      }
    }

    if (intentId !== undefined && response.status < 300) idempotency.set(intentId, response);
    return response;
  };

  return {
    send,
    received: () => received,
    rename(id, title) {
      const record = store.get(id);
      if (record !== undefined) store.set(id, { ...record, rev: record.rev + 1, title });
    },
    rows: () => [...store.values()].map((row) => ({ ...asRecord(row), revision: row.rev })),
    head(id) {
      const record = store.get(id);
      return record === undefined ? undefined : { record, rev: record.rev };
    },
  };
}
