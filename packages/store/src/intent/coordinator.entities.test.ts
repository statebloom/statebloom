// The synced store keeps its log by entity: what a write costs follows its own entity, however many
// unsent writes of others wait, as after a long time offline. Counted, never timed.
import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { countVisitsUntil } from '../test/count-visits.js';
import { createWritePathCoordinator } from './coordinator.js';

interface Task {
  note: string;
  title: string;
}

const edit = (entity: string, id: string, change: Partial<Task>, createdAt = 1) => ({
  auditLabel: 'task.edit',
  change,
  entityId: asEntityId(entity),
  entityTable: 'tasks' as const,
  op: 'update' as const,
  expectedRevision: 1,
  id: asIntentId(id),
  createdAt,
});

/** A coordinator with one unsent write to each of `count` tasks, `t0` first. */
async function backlog(count: number) {
  const coordinator = createWritePathCoordinator<Task, 'tasks'>({
    entities: { tasks: 'id' },
    persistence: { write: async () => {} },
    submit: { submit: () => Promise.reject(new TypeError('Failed to fetch')) },
    workspaceId: asWorkspaceId('workspace-1'),
  });
  coordinator.subscribeSyncState(() => {}); // a store core has a listener
  for (let i = 0; i < count; i++) {
    await coordinator.emit(edit(`t${i}`, `i${i}`, { title: 'offline' }));
  }
  return coordinator;
}

/** What single writes visit behind `count` unsent writes. */
async function work(count: number): Promise<Record<string, number>> {
  const coordinator = await backlog(count);
  const visits = (write: ReturnType<typeof edit>) =>
    countVisitsUntil(() => coordinator.emit(write));
  return {
    another: await visits(edit('t0', 'another', { note: 'kept beside it' })),
    first: await visits(edit('new', 'first', { title: 'the first of its task' })),
    known: await visits(edit('t0', 'i0', { title: 'offline' })),
    replacing: await visits(edit('t1', 'replacing', { title: 'typed on' })),
  };
}

describe('the work of a write', () => {
  it('is the same behind 100, 1,000 and 5,000 unsent writes of other entities', async () => {
    const few = await work(100);
    for (const visits of Object.values(few)) expect(visits).toBeLessThan(100);
    expect(await work(1000)).toEqual(few);
    expect(await work(5000)).toEqual(few);
  });
});

describe('the log over several entities', () => {
  it('lists the writes in the order they were made, each later than the one before', async () => {
    const coordinator = await backlog(2);
    await coordinator.emit(edit('t0', 'later', { note: 'x' }, 50));
    await coordinator.emit(edit('t2', 'old clock', { title: 'x' }, 7));
    await coordinator.emit(edit('t1', 'replacing', { title: 'x' }, 7));
    expect(coordinator.snapshot().intents.map((it) => [it.id, it.status, it.createdAt])).toEqual([
      ['i0', 'queued', 1],
      ['i1', 'superseded', 2],
      ['later', 'queued', 50],
      ['old clock', 'queued', 51],
      ['replacing', 'queued', 52],
    ]);
  });
});
