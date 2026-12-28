// An ack stored while an emit that replaces a queued write of the same entity still waits to be stored.
// The replaced write is `superseded` in memory and `queued` in its row, and it comes back if the emit is
// never stored, so the ack has to rebase it too.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from '../engine.js';
import { insertedBy } from '../test/intent-writes.js';
import { bootCoordinator } from './bindings.js';
import { createWritePathCoordinator, internalsOf } from './coordinator.js';
import { createLog, type ServerResult } from './machine.js';
import { createPgliteIntentPersistence } from './store.js';
import { ensureIntentsTable } from './table.js';

interface Task {
  note: string;
  title: string;
}

const WS = asWorkspaceId('workspace-1');
const ENTITIES = { tasks: 'id' };
const TASK = asEntityId('t1');
const ACK: ServerResult<Task> = { type: 'ack', serverRevision: 6, rebaseSiblings: true };

const edit = (id: string, change: Partial<Task>) => ({
  auditLabel: 'task.edit',
  change,
  entityId: TASK,
  entityTable: 'tasks' as const,
  expectedRevision: 5,
  id: asIntentId(id),
  ts: 1,
});

let engine: PgliteEngine;
beforeEach(async () => {
  engine = await openEngine({ dataDir: 'memory://' });
  await ensureIntentsTable(engine);
  await engine.exec('CREATE TABLE tasks (id text PRIMARY KEY, revision integer NOT NULL);');
});
afterEach(() => engine.close());

/**
 * Write `a` is on the wire and `b` queued behind it. The ack of `a` arrives while another durable step
 * runs, and `c`, which replaces `b`, is made before the ack is stored. `storeC` stands for its insert.
 */
async function ackBehindAReplacement(storeC: () => Promise<void>) {
  const stored = createPgliteIntentPersistence<Task>(engine, WS, ENTITIES);
  const received = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<ServerResult<Task>>();
  const answered = Promise.withResolvers<void>();
  const sent: Array<[string, number]> = [];
  const coordinator = createWritePathCoordinator<Task, 'tasks'>({
    entities: ENTITIES,
    initial: createLog<Task>({
      tasks: { [TASK]: { revision: 5, value: { note: 'base', title: 'base' } } },
    }),
    persistence: {
      write: (changes, tx) => (insertedBy(changes) === 'c' ? storeC() : stored.write(changes, tx)),
    },
    submit: {
      async submit({ expectedRevision, id }) {
        sent.push([id, expectedRevision]);
        if (id !== 'a') return { type: 'retry', retryAfterMs: 1 };
        received.resolve();
        const result = await answer.promise;
        answered.resolve();
        return result;
      },
    },
    scheduleRetry: () => {},
    workspaceId: WS,
  });
  await coordinator.emit(edit('a', { title: 'mine' }));
  const flushing = coordinator.flush();
  await received.promise;
  await coordinator.emit(edit('b', { note: 'first' }));

  const other = Promise.withResolvers<void>();
  const own = internalsOf(coordinator);
  const step = own.storeRows(() => other.promise, own.revocations());
  answer.resolve(ACK);
  await answered.promise;
  await new Promise((resolve) => setTimeout(resolve)); // the ack now waits behind the other step
  expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['pending', 'queued']);
  const emitted = coordinator.emit(edit('c', { note: 'second' }));
  emitted.catch(() => {});
  other.resolve();
  await step;
  return { coordinator, emitted, flushing, sent };
}

describe('an ack stored while the emit that replaces a queued write is not', () => {
  it('leaves the replaced write at the new revision when the store stops before the emit', async () => {
    const reached = Promise.withResolvers<void>();
    await ackBehindAReplacement(() => {
      reached.resolve();
      return new Promise(() => {}); // the worker is gone before `c` is stored
    });
    await reached.promise;

    const sent: Array<[string, number]> = [];
    const next = await bootCoordinator<Task, 'tasks'>({
      engine,
      entities: ENTITIES,
      submit: {
        async submit({ expectedRevision, id }) {
          sent.push([id, expectedRevision]);
          return { type: 'ack', serverRevision: expectedRevision + 1, rebaseSiblings: true };
        },
      },
      userId: 'user-1',
      workspaceId: WS,
    });
    await next.flush();
    expect(sent).toEqual([['b', 6]]);
    expect(next.listConflicts()).toEqual([]);
    expect(next.snapshot().intents.map((it) => [it.id, it.status])).toContainEqual([
      'b',
      'confirmed',
    ]);
  });

  it('leaves the replaced write queued at the new revision when the emit fails', async () => {
    const full = new Error('QuotaExceededError');
    const { coordinator, emitted, flushing, sent } = await ackBehindAReplacement(() =>
      Promise.reject(full)
    );
    await expect(emitted).rejects.toBe(full);
    await flushing;
    const b = coordinator.snapshot().intents.find((it) => it.id === 'b');
    expect(b).toMatchObject({ expectedRevision: 6, status: 'queued' });
    const { rows } = await engine.query(
      "SELECT status, expected_revision FROM intents WHERE id = 'b'"
    );
    expect(rows).toEqual([{ expected_revision: 6, status: 'queued' }]);

    await coordinator.flush();
    expect(sent.at(-1)).toEqual(['b', 6]);
  });
});
