// A `postMessage` that throws (a `DataCloneError` for a function in a change or in params) never
// reached the worker, so no answer comes for it. The call must fail at once and leave nothing behind
// that a later call or a later answer could meet. The fake worker throws for one request and
// otherwise holds every request until the test answers it.
import { describe, expect, it } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createSyncedStore, EmitError, type StoreHandle, type WorkerLike } from './client.js';
import type { InspectionSnapshot } from './inspect.js';
import { flushAsync } from './test/wait.js';
import type { StoreEvent, StoreRequest, WireNewIntent } from './protocol.js';

const spec: WireNewIntent = {
  id: 'i1',
  entityTable: 'notes',
  entityId: 'note-1',
  change: { title: 'typed' },
  op: 'update' as const,
  expectedRevision: 1,
  auditLabel: 'note.title.update',
  createdAt: 1,
};
const cloneError = new Error('DataCloneError');

async function boot(traced: boolean) {
  const posted: StoreRequest[] = [];
  const refuse: { next: StoreRequest['kind'] | undefined } = { next: undefined };
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(req) {
      if (req.kind === refuse.next) {
        refuse.next = undefined;
        throw cloneError;
      }
      posted.push(req);
      if (req.kind === 'boot') {
        answer({ kind: 'ready', timing: { phases: {}, totalMs: 0 } });
      }
      if (req.kind === 'dispose') answer({ kind: 'closed' });
    },
    terminate() {},
  };
  const answer = (data: StoreEvent): void => worker.onmessage?.({ data });
  const store: StoreHandle<string> = await createSyncedStore<string>({
    schedule: (flush) => flush(),
    userId: 'user-1',
    watchdog: { startTimer: () => () => {} },
    worker,
    workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
    ...(traced && { trace: { enabled: true } }),
  });
  const subscriptions = (kind: 'subscribe' | 'subscribeSyncState'): string[] =>
    posted.flatMap((req) =>
      req.kind === kind && 'subscriptionId' in req ? [req.subscriptionId] : []
    );
  return { answer, posted, refuse, store, subscriptions };
}

const snapshot = (queries: number): InspectionSnapshot =>
  ({ intents: [], marker: queries, traces: [] }) as unknown as InspectionSnapshot;
const rows = (count: number) => ({ kind: 'reset', result: { rows: [], count, start: 0 } }) as const;
const state = { conflicts: [], pending: 0, rejects: [], retrying: [] };

describe.each([
  ['tracing off', false],
  ['tracing on', true],
])('a request the worker could not be sent, %s', (_, traced) => {
  it('emit rejects as not stored, and the same id can be emitted again', async () => {
    const t = await boot(traced);
    t.refuse.next = 'emit';
    const error: unknown = await t.store.emit(spec).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmitError);
    expect(error).toMatchObject({ cause: cloneError, failure: 'not-stored', intentId: 'i1' });

    let settled = 0;
    const again = t.store.emit(spec).then(() => (settled += 1));
    const joined = t.store.emit(spec).then(() => (settled += 1));
    await flushAsync();
    expect(t.posted.filter((req) => req.kind === 'emit')).toHaveLength(1);
    expect(settled).toBe(0);

    t.answer({ kind: 'emitted', intentId: 'i1' });
    await Promise.all([again, joined]);
    await t.store.dispose();
  });

  it('emit rejects a class instance at any depth, which would arrive as a plain object', async () => {
    const t = await boot(traced);
    const price = new (class Money {
      readonly cents = 150;
    })();
    const error: unknown = await t.store
      .emit({ ...spec, change: { items: [{ price }] } })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({
      cause: expect.any(TypeError),
      failure: 'not-stored',
      intentId: 'i1',
    });
    expect(t.posted.filter((req) => req.kind === 'emit')).toEqual([]);
    await t.store.dispose();
  });

  it('inspect rejects, and the calls around it get their own snapshots', async () => {
    const t = await boot(traced);
    const first = t.store.inspect();
    t.refuse.next = 'inspect';
    await expect(t.store.inspect()).rejects.toBe(cloneError);
    const third = t.store.inspect();

    t.answer({ kind: 'inspection', snapshot: snapshot(1) });
    t.answer({ kind: 'inspection', snapshot: snapshot(3) });

    expect(await first).toMatchObject({ marker: 1 });
    expect(await third).toMatchObject({ marker: 3 });
    await t.store.dispose();
  });

  it('query rejects and subscribe throws, and the live subscription goes on', async () => {
    const t = await boot(traced);
    const notes = t.store.source<object, object>('notes');
    const counts: number[] = [];
    notes.subscribe({}, (delta) => {
      if (delta.kind === 'reset') counts.push(delta.result.count);
    });
    t.refuse.next = 'subscribe';
    await expect(notes.query({})).rejects.toBe(cloneError);
    t.refuse.next = 'subscribe';
    expect(() => notes.subscribe({}, () => {})).toThrow(cloneError);
    const read = notes.query({});

    const [live, query] = t.subscriptions('subscribe');
    t.answer({ kind: 'delta', subscriptionId: query!, delta: rows(2) });
    t.answer({ kind: 'delta', subscriptionId: live!, delta: rows(1) });
    expect((await read).count).toBe(2);
    expect(counts).toEqual([1]);

    // The failed subscribe did not take the live one's window slot.
    notes.setWindow?.(10, 20);
    expect(t.posted.at(-1)).toMatchObject({ kind: 'setWindow', subscriptionId: live });
    await t.store.dispose();
  });

  it('syncState rejects and subscribeSyncState throws, and a later listener is served', async () => {
    const t = await boot(traced);
    t.refuse.next = 'subscribeSyncState';
    await expect(t.store.syncState()).rejects.toBe(cloneError);
    t.refuse.next = 'subscribeSyncState';
    const lost: unknown[] = [];
    expect(() => t.store.subscribeSyncState((s) => lost.push(s))).toThrow(cloneError);

    const seen: unknown[] = [];
    const stop = t.store.subscribeSyncState((s) => seen.push(s));
    const [subscriptionId] = t.subscriptions('subscribeSyncState');
    expect(subscriptionId).toBeDefined();
    t.answer({ kind: 'syncState', subscriptionId: subscriptionId!, state });
    expect(seen).toEqual([state]);
    expect(lost).toEqual([]);
    stop();
    expect(t.posted.at(-1)).toMatchObject({ kind: 'unsubscribeSyncState', subscriptionId });
    await t.store.dispose();
  });
});
