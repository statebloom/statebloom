// Property + scenario tests for the intent-lifecycle reconciliation core. Pins the six
// invariants (I1–I6: no-flicker, no-lost-update, rollback, conflict-surfaced, handoff,
// determinism) against the typed, immutable model, and adds fast-check properties for the three
// that benefit from randomization (no-lost-update, conflict-surfaced, determinism). See
// machine.ts for the reconciliation rule.

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { asEntityId, asIntentId, type IntentId } from '@statebloom/core';
import {
  acknowledgeReject,
  awaitsInFlight,
  awaitsInsert,
  applyServerResult,
  abandonIntent,
  claim,
  collectGarbage,
  appendIntent,
  createLog,
  findIntent,
  project,
  clearConflict,
  rebasedIds,
  release,
  requeue,
  submit,
  supersededBy,
  syncBase,
  syncBaseBatch,
  type IntentLog,
  type ServerResult,
} from './machine.js';
import { rowKey } from '../id-key.js';

interface Task {
  status: string;
}

const A = asEntityId('A');
const B = asEntityId('B');
const val = (log: IntentLog<Task>, e = A): string | undefined =>
  project(log, 'tasks', e)?.value.status;

// A tiny authoritative server: optimistic-concurrency on revision.
function createServer(initial: Record<string, { revision: number; value: string }>) {
  const rows = new Map(Object.entries(initial).map(([k, v]) => [k, { ...v }]));
  return {
    process(entityId: string, change: Task, expectedRevision: number): ServerResult<Task> {
      const row = rows.get(entityId);
      if (row === undefined || row.revision !== expectedRevision) {
        return {
          kind: 'conflict',
          serverRevision: row?.revision ?? 0,
          serverValue: { status: row?.value ?? '' },
        };
      }
      const next = { value: change.status, revision: row.revision + 1 };
      rows.set(entityId, next);
      return { kind: 'ack', serverRevision: next.revision, rebaseSiblings: true };
    },
    set(entityId: string, value: string): number {
      const row = rows.get(entityId);
      const next = { value, revision: (row?.revision ?? 0) + 1 };
      rows.set(entityId, next);
      return next.revision;
    },
  };
}

describe('intent machine — ported invariants (I1–I6)', () => {
  it('I1/I5: no flicker across apply→pending→confirm→sync, then optimism lets go (handoff)', () => {
    const srv = createServer({ A: { value: 'todo', revision: 1 } });
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    const timeline: Array<string | undefined> = [];

    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.blocked',
      createdAt: 1,
    });
    timeline.push(val(log)); // blocked (queued)
    log = submit(log, asIntentId('i1'));
    timeline.push(val(log)); // blocked (pending)
    log = applyServerResult(log, asIntentId('i1'), srv.process('A', { status: 'blocked' }, 1));
    timeline.push(val(log)); // blocked (confirmed; base still rev1, so it still overlays: no flicker)
    log = syncBase(log, 'tasks', A, { status: 'blocked' }, 2);
    timeline.push(val(log)); // blocked (from base now; intent GC'd)

    expect(timeline).toEqual(['blocked', 'blocked', 'blocked', 'blocked']);
    expect(log.intents).toHaveLength(0); // confirmed intent GC'd after handoff
    expect(project(log, 'tasks', A)?.optimistic).toBe(false);

    // I5: a later unrelated server change must show through (optimism let go)
    const r = srv.set('A', 'review');
    log = syncBase(log, 'tasks', A, { status: 'review' }, r);
    expect(val(log)).toBe('review');
  });

  it('I3: reject rolls the projection back to base', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    expect(val(log)).toBe('blocked');
    log = applyServerResult(log, asIntentId('i1'), { kind: 'reject' });
    expect(val(log)).toBe('todo');
    expect(project(log, 'tasks', A)?.optimistic).toBe(false);
  });

  it('I3: cancel (abandon) reverts to base and records a terminal status', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    log = abandonIntent(log, asIntentId('i1'));
    expect(val(log)).toBe('todo');
    expect(findIntent(log, asIntentId('i1'))?.status).toBe('abandoned');
  });

  it('I4: a stale expectedRevision surfaces a conflict and never silently applies', () => {
    const srv = createServer({ A: { value: 'active', revision: 2 } }); // server moved on
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    log = applyServerResult(log, asIntentId('i1'), srv.process('A', { status: 'blocked' }, 1));

    expect(log.conflicts).toHaveLength(1);
    expect(log.conflicts[0]?.serverRevision).toBe(2);
    expect(val(log)).not.toBe('blocked'); // never silently applied
    expect(findIntent(log, asIntentId('i1'))?.status).toBe('rejected');

    log = syncBase(log, 'tasks', A, { status: 'active' }, 2);
    expect(val(log)).toBe('active');
  });

  it('clearConflict drops the surfaced conflict and GCs its rejected intent', () => {
    const srv = createServer({ A: { value: 'active', revision: 2 } }); // server moved on
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    log = applyServerResult(log, asIntentId('i1'), srv.process('A', { status: 'blocked' }, 1));
    expect(log.conflicts).toHaveLength(1);

    log = clearConflict(log, asIntentId('i1'));

    expect(log.conflicts).toHaveLength(0);
    expect(findIntent(log, asIntentId('i1'))).toBeUndefined(); // the dead rejected intent is GC'd

    // Idempotent: resolving an unknown/already-resolved id is a no-op (same reference back).
    expect(clearConflict(log, asIntentId('i1'))).toBe(log);
  });

  it('I2: superseding an unsubmitted intent keeps it terminal; last writer wins', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = appendIntent(log, {
      id: asIntentId('i2'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'review' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'y',
      createdAt: 2,
    });
    expect(val(log)).toBe('review'); // newest active overlay wins
    expect(findIntent(log, asIntentId('i1'))?.status).toBe('superseded'); // not silently dropped
  });

  it('I6: reordered server acks across entities yield identical final state', () => {
    const run = (order: ReadonlyArray<'iA' | 'iB'>): [string | undefined, string | undefined] => {
      const srv = createServer({
        A: { value: 'a0', revision: 1 },
        B: { value: 'b0', revision: 1 },
      });
      let log = createLog<Task>({
        tasks: {
          A: { value: { status: 'a0' }, revision: 1 },
          B: { value: { status: 'b0' }, revision: 1 },
        },
      });
      log = appendIntent(log, {
        id: asIntentId('iA'),
        entityTable: 'tasks',
        entityId: A,
        change: { status: 'a1' },
        op: 'update',
        expectedRevision: 1,
        auditLabel: 'x',
        createdAt: 1,
      });
      log = appendIntent(log, {
        id: asIntentId('iB'),
        entityTable: 'tasks',
        entityId: B,
        change: { status: 'b1' },
        op: 'update',
        expectedRevision: 1,
        auditLabel: 'x',
        createdAt: 2,
      });
      log = submit(log, asIntentId('iA'));
      log = submit(log, asIntentId('iB'));
      const ack = {
        iA: () => {
          log = applyServerResult(log, asIntentId('iA'), srv.process('A', { status: 'a1' }, 1));
        },
        iB: () => {
          log = applyServerResult(log, asIntentId('iB'), srv.process('B', { status: 'b1' }, 1));
        },
      };
      for (const k of order) ack[k]();
      log = syncBase(log, 'tasks', A, { status: 'a1' }, 2);
      log = syncBase(log, 'tasks', B, { status: 'b1' }, 2);
      return [val(log, A), val(log, B)];
    };
    expect(run(['iA', 'iB'])).toEqual(run(['iB', 'iA']));
    expect(run(['iA', 'iB'])).toEqual(['a1', 'b1']);
  });
});

