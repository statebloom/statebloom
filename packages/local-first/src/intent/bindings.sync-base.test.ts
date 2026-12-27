// `createSyncBackSink` over real tables: a batch whose collected intents could not be deleted, over a
// base sink that takes the deletion in its transaction and over one that does not, and a reset of one
// table of a shared coordinator that was seeded with base rows. Each case reads the coordinator, the
// stored log and the SQL overlay, which must agree.

import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { optimisticEntity, type EntityOverlayDescriptor } from '../projection/entity-overlay.js';
import { rowKey } from '../id-key.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import type { RowChange, SyncSink, TransactionalSyncSink } from '../sync/sync-source.js';
import { bootCoordinator, createSyncBackSinks } from './bindings.js';
import { createWritePathCoordinator, type IntentSubmitPort } from './coordinator.js';
import type { SeedRows } from './machine.js';
import { createPgliteIntentPersistence, type IntentPersistence } from './store.js';
import { ensureIntentsTable } from './table.js';

interface Item {
  title: string;
}

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const A = '33333333-3333-4333-8333-333333333333';
const B = '44444444-4444-4444-8444-444444444444';
const C = '55555555-5555-4555-8555-555555555555';
const INTENT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const INTENT_B = 'bbbbbbbb-1111-4111-8111-111111111111';

const table = (name: string): string => `CREATE TABLE ${name} (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  title text,
  revision integer NOT NULL,
  deleted_at timestamptz
);`;
const DDL = `${table('tasks')}
${table('comments')}`;

const ENTITIES = { comments: 'id', tasks: 'id' };

const taskOverlay: EntityOverlayDescriptor<never> = {
  baseTable: 'tasks',
  passthroughTypes: {} as Record<never, never>,
  scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' }],
};

const acks: IntentSubmitPort<Item> = {
  submit: async () => ({ type: 'ack', serverRevision: 1, rebaseSiblings: true }),
};

const upsert = (id: string, revision: number, title = 'synced'): RowChange => ({
  op: 'upsert',
  row: { id, workspace_id: WS, title, revision },
});
const create = (id: string, entityId: string, entityTable = 'tasks') => ({
  id: asIntentId(id),
  entityTable,
  entityId: asEntityId(entityId),
  change: { title: 'new', workspace_id: WS } as Partial<Item>,
  expectedRevision: 0,
  auditLabel: 'item.save',
  ts: 1,
});

async function openTables(): Promise<PgliteEngine> {
  const engine = await openEngine({ dataDir: 'memory://' });
  await ensureIntentsTable(engine);
  await engine.exec(DDL);
  return engine;
}

/** A base sink over both tables; `transactional` says whether it takes the coordinator's deletions. */
function baseTables(engine: PgliteEngine, transactional: boolean) {
  const applied: string[] = [];
  const failure: { next: Error | undefined } = { next: undefined };
  const tables = createBaseTableSink(engine, [
    { table: 'tasks', columns: ['workspace_id', 'title'] },
    { table: 'comments', columns: ['workspace_id', 'title'] },
  ]);
  async function run(name: string, write: Promise<void>): Promise<void> {
    await write;
    applied.push(name);
  }
  function failOnce(): void {
    const error = failure.next;
    failure.next = undefined;
    if (error !== undefined) throw error;
  }
  const plain: SyncSink = {
    async applyChanges(name, changes) {
      failOnce();
      await run(name, tables.applyChanges(name, changes));
    },
  };
  const both: TransactionalSyncSink = {
    ...plain,
    async applyChangesWith(name, changes, also) {
      failOnce();
      await run(name, tables.applyChangesWith(name, changes, also));
    },
  };
  return { applied, failure, sink: transactional ? both : plain };
}

async function tableIds(engine: PgliteEngine, name: string): Promise<string[]> {
  const { rows } = await engine.query<{ id: string }>(`SELECT id FROM ${name} ORDER BY id`);
  return rows.map((row) => row.id);
}

/** The titles the SQL overlay shows for task `id`. */
async function overlaid(engine: PgliteEngine, id: string): Promise<unknown[]> {
  const query = createQueryBuilder<object>()
    .selectFrom((qb) => optimisticEntity(qb as never, taskOverlay, ['title']).as('t'))
    .selectAll()
    .compile();
  const { rows } = await engine.query<{ id: string; title: string }>(query.sql, query.parameters);
  return rows.filter((row) => row.id === id).map((row) => row.title);
}

