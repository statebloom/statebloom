// A write confirmed in a session that the feed has not sent its entity's row to. The coordinator holds
// no base row to compare it with, so what the base table holds decides whether the write is collected.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from '../engine.js';
import type { StoreCore, StoreEvent } from '../protocol.js';
import { createStoreCore } from '../store-core.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import type { RowChange } from '../sync/sync-source.js';
import { bootCoordinator, createSyncBackSink } from './bindings.js';
import type { IntentSubmitPort, WritePathCoordinator } from './coordinator.js';
import type { ServerResult } from './machine.js';

interface Task {
  title: string;
}

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const TASK = 'ABCDEF33-3333-4333-8333-333333333333'; // the feed prints it in lower case
const OTHER = '44444444-4444-4444-8444-444444444444';
const ACK: ServerResult<Task> = { type: 'ack', serverRevision: 2, rebaseSiblings: true };
const acks: IntentSubmitPort<Task> = { submit: async () => ACK };
const offline: IntentSubmitPort<Task> = {
  submit: () => Promise.reject(new TypeError('Failed to fetch')),
};

const schemaWith = (revision: string) => ({
  entities: { notes: 'id', tasks: 'id' },
  sql: ['tasks', 'notes']
    .map(
      (name) => `CREATE TABLE ${name} (
  id uuid PRIMARY KEY,
  title text,
  ${revision} integer NOT NULL
);
`
    )
    .join('\n'),
  version: 1,
});
const SCHEMA = schemaWith('revision');

const edit = (id: string, more: { entityId?: string; expectedRevision?: number } = {}) => ({
  auditLabel: 'task.rename',
  change: { title: `by ${id}` },
  entityId: asEntityId(more.entityId ?? TASK),
  entityTable: 'tasks' as const,
  expectedRevision: more.expectedRevision ?? 1,
  id: asIntentId(id),
  ts: 1,
});
const synced = (revision: number, column = 'revision'): RowChange => ({
  op: 'upsert',
  row: { id: TASK.toLowerCase(), title: 'synced', [column]: revision },
});

let engine: PgliteEngine;
beforeEach(async () => {
  engine = await openEngine({ dataDir: 'memory://' });
});
afterEach(() => engine.close());

type Coordinator = WritePathCoordinator<Task, 'notes' | 'tasks'>;

/** One session of the page: a boot on the store the one before it left. */
async function session(submit: IntentSubmitPort<Task>) {
  const coordinator = await bootCoordinator<Task, 'notes' | 'tasks'>({
    engine,
    schema: SCHEMA,
    submit,
    userId: 'user-1',
    workspaceId: WS,
  });
  const sink = createSyncBackSink(
    createBaseTableSink(engine, [{ columns: ['title'], table: 'tasks' }]),
    coordinator,
    { overlayTable: 'tasks' }
  );
  return { coordinator, feed: (...rows: RowChange[]) => sink.applyChanges('tasks', rows) };
}

const inLog = (coordinator: Coordinator) =>
  coordinator.snapshot().intents.map((it) => [it.id, it.status]);
const stored = async () =>
  (await engine.query('SELECT id, status, server_revision FROM intents ORDER BY id')).rows;

describe('a write confirmed in a session without its row', () => {
  it('is collected once its replay is acked, when the row synced before the reload', async () => {
    const first = await session(offline);
    await first.feed(synced(1));
    await first.coordinator.emit(edit('i1'));
    await first.coordinator.flush(); // the response is lost
    await first.feed(synced(2));
    expect(await stored()).toEqual([{ id: 'i1', server_revision: null, status: 'pending' }]);

    const { coordinator } = await session(acks);
    // The flush of the boot replays it, and nobody can await that one.
    await expect.poll(stored).toEqual([]);
    expect(inLog(coordinator)).toEqual([]);
  });

  it('is collected by the boot when it was confirmed before it', async () => {
    const first = await session(acks);
    await first.coordinator.emit(edit('i1'));
    await first.coordinator.flush();
    // The table has the row, and the worker stopped before the write was collected.
    await engine.query("INSERT INTO tasks (id, title, revision) VALUES ($1, 'synced', 3)", [TASK]);
    expect(await stored()).toEqual([{ id: 'i1', server_revision: 2, status: 'confirmed' }]);

    const { coordinator } = await session(offline);
    expect(inLog(coordinator)).toEqual([]);
    expect(await stored()).toEqual([]);
  });

  it('stays and overlays while the table lacks the row, or holds an older one', async () => {
    const first = await session(offline);
    await first.feed(synced(1));
    await first.coordinator.emit(edit('i1'));
    await first.coordinator.emit(edit('i2', { entityId: OTHER, expectedRevision: 0 }));
    await first.coordinator.flush();

    const { coordinator } = await session(acks);
    const kept = [
      { id: 'i1', server_revision: 2, status: 'confirmed' },
      { id: 'i2', server_revision: 2, status: 'confirmed' },
    ];
    await expect.poll(stored).toEqual(kept);
    await coordinator.gc();
    expect(await stored()).toEqual(kept);
    expect(coordinator.project('tasks', asEntityId(OTHER))?.value.title).toBe('by i2');
    expect(inLog(await session(offline).then((it) => it.coordinator))).toEqual([
      ['i1', 'confirmed'],
      ['i2', 'confirmed'],
    ]);
  });

  it('is not judged by the row of another table with its id', async () => {
    const { coordinator } = await session(acks);
    await engine.query("INSERT INTO notes (id, title, revision) VALUES ($1, 'a note', 9)", [TASK]);
    await coordinator.emit(edit('i1'));
    await coordinator.flush();
    expect(inLog(coordinator)).toEqual([['i1', 'confirmed']]);
  });

  it('is collected in a store core whose table names another revision column', async () => {
    const events: StoreEvent[] = [];
    let port = offline;
    const boot = async (): Promise<StoreCore> => {
      const table = {
        columns: ['title'],
        project: null,
        revisionColumn: 'version',
        workspace: null,
      };
      const core = createStoreCore<Task, 'notes' | 'tasks'>({
        openEngine: async () => ({ ...engine, close: async () => {} }),
        projections: [],
        schema: schemaWith('version'),
        submit: () => port,
        tables: { notes: table, tasks: table },
      })((event) => events.push(event));
      await core.handle({ dataDir: 'memory://', kind: 'boot', userId: 'user-1', workspaceId: WS });
      return core;
    };
    const answered = (requestId: string) =>
      expect.poll(() => events.some((it) => 'requestId' in it && it.requestId === requestId));
    const first = await boot();
    await first.handle({ kind: 'emit', spec: edit('i1') });
    await first.handle({ kind: 'flush', requestId: 'offline' });
    await answered('offline').toBe(true);
    await first.handle({ changes: [synced(2, 'version')], kind: 'sync', table: 'tasks' });
    await first.dispose?.();

    port = acks;
    const next = await boot();
    await expect.poll(stored).toEqual([]);
    await next.dispose?.();
  });
});
