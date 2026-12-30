// A sync batch with an invalid row is refused whole. The coordinator writes a batch into the base map
// it owns, so a row before the invalid one must not be in it when `applySyncBatch` rejects, whether
// or not someone holds a `snapshot()` (which makes the coordinator write into a copy instead).
import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { rowKey } from '../id-key.js';
import { createWritePathCoordinator } from './coordinator.js';
import type { SyncBaseEntry } from './machine.js';

interface Task {
  readonly status: string;
}

const A = asEntityId('A');
const B = asEntityId('B');
const invalid: SyncBaseEntry<Task> = {
  entityTable: 'tasks',
  entityId: B,
  value: { status: 'bad' },
  revision: 0,
};

async function setup() {
  const removed: string[] = [];
  const c = createWritePathCoordinator<Task, string>({
    entities: { tasks: 'id' },
    workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
    persistence: {
      async write(changes) {
        for (const it of changes) if (it.op === 'remove') removed.push(...it.ids);
      },
    },
    submit: { submit: async () => ({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }) },
  });
  // The first batch leaves the coordinator owning its base map.
  await c.applySyncBatch([
    { entityTable: 'tasks', entityId: A, value: { status: 'open' }, revision: 1 },
  ]);
  return { c, removed };
}

const before: ReadonlyArray<readonly [string, SyncBaseEntry<Task>]> = [
  ['a delete', { entityTable: 'tasks', deleted: true, entityId: A }],
  ['a newer row', { entityTable: 'tasks', entityId: A, value: { status: 'newer' }, revision: 2 }],
];
const cases = before.flatMap(([name, entry]) =>
  [false, true].map((observed) => ({ entry, name, observed }))
);

describe('a batch with an invalid row', () => {
  it.each(cases)(
    'changes nothing when it follows $name (snapshot held: $observed)',
    async ({ entry, observed }) => {
      const { c } = await setup();
      const held = observed ? c.snapshot() : undefined;

      await expect(c.applySyncBatch([entry, invalid])).rejects.toThrow(/revision 0/);

      expect(c.project('tasks', A)).toEqual({
        value: { status: 'open' },
        revision: 1,
        optimistic: false,
      });
      expect(c.project('tasks', B)).toBeUndefined();
      expect(held?.base.get(rowKey('tasks', A))).toEqual(
        held && expect.objectContaining({ value: { status: 'open' }, revision: 1 })
      );

      await c.applySyncBatch([entry, { ...invalid, revision: 1 }]);
      expect(c.project('tasks', A)?.value.status).toBe('deleted' in entry ? undefined : 'newer');
      expect(c.project('tasks', B)?.value.status).toBe('bad');
    }
  );

  it.each(cases)(
    'keeps a confirmed write overlaying when it follows $name (snapshot held: $observed)',
    async ({ entry, observed }) => {
      const { c, removed } = await setup();
      const id = asIntentId('i1');
      await c.emit({
        id,
        entityTable: 'tasks',
        entityId: A,
        change: { status: 'done' },
        op: 'update',
        expectedRevision: 1,
        auditLabel: 'task.status.update',
        createdAt: 1,
      });
      await c.flush(); // confirmed at revision 2, not synced yet
      if (observed) c.snapshot();

      await expect(c.applySyncBatch([entry, invalid])).rejects.toThrow(/revision 0/);

      expect(c.project('tasks', A)).toEqual({
        value: { status: 'done' },
        revision: 1,
        optimistic: true,
      });
      expect(removed).toEqual([]);
      expect(c.snapshot().intents.map((it) => `${it.id}:${it.status}`)).toEqual(['i1:confirmed']);

      await c.applySyncBatch([
        { entityTable: 'tasks', entityId: A, value: { status: 'done' }, revision: 2 },
      ]);
      expect(c.project('tasks', A)).toEqual({
        value: { status: 'done' },
        revision: 2,
        optimistic: false,
      });
      expect(removed).toEqual([id]);
    }
  );
});