describe.each([
  { name: 'in the transaction of the batch', transactional: true },
  { name: 'beside a base sink without one', transactional: false },
])(
  'createSyncBackSink when the create it collects cannot be deleted, $name',
  ({ transactional }) => {
    const diskFull = new Error('QuotaExceededError');

    async function setup() {
      const engine = await openTables();
      const stored = createPgliteIntentPersistence<Item>(engine, WS, ENTITIES);
      const deletes: { before: (() => Promise<void>) | undefined } = { before: undefined };
      const persistence: IntentPersistence<Item> = {
        async write(changes, tx) {
          if (changes[0]?.op === 'remove') {
            const { before } = deletes;
            deletes.before = undefined;
            if (before !== undefined) await before();
          }
          await stored.write(changes, tx);
        },
      };
      const coordinator = createWritePathCoordinator<Item, string>({
        entities: ENTITIES,
        workspaceId: WS,
        persistence,
        submit: acks,
      });
      const base = baseTables(engine, transactional);
      const sink = createSyncBackSinks<Item>(base.sink, [
        { coordinator, overlayTable: 'tasks' },
        { coordinator, overlayTable: 'comments' },
      ]);
      await coordinator.emit(create(INTENT_A, A));
      await coordinator.emit(create(INTENT_B, B, 'comments'));
      await coordinator.flush();
      return { base, coordinator, deletes, engine, sink };
    }

    /** Task A is gone everywhere, after a reload too, and comment B is untouched. */
    async function expectOnlyCommentLeft({
      coordinator,
      engine,
    }: Pick<Awaited<ReturnType<typeof setup>>, 'coordinator' | 'engine'>) {
      expect(coordinator.project('tasks', asEntityId(A))).toBeUndefined();
      expect(coordinator.project('comments', asEntityId(B))?.value.title).toBe('new');
      expect(await tableIds(engine, 'intents')).toEqual([INTENT_B]);
      expect(await overlaid(engine, A)).toEqual([]);
      const reloaded = await bootCoordinator<Item, string>({
        entities: ENTITIES,
        engine,
        submit: acks,
        userId: 'user-1',
        workspaceId: WS,
      });
      expect(reloaded.project('tasks', asEntityId(A))).toBeUndefined();
      expect(reloaded.project('comments', asEntityId(B))?.value.title).toBe('new');
    }

    it.each<[string, ReadonlyArray<RowChange>, ReadonlyArray<RowChange>]>([
      ['a delete', [], [{ op: 'delete', key: { id: A } }]],
      ['a whole snapshot that omits it', [], [{ op: 'reset' }, { op: 'snapshot-end' }]],
      [
        'the end of a snapshot that omits it',
        [{ op: 'reset' }, upsert(C, 1)],
        [{ op: 'snapshot-end' }],
      ],
      [
        'the end of a restarted snapshot that omits it',
        [{ op: 'reset' }, upsert(C, 1), { op: 'reset' }],
        [{ op: 'snapshot-end' }],
      ],
    ])('%s delivered again removes it everywhere', async (_, before, batch) => {
      const t = await setup();
      if (before.length > 0) await t.sink.applyChanges('tasks', before);
      t.base.applied.length = 0;
      t.deletes.before = () => Promise.reject(diskFull);

      await expect(t.sink.applyChanges('tasks', batch)).rejects.toBe(diskFull);
      expect(t.base.applied).toEqual([]);
      expect(t.coordinator.project('tasks', asEntityId(A))?.value.title).toBe('new');
      expect(await tableIds(t.engine, 'intents')).toEqual([INTENT_A, INTENT_B]);

      await t.sink.applyChanges('tasks', batch);
      expect(t.base.applied).toEqual(['tasks']);
      await expectOnlyCommentLeft(t);
      await t.engine.close();
    });

    it('removes it when the base table refuses the first delivery', async () => {
      const t = await setup();
      t.base.failure.next = diskFull;
      const batch: ReadonlyArray<RowChange> = [{ op: 'delete', key: { id: A } }];

      await expect(t.sink.applyChanges('tasks', batch)).rejects.toBe(diskFull);
      await t.sink.applyChanges('tasks', batch);

      await expectOnlyCommentLeft(t);
      await t.engine.close();
    });

    it('keeps a create confirmed after the reset, and a write made during the delete', async () => {
      const t = await setup();
      await t.sink.applyChanges('tasks', [{ op: 'reset' }]);
      const later = 'cccccccc-1111-4111-8111-111111111111';
      await t.coordinator.emit(create(later, C));
      await t.coordinator.flush();
      t.deletes.before = () => Promise.reject(diskFull);
      await expect(t.sink.applyChanges('tasks', [{ op: 'snapshot-end' }])).rejects.toBe(diskFull);

      const during = 'dddddddd-1111-4111-8111-111111111111';
      let emitted: Promise<void> | undefined;
      t.deletes.before = async () => {
        emitted = t.coordinator.emit({
          ...create(during, B, 'comments'),
          change: { title: 'edited' },
          expectedRevision: 1,
          ts: 2,
        });
      };
      await t.sink.applyChanges('tasks', [{ op: 'snapshot-end' }]);
      await emitted;

      expect(t.coordinator.project('tasks', asEntityId(A))).toBeUndefined();
      expect(t.coordinator.project('tasks', asEntityId(C))?.value.title).toBe('new');
      expect(t.coordinator.project('comments', asEntityId(B))?.value.title).toBe('edited');
      expect(await tableIds(t.engine, 'intents')).toEqual([INTENT_B, later, during]);
      await t.engine.close();
    });

    it('shows the entity again when the feed re-creates it afterwards', async () => {
      const t = await setup();
      t.deletes.before = () => Promise.reject(diskFull);
      const batch: ReadonlyArray<RowChange> = [{ op: 'delete', key: { id: A } }];
      await expect(t.sink.applyChanges('tasks', batch)).rejects.toBe(diskFull);
      await t.sink.applyChanges('tasks', batch);

      await t.sink.applyChanges('tasks', [upsert(A, 1, 'again')]);

      expect(t.coordinator.project('tasks', asEntityId(A))).toMatchObject({
        optimistic: false,
        value: { title: 'again' },
      });
      expect(await overlaid(t.engine, A)).toEqual(['again']);
      await t.engine.close();
    });
  }
);