describe('intent machine — properties', () => {
  // I2 (no lost update): after any sequence of unsubmitted writes to one entity, exactly one
  // overlays and every other has a terminal status — none silently disappears.
  it('no lost update: at most one active overlay; superseded intents stay terminal', () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { minLength: 1, maxLength: 20 }), (statuses) => {
        let log = createLog<Task>({ tasks: { A: { value: { status: 'base' }, revision: 1 } } });
        statuses.forEach((status, i) => {
          log = appendIntent(log, {
            id: asIntentId(`i${i}`),
            entityTable: 'tasks',
            entityId: A,
            change: { status },
            op: 'update',
            expectedRevision: 1,
            auditLabel: 'x',
            createdAt: i + 1,
          });
        });
        const queued = log.intents.filter((it) => it.status === 'queued');
        const superseded = log.intents.filter((it) => it.status === 'superseded');
        expect(queued).toHaveLength(1);
        expect(superseded).toHaveLength(statuses.length - 1);
        expect(log.intents).toHaveLength(statuses.length); // none vanished
        // last writer wins
        expect(val(log)).toBe(statuses.at(-1));
      })
    );
  });

  // I4 (conflict surfaced): whenever the base the intent was computed against no longer
  // matches the server, a conflict is recorded and the change is never silently applied.
  it('conflict surfaced: a stale expectedRevision always records a conflict, never applies', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 1, max: 50 }),
        (clientRev, serverRev) => {
          fc.pre(clientRev !== serverRev);
          const srv = createServer({ A: { value: 'server', revision: serverRev } });
          let log = createLog<Task>({
            tasks: { A: { value: { status: 'base' }, revision: clientRev } },
          });
          log = appendIntent(log, {
            id: asIntentId('i1'),
            entityTable: 'tasks',
            entityId: A,
            change: { status: 'mine' },
            op: clientRev === 0 ? 'create' : 'update',
            expectedRevision: clientRev,
            auditLabel: 'x',
            createdAt: 1,
          });
          log = submit(log, asIntentId('i1'));
          log = applyServerResult(
            log,
            asIntentId('i1'),
            srv.process('A', { status: 'mine' }, clientRev)
          );
          expect(log.conflicts).toHaveLength(1);
          expect(findIntent(log, asIntentId('i1'))?.status).toBe('rejected');
          expect(val(log)).toBe('base'); // change never applied
        }
      )
    );
  });

  // I6 (determinism): for N independent entities each with one accepted intent, the final
  // projected state after sync is independent of the order acks arrive in.
  it('determinism: any permutation of acks yields identical final state', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8 }).chain((n) =>
          fc.tuple(
            fc.constant(n),
            // a permutation of [0..n)
            fc.shuffledSubarray([...Array(n).keys()], { minLength: n, maxLength: n })
          )
        ),
        ([n, order]) => {
          const finalState = (
            ackOrder: ReadonlyArray<number>
          ): ReadonlyArray<string | undefined> => {
            const ids = [...Array(n).keys()].map((i) => `E${i}`);
            const srv = createServer(
              Object.fromEntries(ids.map((id) => [id, { value: 'v0', revision: 1 }]))
            );
            let log = createLog<Task>({
              tasks: Object.fromEntries(
                ids.map((id) => [id, { value: { status: 'v0' }, revision: 1 }])
              ),
            });
            ids.forEach((id, i) => {
              log = appendIntent(log, {
                id: asIntentId(`i${i}`),
                entityTable: 'tasks',
                entityId: asEntityId(id),
                change: { status: `v1-${i}` },
                op: 'update',
                expectedRevision: 1,
                auditLabel: 'x',
                createdAt: i + 1,
              });
              log = submit(log, asIntentId(`i${i}`));
            });
            for (const i of ackOrder) {
              log = applyServerResult(
                log,
                asIntentId(`i${i}`),
                srv.process(ids[i] as string, { status: `v1-${i}` }, 1)
              );
            }
            for (let i = 0; i < n; i++)
              log = syncBase(log, 'tasks', asEntityId(ids[i] as string), { status: `v1-${i}` }, 2);
            return ids.map((id) => val(log, asEntityId(id)));
          };
          const inOrder = finalState([...Array(n).keys()]);
          const shuffled = finalState(order);
          expect(shuffled).toEqual(inOrder);
          expect(inOrder).toEqual([...Array(n).keys()].map((i) => `v1-${i}`));
        }
      )
    );
  });
});

// `supersededBy` is the single shared definition of the supersede predicate: the ids of queued
// (not-yet-submitted) intents for an entity that a new intent replaces. `appendIntent` (below) and
// the coordinator's `emit` both route through it so the rule cannot drift between the in-memory
// transition and the durable persisted statuses.
describe('supersededBy', () => {
  it('returns the ids of queued intents for the same entity', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    // i1 is still queued (unsubmitted) — a new intent for A would supersede it.
    expect(supersededBy(log, rowKey('tasks', A), 'update')).toEqual([asIntentId('i1')]);
  });

  it('ignores intents for a different entity', () => {
    let log = createLog<Task>({
      tasks: {
        A: { value: { status: 'todo' }, revision: 1 },
        B: { value: { status: 'todo' }, revision: 1 },
      },
    });
    log = appendIntent(log, {
      id: asIntentId('iB'),
      entityTable: 'tasks',
      entityId: B,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    expect(supersededBy(log, rowKey('tasks', A), 'update')).toEqual([]);
  });

  it('ignores non-queued intents (pending, confirmed, rejected, superseded, abandoned)', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1')); // now pending, not queued
    expect(supersededBy(log, rowKey('tasks', A), 'update')).toEqual([]);
  });

  it('returns an id already marked superseded by an earlier appendIntent call as empty (terminal, not queued)', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = appendIntent(log, {
      id: asIntentId('i2'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'review' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'y',
      createdAt: 2,
    });
    // i1 is now superseded (terminal); only i2 (queued) would be superseded by a third write.
    expect(supersededBy(log, rowKey('tasks', A), 'update')).toEqual([asIntentId('i2')]);
  });

  it('returns empty for an entity with no intents at all', () => {
    expect(supersededBy(createLog<Task>(), rowKey('tasks', A), 'update')).toEqual([]);
  });
});

// A queued intent the submit port was handed before may already be applied on the server. If a
// newer write replaced it, its `intent_id` would never be replayed and the newer write, sent at the
// old revision, would conflict with the user's own earlier edit.
describe('a queued intent that was sent before', () => {
  const I1 = asIntentId('i1');
  const I2 = asIntentId('i2');
  const queuedOnce = (): IntentLog<Task> =>
    appendIntent(createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 3 } } }), {
      id: I1,
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 3,
      auditLabel: 'x',
      createdAt: 1,
    });
  const sentOnce = (requeueWith: (log: IntentLog<Task>) => IntentLog<Task>): IntentLog<Task> =>
    requeueWith(submit(queuedOnce(), I1));
  const edit = (log: IntentLog<Task>): IntentLog<Task> =>
    appendIntent(log, {
      id: I2,
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'done' },
      op: 'update',
      expectedRevision: 3,
      auditLabel: 'x',
      createdAt: 2,
    });

  it('is not superseded after a transport failure: the newer write queues behind it', () => {
    const log = edit(sentOnce((l) => requeue(l, I1)));
    expect(findIntent(log, I1)?.status).toBe('queued');
    expect(findIntent(log, I2)?.status).toBe('queued');
    expect(val(log)).toBe('done');
  });

  it('is not superseded after a retry verdict', () => {
    const log = edit(sentOnce((l) => applyServerResult(l, I1, { kind: 'retry', retryAfterMs: 1 })));
    expect(findIntent(log, I1)?.status).toBe('queued');
  });

  it('is superseded when its claim was undone before the port saw it', () => {
    const log = edit(release(claim(queuedOnce(), I1), I1));
    expect(findIntent(log, I1)?.status).toBe('superseded');
  });

  it('is not superseded while its claim is stored', () => {
    const log = edit(claim(queuedOnce(), I1));
    expect(findIntent(log, I1)?.status).toBe('queued');
    expect(findIntent(log, I2)?.status).toBe('queued');
  });

  it('acks on replay and rebases the newer write onto the revision it produced', () => {
    let log = edit(sentOnce((l) => requeue(l, I1)));
    log = submit(log, I1);
    log = applyServerResult(log, I1, { kind: 'ack', serverRevision: 4, rebaseSiblings: true });
    expect(findIntent(log, I2)?.expectedRevision).toBe(4);
  });
});

describe('revisions start at 1', () => {
  it('a base row at revision 0 is refused', () => {
    expect(() =>
      createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 0 } } })
    ).toThrow(/base row for A has revision 0.*0 means no row yet/);
    expect(() => syncBase(createLog<Task>(), 'tasks', A, { status: 'todo' }, 0)).toThrow(
      /base row for A has revision 0/
    );
    expect(() =>
      syncBaseBatch(createLog<Task>(), [
        { entityTable: 'tasks', entityId: A, value: { status: 'todo' }, revision: 0 },
      ])
    ).toThrow(/base row for A has revision 0/);
  });

  it.each<[unknown, number]>([
    ['create', 1],
    ['update', 0],
    ['update', Number.NaN],
    ['delete', 0],
    ['upsert', 1],
    [undefined, 1],
  ])('a write with op %s at expectedRevision %d throws', (op, expectedRevision) => {
    expect(() =>
      appendIntent(createLog<Task>(), {
        id: asIntentId('e'),
        entityTable: 'tasks',
        entityId: A,
        change: { status: 'done' },
        op: op as 'update', // a page without types, or the wire
        expectedRevision,
        auditLabel: 'task.status.update',
        createdAt: 1,
      })
    ).toThrow(/a create expects 0, an update or a delete the revision of its row/);
  });

  it('a create of an entity with a base throws', () => {
    const log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    expect(() =>
      appendIntent(log, {
        id: asIntentId('e'),
        entityTable: 'tasks',
        entityId: A,
        change: { status: 'done' },
        op: 'create',
        expectedRevision: 0,
        auditLabel: 'task.status.update',
        createdAt: 1,
      })
    ).toThrow(/intent for A is a create of a row that exists/);
  });

  it('a create at revision 0 with no base still supersedes queued intents', () => {
    let log = createLog<Task>();
    for (const [id, createdAt] of [
      ['c1', 1],
      ['c2', 2],
    ] as const) {
      log = appendIntent(log, {
        id: asIntentId(id),
        entityTable: 'tasks',
        entityId: A,
        change: { status: id },
        op: 'create',
        expectedRevision: 0,
        auditLabel: 'task.create',
        createdAt,
      });
    }
    expect(log.intents.map((it) => it.status)).toEqual(['superseded', 'queued']);
  });
});

