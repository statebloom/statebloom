// When a confirmed write is collected: once the feed has sent its entity's row at the revision the server
// gave it, whether the row or the answer comes first.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from '../engine.js';
import type { StoreEvent } from '../protocol.js';
import { createStoreCore } from '../store-core.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import type { RowChange } from '../sync/sync-source.js';
import { bootCoordinator, createSyncBackSink } from './bindings.js';
import type { IntentSubmitPort } from './coordinator.js';
import type { ServerResult } from './machine.js';

interface Task {
  title: string;
}

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const TASK = 'ABCDEF33-3333-4333-8333-333333333333'; // the feed prints it in lower case
const OTHER = '44444444-4444-4444-8444-444444444444';
const ACK: ServerResult<Task> = { kind: 'ack', serverRevision: 2, rebaseSiblings: true };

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
});
const SCHEMA = schemaWith('revision');

const edit = (id: string, more: { entityId?: string; expectedRevision?: number } = {}) => ({
  auditLabel: 'task.rename',
  change: { title: `by ${id}` },
  entityId: asEntityId(more.entityId ?? TASK),
  entityTable: 'tasks' as const,
  op: (more.expectedRevision ?? 1) === 0 ? ('create' as const) : ('update' as const),
  expectedRevision: more.expectedRevision ?? 1,
  id: asIntentId(id),
  createdAt: 1,
});
const synced = (revision: number, column = 'revision'): RowChange => ({
  op: 'upsert',
  row: { id: TASK.toLowerCase(), title: 'synced', [column]: revision },
});

let engine: PgliteEngine;
beforeEach(async () => {
  engine = await openEngine();
});
afterEach(() => engine.close());

async function open(submit: IntentSubmitPort<Task>['submit']) {
  const coordinator = await bootCoordinator<Task, 'notes' | 'tasks'>({
    engine,
    schema: SCHEMA,
    submit: { submit },
    workspaceId: WS,
  });
  const sink = createSyncBackSink(
    createBaseTableSink(engine, [{ columns: ['title'], table: 'tasks' }]),
    coordinator,
    { baseTable: 'tasks' }
  );
  return { coordinator, feed: (...rows: RowChange[]) => sink.applyChanges('tasks', rows) };
}

const stored = async () =>
  (await engine.query('SELECT id, status, server_revision FROM statebloom_intents ORDER BY id'))
    .rows;

describe('a confirmed write', () => {
  it('is collected once its replay is acked, when the row synced before the answer', async () => {
    let isOnline = false;
    const { coordinator, feed } = await open(async () => {
      if (!isOnline) throw new TypeError('Failed to fetch');
      return ACK;
    });
    await feed(synced(1));
    await coordinator.emit(edit('i1'));
    await coordinator.flush(); // the response is lost
    await feed(synced(2));
    expect(await stored()).toEqual([{ id: 'i1', server_revision: null, status: 'pending' }]);

    isOnline = true;
    await coordinator.flush();
    expect(await stored()).toEqual([]);
    expect(coordinator.snapshot().intents).toEqual([]);
  });

  it('stays and overlays while the feed has sent no row, or an older one', async () => {
    const { coordinator, feed } = await open(async () => ACK);
    await feed(synced(1));
    await coordinator.emit(edit('i1'));
    await coordinator.emit(edit('i2', { entityId: OTHER, expectedRevision: 0 }));
    await coordinator.flush();
    await coordinator.collectGarbage();
    expect(await stored()).toEqual([
      { id: 'i1', server_revision: 2, status: 'confirmed' },
      { id: 'i2', server_revision: 2, status: 'confirmed' },
    ]);
    expect(coordinator.project('tasks', asEntityId(OTHER))?.value.title).toBe('by i2');
  });

  it('is collected in a store core whose table names another revision column', async () => {
    const events: StoreEvent[] = [];
    const table = { columns: ['title'], project: null, revisionColumn: 'version', workspace: null };
    const core = createStoreCore<Task, 'notes' | 'tasks'>({
      openEngine: async () => ({ ...engine, close: async () => {} }),
      projections: [],
      schema: schemaWith('version'),
      submit: () => ({ submit: async () => ACK }),
      tables: { notes: table, tasks: table },
    })((event) => events.push(event));
    await core.handle({ kind: 'boot', userId: 'user-1', workspaceId: WS });
    await core.handle({ kind: 'emit', spec: edit('i1') });
    await core.handle({ kind: 'flush', requestId: 'flush' });
    await expect.poll(() => events.some((it) => it.requestId === 'flush')).toBe(true);
    expect(await stored()).toHaveLength(1);
    await core.handle({ changes: [synced(2, 'version')], kind: 'sync', table: 'tasks' });
    expect(await stored()).toEqual([]);
    await core.dispose();
  });
});