describe('a reset on a coordinator seeded with the rows of several tables', () => {
  // Task A and comment A have one id.
  const SEED: SeedRows<Item> = {
    comments: {
      [A]: { value: { title: 'seeded comment' }, revision: 4 },
      [B]: { value: { title: 'other comment' }, revision: 4 },
    },
    tasks: { [A]: { value: { title: 'seeded task' }, revision: 8 } },
  };

  async function setup() {
    const engine = await openTables();
    await engine.exec(`INSERT INTO tasks VALUES ('${A}', '${WS}', 'seeded task', 8);
      INSERT INTO comments VALUES ('${A}', '${WS}', 'seeded comment', 4),
        ('${B}', '${WS}', 'other comment', 4);`);
    const coordinator = await bootCoordinator<Item, string>({
      entities: ENTITIES,
      base: SEED,
      engine,
      submit: { submit: async () => ({ type: 'retry', retryAfterMs: 60_000 }) },
      scheduleRetry: () => {},
      userId: 'user-1',
      workspaceId: WS,
    });
    const base = baseTables(engine, true);
    const sink = createSyncBackSinks<Item>(base.sink, [
      { coordinator, overlayTable: 'tasks' },
      { coordinator, overlayTable: 'comments' },
    ]);
    const title = (name: string, id: string) =>
      coordinator.project(name, asEntityId(id))?.value.title;
    const baseRows = () =>
      [...coordinator.snapshot().base.values()].map((it) => [it.entityTable, it.entityId]).sort();
    return { base, baseRows, coordinator, engine, sink, title };
  }
  const COMMENTS = [
    ['comments', A],
    ['comments', B],
  ];

  it('drops the seeded rows of its own table that the snapshot omits, and no others', async () => {
    const t = await setup();
    await t.sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'snapshot-end' }]);

    expect(await tableIds(t.engine, 'tasks')).toEqual([]);
    expect(t.baseRows()).toEqual(COMMENTS);
    expect(t.title('tasks', A)).toBeUndefined();
    expect(t.title('comments', A)).toBe('seeded comment');
    await t.engine.close();
  });

  it('takes a re-created row at a lower revision than the seeded one', async () => {
    const t = await setup();
    await t.sink.applyChanges('tasks', [{ op: 'reset' }]);
    await t.sink.applyChanges('tasks', [upsert(A, 1, 're-created'), { op: 'snapshot-end' }]);

    expect(t.coordinator.snapshot().base.get(rowKey('tasks', A))?.revision).toBe(1);
    expect(t.title('tasks', A)).toBe('re-created');
    expect(await overlaid(t.engine, A)).toEqual(['re-created']);

    await t.sink.applyChanges('tasks', [{ op: 'reset' }, upsert(C, 1), { op: 'snapshot-end' }]);
    await t.sink.applyChanges('comments', [{ op: 'reset' }, { op: 'snapshot-end' }]);
    expect(t.baseRows()).toEqual([['tasks', C]]);
    await t.engine.close();
  });

  it('drops them on the second delivery when the base table refused the first', async () => {
    const t = await setup();
    await t.coordinator.emit({
      ...create(INTENT_B, B, 'comments'),
      change: { title: 'edited' },
      expectedRevision: 4,
    });
    const refused = new Error('refused');
    t.base.failure.next = refused;
    const batch: ReadonlyArray<RowChange> = [{ op: 'reset' }, { op: 'snapshot-end' }];

    await expect(t.sink.applyChanges('tasks', batch)).rejects.toBe(refused);
    expect(t.baseRows()).toEqual([...COMMENTS, ['tasks', A]]);
    await t.sink.applyChanges('tasks', batch);

    expect(t.baseRows()).toEqual(COMMENTS);
    expect(t.title('comments', B)).toBe('edited');
    expect(await tableIds(t.engine, 'intents')).toEqual([INTENT_B]);
    await t.engine.close();
  });
});