// An ack's `serverRevision` is the revision the intent's own write produced (on a replay, the
// applied revision the response reports), and `rebaseSiblings: false` marks an ack that could not
// report it. The queued sibling's `expectedRevision` is the only thing either changes.
describe('ack rebase of queued siblings', () => {
  const I1 = asIntentId('i1');
  const I2 = asIntentId('i2');
  /** i1 in flight (pending), i2 queued behind it expecting the same base revision 1. */
  const inFlightWithQueuedSibling = (): IntentLog<Task> => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: I1,
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 1,
    });
    log = submit(log, I1);
    return appendIntent(log, {
      id: I2,
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'in_progress' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 2,
    });
  };

  it("an ack with rebaseSiblings false leaves a queued sibling's expectedRevision unchanged", () => {
    const log = applyServerResult(inFlightWithQueuedSibling(), I1, {
      kind: 'ack',
      serverRevision: 3,
      rebaseSiblings: false,
    });

    expect(findIntent(log, I1)).toMatchObject({ status: 'confirmed', serverRevision: 3 });
    expect(findIntent(log, I2)).toMatchObject({ status: 'queued', expectedRevision: 1 });
  });

  it('an ack at an applied revision below the current row rebases a queued sibling only to that revision', () => {
    // A foreign write has already synced: the row is at 3. i1's own write produced 2.
    const synced = syncBase(inFlightWithQueuedSibling(), 'tasks', A, { status: 'done' }, 3);

    const log = applyServerResult(synced, I1, {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });

    expect(log.base.get(rowKey('tasks', A))?.revision).toBe(3);
    // 2, not the row's 3: i2 still goes out behind the foreign write and surfaces it as a conflict.
    expect(findIntent(log, I2)).toMatchObject({ status: 'queued', expectedRevision: 2 });
  });

  it('leaves a queued sibling that predates the revision the acked write was based on', () => {
    // A foreign write produced revision 2 before i1 was made; i2's draft was opened at 1.
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 2 } } });
    const write = (
      id: IntentId,
      change: Partial<Task>,
      expectedRevision: number,
      createdAt: number
    ) => ({
      id,
      entityTable: 'tasks',
      entityId: A,
      change,
      op: expectedRevision === 0 ? ('create' as const) : ('update' as const),
      expectedRevision,
      auditLabel: 'task.status.update',
      createdAt,
    });
    log = submit(appendIntent(log, write(I1, { status: 'blocked' }, 2, 1)), I1);
    log = appendIntent(log, write(I2, { status: 'in_progress' }, 1, 2));
    const before = log;

    log = applyServerResult(log, I1, { kind: 'ack', serverRevision: 3, rebaseSiblings: true });

    expect(findIntent(log, I2)).toMatchObject({ status: 'queued', expectedRevision: 1 });
    expect(rebasedIds(before, log)).toEqual([]);
  });

  it("rebases an edit of a projected create onto whatever revision the create's ack reports", () => {
    let log = createLog<Task>();
    const write = (id: IntentId, status: string, expectedRevision: number, createdAt: number) => ({
      id,
      entityTable: 'tasks',
      entityId: A,
      change: { status },
      op: expectedRevision === 0 ? ('create' as const) : ('update' as const),
      expectedRevision,
      auditLabel: 'task.status.update',
      createdAt,
    });
    log = appendIntent(log, write(I1, 'todo', 0, 1));
    // The projection of a create that has not synced reports revision 1, whatever the server uses.
    log = appendIntent(log, write(I2, 'blocked', project(log, 'tasks', A)?.revision ?? 0, 2));
    log = applyServerResult(submit(log, I1), I1, {
      kind: 'ack',
      serverRevision: 7,
      rebaseSiblings: true,
    });
    expect(findIntent(log, I2)?.expectedRevision).toBe(7);
    // The same for an edit made after the ack, through a second acked edit.
    log = applyServerResult(submit(log, I2), I2, {
      kind: 'ack',
      serverRevision: 9,
      rebaseSiblings: true,
    });
    log = appendIntent(
      log,
      write(asIntentId('i3'), 'done', project(log, 'tasks', A)?.revision ?? 0, 3)
    );
    expect(findIntent(log, asIntentId('i3'))?.expectedRevision).toBe(9);
  });

  it('rebasedIds names the siblings a proven ack rebased, which the coordinator persists with it', () => {
    const before = inFlightWithQueuedSibling();
    const ack = (rebaseSiblings: boolean) =>
      applyServerResult(before, I1, { kind: 'ack', serverRevision: 2, rebaseSiblings });

    expect(rebasedIds(before, ack(true))).toEqual([I2]);
    expect(rebasedIds(before, ack(false))).toEqual([]);
  });
});

