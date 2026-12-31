// @vitest-environment node
// Throwaway probe of the review of #692 (ReviewScopes). Not for the repository.
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { expect, it } from 'vitest';
import { openEngine } from './engine.js';
import { bootCoordinator, createSyncBackSinks } from './intent/bindings.js';
import { createBaseTableSink } from './sync/base-table-sink.js';
import type { RowChange } from './sync/sync-source.js';

type Row = Record<string, unknown>;

/** A small seeded generator, so that a failure can be repeated. */
function random(seed: number) {
  let state = seed;
  return (below: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}

it('the table and the coordinator hold the same rows after any batches, in chunks, and after a failed one', async () => {
  const engine = await openEngine();
  const coordinator = await bootCoordinator<Row, 'tasks'>({
    engine,
    schema: {
      entities: { tasks: 'id' },
      sql: 'CREATE TABLE tasks (\n  id uuid PRIMARY KEY,\n  title text,\n  revision integer NOT NULL\n);\n',
    },
    submit: { submit: async () => ({ kind: 'ack', rebaseSiblings: true, serverRevision: 2 }) },
    workspaceId: asWorkspaceId('w'),
  });
  let failAfter = Number.POSITIVE_INFINITY;
  const sink = createSyncBackSinks(
    createBaseTableSink(
      {
        transaction(fn) {
          failAfter -= 1;
          return engine.transaction(async (tx) => {
            const result = await fn(tx);
            if (failAfter < 0) throw new Error('the transaction fails');
            return result;
          });
        },
      },
      [{ columns: ['title'], table: 'tasks' }],
      { chunkRows: 2 }
    ),
    [{ baseTable: 'tasks', coordinator }]
  );
  const pick = random(692);
  // The feed and the page may spell a UUID in different ways.
  const idOf = (n: number): string => {
    const id = `aaaaaaaa-0000-4000-8000-00000000000${n}`;
    return pick(2) === 0 ? id : id.toUpperCase();
  };
  let failures = 0;
  for (let round = 0; round < 300; round += 1) {
    const changes = Array.from({ length: pick(12) }, (): RowChange => {
      const kind = pick(10);
      if (kind === 0) return { op: 'reset' };
      if (kind === 1) return { op: 'snapshot-end' };
      if (kind < 4) return { key: { id: idOf(pick(6)) }, op: 'delete' };
      return { op: 'upsert', row: { id: idOf(pick(6)), revision: 1 + pick(5), title: `${pick(99)}` } };
    });
    failAfter = pick(4) === 0 ? pick(3) : Number.POSITIVE_INFINITY;
    if (pick(3) === 0) {
      const n = pick(6);
      const held = coordinator.project('tasks', asEntityId(idOf(n)));
      if (held !== undefined) {
        await coordinator.emit({
          auditLabel: 'task.edit',
          change: { title: `mine ${round}` },
          createdAt: round,
          entityId: asEntityId(idOf(n)),
          entityTable: 'tasks',
          expectedRevision: held.revision,
          id: asIntentId(`w${round}`),
          op: 'update',
        });
        await coordinator.flush();
      }
    }
    await sink.applyChanges('tasks', changes).catch(() => (failures += 1));
    const { rows } = await engine.query<Row>('SELECT id::text, title, revision FROM tasks ORDER BY id');
    const base = [...coordinator.snapshot().base.values()]
      .map(({ entityId, revision, value }) => ({
        id: entityId.toLowerCase(),
        revision,
        title: value['title'],
      }))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(base, `round ${round}: ${JSON.stringify(changes)}`).toEqual(rows);
    const { rows: stored } = await engine.query<Row>('SELECT id FROM statebloom_intents ORDER BY id');
    expect(coordinator.snapshot().intents.map((i) => i.id).sort()).toEqual(
      stored.map((i) => i['id']).sort()
    );
  }
  expect(failures).toBeGreaterThan(10);
  await engine.close();
});
