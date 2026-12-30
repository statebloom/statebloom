// `scriptedSubmitPort`, `pushedSyncSource` and `storeSettled` of `@statebloom/testing` with the stores they
// are for: a store handle over the default core, and `createLocalStore`.
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { pushedSyncSource, scriptedSubmitPort, storeSettled } from '@statebloom/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { createSyncedStore, type StoreHandle, type WorkerLike } from './client.js';
import type { SubmittedWrite } from '@statebloom/testing';
import { createLocalStore, plainSignalFactory } from './local-store.js';
import { runStoreCore } from './run-store-core.js';
import { createStoreCore, type StoreCoreOptions } from './store-core.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
interface Note {
  title: string;
}

let handle: StoreHandle<'notes'> | undefined;
afterEach(async () => {
  await handle?.destroy();
  handle = undefined;
});

/** A store of notes in this process, whose core sends its writes through `submit`. */
async function open(
  submit: ReturnType<typeof scriptedSubmitPort<Note>>,
  options: Partial<StoreCoreOptions<Note, 'notes'>> = {}
): Promise<StoreHandle<'notes'>> {
  const worker: WorkerLike = {
    onmessage: null,
    postMessage: (message) => queueMicrotask(() => run(message)),
    terminate() {},
  };
  const run = runStoreCore(
    createStoreCore<Note, 'notes'>({
      projections: [
        {
          name: 'notes',
          async query(engine) {
            const { rows } = await engine.query('SELECT title, revision FROM notes');
            return { count: rows.length, rows, start: 0 };
          },
          rowEq: Object.is,
        },
      ],
      schema: {
        entities: { notes: 'id' },
        sql: 'CREATE TABLE notes (id text PRIMARY KEY, title text NOT NULL, revision integer NOT NULL);',
      },
      submit: () => submit,
      tables: { notes: { columns: ['title'], project: null, workspace: null } },
      ...options,
    }),
    (event) => queueMicrotask(() => worker.onmessage?.({ data: event }))
  );
  handle = await createSyncedStore<'notes'>({ userId: 'user-a', worker, workspaceId: WS });
  return handle;
}

let writes = 0;
const rename = (title: string, expectedRevision: number, entityId = 'n1') => ({
  auditLabel: 'note.rename',
  change: { title },
  entityId: asEntityId(entityId),
  entityTable: 'notes' as const,
  expectedRevision,
  id: asIntentId(`00000000-0000-4000-8000-${String((writes += 1)).padStart(12, '0')}`),
  op: 'update' as const,
  createdAt: writes,
});

describe('the store helpers with a store handle', () => {
  it('answer a write as scripted, deliver rows, and wait for the last answer', async () => {
    const server = scriptedSubmitPort<Note>(
      { retryAfterMs: 1, type: 'retry' },
      { delayMs: 20, rebaseSiblings: true, serverRevision: 2, type: 'ack' },
      { currentRevision: 4, currentValue: { title: 'Theirs' }, type: 'conflict' },
      { type: 'reject' }
    );
    const store = await open(server);
    const feed = pushedSyncSource();
    const stop = await feed.start(store);
    const rows = async () => (await store.source('notes').query({})).rows;
    await feed.push('notes', { op: 'upsert', row: { id: 'n1', revision: 1, title: 'First' } });
    expect(await rows()).toEqual([{ revision: 1, title: 'First' }]);

    const first = rename('Second', 1);
    await store.emit(first);
    store.flush();
    await storeSettled(store);
    expect(await store.syncState()).toMatchObject({ pending: 0, rejects: [] });
    expect(server.submitted.map((it) => it.id)).toEqual([first.id, first.id]);

    for (const [entity, title] of [
      ['n1', 'Third'],
      ['n2', 'Fourth'],
    ] as const) {
      await store.emit(rename(title, 2, entity));
      store.flush();
      await storeSettled(store);
    }
    const { conflicts, rejects } = await store.syncState<Note>();
    expect(conflicts).toMatchObject([{ serverRevision: 4, serverValue: { title: 'Theirs' } }]);
    expect(rejects).toMatchObject([{ change: { title: 'Fourth' }, reason: 'refused' }]);

    stop();
    await feed.push('notes', { op: 'reset' }); // to nobody
    expect(await rows()).toHaveLength(1);
  });

  it('do not wait for a write the store has given up as unanswered', async () => {
    const server = scriptedSubmitPort<Note>(
      { retryAfterMs: 0, type: 'retry' },
      { rebaseSiblings: true, serverRevision: 2, type: 'ack' }
    );
    const store = await open(server, { retryAttemptCap: 1 });
    await store.emit(rename('One', 1));
    await store.emit(rename('Other', 1, 'n2'));
    store.flush();
    await storeSettled(store);
    expect(await store.syncState()).toMatchObject({
      pending: 1,
      rejects: [{ reason: 'unanswered' }],
    });
  });
});

describe('the store helpers with createLocalStore', () => {
  const N1 = asEntityId('n1');

  it('answer each write, in order, and again after a retry', async () => {
    const store = createLocalStore<Note>({ signalFactory: plainSignalFactory });
    const server = scriptedSubmitPort<Note>({ retryAfterMs: 0, type: 'retry' });
    store.update(N1, { title: 'Before the port' });
    const stop = server.serve(store);
    await expect(storeSettled(store, { timeoutMs: 20 })).rejects.toThrow(
      'storeSettled: 1 of its writes have no answer after 20 ms'
    );

    server.answer(
      { rebaseSiblings: true, serverRevision: 1, type: 'ack' },
      { currentRevision: 5, currentValue: { title: 'Theirs' }, type: 'conflict' }
    );
    await storeSettled(store);
    expect(store.project(N1)).toMatchObject({ revision: 1, value: { title: 'Before the port' } });
    store.update(N1, { title: 'Mine' });
    expect(store.project(N1)?.value.title).toBe('Mine');
    await storeSettled(store);
    expect(store.project(N1)?.value.title).toBe('Before the port');
    expect(store.log.conflicts).toMatchObject([{ serverRevision: 5 }]);
    const sent = server.submitted.map((it: SubmittedWrite<Partial<Note>>) => it.change.title);
    expect(sent).toEqual(['Before the port', 'Before the port', 'Mine']);

    stop();
    store.update(N1, { title: 'After it' });
    expect(server.submitted).toHaveLength(3);
  });
});

describe('scriptedSubmitPort', () => {
  it('gives a write up that is aborted while it waits, and keeps the answer for the next', async () => {
    const server = scriptedSubmitPort<Note>();
    const given = new AbortController();
    const write = { ...rename('One', 1), status: 'pending' as const };
    const first = server.submit(write, given.signal);
    given.abort(new Error('given up'));
    await expect(first).rejects.toThrow('given up');
    const second = server.submit(write);
    server.answer({ type: 'reject' });
    expect(await second).toEqual({ type: 'reject' });
  });
});

describe('pushedSyncSource', () => {
  it('rejects a push that would reach no store because it was never started', async () => {
    await expect(pushedSyncSource().push('notes', { op: 'reset' })).rejects.toThrow('start it');
  });
});