// An edit emitted after its entity's own acked write reads the base revision, which a lagging
// stream has not advanced, so `appendIntent` rebases it onto the confirmed write that still overlays.
describe('edit after the entity own acked write', () => {
  const I1 = asIntentId('i1');
  const I2 = asIntentId('i2');
  const edit = (id: IntentId, entityId: typeof A, expectedRevision: number, createdAt: number) => ({
    id,
    entityTable: 'tasks',
    entityId,
    change: { status: `s${createdAt}` },
    op: expectedRevision === 0 ? ('create' as const) : ('update' as const),
    expectedRevision,
    auditLabel: 'task.status.update',
    createdAt,
  });
  /** A and B at revision 1; i1 (on A) submitted and acked at `serverRevision`, base not yet synced. */
  const ackedOnA = (result: ServerResult<Task>): IntentLog<Task> => {
    let log = createLog<Task>({
      tasks: {
        A: { value: { status: 'todo' }, revision: 1 },
        B: { value: { status: 'todo' }, revision: 1 },
      },
    });
    log = submit(appendIntent(log, edit(I1, A, 1, 1)), I1);
    return applyServerResult(log, I1, result);
  };

  it('rebases onto the confirmed write while it still overlays', () => {
    const log = appendIntent(
      ackedOnA({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      edit(I2, A, 1, 2)
    );

    expect(findIntent(log, I2)).toMatchObject({ status: 'queued', expectedRevision: 2 });
  });

  it('rebases onto the highest of several confirmed writes', () => {
    let log = ackedOnA({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    log = submit(appendIntent(log, edit(I2, A, 1, 2)), I2);
    log = applyServerResult(log, I2, { kind: 'ack', serverRevision: 3, rebaseSiblings: true });

    log = appendIntent(log, edit(asIntentId('i3'), A, 1, 3));

    expect(findIntent(log, asIntentId('i3'))?.expectedRevision).toBe(3);
  });

  it('leaves an edit older than the first of its own confirmed writes', () => {
    // Revision 2 was a foreign write. The own writes are 2 -> 3 -> 4, and nothing proves 1 -> 2.
    let log = createLog<Task>({ tasks: { A: { value: { status: 'foreign' }, revision: 2 } } });
    log = submit(appendIntent(log, edit(I1, A, 2, 1)), I1);
    log = applyServerResult(log, I1, { kind: 'ack', serverRevision: 3, rebaseSiblings: true });
    log = submit(appendIntent(log, edit(I2, A, 2, 2)), I2);
    log = applyServerResult(log, I2, { kind: 'ack', serverRevision: 4, rebaseSiblings: true });

    const stale = appendIntent(log, edit(asIntentId('i3'), A, 1, 3));
    expect(findIntent(stale, asIntentId('i3'))?.expectedRevision).toBe(1);
    const current = appendIntent(log, edit(asIntentId('i3'), A, 2, 3));
    expect(findIntent(current, asIntentId('i3'))?.expectedRevision).toBe(4);
  });

  it('never lowers a revision the caller already holds above the confirmed write', () => {
    const log = appendIntent(
      ackedOnA({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      edit(I2, A, 5, 2)
    );

    expect(findIntent(log, I2)?.expectedRevision).toBe(5);
  });

  it('leaves an edit of a different entity alone', () => {
    const log = appendIntent(
      ackedOnA({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      edit(I2, B, 1, 2)
    );

    expect(findIntent(log, I2)?.expectedRevision).toBe(1);
  });

  it('leaves the edit alone once the write stopped overlaying (base reached its revision)', () => {
    const synced = syncBase(
      ackedOnA({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      'tasks',
      A,
      { status: 's1' },
      2
    );

    expect(findIntent(appendIntent(synced, edit(I2, A, 1, 2)), I2)?.expectedRevision).toBe(1);
  });

  it('leaves the edit alone when base already passed the confirmed revision (a foreign write synced)', () => {
    const synced = syncBase(
      ackedOnA({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      'tasks',
      A,
      { status: 'x' },
      3
    );

    expect(findIntent(appendIntent(synced, edit(I2, A, 3, 2)), I2)?.expectedRevision).toBe(3);
  });

  it('ignores an ack that cannot prove it produced its revision (rebaseSiblings false)', () => {
    const log = appendIntent(
      ackedOnA({ kind: 'ack', serverRevision: 3, rebaseSiblings: false }),
      edit(I2, A, 1, 2)
    );

    expect(findIntent(log, I2)?.expectedRevision).toBe(1);
  });

  it('ignores a confirmed row whose ack is not known', () => {
    const acked = ackedOnA({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    const copied: IntentLog<Task> = {
      ...acked,
      intents: acked.intents.map((it) => ({ ...it })), // same row, but not the object the ack produced
    };

    expect(findIntent(appendIntent(copied, edit(I2, A, 1, 2)), I2)?.expectedRevision).toBe(1);
  });

  it('ignores a rejected write', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = submit(appendIntent(log, edit(I1, A, 1, 1)), I1);
    log = applyServerResult(log, I1, { kind: 'reject' });

    expect(findIntent(appendIntent(log, edit(I2, A, 1, 2)), I2)?.expectedRevision).toBe(1);
  });

  it('rebases an update of a base-less entity onto its confirmed insert', () => {
    let log = createLog<Task>();
    log = submit(appendIntent(log, edit(I1, A, 0, 1)), I1);
    log = applyServerResult(log, I1, { kind: 'ack', serverRevision: 1, rebaseSiblings: true });

    expect(findIntent(appendIntent(log, edit(I2, A, 0, 2)), I2)?.expectedRevision).toBe(1);
  });
});

// Superseded/abandoned rows and confirmed-below-base rows would accumulate in the durable `statebloom_intents`
// table: `emit`'s supersession and `abandonIntent` mark them terminal but do not remove them, and no other
// transition sweeps a confirmed intent whose base advanced by any means other than its own
// `applySync` call. `collectGarbage` is the pure selector the coordinator's `collectGarbage()` drains.
describe('collectGarbage', () => {
  const intentAt = (log: IntentLog<Task>, id: string) => findIntent(log, asIntentId(id));

  it('collects superseded rows (appendIntent marks terminal, never removes)', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = appendIntent(log, {
      id: asIntentId('i2'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'review' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 2,
    });
    expect(intentAt(log, 'i1')?.status).toBe('superseded');
    expect(collectGarbage(log)).toEqual([asIntentId('i1')]);
  });

  it('collects abandoned rows (abandonIntent marks terminal, never removes)', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    log = abandonIntent(log, asIntentId('i1'));
    expect(intentAt(log, 'i1')?.status).toBe('abandoned');
    expect(collectGarbage(log)).toEqual([asIntentId('i1')]);
  });

  it('collects a confirmed intent already at-or-below its entity base revision — the syncBase watermark', () => {
    // Simulates a confirmed intent whose base advanced by some means other than its own applySync
    // — applySync's own per-call GC never
    // swept it, so it would otherwise linger forever.
    let log = createLog<Task>({ tasks: { A: { value: { status: 'blocked' }, revision: 2 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    log = applyServerResult(log, asIntentId('i1'), {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    expect(intentAt(log, 'i1')?.status).toBe('confirmed');
    expect(collectGarbage(log)).toEqual([asIntentId('i1')]);

    // serverRevision strictly below base is also collectable.
    const below = createLog<Task>({ tasks: { A: { value: { status: 'blocked' }, revision: 5 } } });
    const withConfirmed: IntentLog<Task> = {
      ...below,
      intents: [
        {
          id: asIntentId('i2'),
          entityTable: 'tasks',
          entityId: A,
          change: { status: 'blocked' },
          op: 'update',
          expectedRevision: 1,
          auditLabel: 'x',
          status: 'confirmed',
          serverRevision: 2,
          createdAt: 1,
        },
      ],
    };
    expect(collectGarbage(withConfirmed)).toEqual([asIntentId('i2')]);
  });

  it('never collects queued, pending, confirmed-above-base, or rejected intents (handoff invariant)', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('queued'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'x' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    expect(collectGarbage(log)).toEqual([]);

    log = submit(log, asIntentId('queued'));
    expect(intentAt(log, 'queued')?.status).toBe('pending');
    expect(collectGarbage(log)).toEqual([]);

    log = applyServerResult(log, asIntentId('queued'), {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    expect(intentAt(log, 'queued')?.status).toBe('confirmed'); // base still rev 1 < serverRevision 2
    expect(collectGarbage(log)).toEqual([]);

    // A rejected intent (surfaced conflict) is never in the selector's output — clearConflict owns it.
    let rejectedLog = createLog<Task>({ tasks: { B: { value: { status: 'todo' }, revision: 1 } } });
    rejectedLog = appendIntent(rejectedLog, {
      id: asIntentId('rej'),
      entityTable: 'tasks',
      entityId: B,
      change: { status: 'x' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    rejectedLog = submit(rejectedLog, asIntentId('rej'));
    rejectedLog = applyServerResult(rejectedLog, asIntentId('rej'), {
      kind: 'conflict',
      serverRevision: 5,
      serverValue: { status: 'server' },
    });
    expect(intentAt(rejectedLog, 'rej')?.status).toBe('rejected');
    expect(collectGarbage(rejectedLog)).toEqual([]);
  });

  it('is idempotent and a no-op on an empty log', () => {
    expect(collectGarbage(createLog<Task>())).toEqual([]);
  });

  it('never collects a confirmed intent whose entity has no base row yet (still optimistic, not synced back)', () => {
    // No seeded base at all — the entity is only known through the (optimistically-applied)
    // intent itself, e.g. a create that has been ack'd but whose row hasn't landed via sync yet.
    // The `baseRevision !== undefined` guard in collectGarbage must keep this un-collected: without
    // a base row, the intent is still the only thing projecting a value for this entity.
    let log = createLog<Task>();
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'todo' },
      op: 'create',
      expectedRevision: 0,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    log = applyServerResult(log, asIntentId('i1'), {
      kind: 'ack',
      serverRevision: 1,
      rebaseSiblings: true,
    });
    expect(intentAt(log, 'i1')?.status).toBe('confirmed');
    expect(log.base.get(rowKey('tasks', A))).toBeUndefined();
    expect(collectGarbage(log)).toEqual([]);
  });
});

// Model-based invariant: whatever collectGarbage selects, removing exactly those ids from the log
// must never change what any entity projects to. This checks the handoff invariant structurally
// rather than by enumerating cases: it holds for any reachable log, built by any sequence of the
// real pure transitions above, over any of a small set of entities.
describe('collectGarbage — handoff invariant (property)', () => {
  type Action =
    | { readonly entity: 'A' | 'B'; readonly kind: 'create'; readonly status: string }
    | { readonly entity: 'A' | 'B'; readonly kind: 'submit' }
    | { readonly entity: 'A' | 'B'; readonly kind: 'ack'; readonly serverRevision: number }
    | { readonly entity: 'A' | 'B'; readonly kind: 'reject' }
    | { readonly entity: 'A' | 'B'; readonly kind: 'conflict'; readonly serverRevision: number }
    | { readonly entity: 'A' | 'B'; readonly kind: 'cancel' }
    | { readonly entity: 'A' | 'B'; readonly kind: 'sync'; readonly revision: number };

  const actionArb: fc.Arbitrary<Action> = fc.oneof(
    fc.record({
      kind: fc.constant('create' as const),
      entity: fc.constantFrom('A', 'B'),
      status: fc.string({ minLength: 1, maxLength: 5 }),
    }),
    fc.record({ kind: fc.constant('submit' as const), entity: fc.constantFrom('A', 'B') }),
    fc.record({
      kind: fc.constant('ack' as const),
      entity: fc.constantFrom('A', 'B'),
      serverRevision: fc.integer({ min: 1, max: 6 }),
    }),
    fc.record({ kind: fc.constant('reject' as const), entity: fc.constantFrom('A', 'B') }),
    fc.record({
      kind: fc.constant('conflict' as const),
      entity: fc.constantFrom('A', 'B'),
      serverRevision: fc.integer({ min: 1, max: 6 }),
    }),
    fc.record({ kind: fc.constant('cancel' as const), entity: fc.constantFrom('A', 'B') }),
    fc.record({
      kind: fc.constant('sync' as const),
      entity: fc.constantFrom('A', 'B'),
      revision: fc.integer({ min: 1, max: 6 }),
    })
  );

  // Builds a reachable log by replaying `actions` through the real pure transitions, tracking the
  // most-recently-created intent id per entity so submit/ack/reject/cancel act on a live id (as a
  // real caller, which always holds the id it just created/submitted, would).
  function buildLog(actions: ReadonlyArray<Action>): IntentLog<Task> {
    let log = createLog<Task>({
      tasks: {
        A: { value: { status: 'base' }, revision: 1 },
        B: { value: { status: 'base' }, revision: 1 },
      },
    });
    const current = new Map<'A' | 'B', IntentId>();
    let seq = 0;
    for (const action of actions) {
      const entityId = asEntityId(action.entity);
      switch (action.kind) {
        case 'create': {
          const id = asIntentId(`gen-${seq++}`);
          log = appendIntent(log, {
            id,
            entityTable: 'tasks',
            entityId,
            change: { status: action.status },
            op: 'update',
            expectedRevision: 1,
            auditLabel: 'x',
            createdAt: seq,
          });
          current.set(action.entity, id);
          break;
        }
        case 'submit': {
          const id = current.get(action.entity);
          if (id) log = submit(log, id);
          break;
        }
        case 'ack': {
          const id = current.get(action.entity);
          if (id)
            log = applyServerResult(log, id, {
              kind: 'ack',
              serverRevision: action.serverRevision,
              rebaseSiblings: true,
            });
          break;
        }
        case 'reject': {
          const id = current.get(action.entity);
          if (id) log = applyServerResult(log, id, { kind: 'reject' });
          break;
        }
        case 'conflict': {
          const id = current.get(action.entity);
          if (id)
            log = applyServerResult(log, id, {
              kind: 'conflict',
              serverRevision: action.serverRevision,
              serverValue: { status: 'srv' },
            });
          break;
        }
        case 'cancel': {
          const id = current.get(action.entity);
          if (id) log = abandonIntent(log, id);
          break;
        }
        case 'sync': {
          log = syncBase(
            log,
            'tasks',
            entityId,
            { status: `synced-${action.revision}` },
            action.revision
          );
          break;
        }
      }
    }
    return log;
  }

  it('removing exactly the collected ids never changes any entity projection', () => {
    fc.assert(
      fc.property(fc.array(actionArb, { minLength: 0, maxLength: 40 }), (actions) => {
        const log = buildLog(actions);
        const before = { A: project(log, 'tasks', A), B: project(log, 'tasks', B) };

        const garbage = new Set(collectGarbage(log));
        const pruned: IntentLog<Task> = {
          base: log.base,
          conflicts: log.conflicts,
          rejects: log.rejects,
          intents: log.intents.filter((it) => !garbage.has(it.id)),
        };
        const after = { A: project(pruned, 'tasks', A), B: project(pruned, 'tasks', B) };

        expect(after).toEqual(before);
        // Every remaining active overlay (queued/pending/confirmed-above-base) must still be present.
        for (const it of log.intents) {
          const overlays =
            it.status === 'queued' ||
            it.status === 'pending' ||
            (it.status === 'confirmed' &&
              it.serverRevision !== undefined &&
              (log.base.get(rowKey('tasks', it.entityId))?.revision ?? Number.NEGATIVE_INFINITY) <
                it.serverRevision);
          if (overlays) expect(garbage.has(it.id)).toBe(false);
        }
        // Every rejected intent (a plain reject or a surfaced conflict) is never touched by GC.
        for (const it of log.intents) {
          if (it.status === 'rejected') expect(garbage.has(it.id)).toBe(false);
        }
      })
    );
  });
});

// A non-409 reject (400/422/500) is recorded as an IntentReject so the projected value's
// revert-to-base is an observable signal (parallel to how a 409 records a conflict).
describe('rejects', () => {
  const I1 = asIntentId('i1');
  const mkPendingLog = (): IntentLog<Task> => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: I1,
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 1,
    });
    return submit(log, I1);
  };

  it('records an IntentReject on a plain reject while project() still reverts to base (signaled, not silent)', () => {
    const log = applyServerResult(mkPendingLog(), I1, { kind: 'reject' });

    // The revert is recorded, not silent.
    expect(log.rejects).toHaveLength(1);
    expect(log.rejects[0]).toEqual({
      intentId: I1,
      entityTable: 'tasks',
      entityId: A,
      op: 'update',
      change: { status: 'blocked' },
      auditLabel: 'task.status.update',
    });
    // The intent is terminal (rejected)…
    expect(findIntent(log, I1)?.status).toBe('rejected');
    // …and the projection still reverts to base, with the revert signaled via log.rejects.
    expect(project(log, 'tasks', A)).toMatchObject({
      value: { status: 'todo' },
      optimistic: false,
    });
  });

  it('a conflict verdict records a conflict, NOT a reject', () => {
    const log = applyServerResult(mkPendingLog(), I1, {
      kind: 'conflict',
      serverRevision: 5,
      serverValue: { status: 'active' },
    });
    expect(log.conflicts).toHaveLength(1);
    expect(log.rejects).toHaveLength(0);
  });

  it('acknowledgeReject drops the reject AND garbage-collects its rejected intent', () => {
    const rejected = applyServerResult(mkPendingLog(), I1, { kind: 'reject' });
    const acked = acknowledgeReject(rejected, I1);

    expect(acked.rejects).toHaveLength(0);
    expect(findIntent(acked, I1)).toBeUndefined();
  });

  it('acknowledgeReject is a no-op (same identity) for an unknown id', () => {
    const rejected = applyServerResult(mkPendingLog(), I1, { kind: 'reject' });
    expect(acknowledgeReject(rejected, asIntentId('nope'))).toBe(rejected);
  });

  it('a retry verdict (load shed) reverts pending -> queued, NOT rejected, and records neither a conflict nor a reject', () => {
    const log = applyServerResult(mkPendingLog(), I1, { kind: 'retry', retryAfterMs: 2000 });

    expect(findIntent(log, I1)?.status).toBe('queued');
    expect(log.rejects).toHaveLength(0);
    expect(log.conflicts).toHaveLength(0);
    // The optimistic overlay is preserved — a queued intent still overlays base (I1's invariant).
    expect(project(log, 'tasks', A)).toMatchObject({
      value: { status: 'blocked' },
      optimistic: true,
    });
  });

  it('a retry verdict for a non-pending (already terminal) intent is a no-op', () => {
    const acked = applyServerResult(mkPendingLog(), I1, {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    const result = applyServerResult(acked, I1, { kind: 'retry', retryAfterMs: 2000 });
    expect(result).toBe(acked);
  });
});

// syncBaseBatch reconciles a whole batch against one copy of the base map. Copying the entire map
// per row would cost O(current size) per row, O(n²) to ingest a table of n rows one row at a time.
describe('syncBaseBatch', () => {
  it('applying entries one-by-one via syncBase vs. all at once via syncBaseBatch yields identical base state', () => {
    const initial = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    const entries = [
      { entityTable: 'tasks', entityId: B, value: { status: 'blocked' }, revision: 1 },
      { entityTable: 'tasks', entityId: asEntityId('C'), value: { status: 'active' }, revision: 3 },
      { entityTable: 'tasks', entityId: A, value: { status: 'review' }, revision: 2 },
    ];

    let sequential = initial;
    for (const e of entries)
      sequential = syncBase(sequential, 'tasks', e.entityId, e.value, e.revision);

    const batched = syncBaseBatch(initial, entries);

    expect([...batched.base.entries()]).toEqual(
      expect.arrayContaining([...sequential.base.entries()])
    );
    expect(batched.base.size).toBe(sequential.base.size);
    expect(batched.intents).toEqual(sequential.intents);
  });

  it('GCs a confirmed intent whose serverRevision lands within the SAME batch (handoff)', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'x',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    log = applyServerResult(log, asIntentId('i1'), {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    expect(findIntent(log, asIntentId('i1'))?.status).toBe('confirmed');

    const batched = syncBaseBatch(log, [
      { entityTable: 'tasks', entityId: B, value: { status: 'x' }, revision: 1 },
      { entityTable: 'tasks', entityId: A, value: { status: 'blocked' }, revision: 2 },
    ]);

    expect(findIntent(batched, asIntentId('i1'))).toBeUndefined(); // GC'd on handoff
    expect(val(batched, A)).toBe('blocked');
  });

  it('reconciles a large batch against an already-large base in a fraction of a second (no O(n²) reconciliation)', () => {
    const initialEntries = Object.fromEntries(
      Array.from({ length: 20_000 }, (_, i) => [
        `existing-${i}`,
        { value: { status: 'todo' }, revision: 1 },
      ])
    );
    const log = createLog<Task>({ tasks: initialEntries });
    const newEntries = Array.from({ length: 20_000 }, (_, i) => ({
      entityTable: 'tasks',
      entityId: asEntityId(`fresh-${i}`),
      value: { status: 'active' },
      revision: 1,
    }));

    const start = performance.now();
    const result = syncBaseBatch(log, newEntries);
    const elapsedMs = performance.now() - start;

    expect(result.base.size).toBe(40_000);
    // Copying a ~20-40k-entry map once per row, 20,000 times, would take many seconds (each copy is
    // O(current size)); a single-copy batch stays well under 500ms even on a loaded/shared machine.
    expect(elapsedMs).toBeLessThan(500);
  });
});

// Delivery is not ordered per entity (a snapshot applied after a newer stream event, an
// at-least-once replay, one batch carrying an entity twice newest-first). Base adoption and
// confirmed-intent GC must both follow the highest revision, or the two disagree.
describe('syncBaseBatch and rows that arrive out of revision order', () => {
  it('never replaces a newer base row with an older revision', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'new' }, revision: 5 } } });
    log = syncBaseBatch(log, [
      { entityTable: 'tasks', entityId: A, value: { status: 'old' }, revision: 3 },
    ]);
    expect(log.base.get(rowKey('tasks', A))).toMatchObject({
      value: { status: 'new' },
      revision: 5,
    });
  });

  it('keeps the confirmed value on screen when one batch carries the entity newest-first', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    log = appendIntent(log, {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'done' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 1,
    });
    log = submit(log, asIntentId('i1'));
    log = applyServerResult(log, asIntentId('i1'), {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    expect(val(log, A)).toBe('done'); // control: the confirmed overlay shows
    log = syncBaseBatch(log, [
      { entityTable: 'tasks', entityId: A, value: { status: 'done' }, revision: 2 },
      { entityTable: 'tasks', entityId: A, value: { status: 'todo' }, revision: 1 },
    ]);
    expect(val(log, A)).toBe('done');
    expect(log.base.get(rowKey('tasks', A))?.revision).toBe(2);
  });

  it('adopts a re-delivery at the same revision', () => {
    let log = createLog<Task>({ tasks: { A: { value: { status: 'stale copy' }, revision: 4 } } });
    log = syncBaseBatch(log, [
      { entityTable: 'tasks', entityId: A, value: { status: 'fresh copy' }, revision: 4 },
    ]);
    expect(log.base.get(rowKey('tasks', A))).toMatchObject({
      value: { status: 'fresh copy' },
      revision: 4,
    });
    log = syncBaseBatch(log, [
      { entityTable: 'tasks', entityId: A, value: { status: 'first' }, revision: 4 },
      { entityTable: 'tasks', entityId: A, value: { status: 'second' }, revision: 4 },
    ]);
    expect(val(log, A)).toBe('second');
  });
});

// A hard delete in the feed means the row is gone: the base row goes, and so does every confirmed
// intent of the entity, whose handoff row will never arrive. Writes the server has not answered stay.
describe('syncBaseBatch and a hard delete', () => {
  /** A confirmed create of A (no base yet), a confirmed edit of B, and a queued edit of B. */
  const log = (): IntentLog<Task> => {
    let next = createLog<Task>({ tasks: { B: { value: { status: 'todo' }, revision: 1 } } });
    const write = (id: string, entityId: typeof A, expectedRevision: number, createdAt: number) => {
      next = appendIntent(next, {
        id: asIntentId(id),
        entityTable: 'tasks',
        entityId,
        change: { status: id },
        op: expectedRevision === 0 ? 'create' : 'update',
        expectedRevision,
        auditLabel: 'task.status.update',
        createdAt,
      });
    };
    write('createA', A, 0, 1);
    write('editB', B, 1, 2);
    next = submit(submit(next, asIntentId('createA')), asIntentId('editB'));
    next = applyServerResult(next, asIntentId('createA'), {
      kind: 'ack',
      serverRevision: 1,
      rebaseSiblings: true,
    });
    next = applyServerResult(next, asIntentId('editB'), {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    write('queuedB', B, 2, 3);
    return next;
  };
  const ids = (l: IntentLog<Task>) => l.intents.map((it) => it.id);

  it('collects the confirmed intents of a deleted entity, with or without a base row', () => {
    const synced = syncBaseBatch(log(), [
      { entityTable: 'tasks', entityId: A, deleted: true },
      { entityTable: 'tasks', entityId: B, deleted: true },
    ]);
    expect(ids(synced)).toEqual(['queuedB']);
    expect(synced.base.has(rowKey('tasks', B))).toBe(false);
    expect(project(synced, 'tasks', A)).toBeUndefined();
  });

  it('a row after the delete re-creates the entity, whose confirmed intents go with the old row', () => {
    const synced = syncBaseBatch(log(), [
      { entityTable: 'tasks', entityId: A, deleted: true },
      { entityTable: 'tasks', entityId: A, value: { status: 'createA' }, revision: 1 },
      { entityTable: 'tasks', entityId: B, value: { status: 'editB' }, revision: 2 },
      { entityTable: 'tasks', entityId: B, deleted: true },
    ]);
    expect(ids(synced)).toEqual(['queuedB']);
    expect(synced.base.get(rowKey('tasks', A))?.revision).toBe(1);

    const recreated = syncBaseBatch(log(), [
      { entityTable: 'tasks', entityId: A, deleted: true },
      { entityTable: 'tasks', entityId: A, value: { status: 'recreated' }, revision: 1 },
    ]);
    expect(recreated.base.get(rowKey('tasks', A))?.revision).toBe(1);
    expect(ids(recreated)).toEqual(['editB', 'queuedB']);

    // Also when the new row is at a lower revision than they are.
    const restarted = syncBaseBatch(log(), [
      { entityTable: 'tasks', entityId: B, deleted: true },
      { entityTable: 'tasks', entityId: B, value: { status: 'recreated' }, revision: 1 },
    ]);
    expect(ids(restarted)).toEqual(['createA', 'queuedB']);
  });
});

// A write to an entity whose insert (`expectedRevision` 0, no base) the server has not acknowledged
// has no row to land on. It must neither replace the insert (a queued create + update would become
// a lone PATCH of a missing task) nor be sent before it, and if the insert is refused it must be
// rejected visibly rather than PATCH a row that never existed.
describe('writes behind an unacknowledged insert', () => {
  const INSERT = asIntentId('insert');
  const U1 = asIntentId('u1');
  const U2 = asIntentId('u2');
  const statusOf = (log: IntentLog<Task>, id: IntentId) => findIntent(log, id)?.status;
  const insert = (log: IntentLog<Task>) =>
    appendIntent(log, {
      id: INSERT,
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'todo' },
      op: 'create',
      expectedRevision: 0,
      auditLabel: 'task.create',
      createdAt: 1,
    });
  const update = (log: IntentLog<Task>, id: IntentId, status: string, createdAt: number) =>
    appendIntent(log, {
      id,
      entityTable: 'tasks',
      entityId: A,
      change: { status },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt,
    });

  it('an update does not supersede a queued insert; it queues behind it, and later updates still supersede it', () => {
    let log = insert(createLog<Task>());
    expect(supersededBy(log, rowKey('tasks', A), 'update')).toEqual([]);
    log = update(log, U1, 'in_progress', 2);
    expect(statusOf(log, INSERT)).toBe('queued');
    expect(statusOf(log, U1)).toBe('queued');

    // Last-writer-wins among the updates behind the insert is unchanged.
    expect(supersededBy(log, rowKey('tasks', A), 'update')).toEqual([U1]);
    log = update(log, U2, 'done', 3);
    expect(statusOf(log, INSERT)).toBe('queued');
    expect(statusOf(log, U1)).toBe('superseded');
    expect(statusOf(log, U2)).toBe('queued');
  });

  it('a second insert for the entity still supersedes a queued insert (last writer wins)', () => {
    const log = insert(createLog<Task>());
    expect(supersededBy(log, rowKey('tasks', A), 'create')).toEqual([INSERT]);
  });

  it('holds the update queued while the insert is queued or in flight, and releases it on the insert ack', () => {
    let log = update(insert(createLog<Task>()), U1, 'in_progress', 2);
    expect(awaitsInsert(log, U1)).toBe(true);
    expect(awaitsInsert(log, INSERT)).toBe(false);
    expect(statusOf(submit(log, U1), U1)).toBe('queued');

    log = submit(log, INSERT);
    expect(statusOf(log, INSERT)).toBe('pending');
    expect(awaitsInsert(log, U1)).toBe(true);
    expect(statusOf(submit(log, U1), U1)).toBe('queued');

    log = applyServerResult(log, INSERT, { kind: 'ack', serverRevision: 1, rebaseSiblings: true });
    expect(awaitsInsert(log, U1)).toBe(false);
    log = submit(log, U1);
    expect(statusOf(log, U1)).toBe('pending');
  });

  it('an insert ack at a later revision rebases the held update onto it', () => {
    let log = submit(update(insert(createLog<Task>()), U1, 'in_progress', 2), INSERT);
    log = applyServerResult(log, INSERT, { kind: 'ack', serverRevision: 3, rebaseSiblings: true });
    expect(findIntent(log, U1)?.expectedRevision).toBe(3);
  });

  it('holds them and keeps the insert when a row has synced, which another client may have made', () => {
    let log = update(insert(createLog<Task>()), U1, 'in_progress', 2);
    log = syncBase(log, 'tasks', A, { status: 'theirs' }, 1);
    expect(awaitsInsert(log, U1)).toBe(true);
    // It writes every key the insert does.
    log = update(log, U2, 'done', 3);
    expect(statusOf(log, INSERT)).toBe('queued');

    log = applyServerResult(submit(log, INSERT), INSERT, { kind: 'reject' });
    expect(log.rejects.map((r) => r.intentId)).toEqual([INSERT]);
    expect(log.conflicts).toMatchObject([
      { intentId: U2, serverRevision: 1, serverValue: { status: 'theirs' } },
    ]);
    expect(project(log, 'tasks', A)).toEqual({
      optimistic: false,
      revision: 1,
      value: { status: 'theirs' },
    });
  });

  it('a rejected insert rejects the updates held behind it, each recorded as a reject', () => {
    let log = submit(update(insert(createLog<Task>()), U1, 'in_progress', 2), INSERT);
    log = applyServerResult(log, INSERT, { kind: 'reject' });

    expect(statusOf(log, INSERT)).toBe('rejected');
    expect(statusOf(log, U1)).toBe('rejected');
    expect(log.rejects.map((r) => r.intentId)).toEqual([INSERT, U1]);
    expect(log.rejects[1]).toMatchObject({
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'in_progress' },
      auditLabel: 'task.status.update',
    });
    expect(project(log, 'tasks', A)).toBeUndefined();
  });

  it('a conflicted insert records its conflict, and one of each update held behind it', () => {
    let log = submit(update(insert(createLog<Task>()), U1, 'in_progress', 2), INSERT);
    log = applyServerResult(log, INSERT, {
      kind: 'conflict',
      serverRevision: 4,
      serverValue: { status: 'srv' },
    });

    expect(log.conflicts.map((c) => [c.intentId, c.serverRevision, c.serverValue.status])).toEqual([
      [INSERT, 4, 'srv'],
      [U1, 4, 'srv'],
    ]);
    expect(statusOf(log, U1)).toBe('rejected');
    expect(log.rejects).toEqual([]);
  });

  it('a retried insert keeps the updates held behind it queued', () => {
    let log = submit(update(insert(createLog<Task>()), U1, 'in_progress', 2), INSERT);
    log = applyServerResult(log, INSERT, { kind: 'retry', retryAfterMs: 1000 });
    expect(statusOf(log, INSERT)).toBe('queued');
    expect(statusOf(log, U1)).toBe('queued');
    expect(awaitsInsert(log, U1)).toBe(true);
  });
});

describe('a write behind another write to its entity still in flight', () => {
  const B = asEntityId('B');
  const write = (log: IntentLog<Task>, id: string, entityId: typeof A, createdAt: number) =>
    appendIntent(log, {
      id: asIntentId(id),
      entityTable: 'tasks',
      entityId,
      change: { status: id },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt,
    });
  const seed = () =>
    createLog<Task>({
      tasks: {
        A: { value: { status: 'todo' }, revision: 1 },
        B: { value: { status: 'todo' }, revision: 1 },
      },
    });

  it('holds a queued write while its entity has a pending one; other entities are not held', () => {
    let log = submit(write(seed(), 'a1', A, 1), asIntentId('a1'));
    log = write(write(log, 'a2', A, 2), 'b1', B, 3);

    expect(awaitsInFlight(log, asIntentId('a2'))).toBe(true);
    expect(submit(log, asIntentId('a2'))).toBe(log); // a no-op: a2 stays queued
    expect(awaitsInFlight(log, asIntentId('b1'))).toBe(false);
    const otherEntity = submit(log, asIntentId('b1'));
    expect(findIntent(otherEntity, asIntentId('b1'))?.status).toBe('pending'); //

    log = applyServerResult(log, asIntentId('a1'), {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    expect(awaitsInFlight(log, asIntentId('a2'))).toBe(false);
    log = submit(log, asIntentId('a2'));
    expect(findIntent(log, asIntentId('a2'))).toMatchObject({
      status: 'pending',
      expectedRevision: 2,
    });
  });
});

// With no base, an entity's projected row is its insert; a later write overlays that the way
// a write overlays a synced base, so the projection keeps the insert's columns the write does not
// touch. Mirrors the SQL overlay's create branch (`entity-overlay.ts`).
describe('project for an entity whose insert is unacknowledged', () => {
  interface Row {
    status: string;
    title: string;
  }
  const insertSpec = {
    id: asIntentId('insert'),
    entityTable: 'tasks',
    entityId: A,
    change: { status: 'todo', title: 'New task' },
    op: 'create' as const,
    expectedRevision: 0,
    auditLabel: 'task.create',
    createdAt: 1,
  };
  const updateSpec = (id: string, change: Partial<Row>, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId: A,
    change,
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.update',
    createdAt,
  });

  it("layers a held update over the insert's change", () => {
    let log = appendIntent(createLog<Row>(), insertSpec);
    log = appendIntent(log, updateSpec('u1', { status: 'in_progress' }, 2));
    expect(project(log, 'tasks', A)).toEqual({
      value: { status: 'in_progress', title: 'New task' },
      revision: 1, // the first stored revision, not the create sentinel 0
      optimistic: true,
    });
  });

  it('keeps layering after the insert confirms and before it syncs; the most recent write wins', () => {
    let log = submit(appendIntent(createLog<Row>(), insertSpec), asIntentId('insert'));
    log = appendIntent(log, updateSpec('u1', { status: 'in_progress' }, 2));
    log = applyServerResult(log, asIntentId('insert'), {
      kind: 'ack',
      serverRevision: 1,
      rebaseSiblings: true,
    });
    log = submit(log, asIntentId('u1'));
    log = appendIntent(log, updateSpec('u2', { status: 'done' }, 3));
    expect(project(log, 'tasks', A)?.value).toEqual({ status: 'done', title: 'New task' });
  });

  it('a refused insert leaves nothing to project', () => {
    let log = submit(appendIntent(createLog<Row>(), insertSpec), asIntentId('insert'));
    log = appendIntent(log, updateSpec('u1', { status: 'in_progress' }, 2));
    log = applyServerResult(log, asIntentId('insert'), { kind: 'reject' });
    expect(project(log, 'tasks', A)).toBeUndefined();
  });
});

// A queued intent is superseded only when the newer change overwrites every key it writes;
// otherwise both stay queued and are sent in order. Superseding every queued intent for the entity
// would keep only the last group of a bulk edit that emits one intent per field group (same
// `expectedRevision`), and an offline edit would be erased by the next edit of a different field.
// They are never merged, so each keeps its own revision, label and verdict.
describe('queued intents that write different fields', () => {
  interface Row {
    assignee: string | null;
    checkpoint: string | null;
    status: string;
    title: string;
  }
  const base: Row = { title: 'Old', status: 'backlog', assignee: 'ann', checkpoint: null };
  const spec = (id: string, change: Partial<Row>, createdAt: number, expectedRevision = 3) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId: A,
    change,
    op: expectedRevision === 0 ? ('create' as const) : ('update' as const),
    expectedRevision,
    auditLabel: 'task.bulk.update',
    createdAt,
  });
  const statusOf = (log: IntentLog<Row>, id: string) => findIntent(log, asIntentId(id))?.status;
  const seed = (revision = 3) => createLog<Row>({ tasks: { A: { value: base, revision } } });

  it('keeps every field group of a bulk edit queued and projects them all', () => {
    let log = appendIntent(seed(), spec('status', { status: 'todo' }, 1));
    log = appendIntent(log, spec('assignee', { assignee: null }, 2));
    log = appendIntent(log, spec('checkpoint', { checkpoint: '2026-12-01' }, 3));

    expect(['status', 'assignee', 'checkpoint'].map((id) => statusOf(log, id))).toEqual([
      'queued',
      'queued',
      'queued',
    ]);
    expect(project(log, 'tasks', A)?.value).toEqual({
      title: 'Old',
      status: 'todo',
      assignee: null,
      checkpoint: '2026-12-01',
    });
    // Each one is still submittable, in log order, one on the wire at a time: the next is
    // held until the one before it settles, and its ack rebases the next onto the revision it made.
    let revision = 3;
    for (const id of ['status', 'assignee', 'checkpoint']) {
      log = submit(log, asIntentId(id));
      expect(statusOf(log, id)).toBe('pending');
      expect(findIntent(log, asIntentId(id))?.expectedRevision).toBe(revision);
      revision += 1;
      log = applyServerResult(log, asIntentId(id), {
        kind: 'ack',
        serverRevision: revision,
        rebaseSiblings: true,
      });
    }
    expect(['status', 'assignee', 'checkpoint'].map((id) => statusOf(log, id))).toEqual([
      'confirmed',
      'confirmed',
      'confirmed',
    ]);
  });

  it('supersededBy leaves a queued intent whose keys the newer change does not cover', () => {
    const log = appendIntent(seed(), spec('status', { status: 'todo' }, 1));
    expect(supersededBy(log, rowKey('tasks', A), 'update', { assignee: null })).toEqual([]);
    expect(supersededBy(log, rowKey('tasks', A), 'update', { status: 'done' })).toEqual([
      asIntentId('status'),
    ]);
  });

  it('same-field writes are still last-writer-wins; a covering change supersedes a wider-field-free one', () => {
    let log = appendIntent(seed(), spec('i1', { status: 'todo' }, 1));
    log = appendIntent(log, spec('i2', { status: 'done' }, 2));
    expect(statusOf(log, 'i1')).toBe('superseded');
    expect(statusOf(log, 'i2')).toBe('queued');
    expect(project(log, 'tasks', A)?.value.status).toBe('done');
  });

  it('a newer change supersedes an older one only when it covers ALL the older keys', () => {
    let log = appendIntent(seed(), spec('wide', { status: 'todo', assignee: null }, 1));
    // Overwrites status but not assignee: the assignee edit would be lost if `wide` were dropped.
    log = appendIntent(log, spec('narrow', { status: 'done' }, 2));
    expect(statusOf(log, 'wide')).toBe('queued');
    expect(project(log, 'tasks', A)?.value).toMatchObject({ status: 'done', assignee: null });
    // Now a change that covers both keys of `wide` supersedes it (and `narrow`, whose key it covers).
    log = appendIntent(log, spec('all', { status: 'review', assignee: 'bob', title: 'T' }, 3));
    expect(statusOf(log, 'wide')).toBe('superseded');
    expect(statusOf(log, 'narrow')).toBe('superseded');
    expect(statusOf(log, 'all')).toBe('queued');
  });

  it('an omitted change keeps the whole-entity rule: it supersedes every queued intent', () => {
    let log = appendIntent(seed(), spec('i1', { status: 'todo' }, 1));
    log = appendIntent(log, spec('i2', { assignee: null }, 2));
    expect(supersededBy(log, rowKey('tasks', A), 'update')).toEqual([
      asIntentId('i1'),
      asIntentId('i2'),
    ]);
  });

  it("updates behind an insert don't replace it; a second insert replaces it and what it covers", () => {
    const insertSpec = {
      ...spec('insert', { title: 'New', status: 'todo' }, 1, 0),
      auditLabel: 'task.create',
    };
    let log = appendIntent(createLog<Row>(), insertSpec);
    log = appendIntent(log, spec('u1', { assignee: 'ann' }, 2, 1));
    expect(statusOf(log, 'insert')).toBe('queued');
    expect(statusOf(log, 'u1')).toBe('queued');
    expect(awaitsInsert(log, asIntentId('u1'))).toBe(true);
    expect(supersededBy(log, rowKey('tasks', A), 'create', { title: 'Again' })).toEqual([
      asIntentId('insert'),
    ]);
    expect(supersededBy(log, rowKey('tasks', A), 'create', { assignee: null })).toEqual([
      asIntentId('insert'),
      asIntentId('u1'),
    ]);
  });

  it('a later field edit after the ack rebase is still sent at the produced revision', () => {
    let log = appendIntent(seed(), spec('t', { title: 'New' }, 1));
    log = submit(log, asIntentId('t'));
    log = applyServerResult(log, asIntentId('t'), {
      kind: 'ack',
      serverRevision: 4,
      rebaseSiblings: true,
    });
    log = appendIntent(log, spec('s', { status: 'todo' }, 2));
    expect(statusOf(log, 't')).toBe('confirmed');
    expect(findIntent(log, asIntentId('s'))?.expectedRevision).toBe(4);
  });

  it('an ack of the first queued sibling rebases the other onto the revision it produced', () => {
    let log = appendIntent(seed(), spec('status', { status: 'todo' }, 1));
    log = appendIntent(log, spec('assignee', { assignee: null }, 2));
    log = submit(log, asIntentId('status'));
    log = applyServerResult(log, asIntentId('status'), {
      kind: 'ack',
      serverRevision: 4,
      rebaseSiblings: true,
    });
    expect(findIntent(log, asIntentId('assignee'))?.expectedRevision).toBe(4);
  });

  it('intents at different base revisions are never merged: a foreign write stays visible', () => {
    // `title` was written at revision 3, then a foreign write moved the server to revision 4 and the
    // base synced before the user edited `status`.
    let log = appendIntent(seed(3), spec('title', { title: 'Mine' }, 1, 3));
    log = syncBase(log, 'tasks', A, { ...base, title: 'Theirs' }, 4);
    log = appendIntent(log, spec('status', { status: 'todo' }, 2, 4));

    // Both survive as separate intents with their own revisions: nothing was folded into the newer
    // intent (which would be sent at revision 4 and overwrite the foreign title).
    expect(statusOf(log, 'title')).toBe('queued');
    expect(findIntent(log, asIntentId('title'))).toMatchObject({
      change: { title: 'Mine' },
      expectedRevision: 3,
    });
    expect(findIntent(log, asIntentId('status'))).toMatchObject({
      change: { status: 'todo' },
      expectedRevision: 4,
    });

    // The server answers the older write with a conflict on the foreign write; it is surfaced.
    log = submit(log, asIntentId('title'));
    log = applyServerResult(log, asIntentId('title'), {
      kind: 'conflict',
      serverRevision: 4,
      serverValue: { ...base, title: 'Theirs' },
    });
    expect(log.conflicts.map((c) => c.intentId)).toEqual([asIntentId('title')]);
    expect(log.conflicts[0]?.serverValue.title).toBe('Theirs');
  });

  it('a newer change at a different revision that covers the older keys still supersedes it (same-field last-writer-wins)', () => {
    let log = appendIntent(seed(3), spec('old', { status: 'todo' }, 1, 3));
    log = syncBase(log, 'tasks', A, { ...base, status: 'blocked' }, 4);
    log = appendIntent(log, spec('new', { status: 'done' }, 2, 4));
    expect(statusOf(log, 'old')).toBe('superseded');
    expect(statusOf(log, 'new')).toBe('queued');
  });
});

// Every overlaying intent applies in `createdAt` order. Applying only the newest would, with `{title}` in
// flight or confirmed and `{status}` queued after it, revert the title to its base value until sync
// caught up (a flicker, I1).
describe('layered overlaying intents', () => {
  interface Row {
    status: string;
    title: string;
  }
  const spec = (id: string, change: Partial<Row>, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId: A,
    change,
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.update',
    createdAt,
  });
  const seed = () =>
    createLog<Row>({ tasks: { A: { value: { title: 'Old', status: 'todo' }, revision: 1 } } });

  it('projects a pending field and a later queued field together', () => {
    let log = submit(appendIntent(seed(), spec('title', { title: 'New' }, 1)), asIntentId('title'));
    log = appendIntent(log, spec('status', { status: 'done' }, 2));
    expect(project(log, 'tasks', A)?.value).toEqual({ title: 'New', status: 'done' });
  });

  it('keeps projecting a confirmed field until the base reaches its serverRevision', () => {
    let log = submit(appendIntent(seed(), spec('title', { title: 'New' }, 1)), asIntentId('title'));
    log = appendIntent(log, spec('status', { status: 'done' }, 2));
    log = applyServerResult(log, asIntentId('title'), {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    expect(project(log, 'tasks', A)?.value).toEqual({ title: 'New', status: 'done' });

    // Base catches up to the title write only: the title now comes from base; status still overlays.
    log = syncBase(log, 'tasks', A, { title: 'New', status: 'todo' }, 2);
    expect(findIntent(log, asIntentId('title'))).toBeUndefined();
    expect(project(log, 'tasks', A)?.value).toEqual({ title: 'New', status: 'done' });
  });

  it('a confirmed intent stops overlaying individually once base reaches its own revision', () => {
    let log = appendIntent(seed(), spec('title', { title: 'Mine' }, 1));
    log = submit(log, asIntentId('title'));
    log = applyServerResult(log, asIntentId('title'), {
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });
    log = appendIntent(log, spec('status', { status: 'done' }, 2));
    log = submit(log, asIntentId('status'));
    log = applyServerResult(log, asIntentId('status'), {
      kind: 'ack',
      serverRevision: 3,
      rebaseSiblings: true,
    });
    // Base is at revision 2 (a foreign title change was synced at 2): `title` (rev 2) is reflected
    // and must not overlay it again; `status` (rev 3) still overlays.
    log = {
      ...log,
      base: createLog<Row>({
        tasks: { A: { value: { title: 'Theirs', status: 'todo' }, revision: 2 } },
      }).base,
    };
    expect(project(log, 'tasks', A)?.value).toEqual({ title: 'Theirs', status: 'done' });
  });

  it('the newest write to a shared field wins when intents layer', () => {
    let log = submit(
      appendIntent(seed(), spec('a', { title: 'A', status: 'done' }, 1)),
      asIntentId('a')
    );
    log = appendIntent(log, spec('b', { title: 'B' }, 2));
    expect(project(log, 'tasks', A)?.value).toEqual({ title: 'B', status: 'done' });
  });

  it('rejected, superseded and abandoned intents never overlay', () => {
    let log = appendIntent(seed(), spec('rej', { title: 'Rejected' }, 1));
    log = submit(log, asIntentId('rej'));
    log = applyServerResult(log, asIntentId('rej'), { kind: 'reject' });
    log = appendIntent(log, spec('abn', { status: 'abandoned' }, 2));
    log = abandonIntent(log, asIntentId('abn'));
    expect(project(log, 'tasks', A)).toEqual({
      value: { title: 'Old', status: 'todo' },
      revision: 1,
      optimistic: false,
    });
  });
});

// `createdAt` is strictly increasing per log, so log order and the SQL overlay's `(created_at, id)` order
// are the same order by construction. An append at or before the newest `createdAt` is bumped by the
// smallest unit (1 ms); a later clock reading is kept as given.
describe('appendIntent keeps createdAt strictly increasing', () => {
  const spec = (id: string, createdAt: number, entityId = A) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId,
    change: { status: id },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt,
  });
  const seed = () =>
    createLog<Task>({
      tasks: {
        A: { value: { status: 'todo' }, revision: 1 },
        B: { value: { status: 'todo' }, revision: 1 },
      },
    });
  const tsOf = (log: IntentLog<Task>) => log.intents.map((it) => it.createdAt);

  it('bumps an equal or older createdAt past the newest one in the log, any entity', () => {
    let log = submit(appendIntent(seed(), spec('a', 5)), asIntentId('a'));
    log = appendIntent(log, spec('b', 5));
    log = appendIntent(log, spec('c', 3, B));
    expect(tsOf(log)).toEqual([5, 6, 7]);
  });

  it('keeps a createdAt that is already newer', () => {
    let log = appendIntent(seed(), spec('a', 5));
    log = appendIntent(log, spec('b', 9, B));
    expect(tsOf(log)).toEqual([5, 9]);
  });

  it('equal-ts writes fold in emit order, the later one on top', () => {
    let log = submit(appendIntent(seed(), spec('z', 5)), asIntentId('z'));
    log = appendIntent(log, spec('a', 5));
    expect(val(log)).toBe('a');
  });
});

// The create signal is `op` alone, in `project` as in the SQL overlay. An
// entity with no synced base and no overlaying insert has no row to overlay, whatever the label.
describe('project with no base and no insert', () => {
  it('a base-less write that is not an insert projects nothing', () => {
    const log = appendIntent(createLog<Task>(), {
      id: asIntentId('e'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'done' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.create',
      createdAt: 1,
    });
    expect(project(log, 'tasks', A)).toBeUndefined();
  });

  it('a base-less insert projects its change whatever its label', () => {
    const log = appendIntent(createLog<Task>(), {
      id: asIntentId('e'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'done' },
      op: 'create',
      expectedRevision: 0,
      auditLabel: 'task.status.update',
      createdAt: 1,
    });
    expect(project(log, 'tasks', A)).toEqual({
      value: { status: 'done' },
      revision: 1,
      optimistic: true,
    });
  });
});
