// Tests for the write-path coordinator: the full loop of command, intent, server, sync-back and
// GC, driven through fake ports so the wiring logic is verified headless.

import { describe, expect, it, vi } from 'vitest';
import { scaledTimeout } from '../test/timeout-scale.js';
import { flushAsync } from '../test/wait.js';
import { asEntityId, asIntentId, asWorkspaceId, type IntentId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import {
  abandonIntent,
  appendIntent,
  createLog,
  type IntentLog,
  type ServerResult,
} from './machine.js';
import { rowKey } from '../id-key.js';
import { describeWrite, insertedBy, statusWritten, writeStatuses } from '../test/intent-writes.js';
import type { IntentPersistence } from './store.js';
import {
  createWritePathCoordinator,
  internalsOf,
  isSemanticAuditLabel,
  type IntentSubmitPort,
  type SyncState,
  type WritePathCoordinator,
} from './coordinator.js';
import {
  createHttpIntentSubmitPort,
  createSyncBackSink,
  type EntityMutationAdapter,
  type MutationSender,
} from './bindings.js';

interface Task {
  note?: string;
  status: string;
}
const A = asEntityId('A');
// A coordinator serves exactly one workspace. Every construction below shares this one;
// only the revocation suite, which is about workspace matching, uses distinct ids.
const TEST_WS = asWorkspaceId('11111111-1111-1111-1111-111111111111');
const base = () => createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });

// Records every durable write as a compact string so the persisted lifecycle is assertable.
function fakePersistence(): { ops: string[]; persistence: IntentPersistence<Task> } {
  const ops: string[] = [];
  return {
    ops,
    persistence: {
      async write(changes) {
        ops.push(describeWrite(changes));
      },
    },
  };
}

const portReturning = (result: ServerResult<Task>): IntentSubmitPort<Task> => ({
  submit: vi.fn(async () => result),
});

/**
 * A submit port that records every call into the same `ops` array as {@link fakePersistence}, so
 * the durable writes and the server calls read as one ordered sequence, which is what makes an
 * interleaving assertion possible at all (a duplicate submit is invisible in a persistence-only
 * recorder). `respond` decides each call's verdict and may return a pending promise to park the
 * flush mid-await. Shared by the overlapping-flush and emit-while-pending suites.
 */
function recordingPort(
  ops: string[],
  respond: (intent: Intent<Partial<Task>>) => Promise<ServerResult<Task>> | ServerResult<Task>
): IntentSubmitPort<Task> {
  return {
    submit: vi.fn(async (intent: Intent<Partial<Task>>) => {
      ops.push(`submit:${intent.id}`);
      return respond(intent);
    }),
  };
}

/** A promise whose settlement the test controls — used to hold a flush inside `submitPort.submit`. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let settle: ((value: T) => void) | undefined;
  const promise = new Promise<T>((res) => {
    settle = res;
  });
  return { promise, resolve: (value: T) => settle?.(value) };
}

const statusOf = (c: WritePathCoordinator<Task>, id: IntentId) =>
  c.snapshot().intents.find((it) => it.id === id)?.status;

const emitSpec = (auditLabel = 'task.status.update') => ({
  id: asIntentId('i1'),
  entityTable: 'tasks',
  entityId: A,
  change: { status: 'blocked' },
  op: 'update' as const,
  expectedRevision: 1,
  auditLabel,
  createdAt: 1,
});

describe('audit labels', () => {
  it('accepts dotted semantic labels and rejects everything else', () => {
    expect(isSemanticAuditLabel('task.status.update')).toBe(true);
    expect(isSemanticAuditLabel('task.archived')).toBe(true);
    expect(isSemanticAuditLabel('task')).toBe(false);
    expect(isSemanticAuditLabel('Task.Status')).toBe(false);
    expect(isSemanticAuditLabel('')).toBe(false);
  });

  it('emit refuses an intent without a semantic audit label', async () => {
    const { persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'reject' }),
    });
    await expect(c.emit(emitSpec('nope'))).rejects.toThrow(/auditLabel/);
  });
});

describe('write-path coordinator loop', () => {
  it('runs command → intent → ack → sync-back → GC, persisting each transition', async () => {
    const { ops, persistence } = fakePersistence();
    const submit = portReturning({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(emitSpec());
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'blocked' }, optimistic: true });

    await c.flush();
    expect(submit.submit).toHaveBeenCalledTimes(1);
    // confirmed but base still at rev 1 → still overlays (no flicker)
    expect(c.snapshot().intents[0]?.status).toBe('confirmed');
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'blocked' }, optimistic: true });

    await c.applySync('tasks', A, { status: 'blocked' }, 2);
    expect(c.snapshot().intents).toHaveLength(0); // GC'd on handoff
    expect(c.project('tasks', A)).toMatchObject({
      value: { status: 'blocked' },
      optimistic: false,
    });

    expect(ops).toEqual([
      'insert:i1:queued',
      'update:i1:pending:-',
      'update:i1:confirmed:2',
      'remove:i1',
    ]);
  });

  // The `pending` status is stored before the intent reaches the submit port. A write whose status could
  // not be stored is therefore never sent, and a revocation finds every write that may be on the wire.
  it('persists the pending transition BEFORE handing the intent to the submit port', async () => {
    const { ops, persistence } = fakePersistence();
    const submit = recordingPort(ops, () => ({
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    }));
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(emitSpec());
    await c.flush();

    expect(ops).toEqual([
      'insert:i1:queued',
      'update:i1:pending:-', // stored before the wire, never after
      'submit:i1',
      'update:i1:confirmed:2',
    ]);
  });

  it('requeues a pending intent when the transport fails, then replays it on the next flush', async () => {
    const { ops, persistence } = fakePersistence();
    let online = false;
    const submit: IntentSubmitPort<Task> = {
      submit: vi.fn(async () => {
        if (!online) throw new Error('offline');
        return {
          kind: 'ack',
          serverRevision: 2,
          rebaseSiblings: true,
        } satisfies ServerResult<Task>;
      }),
    };
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(emitSpec());
    // Offline flush: submit throws → the intent is reverted to queued (not rejected), still overlays.
    await c.flush();
    expect(c.snapshot().intents[0]?.status).toBe('queued');
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'blocked' }, optimistic: true });

    // Reconnect: the same queued intent replays and acks.
    online = true;
    await c.flush();
    expect(submit.submit).toHaveBeenCalledTimes(2);
    expect(c.snapshot().intents[0]?.status).toBe('confirmed');
    expect(ops).toEqual([
      'insert:i1:queued',
      'update:i1:pending:-',
      // requeued in memory only: the stored row stays pending
      'update:i1:pending:-',
      'update:i1:confirmed:2',
    ]);
  });

  it('requeues on a retry verdict (load shed), preserving the optimistic overlay, and auto-replays after the scheduled delay', async () => {
    const { ops, persistence } = fakePersistence();
    let calls = 0;
    const submit: IntentSubmitPort<Task> = {
      submit: vi.fn(async () => {
        calls += 1;
        return calls === 1
          ? ({ kind: 'retry', retryAfterMs: 1234 } satisfies ServerResult<Task>)
          : ({ kind: 'ack', serverRevision: 2, rebaseSiblings: true } satisfies ServerResult<Task>);
      }),
    };
    const scheduled: Array<{ delayMs: number; fn: () => void }> = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
      scheduleRetry: (fn, delayMs) => scheduled.push({ fn, delayMs }),
    });

    await c.emit(emitSpec());
    await c.flush();

    // Requeued, not rejected: the optimistic overlay is untouched.
    expect(c.snapshot().intents[0]?.status).toBe('queued');
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'blocked' }, optimistic: true });
    expect(c.hasRetrying()).toBe(true);
    expect(c.listRetrying()).toEqual([
      {
        intentId: 'i1',
        entityTable: 'tasks',
        entityId: A,
        change: { status: 'blocked' },
        auditLabel: 'task.status.update',
        op: 'update',
        attempt: 1,
      },
    ]);
    // Honors the server's Retry-After exactly, with no client-side override of the delay.
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.delayMs).toBe(1234);

    // The scheduled timer fires: auto-replay, this time it acks.
    scheduled[0]?.fn();
    await vi.waitFor(() => expect(submit.submit).toHaveBeenCalledTimes(2), {
      timeout: scaledTimeout(1000),
    });
    expect(c.snapshot().intents[0]?.status).toBe('confirmed');
    expect(c.hasRetrying()).toBe(false); // cleared once the intent leaves the retry state
    expect(ops).toEqual([
      'insert:i1:queued',
      'update:i1:pending:-',
      // reverted to queued in memory by the retry verdict, not a reject; the stored row stays pending
      'update:i1:pending:-',
      'update:i1:confirmed:2',
    ]);
  });

  it('at the retry attempt cap, surfaces the intent as unanswered: still queued and overlaid, and not sent again', async () => {
    const { persistence } = fakePersistence();
    const B = asEntityId('B');
    // The server refuses the writes to B: an attempt at i1 counts only beside a final verdict.
    const submit: IntentSubmitPort<Task> = {
      submit: vi.fn(async (it: Intent<Partial<Task>>): Promise<ServerResult<Task>> =>
        it.entityId === B ? { kind: 'reject' } : { kind: 'retry', retryAfterMs: 500 }
      ),
    };
    const refused = (id: string) => ({ ...emitSpec(), id: asIntentId(id), entityId: B });
    const sent = () => vi.mocked(submit.submit).mock.calls.map(([it]) => it.id);
    const scheduled: Array<() => void> = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
      retryAttemptCap: 2,
      scheduleRetry: (fn) => scheduled.push(fn),
    });

    await c.emit(emitSpec());
    await c.emit(refused('b1'));
    await c.flush(); // attempt 1: below the cap, schedules
    expect(scheduled).toHaveLength(1);
    expect(c.listRetrying()[0]).toMatchObject({ attempt: 1 });

    await c.emit(refused('b2'));
    scheduled[0]?.(); // attempt 2: the cap
    const unanswered = () => c.listRejects().filter((it) => it.reason === 'unanswered');
    await vi.waitFor(() => expect(unanswered()).toHaveLength(1), { timeout: scaledTimeout(1000) });
    expect(sent()).toEqual(['i1', 'b1', 'i1', 'b2']);
    expect(scheduled).toHaveLength(1); // no further auto-schedule past the cap
    expect(c.listRetrying()).toEqual([]);
    expect(unanswered()).toEqual([
      {
        intentId: 'i1',
        op: 'update',
        entityTable: 'tasks',
        entityId: A,
        change: { status: 'blocked' },
        auditLabel: 'task.status.update',
        reason: 'unanswered',
      },
    ]);
    // Never rejected, never reverted to base.
    expect(c.snapshot().intents[0]?.status).toBe('queued');
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'blocked' }, optimistic: true });
    expect(c.snapshot().rejects.map((it) => it.intentId)).toEqual(['b1', 'b2']);
    expect(c.snapshot().conflicts).toHaveLength(0);

    // A later flush leaves it for the user to retry or discard.
    await c.flush();
    expect(sent()).toEqual(['i1', 'b1', 'i1', 'b2']);
  });

  it('surfaces a conflict from the API and rolls the projection back to base', async () => {
    const { ops, persistence } = fakePersistence();
    const submit = portReturning({
      kind: 'conflict',
      serverRevision: 5,
      serverValue: { status: 'active' },
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(emitSpec());
    await c.flush();

    expect(c.snapshot().intents[0]?.status).toBe('rejected');
    expect(c.snapshot().conflicts).toHaveLength(1);
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'todo' }, optimistic: false });
    expect(ops).toEqual(['insert:i1:queued', 'update:i1:pending:-', 'update:i1:rejected:-']);
  });

  it('exposes surfaced conflicts and resolves them, GC-persisting the dead intent', async () => {
    const { ops, persistence } = fakePersistence();
    const submit = portReturning({
      kind: 'conflict',
      serverRevision: 5,
      serverValue: { status: 'active' },
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(emitSpec());
    await c.flush();

    expect(c.hasConflict()).toBe(true);
    expect(c.listConflicts()).toHaveLength(1);
    expect(c.listConflicts()[0]).toMatchObject({
      entityTable: 'tasks',
      entityId: A,
      intentId: asIntentId('i1'),
      change: { status: 'blocked' },
      serverRevision: 5,
      serverValue: { status: 'active' },
    });

    await c.clearConflict(asIntentId('i1'));

    expect(c.hasConflict()).toBe(false);
    expect(c.listConflicts()).toHaveLength(0);
    expect(c.snapshot().intents).toHaveLength(0); // the dead rejected intent is GC'd
    expect(ops.at(-1)).toBe('remove:i1');

    // Idempotent: a redundant resolve issues no further DELETE.
    const opsLen = ops.length;
    await c.clearConflict(asIntentId('i1'));
    expect(ops).toHaveLength(opsLen);
  });

  it('surfaces a plain reject on hasReject/listRejects and clears it on acknowledgeReject', async () => {
    const { ops, persistence } = fakePersistence();
    const submit = portReturning({ kind: 'reject' });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(emitSpec());
    await c.flush();

    // The rejected write is observable rather than silently reverting to base.
    expect(c.hasReject()).toBe(true);
    expect(c.listRejects()).toHaveLength(1);
    expect(c.listRejects()[0]).toMatchObject({
      entityTable: 'tasks',
      entityId: A,
      intentId: asIntentId('i1'),
      change: { status: 'blocked' },
      auditLabel: 'task.status.update',
    });
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'todo' }, optimistic: false });

    await c.acknowledgeReject(asIntentId('i1'));

    expect(c.hasReject()).toBe(false);
    expect(c.listRejects()).toHaveLength(0);
    expect(c.snapshot().intents).toHaveLength(0); // the dead rejected intent is GC'd
    expect(ops.at(-1)).toBe('remove:i1'); // its row is deleted too

    // Idempotent: a redundant ack issues no further DELETE.
    const opsLen = ops.length;
    await c.acknowledgeReject(asIntentId('i1'));
    expect(ops).toHaveLength(opsLen);
  });

  it('a conflict does NOT surface as a reject', async () => {
    const { persistence } = fakePersistence();
    const submit = portReturning({
      kind: 'conflict',
      serverRevision: 5,
      serverValue: { status: 'active' },
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(emitSpec());
    await c.flush();

    expect(c.hasConflict()).toBe(true);
    expect(c.hasReject()).toBe(false);
    expect(c.listRejects()).toHaveLength(0);
  });

  it('persists supersession when a second intent replaces an unsubmitted one', async () => {
    const { ops, persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'reject' }),
      initial: base(),
    });

    await c.emit({
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 1,
    });
    await c.emit({
      id: asIntentId('i2'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'in_progress' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 2,
    });

    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'in_progress' } }); // last writer wins
    expect(ops).toEqual(['insert:i1:queued', 'insert:i2:queued:supersedes i1']);
  });
});

// Two `flush()` calls can overlap: `flush()` is public API, several app call sites do not await
// it, and the retry auto-replay fires a `void flush()` from a timer that knows nothing about a
// flush already in flight. Each flush snapshots the queued set once, up front, so the later half of
// a stale snapshot could be submitted a second time by the flush that is still walking it, unless
// the coordinator re-reads each intent and skips one that is no longer queued.
describe('overlapping flush', () => {
  const B = asEntityId('B');
  const I1 = asIntentId('i1');
  const I2 = asIntentId('i2');
  const spec = (id: IntentId, entityId: typeof A) => ({
    id,
    entityTable: 'tasks',
    entityId,
    change: { status: 'blocked' },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt: 1,
  });

  it('submits each intent exactly once when the retry auto-replay overlaps an in-flight flush', async () => {
    const { ops, persistence } = fakePersistence();
    const held = deferred<ServerResult<Task>>();
    const scheduled: Array<{ delayMs: number; fn: () => void }> = [];
    let i1Calls = 0;
    const submit = recordingPort(ops, (intent) => {
      if (intent.id !== I1) return { kind: 'ack', serverRevision: 2, rebaseSiblings: true };
      i1Calls += 1;
      // 1st call: load shed, which arms the auto-replay timer. 2nd call: parked, so a concurrent
      // flush runs while this one sits inside the awaited submit.
      return i1Calls === 1 ? { kind: 'retry', retryAfterMs: 5 } : held.promise;
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
      scheduleRetry: (fn, delayMs) => scheduled.push({ fn, delayMs }),
    });

    // 1. A first flush load-sheds i1 and arms the auto-replay.
    await c.emit(spec(I1, A));
    await c.flush();
    expect(scheduled).toHaveLength(1);
    expect(statusOf(c, I1)).toBe('queued');

    // 2. The retry timer fires: its flush parks inside i1's submit, holding a snapshot of both
    //    intents.
    await c.emit(spec(I2, B));
    scheduled[0]?.fn();
    await vi.waitFor(() => expect(statusOf(c, I1)).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });

    // 3. A flush runs while that one is parked: it skips i1 (pending) and submits i2, the intent
    //    the parked flush still has queued in its stale snapshot.
    await c.flush();
    expect(statusOf(c, I2)).toBe('confirmed');

    // 4. The parked flush resumes and walks on to its stale i2 entry.
    held.resolve({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    await vi.waitFor(() => expect(statusOf(c, I1)).toBe('confirmed'), {
      timeout: scaledTimeout(1000),
    });
    await c.flush();

    // i2 must reach the server once: a second submit would be a duplicate write and a durable
    // pending write for an already-confirmed intent.
    expect(ops.filter((op) => op === 'submit:i2')).toHaveLength(1);
    expect(ops).toEqual([
      'insert:i1:queued',
      // flush 1 — i1 load-shed, reverted to queued in memory, auto-replay armed
      'update:i1:pending:-',
      'submit:i1',
      'insert:i2:queued',
      // flush 2 (auto-replay) — claims i1 and parks
      'update:i1:pending:-',
      'submit:i1',
      // flush 3 — i1 is claimed, so it takes i2 and confirms it
      'update:i2:pending:-',
      'submit:i2',
      'update:i2:confirmed:2',
      // flush 2 resumes: i1 confirms, and its stale i2 entry is skipped rather than re-submitted
      'update:i1:confirmed:2',
    ]);
    expect(statusOf(c, I1)).toBe('confirmed');
    expect(statusOf(c, I2)).toBe('confirmed');
    expect(c.hasRetrying()).toBe(false);
  });
});

// A command emits a second write for an entity whose previous write is already on the wire
// (`pending`). `supersededBy` (machine.ts) matches `queued` intents only, so the two coexist: the
// pending intent is left alone and the new one is appended beside it, two live intents for one
// entity. `machine.test.ts` covers the pure predicate; these tests cover the coordinator-level
// consequence.
//
// Coexistence follows from the module's own invariants:
//
//   1. A pending intent cannot be un-sent. It has been handed to the submit port and the server may
//      already have applied it. Marking it `superseded` client-side would be the client asserting a
//      write is dead while the server still intends to apply it.
//   2. It would also discard the server's answer. `applyServerResult` (machine.ts) transitions only
//      a `pending` intent and returns the log unchanged otherwise, so a superseded-while-in-flight
//      intent would silently swallow its ack's `serverRevision` (breaking the I5 handoff watermark
//      `syncBaseBatch` uses to GC it) or, on a 409, its authoritative snapshot (breaking I4: the
//      conflict would never surface). A write is never silently applied and never silently dropped;
//      see IntentReject, which exists so a revert cannot be silent.
//   3. Coexistence preserves last-writer-wins. `project` layers every overlaying intent in `createdAt`
//      order, and both `queued` and `pending` overlay, so the newer intent wins the projection while
//      the older one stays alive to receive its verdict.
//   4. Invariant I2 ("no lost update") is about a superseded intent keeping a terminal status rather
//      than vanishing. Nothing here vanishes: both intents remain in the log with real statuses.
//
// The coexisting queued intent carries the `expectedRevision` it was emitted with, which the server
// moves past when it acks the intent ahead of it. The ack rebases the queued sibling onto that
// revision, without changing the coexistence rule above (`supersededBy` still matches `queued`
// only). The last two tests are a pair: one checks the user does not conflict against their own
// preceding write, the other that a foreign write still conflicts.
describe('emit while an intent is pending', () => {
  const I1 = asIntentId('i1');
  const I2 = asIntentId('i2');
  const spec = (id: IntentId, status: string, createdAt: number) => ({
    id,
    entityTable: 'tasks',
    entityId: A,
    change: { status },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt,
  });

  it('does NOT supersede the in-flight intent — the two coexist, newest wins the projection', async () => {
    const { ops, persistence } = fakePersistence();
    const held = deferred<ServerResult<Task>>();
    const submit = recordingPort(ops, () => held.promise);
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(spec(I1, 'blocked', 1));
    const inFlight = c.flush();
    await vi.waitFor(() => expect(statusOf(c, I1)).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });

    // The second write arrives while the first is still on the wire.
    await c.emit(spec(I2, 'in_progress', 2));

    expect(statusOf(c, I1)).toBe('pending'); // untouched — not superseded, not abandoned
    expect(statusOf(c, I2)).toBe('queued');
    expect(c.snapshot().intents).toHaveLength(2); // two live intents for ONE entity
    // Last-writer-wins still holds: both statuses overlay, and the layering applies them in createdAt order.
    expect(c.project('tasks', A)).toMatchObject({
      value: { status: 'in_progress' },
      optimistic: true,
    });

    // The in-flight intent still receives its verdict, which is why it must not be superseded (see
    // point 2 above: `applyServerResult` would be a no-op on it).
    held.resolve({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    await inFlight;

    expect(statusOf(c, I1)).toBe('confirmed'); // the ack landed, serverRevision recorded
    expect(statusOf(c, I2)).toBe('queued'); // still waiting for its own flush
    expect(c.project('tasks', A)).toMatchObject({
      value: { status: 'in_progress' },
      optimistic: true,
    });

    // Note the absence of any `update:i1:superseded:-` — the durable log agrees with memory.
    expect(ops).toEqual([
      'insert:i1:queued',
      'update:i1:pending:-',
      'submit:i1',
      'insert:i2:queued', // appended beside the pending intent; nothing else is written
      'update:i1:confirmed:2',
    ]);
  });

  // `expectedRevision` is snapshotted at emit time from the base revision (`project` returns
  // `base.revision`, machine.ts; the optimistic overlay does not advance it), and sync has not
  // brought the first write back yet. So the second intent is emitted expecting revision 1 while the
  // intent ahead of it moves the server to revision 2; without a rebase it would 409 against a
  // change the same client made moments earlier, a conflict prompt for editing a field twice.
  //
  // `applyServerResult` rebases it: an ack at revision R advances any queued sibling for that entity
  // that is still below R. See machine.ts for why an ack is proof no foreign write preceded it; the
  // test after this one covers the half that must not change.
  it('rebases the coexisting queued intent onto its predecessor ack, so it does not 409 against itself', async () => {
    const { ops, persistence } = fakePersistence();
    const held = deferred<ServerResult<Task>>();
    // A submit port that enforces optimistic concurrency the way the API does, so the verdict below
    // is derived from the server's rule and not hand-written to match whatever the coordinator does.
    let serverRevision = 1;
    let serverValue: Task = { status: 'todo' };
    const submit = recordingPort(ops, (intent) => {
      if (intent.id === I1) return held.promise; // parked, so I2 is emitted mid-flight
      if (intent.expectedRevision !== serverRevision) {
        return { kind: 'conflict', serverRevision, serverValue };
      }
      serverRevision += 1;
      return { kind: 'ack', serverRevision, rebaseSiblings: true };
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(), // A at revision 1
    });

    await c.emit(spec(I1, 'blocked', 1));
    const inFlight = c.flush();
    await vi.waitFor(() => expect(statusOf(c, I1)).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });
    await c.emit(spec(I2, 'in_progress', 2));
    expect(c.snapshot().intents[1]?.expectedRevision).toBe(1); // captured from base, not from I1

    // I1 lands: the server applies it and advances to revision 2.
    serverRevision = 2;
    serverValue = { status: 'blocked' };
    held.resolve({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    await inFlight;
    expect(statusOf(c, I1)).toBe('confirmed');
    // The ack carried I2 forward with it — still queued, now expecting what the server actually has.
    expect(c.snapshot().intents.find((it) => it.id === I2)?.expectedRevision).toBe(2);

    await c.flush();

    expect(statusOf(c, I2)).toBe('confirmed');
    expect(c.hasConflict()).toBe(false);
    expect(c.listConflicts()).toEqual([]);
    expect(c.project('tasks', A)).toMatchObject({
      value: { status: 'in_progress' },
      optimistic: true,
    });
  });

  // The half the rebase must not break. Optimistic concurrency exists to catch a foreign write, and
  // the rebase would be harmful if it silently overwrote one. An ack proves nothing about writes
  // that land after it, so a foreign write between the ack and I2's flush still has to 409.
  it('still conflicts when a foreign write lands between the ack and the queued intent flush', async () => {
    const { ops, persistence } = fakePersistence();
    const held = deferred<ServerResult<Task>>();
    let serverRevision = 1;
    let serverValue: Task = { status: 'todo' };
    const submit = recordingPort(ops, (intent) => {
      if (intent.id === I1) return held.promise;
      if (intent.expectedRevision !== serverRevision) {
        return { kind: 'conflict', serverRevision, serverValue };
      }
      serverRevision += 1;
      return { kind: 'ack', serverRevision, rebaseSiblings: true };
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(spec(I1, 'blocked', 1));
    const inFlight = c.flush();
    await vi.waitFor(() => expect(statusOf(c, I1)).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });
    await c.emit(spec(I2, 'in_progress', 2));

    serverRevision = 2;
    serverValue = { status: 'blocked' };
    held.resolve({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    await inFlight;
    expect(c.snapshot().intents.find((it) => it.id === I2)?.expectedRevision).toBe(2);

    // Somebody else edits the same task. The server moves to 3 without this client's involvement.
    serverRevision = 3;
    serverValue = { status: 'done' };

    await c.flush();

    expect(statusOf(c, I2)).toBe('rejected');
    expect(c.hasConflict()).toBe(true);
    expect(c.listConflicts()[0]).toMatchObject({
      intentId: I2,
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'in_progress' },
      expectedRevision: 2, // the rebased value: it conflicted on the foreign write, not its own
      serverRevision: 3,
      serverValue: { status: 'done' },
    });
    // The projection falls back to the surviving confirmed intent (still above base rev 1), NOT to
    // base — the first write is not collateral damage of the second one's conflict.
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'blocked' }, optimistic: true });
  });

  // The client half of a keepalive replay, without a browser. U1 landed at revision 2 (a keepalive
  // send whose answer the tab never saw), then a foreign write moved the row to 3, then U1 is
  // replayed: the server answers a current revision of 3 with an applied revision of 2. Acking at 3
  // would rebase the queued U2 past the foreign write and overwrite it silently; acking at the
  // applied 2 sends U2 expecting 2, and the server's 409 surfaces the foreign write.
  it('U1 acked at applied revision 2 while data.revision is 3 → U2 submits expected_revision 2 and surfaces the conflict', async () => {
    const { persistence } = fakePersistence();
    const field = (value: unknown, key: string): unknown =>
      typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
    const dataRevision = (body: unknown): number | undefined => {
      const revision = field(field(body, 'data'), 'revision');
      return typeof revision === 'number' ? revision : undefined;
    };
    // The shape of an application's task adapter.
    const mutation: EntityMutationAdapter = {
      createPath: () => '/tasks',
      updatePath: (_ws, entityId) => `/tasks/${entityId}`,
      readRevision: dataRevision,
      readAck: (body) => {
        const applied = field(field(body, 'meta'), 'applied_revision');
        if (typeof applied === 'number') return { rebaseSiblings: true, serverRevision: applied };
        const revision = dataRevision(body);
        return revision === undefined
          ? undefined
          : { rebaseSiblings: false, serverRevision: revision };
      },
      readConflict: (body) => {
        const error = field(body, 'error');
        const current = field(error, 'current_revision');
        const snapshot = field(error, 'server_snapshot');
        return typeof current === 'number' && snapshot !== undefined
          ? { serverRevision: current, serverValue: snapshot }
          : undefined;
      },
    };
    // The server, past both writes: the row is at 3 ({ status: 'done' }, the foreign write).
    const sent: Array<{ expectedRevision: unknown; intentId: unknown }> = [];
    const u1Replay = deferred<void>();
    const send: MutationSender = async ({ body }) => {
      sent.push({ expectedRevision: body['expected_revision'], intentId: body['intent_id'] });
      if (body['intent_id'] === I1) {
        await u1Replay.promise; // parked, so U2 is emitted while U1 is on the wire
        return {
          status: 200,
          body: { data: { revision: 3, status: 'done' }, meta: { applied_revision: 2 } },
        };
      }
      return body['expected_revision'] === 3
        ? {
            status: 200,
            body: { data: { revision: 4, status: 'in_progress' }, meta: { applied_revision: 4 } },
          }
        : {
            status: 409,
            body: {
              error: {
                code: 'conflict.revision_mismatch',
                current_revision: 3,
                server_snapshot: { status: 'done' },
              },
            },
          };
    };
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: createHttpIntentSubmitPort<Task>({ mutation, send, workspaceId: TEST_WS }),
      initial: base(),
    });

    await c.emit(spec(I1, 'blocked', 1));
    const inFlight = c.flush();
    await vi.waitFor(() => expect(statusOf(c, I1)).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });
    await c.emit(spec(I2, 'in_progress', 2));
    u1Replay.resolve();
    await inFlight;

    expect(statusOf(c, I1)).toBe('confirmed');
    expect(c.snapshot().intents.find((it) => it.id === I2)?.expectedRevision).toBe(2);

    await c.flush();

    expect(sent).toEqual([
      { expectedRevision: 1, intentId: I1 },
      { expectedRevision: 2, intentId: I2 },
    ]);
    expect(statusOf(c, I2)).toBe('rejected');
    expect(c.listConflicts()[0]).toMatchObject({
      intentId: I2,
      expectedRevision: 2,
      serverRevision: 3,
      serverValue: { status: 'done' },
    });
  });
});

// `rebaseOnAck` only advances a sibling that is queued when the ack lands. An edit emitted after its
// entity's own acked write captures `expectedRevision` from the base revision (the optimistic
// overlay does not advance it), and while the changelog stream lags or reconnects, base is still
// the pre-write revision, so without a rebase that edit would send the old revision and 409
// against the user's own save. `appendIntent` rebases it onto the confirmed write that still
// overlays. The same argument as `rebaseOnAck` bounds it: an ack the adapter can prove produced its
// revision is a revision this client authored, and a foreign write landing after it still 409s.
describe('emit after the entity own acked write while the stream lags', () => {
  const I1 = asIntentId('i1');
  const I2 = asIntentId('i2');
  const B = asEntityId('B');
  const spec = (id: IntentId, entityId: typeof A, status: string, createdAt: number) => ({
    id,
    entityTable: 'tasks',
    entityId,
    change: { status },
    op: 'update' as const,
    expectedRevision: 1, // what the UI reads: the synced base, which the lagging stream has not advanced
    auditLabel: 'task.status.update',
    createdAt,
  });
  // A server that enforces optimistic concurrency per entity.
  function serverPort(ops: string[], revisions: Record<string, number>): IntentSubmitPort<Task> {
    return recordingPort(ops, (intent) => {
      const current = revisions[intent.entityId] ?? 0;
      if (intent.expectedRevision !== current) {
        return { kind: 'conflict', serverRevision: current, serverValue: { status: 'foreign' } };
      }
      revisions[intent.entityId] = current + 1;
      return { kind: 'ack', serverRevision: current + 1, rebaseSiblings: true };
    });
  }
  const bothBases = () =>
    createLog<Task>({
      tasks: {
        A: { value: { status: 'todo' }, revision: 1 },
        B: { value: { status: 'todo' }, revision: 1 },
      },
    });

  it('rebases an edit emitted after its own ack, while the confirmed write still overlays, and it does not 409', async () => {
    const { ops, persistence } = fakePersistence();
    const revisions = { A: 1, B: 1 };
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: serverPort(ops, revisions),
      initial: bothBases(),
    });

    await c.emit(spec(I1, A, 'blocked', 1));
    await c.flush();
    expect(statusOf(c, I1)).toBe('confirmed');
    // The stream has not delivered revision 2: base is still 1, the confirmed write still overlays.
    expect(c.snapshot().base.get(rowKey('tasks', A))?.revision).toBe(1);

    await c.emit(spec(I2, A, 'in_progress', 2)); // the UI still says expectedRevision 1
    expect(c.snapshot().intents.find((it) => it.id === I2)?.expectedRevision).toBe(2);
    // The stored row carries the rebased value too.
    expect(ops).toContain('insert:i2:queued');

    await c.flush();

    expect(statusOf(c, I2)).toBe('confirmed');
    expect(c.hasConflict()).toBe(false);
    expect(revisions.A).toBe(3);
  });

  it('still conflicts when a foreign write lands after the own ack and before the edit is flushed', async () => {
    const { ops, persistence } = fakePersistence();
    const revisions = { A: 1, B: 1 };
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: serverPort(ops, revisions),
      initial: bothBases(),
    });

    await c.emit(spec(I1, A, 'blocked', 1));
    await c.flush();
    await c.emit(spec(I2, A, 'in_progress', 2));
    revisions.A = 3; // somebody else edits A: unseen by this client

    await c.flush();

    expect(statusOf(c, I2)).toBe('rejected');
    expect(c.listConflicts()[0]).toMatchObject({
      intentId: I2,
      expectedRevision: 2,
      serverRevision: 3,
    });
  });

  it('does not rebase an edit of a different entity onto this entity own ack', async () => {
    const { ops, persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: serverPort(ops, { A: 1, B: 1 }),
      initial: bothBases(),
    });

    await c.emit(spec(I1, A, 'blocked', 1));
    await c.flush();
    await c.emit(spec(I2, B, 'blocked', 2));

    expect(c.snapshot().intents.find((it) => it.id === I2)?.expectedRevision).toBe(1);
  });

  it('does not rebase once the confirmed write stopped overlaying (the stream delivered it)', async () => {
    const { ops, persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: serverPort(ops, { A: 1, B: 1 }),
      initial: bothBases(),
    });

    await c.emit(spec(I1, A, 'blocked', 1));
    await c.flush();
    await c.applySync('tasks', A, { status: 'blocked' }, 2); // the handoff: the confirmed intent is dropped
    expect(c.snapshot().intents).toHaveLength(0);

    await c.emit(spec(I2, A, 'in_progress', 2)); // a caller holding a stale revision keeps it

    expect(c.snapshot().intents.find((it) => it.id === I2)?.expectedRevision).toBe(1);
  });

  it('does not rebase onto an ack that cannot prove it produced its revision', async () => {
    const { ops, persistence } = fakePersistence();
    const submit = recordingPort(ops, () => ({
      kind: 'ack',
      serverRevision: 3, // a replay: the row is at 3, which may include a foreign write
      rebaseSiblings: false,
    }));
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: bothBases(),
    });

    await c.emit(spec(I1, A, 'blocked', 1));
    await c.flush();
    await c.emit(spec(I2, A, 'in_progress', 2));

    expect(c.snapshot().intents.find((it) => it.id === I2)?.expectedRevision).toBe(1);
  });
});

/** What `revokeWorkspace` does to a coordinator, over a store that has nothing to delete. */
const revoke = <V extends object>(c: WritePathCoordinator<V>): Promise<void> =>
  internalsOf(c).discard(async () => {});

// A revocation discards every intent, every surfaced conflict and reject, and every in-memory base row,
// so that nothing is submitted any more and no last-synced field value lingers in memory.
// `revoke-workspace.test.ts` has what it deletes from the store.
describe('what a coordinator drops when its workspace is revoked', () => {
  // A change type carrying the scope column the overlay's create-insert branch reads.
  interface Scoped {
    status: string;
    workspace_id: string;
  }
  const WS_A = asWorkspaceId('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  const E1 = asEntityId('e1');

  const rejectPort = (): IntentSubmitPort<Scoped> => ({
    submit: vi.fn(async () => ({ kind: 'reject' }) satisfies ServerResult<Scoped>),
  });

  const createSpec = (id: string, entityId: typeof E1, workspace_id: string) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId,
    change: { status: 'todo', workspace_id },
    op: 'create' as const,
    expectedRevision: 0,
    auditLabel: 'task.create',
    createdAt: 1,
  });

  const updateSpec = (id: string, entityId: typeof E1) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId,
    // A raw field diff, exactly as `buildTaskUpdateIntent` produces: NO workspace_id anywhere in it.
    change: { status: 'in_progress' } as Partial<Scoped>,
    op: 'create' as const,
    expectedRevision: 0,
    auditLabel: 'task.status.update',
    createdAt: 2,
  });

  it('also drops a surfaced conflict for a revoked intent', async () => {
    const { persistence } = fakePersistence();
    const submit: IntentSubmitPort<Scoped> = {
      submit: vi.fn(
        async () =>
          ({
            kind: 'conflict',
            serverRevision: 5,
            serverValue: { status: 'active', workspace_id: WS_A },
          }) satisfies ServerResult<Scoped>
      ),
    };
    const c = createWritePathCoordinator<Scoped, string>({
      entities: { tasks: 'id' },
      persistence,
      submit,
      workspaceId: WS_A,
    });

    await c.emit(createSpec('i1', E1, WS_A));
    await c.flush(); // rejected + a conflict surfaced for i1
    expect(c.snapshot().conflicts).toHaveLength(1);

    await revoke(c);

    expect(c.snapshot().intents).toHaveLength(0);
    expect(c.snapshot().conflicts).toHaveLength(0); // the surfaced conflict is dropped too
  });

  // An intent that cannot be attributed to a workspace by inference: its payload is a bare field
  // diff, its entity never synced (so no base row and no id snapshot to match against), and its
  // create-intent is gone from the log entirely; the state reached by creating a task, editing it,
  // and having the create rejected and acknowledged before the edit flushes. It carries the revoked
  // workspace's field content. Revocation infers nothing, so it cannot survive.
  it('revokes an update-intent whose target never synced and whose create-intent is gone', async () => {
    const { persistence } = fakePersistence();
    const c = createWritePathCoordinator<Scoped, string>({
      entities: { tasks: 'id' },
      persistence,
      submit: rejectPort(),
      workspaceId: WS_A,
    });

    await c.emit(updateSpec('u1', E1));
    // No base row for E1 (never synced) and no create-intent for it anywhere in the log.
    expect(c.snapshot().base.get(rowKey('tasks', E1))).toBeUndefined();
    expect(c.snapshot().intents.filter((i) => i.auditLabel === 'task.create')).toHaveLength(0);
    // Guard the premise: this intent cannot be attributed from its payload or a sibling create.
    const orphan = c.snapshot().intents[0];
    expect(orphan).toBeDefined();
    expect(orphan?.id).toBe(asIntentId('u1'));
    const payload = orphan?.change as { workspace_id?: unknown } | undefined;
    expect(payload?.workspace_id).toBeUndefined();

    await revoke(c);

    expect(c.snapshot().intents).toHaveLength(0);
  });

  // `base` holds last-synced field values (title, description, every synced column) for every
  // entity the session touched. A revocation must purge it, or the revoked workspace's content stays
  // readable in memory.
  it('purges the in-memory base map so no synced field values survive the revocation', async () => {
    const { persistence } = fakePersistence();
    const c = createWritePathCoordinator<Scoped, string>({
      entities: { tasks: 'id' },
      persistence,
      submit: rejectPort(),
      workspaceId: WS_A,
    });

    await c.applySync('tasks', E1, { status: 'active', workspace_id: WS_A }, 3);
    expect(c.snapshot().base.get(rowKey('tasks', E1))?.value).toMatchObject({ status: 'active' });

    await revoke(c);

    expect(c.snapshot().base.size).toBe(0);
    expect(c.project('tasks', E1)).toBeUndefined(); // nothing left to project the entity from
  });
});

// Revocation while a flush is parked. An intent parked inside `submitPort.submit` was claimed before
// revocation, so the flush's re-read guard is already behind it: the flush resumes after
// the revocation has emptied the log and cleared both maps, and must not then write to them from
// the captured intent object. `it.change` carries the same class of field content `base` is purged
// to protect, and it is observable through the public `hasRetrying()`/`listRetrying()` read model.
describe('revocation while a flush is parked mid-submit', () => {
  const I1 = asIntentId('i1');
  const spec = {
    id: I1,
    entityTable: 'tasks',
    entityId: A,
    change: { status: 'blocked' },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt: 1,
  };

  it('does not repopulate retrying from an intent claimed before the revocation', async () => {
    const { ops, persistence } = fakePersistence();
    const held = deferred<ServerResult<Task>>();
    const scheduled: Array<{ delayMs: number; fn: () => void }> = [];
    const submit = recordingPort(ops, () => held.promise);
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
      scheduleRetry: (fn, delayMs) => scheduled.push({ fn, delayMs }),
    });

    await c.emit(spec);
    const inFlight = c.flush();
    await vi.waitFor(() => expect(statusOf(c, I1)).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });

    // The revocation lands while the write is on the wire.
    await revoke(c);
    const beforeAnswer = [...ops];
    expect(c.snapshot().intents).toHaveLength(0);

    // The server answers `retry` — the one verdict that writes to `retrying`/`retryAttempts` rather
    // than routing through `applyServerResult` against the (now empty) log.
    held.resolve({ kind: 'retry', retryAfterMs: 5 });
    await inFlight;

    expect(c.hasRetrying()).toBe(false);
    expect(c.listRetrying()).toEqual([]);
    // Nothing durable is written after the revocation, and the auto-replay timer is not armed for a
    // workspace that is no longer served.
    expect(ops).toEqual(beforeAnswer);
    expect(scheduled).toHaveLength(0);
  });

  it('a project revocation while a write is on the wire drops its answer and goes on with the other writes', async () => {
    const B = asEntityId('B');
    const { ops, persistence } = fakePersistence();
    const held = deferred<ServerResult<Task>>();
    const submit = recordingPort(ops, (intent) =>
      intent.id === I1 ? held.promise : { kind: 'ack', serverRevision: 2, rebaseSiblings: true }
    );
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: createLog<Task>({
        tasks: {
          A: { value: { status: 'todo' }, revision: 1 },
          B: { value: { status: 'todo' }, revision: 1 },
        },
      }),
    });
    await c.emit(spec);
    await c.emit({ ...spec, id: asIntentId('i2'), entityId: B });
    const inFlight = c.flush();
    await vi.waitFor(() => expect(statusOf(c, I1)).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });

    await internalsOf(c).revoke(async () => {
      ops.push('purge');
      return {
        entities: [{ id: A, table: 'tasks' }],
        incomplete: [],
        intents: [],
        namesProject: () => false,
      };
    });
    held.resolve({ kind: 'reject' });
    await inFlight;

    expect(c.listRejects()).toEqual([]);
    expect(c.project('tasks', A)).toBeUndefined(); // neither the intent nor the base row is left
    expect(ops.slice(ops.indexOf('purge'))).toEqual([
      'purge',
      'update:i2:pending:-',
      'submit:i2',
      'update:i2:confirmed:2',
    ]);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('offline'))],
    ['answers retry', () => Promise.resolve({ kind: 'retry' as const, retryAfterMs: 5 })],
  ])(
    'a project revocation while a write is on the wire does not queue it again when the submit %s',
    async (_, settle) => {
      const { ops, persistence } = fakePersistence();
      const held = deferred<void>();
      const scheduled: Array<() => void> = [];
      const onSubmitError = vi.fn();
      const c = createWritePathCoordinator<Task, string>({
        entities: { tasks: 'id' },
        workspaceId: TEST_WS,
        persistence,
        submit: {
          submit: async () => {
            await held.promise;
            return settle();
          },
        },
        initial: base(),
        onSubmitError,
        scheduleRetry: (fn) => scheduled.push(fn),
      });
      await c.emit(spec);
      const inFlight = c.flush();
      await vi.waitFor(() => expect(statusOf(c, I1)).toBe('pending'), {
        timeout: scaledTimeout(1000),
      });

      await internalsOf(c).revoke(async () => {
        ops.push('purge');
        return {
          entities: [{ id: A, table: 'tasks' }],
          incomplete: [],
          intents: [],
          namesProject: () => false,
        };
      });
      held.resolve();
      await inFlight;

      // The revocation's delete is the last durable write: no `queued` row follows it.
      expect(ops).toEqual(['insert:i1:queued', 'update:i1:pending:-', 'purge']);
      expect(c.snapshot().intents).toEqual([]);
      expect(c.syncState()).toEqual({ conflicts: [], pending: 0, rejects: [], retrying: [] });
      expect(scheduled).toEqual([]);
      expect(onSubmitError).not.toHaveBeenCalled();
    }
  );

  it('does not requeue a durable row when the transport fails after the revocation', async () => {
    const { ops, persistence } = fakePersistence();
    const held = deferred<ServerResult<Task>>();
    const submit: IntentSubmitPort<Task> = {
      submit: vi.fn(async () => {
        ops.push('submit:i1');
        await held.promise;
        throw new Error('offline');
      }),
    };
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
    });

    await c.emit(spec);
    const inFlight = c.flush();
    await vi.waitFor(() => expect(statusOf(c, I1)).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });

    await revoke(c);
    const beforeAnswer = [...ops];
    held.resolve({ kind: 'reject' }); // value unused; unparks the throw
    await inFlight;

    expect(ops).toEqual(beforeAnswer);
    expect(c.snapshot().intents).toHaveLength(0);
  });
});

// collectGarbage() prunes superseded/abandoned/confirmed-below-base rows from both the in-memory log
// (consistency with durable state) and the persisted `statebloom_intents` table, and never touches an intent
// still overlaying a projection.
describe('coordinator.collectGarbage', () => {
  it('prunes a superseded row from the in-memory log and persists the removal', async () => {
    const { ops, persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'reject' }),
      initial: base(),
    });

    await c.emit({
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 1,
    });
    await c.emit({
      id: asIntentId('i2'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'in_progress' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 2,
    });
    expect(c.snapshot().intents).toHaveLength(2); // i1 superseded, i2 queued

    await c.collectGarbage();

    expect(c.snapshot().intents).toHaveLength(1);
    expect(c.snapshot().intents[0]?.id).toBe(asIntentId('i2')); // the active queued overlay survives
    expect(ops.at(-1)).toBe('remove:i1');
  });

  it('is idempotent and issues no DELETE when nothing is collectable', async () => {
    const { ops, persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'reject' }),
      initial: base(),
    });
    await c.emit({
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'blocked' },
      op: 'update',
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 1,
    });
    const opsBefore = ops.length;

    await c.collectGarbage(); // i1 is queued: still overlaying, nothing to collect
    expect(c.snapshot().intents).toHaveLength(1);
    expect(ops).toHaveLength(opsBefore); // no redundant remove() call

    await c.collectGarbage(); // calling again is a no-op
    expect(ops).toHaveLength(opsBefore);
  });

  it('never drops an intent still overlaying a projection (handoff invariant)', async () => {
    const { persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      initial: base(), // A at revision 1
    });
    await c.emit(emitSpec());
    await c.flush(); // confirmed, but base still at rev 1 → still overlays (no-flicker)

    await c.collectGarbage();

    expect(c.snapshot().intents).toHaveLength(1); // confirmed-above-base survives
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'blocked' }, optimistic: true });
  });
});

// The coordinator collects garbage by itself: at the end of every flush and sync batch, so a log of superseded writes does not grow for an application that
// never calls `collectGarbage()`.
describe('automatic garbage collection', () => {
  const write = (id: string, entityId: string, status: string, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId: asEntityId(entityId),
    change: { status },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt,
  });
  const ids = (c: WritePathCoordinator<Task>) =>
    c.snapshot().intents.map((it) => `${it.id}:${it.status}`);

  it('a flush reclaims the write a later write superseded, in memory and in the store', async () => {
    const { ops, persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      initial: base(),
    });
    await c.emit(write('i1', 'A', 'blocked', 1));
    await c.emit(write('i2', 'A', 'in_progress', 2));
    expect(ids(c)).toEqual(['i1:superseded', 'i2:queued']);

    await c.flush();

    expect(ids(c)).toEqual(['i2:confirmed']);
    expect(ops.at(-1)).toBe('remove:i1');
  });

  it('a sync batch reclaims superseded and abandoned writes in its durable delete', async () => {
    const { ops, persistence } = fakePersistence();
    const abandoned = abandonIntent(
      appendIntent(base(), write('gone', 'A', 'cancelled', 1)),
      asIntentId('gone')
    );
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      initial: abandoned,
    });
    await c.emit(write('i1', 'A', 'blocked', 2));
    await c.emit(write('i2', 'A', 'in_progress', 3));

    await c.applySyncBatch([
      { entityTable: 'tasks', entityId: asEntityId('B'), value: { status: 'open' }, revision: 1 },
    ]);

    expect(ids(c)).toEqual(['i2:queued']);
    expect(ops.at(-1)).toBe('remove:gone,i1');
  });

  it('never reclaims a queued write, one in flight, one sent and unanswered, or a listed conflict or reject', async () => {
    const { ops, persistence } = fakePersistence();
    const inFlight = deferred<ServerResult<Task>>();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: {
        submit: async (intent) => {
          if (intent.entityId === 'refused') return { kind: 'reject' };
          if (intent.entityId === 'stale') {
            return { kind: 'conflict', serverRevision: 5, serverValue: { status: 'theirs' } };
          }
          if (intent.entityId === 'offline') throw new Error('connection lost');
          return inFlight.promise;
        },
      },
      initial: base(),
    });
    await c.emit(write('refused1', 'refused', 'x', 1));
    await c.emit(write('stale1', 'stale', 'x', 2));
    await c.emit(write('offline1', 'offline', 'x', 3));
    await c.emit(write('a1', 'A', 'blocked', 4));
    const parked = c.flush();
    await vi.waitFor(() => expect(statusOf(c, asIntentId('a1'))).toBe('pending'));
    // Held behind the write in flight; it writes the same key, but that write was sent.
    await c.emit(write('a2', 'A', 'in_progress', 5));

    await c.flush();
    await c.applySyncBatch([
      { entityTable: 'tasks', entityId: asEntityId('B'), value: { status: 'open' }, revision: 1 },
    ]);
    await c.collectGarbage();

    expect(ids(c)).toEqual([
      'refused1:rejected',
      'stale1:rejected',
      'offline1:queued',
      'a1:pending',
      'a2:queued',
    ]);
    expect(c.listRejects().map((r) => r.intentId)).toEqual(['refused1']);
    expect(c.listConflicts().map((r) => r.intentId)).toEqual(['stale1']);
    expect(ops.filter((op) => op.startsWith('remove:') && op !== 'remove:')).toEqual([]);

    inFlight.resolve({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    await parked;
    // Confirmed above base: it still overlays, so it stays until sync brings revision 2.
    expect(statusOf(c, asIntentId('a1'))).toBe('confirmed');
  });

  it('keeps a superseded write while the emit that replaced it is persisting, so a failed emit queues it again', async () => {
    const { ops, persistence } = fakePersistence();
    const insertParked = deferred<void>();
    const failing: IntentPersistence<Task> = {
      async write(changes) {
        if (insertedBy(changes) === 'i2') {
          await insertParked.promise;
          throw new Error('out of memory');
        }
        await persistence.write(changes);
      },
    };
    const sent: string[] = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: failing,
      submit: {
        submit: async (intent) => {
          sent.push(intent.id);
          return { kind: 'ack', serverRevision: 2, rebaseSiblings: true };
        },
      },
      initial: base(),
    });
    await c.emit(write('i1', 'A', 'blocked', 1));
    const replacing = c.emit(write('i2', 'A', 'in_progress', 2));
    expect(statusOf(c, asIntentId('i1'))).toBe('superseded');

    await c.collectGarbage();
    // One step at a time: the sync waits its turn behind the emit.
    const synced = c.applySyncBatch([
      { entityTable: 'tasks', entityId: asEntityId('B'), value: { status: 'open' }, revision: 1 },
    ]);
    expect(statusOf(c, asIntentId('i1'))).toBe('superseded');
    expect(ops).not.toContain('remove:i1');

    insertParked.resolve();
    await expect(replacing).rejects.toThrow('out of memory');
    await synced;
    expect(ops).not.toContain('remove:i1');
    expect(ids(c)).toEqual(['i1:queued']);
    await c.flush();
    expect(sent).toEqual(['i1']);
  });
});

describe('applySyncBatch', () => {
  it('reconciles every entry in one call and GCs a confirmed intent whose handoff lands in the batch', async () => {
    const B = asEntityId('B');
    const { ops, persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      initial: base(), // A at revision 1
    });
    await c.emit(emitSpec());
    await c.flush(); // confirmed, base still rev 1 (no flicker)
    expect(c.snapshot().intents).toHaveLength(1);

    await c.applySyncBatch([
      { entityTable: 'tasks', entityId: B, value: { status: 'active' }, revision: 1 },
      { entityTable: 'tasks', entityId: A, value: { status: 'blocked' }, revision: 2 },
    ]);

    expect(c.snapshot().intents).toHaveLength(0); // GC'd on handoff, same as applySync
    expect(c.project('tasks', A)).toMatchObject({
      value: { status: 'blocked' },
      optimistic: false,
    });
    expect(c.project('tasks', B)).toMatchObject({ value: { status: 'active' }, optimistic: false });
    expect(ops.at(-1)).toBe('remove:i1');
  });

  it('is a no-op (no persistence call) for an empty batch', async () => {
    const { ops, persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'reject' }),
    });
    await c.applySyncBatch([]);
    expect(ops).toEqual([]);
  });

  it('produces the same final state as calling applySync once per entry, sequentially', async () => {
    const B = asEntityId('B');
    const entries = [
      { entityTable: 'tasks', entityId: A, value: { status: 'blocked' }, revision: 2 },
      { entityTable: 'tasks', entityId: B, value: { status: 'active' }, revision: 1 },
    ];

    const seq = fakePersistence();
    const cSeq = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: seq.persistence,
      submit: portReturning({ kind: 'reject' }),
      initial: base(),
    });
    for (const e of entries) await cSeq.applySync('tasks', e.entityId, e.value, e.revision);

    const batch = fakePersistence();
    const cBatch = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: batch.persistence,
      submit: portReturning({ kind: 'reject' }),
      initial: base(),
    });
    await cBatch.applySyncBatch(entries);

    expect(cBatch.project('tasks', A)).toEqual(cSeq.project('tasks', A));
    expect(cBatch.project('tasks', B)).toEqual(cSeq.project('tasks', B));
  });
});

// A create the server has not acknowledged, followed by an update of the same entity. The
// update must land after the create or be rejected visibly; it must never reach the server as a
// write for an entity that does not exist there. The fake server below answers such a write the
// way the real one does (a 404, which the port maps to `reject`) and records it, so every test
// can assert that it never happened.
describe('a queued create followed by an update of the same entity', () => {
  const NEW = asEntityId('new-task');
  const C = asIntentId('create');
  const U = asIntentId('update');
  const createSpec = {
    id: C,
    entityTable: 'tasks',
    entityId: NEW,
    change: { status: 'todo' },
    op: 'create' as const,
    expectedRevision: 0,
    auditLabel: 'task.create',
    createdAt: 1,
  };
  const updateSpec = {
    id: U,
    entityTable: 'tasks',
    entityId: NEW,
    change: { status: 'in_progress' },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt: 2,
  };

  /** Revision per entity the server holds; a write to an absent entity is recorded as `404:…`. */
  function fakeServer(ops: string[]) {
    const revisions = new Map<string, number>();
    return (intent: Intent<Partial<Task>>): ServerResult<Task> => {
      const current = revisions.get(intent.entityId);
      if (intent.expectedRevision === 0) {
        if (current !== undefined) {
          return { kind: 'conflict', serverRevision: current, serverValue: { status: '' } };
        }
        revisions.set(intent.entityId, 1);
        return { kind: 'ack', serverRevision: 1, rebaseSiblings: true };
      }
      if (current === undefined) {
        ops.push(`404:${intent.id}`);
        return { kind: 'reject' };
      }
      if (current !== intent.expectedRevision) {
        return { kind: 'conflict', serverRevision: current, serverValue: { status: '' } };
      }
      revisions.set(intent.entityId, current + 1);
      return { kind: 'ack', serverRevision: current + 1, rebaseSiblings: true };
    };
  }

  it('keeps a create whose send failed, and sends the update only after it', async () => {
    const { ops, persistence } = fakePersistence();
    const server = fakeServer(ops);
    let offline = true;
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: recordingPort(ops, (intent) => {
        if (offline) throw new Error('offline');
        return server(intent);
      }),
    });

    await c.emit(createSpec);
    await c.flush(); // transport failure: the create is requeued, unacknowledged
    await c.emit(updateSpec);

    expect(statusOf(c, C)).toBe('queued'); // not superseded by the update
    expect(statusOf(c, U)).toBe('queued');

    offline = false;
    await c.flush();

    expect(statusOf(c, C)).toBe('confirmed');
    expect(statusOf(c, U)).toBe('confirmed');
    expect(ops).toEqual([
      'insert:create:queued',
      'update:create:pending:-',
      'submit:create',
      'insert:update:queued',
      'update:create:pending:-',
      'submit:create',
      'update:create:confirmed:1',
      'update:update:pending:-',
      'submit:update',
      'update:update:confirmed:2',
    ]);
  });

  it('holds an update emitted while the create is in flight until the create acks', async () => {
    const { ops, persistence } = fakePersistence();
    const server = fakeServer(ops);
    const held = deferred<void>();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: recordingPort(ops, async (intent) => {
        if (intent.id === C) await held.promise;
        return server(intent);
      }),
    });

    await c.emit(createSpec);
    const inFlight = c.flush();
    await vi.waitFor(() => expect(statusOf(c, C)).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });
    await c.emit(updateSpec);

    await c.flush(); // the create is still on the wire: the update is held, not sent
    expect(ops).not.toContain('submit:update');
    expect(statusOf(c, U)).toBe('queued');

    held.resolve();
    await inFlight;
    await c.flush();

    expect(statusOf(c, U)).toBe('confirmed');
    expect(ops.filter((op) => op.startsWith('submit:'))).toEqual([
      'submit:create',
      'submit:update',
    ]);
    expect(ops.some((op) => op.startsWith('404:'))).toBe(false);
  });

  it('rejects the held update, recorded and persisted, when the create is rejected; the update is never sent', async () => {
    const { ops, persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: recordingPort(ops, () => ({ kind: 'reject' })),
    });

    await c.emit(createSpec);
    await c.emit(updateSpec);
    await c.flush();

    expect(statusOf(c, C)).toBe('rejected');
    expect(statusOf(c, U)).toBe('rejected');
    expect(c.listRejects().map((r) => r.intentId)).toEqual([C, U]);
    // the write held behind the refused insert gets its durable rejected status in the same write
    expect(ops).toEqual([
      'insert:create:queued',
      'insert:update:queued',
      'update:create:pending:-',
      'submit:create',
      'update:create:rejected:-:refuses update',
    ]);
  });
});

describe('a sync that lands while the refusal of a create is being stored', () => {
  const NEW = asEntityId('new-task');
  const spec = (id: string, expectedRevision: number, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId: NEW,
    change: { status: id },
    op: expectedRevision === 0 ? ('create' as const) : ('update' as const),
    expectedRevision,
    auditLabel: 'task.status.update',
    createdAt,
  });

  it.each([
    { name: 'delivers its row', before: [], during: [{ revision: 1, value: { status: 'x' } }] },
    { name: 'deletes its row', before: [{ revision: 1, value: { status: 'x' } }], during: [] },
  ])('$name: memory refuses exactly the writes the store did', async ({ before, during }) => {
    const { ops, persistence } = fakePersistence();
    const row = (rows: ReadonlyArray<{ revision: number; value: Task }>) =>
      rows.length === 0
        ? [{ entityTable: 'tasks', entityId: NEW, deleted: true as const }]
        : rows.map((it) => ({ entityTable: 'tasks', entityId: NEW, ...it }));
    const answer = deferred<ServerResult<Task>>();
    let synced: Promise<void> | undefined;
    const c: WritePathCoordinator<Task, string> = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: {
        async write(changes) {
          if (statusWritten(changes) === 'rejected') synced = c.applySyncBatch(row(during));
          await persistence.write(changes);
        },
      },
      submit: {
        // Only the create is answered: an edit that goes out stays queued, as when offline.
        submit: async (intent) => {
          if (intent.id !== 'create') throw new Error('offline');
          return answer.promise;
        },
      },
    });
    await c.emit(spec('create', 0, 1));
    await c.emit(spec('edit', 1, 2));
    const flushed = c.flush();
    await vi.waitFor(() => expect(statusOf(c, asIntentId('create'))).toBe('pending'));
    await c.applySyncBatch(row(before));
    answer.resolve({ kind: 'reject' });
    await flushed;
    await synced;

    const refusedInStore = ops.some((op) => op.endsWith(':refuses edit'));
    expect(refusedInStore).toBe(before.length === 0);
    expect(statusOf(c, asIntentId('edit'))).toBe(refusedInStore ? 'rejected' : 'queued');
  });
});

// Two paths in `flush`/`emit` that must check the intent's current state.
describe('retrying records and failed claims', () => {
  const I1 = asIntentId('i1');
  const I2 = asIntentId('i2');
  const spec = (id: IntentId, status: string) => ({
    id,
    entityTable: 'tasks',
    entityId: A,
    change: { status },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt: 1,
  });

  it('a retry-queued intent is not superseded by a later write to the same field: both are sent, in order', async () => {
    const { ops, persistence } = fakePersistence();
    let shed = true;
    const submit = recordingPort(ops, (intent) =>
      shed
        ? { kind: 'retry', retryAfterMs: 1234 }
        : { kind: 'ack', serverRevision: intent.id === I1 ? 2 : 3, rebaseSiblings: true }
    );
    const scheduled: Array<() => void> = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: base(),
      scheduleRetry: (fn) => scheduled.push(fn),
    });

    await c.emit(spec(I1, 'blocked'));
    await c.flush();
    expect(c.hasRetrying()).toBe(true);

    // Same entity and field: i1 was handed to the port, so the server may hold it.
    await c.emit(spec(I2, 'done'));
    expect(statusOf(c, I1)).toBe('queued');
    expect(statusOf(c, I2)).toBe('queued');
    expect(c.listRetrying().map((r) => r.intentId)).toEqual([I1]);
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'done' }, optimistic: true });

    shed = false;
    scheduled[0]?.(); // i1 waits out its delay; its timer's flush sends it, then i2
    await vi.waitFor(() => expect(statusOf(c, I2)).toBe('confirmed'), {
      timeout: scaledTimeout(1000),
    });
    expect(ops.filter((op) => op.startsWith('submit:'))).toEqual([
      'submit:i1',
      'submit:i1',
      'submit:i2',
    ]);
    expect(statusOf(c, I1)).toBe('confirmed');
    expect(statusOf(c, I2)).toBe('confirmed');
    expect(c.hasRetrying()).toBe(false);
  });

  it('a failed durable claim leaves the intent unsent: a later write to the same field supersedes it', async () => {
    const { ops, persistence } = fakePersistence();
    const flaky: IntentPersistence<Task> = {
      async write(changes) {
        if (statusWritten(changes) === 'pending') throw new Error('pglite: transient');
        await persistence.write(changes);
      },
    };
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: flaky,
      submit: recordingPort(ops, () => ({ kind: 'ack', serverRevision: 2, rebaseSiblings: true })),
      initial: base(),
    });

    await c.emit(spec(I1, 'blocked'));
    await expect(c.flush()).rejects.toThrow(/transient/);
    await c.emit(spec(I2, 'done'));

    expect(statusOf(c, I1)).toBe('superseded');
    expect(ops).not.toContain('submit:i1');
  });

  it('a write whose response was lost keeps its place when its next claim fails to persist', async () => {
    const { ops, persistence } = fakePersistence();
    let claims = 0;
    const flaky: IntentPersistence<Task> = {
      async write(changes) {
        if (statusWritten(changes) === 'pending' && ++claims === 2) {
          throw new Error('pglite: out of memory');
        }
        await persistence.write(changes);
      },
    };
    let sends = 0;
    const submit = recordingPort(ops, (intent) => {
      sends += 1;
      if (sends === 1) throw new Error('network timeout'); // the server applied i1; no answer
      return { kind: 'ack', serverRevision: intent.id === I1 ? 2 : 3, rebaseSiblings: true };
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: flaky,
      submit,
      initial: base(),
    });

    await c.emit(spec(I1, 'blocked'));
    await c.flush(); // sent, response lost: requeued
    await expect(c.flush()).rejects.toThrow(/out of memory/); // the second claim does not persist
    await c.emit(spec(I2, 'done'));

    expect(statusOf(c, I1)).toBe('queued');
    expect(statusOf(c, I2)).toBe('queued');
    await c.flush();
    expect(ops.filter((op) => op.startsWith('submit:'))).toEqual([
      'submit:i1',
      'submit:i1',
      'submit:i2',
    ]);
    expect(statusOf(c, I2)).toBe('confirmed');
  });

  it('a failed durable claim is requeued in memory, so the next flush submits the intent once and later writes are not held', async () => {
    const { ops, persistence } = fakePersistence();
    let failNextPending = true;
    const flaky: IntentPersistence<Task> = {
      async write(changes) {
        if (statusWritten(changes) === 'pending' && failNextPending) {
          failNextPending = false;
          throw new Error('pglite: transient');
        }
        await persistence.write(changes);
      },
    };
    const submit = recordingPort(ops, () => ({
      kind: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    }));
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: flaky,
      submit,
      initial: base(),
    });

    await c.emit(spec(I1, 'blocked'));
    await expect(c.flush()).rejects.toThrow(/transient/);
    expect(statusOf(c, I1)).toBe('queued'); // not wedged as an in-memory `pending`

    await c.flush();
    expect(submit.submit).toHaveBeenCalledTimes(1);
    expect(statusOf(c, I1)).toBe('confirmed');

    // The entity's later write is not held behind a phantom unacked insert.
    await c.emit({ ...spec(I2, 'done'), expectedRevision: 2 });
    await c.flush();
    expect(submit.submit).toHaveBeenCalledTimes(2);
  });
});

// A bulk edit emits one intent per field group at the same `expectedRevision`, and an offline edit
// is requeued and followed by the next edit. Neither may supersede the older, different-field
// intent: its edit would never be sent and no reject or conflict would record it.
describe('queued intents that write different fields', () => {
  interface BulkTask {
    assignee_id: string | null;
    checkpoint_date: string | null;
    status: string;
  }
  const bulkBase = () =>
    createLog<BulkTask>({
      tasks: {
        A: { value: { status: 'backlog', assignee_id: 'ann', checkpoint_date: null }, revision: 3 },
      },
    });
  const spec = (id: string, label: string, change: Partial<BulkTask>, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId: A,
    change,
    op: 'update' as const,
    expectedRevision: 3,
    auditLabel: label,
    createdAt,
  });
  const bulk = [
    spec('status', 'task.bulk.status', { status: 'todo' }, 1),
    spec('assignee', 'task.bulk.assignee', { assignee_id: null }, 2),
    spec('checkpoint', 'task.bulk.checkpoint', { checkpoint_date: '2026-12-01' }, 3),
  ];

  /** Records each submitted `{label, change, expectedRevision}` and acks with the next revision. */
  function bulkHarness(options: { offline?: () => boolean } = {}) {
    const ops: string[] = [];
    const sent: Array<{ change: unknown; expectedRevision: number; label: string }> = [];
    let revision = 3;
    const rows = new Map<string, string>();
    const persistence: IntentPersistence<BulkTask> = {
      async write(changes) {
        ops.push(describeWrite(changes));
        writeStatuses(rows, changes);
      },
    };
    const submit: IntentSubmitPort<BulkTask> = {
      async submit(intent) {
        if (options.offline?.() === true) throw new Error('offline');
        sent.push({
          label: intent.auditLabel,
          change: intent.change,
          expectedRevision: intent.expectedRevision,
        });
        if (intent.expectedRevision !== revision) {
          return {
            kind: 'conflict',
            serverRevision: revision,
            serverValue: bulkBase().base.get(rowKey('tasks', A))!.value,
          };
        }
        revision += 1;
        return { kind: 'ack', serverRevision: revision, rebaseSiblings: true };
      },
    };
    const c = createWritePathCoordinator<BulkTask, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: bulkBase(),
    });
    return { c, ops, rows, sent };
  }

  it('sends every field group of a bulk edit and projects them all', async () => {
    const { c, ops, sent } = bulkHarness();
    for (const s of bulk) await c.emit(s);

    expect(c.project('tasks', A)?.value).toEqual({
      status: 'todo',
      assignee_id: null,
      checkpoint_date: '2026-12-01',
    });

    await c.flush();

    expect(sent.map((s) => s.label)).toEqual([
      'task.bulk.status',
      'task.bulk.assignee',
      'task.bulk.checkpoint',
    ]);
    // Each later group was rebased onto the revision its predecessor produced, so none
    // conflicts against the user's own bulk edit.
    expect(sent.map((s) => s.expectedRevision)).toEqual([3, 4, 5]);
    expect(c.snapshot().intents.map((it) => it.status)).toEqual([
      'confirmed',
      'confirmed',
      'confirmed',
    ]);
    expect(c.hasConflict()).toBe(false);
    // Optimism holds until sync: all three confirmed fields still project.
    expect(c.project('tasks', A)?.value).toEqual({
      status: 'todo',
      assignee_id: null,
      checkpoint_date: '2026-12-01',
    });
    expect(ops.some((op) => op.includes('supersedes'))).toBe(false);
  });

  it('an offline edit survives the next edit of a different field; same-field edits still supersede; durable rows match memory', async () => {
    let offline = true;
    const { c, ops, rows, sent } = bulkHarness({ offline: () => offline });
    await c.emit(bulk[0]!);
    await c.flush(); // transport failure: requeued
    expect(statusOf2(c, 'status')).toBe('queued');

    await c.emit(bulk[1]!); // a different field: must not erase the offline status edit
    await c.emit(spec('assignee2', 'task.bulk.assignee', { assignee_id: 'bob' }, 4)); // same field
    expect(statusOf2(c, 'status')).toBe('queued');
    expect(statusOf2(c, 'assignee')).toBe('superseded');
    expect(statusOf2(c, 'assignee2')).toBe('queued');

    offline = false;
    await c.flush();
    expect(sent.map((s) => s.change)).toEqual([{ status: 'todo' }, { assignee_id: 'bob' }]);
    expect(ops).toContain('insert:assignee2:queued:supersedes assignee');
    expect(Object.fromEntries(rows)).toEqual({ assignee2: 'confirmed', status: 'confirmed' });
    for (const it of c.snapshot().intents) expect(rows.get(it.id)).toBe(it.status);
  });

  function statusOf2(c: WritePathCoordinator<BulkTask>, id: string) {
    return c.snapshot().intents.find((it) => it.id === asIntentId(id))?.status;
  }
});

// `emit` appends to the in-memory log synchronously but persists across awaits, so a second `emit`
// can append in the gap. Each call must insert the intent it appended: re-reading
// `log.intents.at(-1)` once its turn to persist comes would make the first call insert the second
// call's intent (a primary-key violation on the second insert) and lose its own.
describe('overlapping emits', () => {
  const B = asEntityId('B');
  const twoEntities = () =>
    createLog<Task>({
      tasks: {
        A: { value: { status: 'todo' }, revision: 1 },
        B: { value: { status: 'todo' }, revision: 1 },
      },
    });
  const emitFor = (id: string, entityId: typeof A, status: string, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId,
    change: { status },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt,
  });

  /**
   * The durable `statebloom_intents` table as the coordinator's persistence sees it: a second insert of one id
   * violates the primary key, and superseding a row that is not there yet is a silent no-op, as in
   * Postgres. `gated` parks every replacing insert until `release()`, which is how a test opens the
   * gap.
   */
  function durableTable() {
    const rows = new Map<string, string>();
    const ops: string[] = [];
    const gate = deferred<void>();
    let gated = false;
    const persistence: IntentPersistence<Task> = {
      async write(changes) {
        const inserted = insertedBy(changes);
        if (gated && inserted !== undefined && changes.length > 1) await gate.promise;
        writeStatuses(rows, changes);
        ops.push(inserted === undefined ? describeWrite(changes) : `insert:${inserted}`);
      },
    };
    return {
      ops,
      persistence,
      rows,
      hold: () => {
        gated = true;
      },
      release: () => {
        gated = false;
        gate.resolve();
      },
    };
  }

  const inMemory = (c: WritePathCoordinator<Task>) =>
    new Map(c.snapshot().intents.map((it) => [it.id as string, it.status]));

  it("persists each intent exactly once, in log order, when an emit appends during another emit's persistence", async () => {
    const table = durableTable();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: table.persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      initial: twoEntities(),
    });
    await c.emit(emitFor('a1', A, 'blocked', 1));

    table.hold();
    const a2 = c.emit(emitFor('a2', A, 'done', 2)); // supersedes a1: its insert parks on the gate
    const b1 = c.emit(emitFor('b1', B, 'blocked', 3)); // appends while a2 is parked
    expect(c.snapshot().intents.map((it) => it.id)).toEqual(['a1', 'a2', 'b1']);
    table.release();
    await Promise.all([a2, b1]);

    expect(table.ops.filter((op) => op.startsWith('insert:'))).toEqual([
      'insert:a1',
      'insert:a2',
      'insert:b1',
    ]);
    expect(table.rows).toEqual(inMemory(c));
  });

  it('never updates a row before its insert: an emit that supersedes an intent still being persisted leaves the durable row superseded', async () => {
    const table = durableTable();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: table.persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      initial: twoEntities(),
    });
    await c.emit(emitFor('a1', A, 'blocked', 1));

    table.hold();
    const a2 = c.emit(emitFor('a2', A, 'in_progress', 2)); // supersedes a1
    const a3 = c.emit(emitFor('a3', A, 'done', 3)); // supersedes a2, whose insert has not run yet
    table.release();
    await Promise.all([a2, a3]);

    expect(inMemory(c)).toEqual(
      new Map([
        ['a1', 'superseded'],
        ['a2', 'superseded'],
        ['a3', 'queued'],
      ])
    );
    expect(table.rows).toEqual(inMemory(c));
  });

  it('a persistence failure rejects only its own emit; the next emit still persists', async () => {
    const table = durableTable();
    let failNext = false;
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: {
        write: async (changes) => {
          if (failNext) {
            failNext = false;
            throw new Error('out of memory');
          }
          await table.persistence.write(changes);
        },
      },
      submit: portReturning({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      initial: twoEntities(),
    });

    failNext = true;
    const failed = c.emit(emitFor('a1', A, 'blocked', 1));
    const next = c.emit(emitFor('b1', B, 'blocked', 2));

    await expect(failed).rejects.toThrow('out of memory');
    await next;
    expect([...table.rows.keys()]).toEqual(['b1']);
  });

  it('hands the writes an emit replaces to the insert of the replacement, as one durable write', async () => {
    const table = durableTable();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: table.persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 2, rebaseSiblings: true }),
      initial: twoEntities(),
    });

    await c.emit(emitFor('a1', A, 'blocked', 1));
    await c.emit(emitFor('a2', A, 'done', 2));

    expect(table.ops).toEqual(['insert:a1', 'insert:a2']);
    expect(table.rows).toEqual(inMemory(c));
  });
});

describe('an emit whose persistence fails', () => {
  const spec = (id: string, entityId: typeof A, change: Partial<Task>, revision: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId,
    change,
    op: revision === 0 ? ('create' as const) : ('update' as const),
    expectedRevision: revision,
    auditLabel: revision === 0 ? 'task.create' : 'task.status.update',
    createdAt: Number(id.replaceAll(/\D/g, '')),
  });

  /**
   * Durable rows by id; `insert` throws for the ids in `failInsertOf` (a full store),
   * changing nothing.
   */
  function failingTable(...failInsertOf: string[]) {
    const rows = new Map<string, string>();
    const persistence: IntentPersistence<Task> = {
      async write(changes) {
        if (failInsertOf.includes(insertedBy(changes) ?? '')) {
          throw new Error('out of memory');
        }
        writeStatuses(rows, changes);
      },
    };
    return { persistence, rows };
  }

  it('a rejected create is neither kept nor sent; the retried save is sent once', async () => {
    const table = failingTable('i1');
    const ops: string[] = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: table.persistence,
      submit: recordingPort(ops, () => ({ kind: 'ack', serverRevision: 1, rebaseSiblings: true })),
    });

    await expect(c.emit(spec('i1', A, { status: 'todo' }, 0))).rejects.toThrow(/out of memory/);
    // the failed intent is gone from memory, so nothing projects it either.
    expect(statusOf(c, asIntentId('i1'))).toBeUndefined();
    expect(c.project('tasks', A)).toBeUndefined();

    // The user, told the save failed, saves again: a new intent id.
    await c.emit(spec('i2', asEntityId('A-retry'), { status: 'todo' }, 0));
    await c.flush();
    // only the retried create reaches the server.
    expect(ops).toEqual(['submit:i2']);
  });

  it('requeues the writes the failed emit superseded, in memory and in the store', async () => {
    const table = failingTable('i2');
    const ops: string[] = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: table.persistence,
      submit: recordingPort(ops, () => ({ kind: 'ack', serverRevision: 2, rebaseSiblings: true })),
      initial: base(),
    });

    await c.emit(spec('i1', A, { status: 'blocked' }, 1));
    await expect(c.emit(spec('i2', A, { status: 'done' }, 1))).rejects.toThrow(/out of memory/);

    expect(statusOf(c, asIntentId('i2'))).toBeUndefined(); //
    expect(statusOf(c, asIntentId('i1'))).toBe('queued'); //
    expect(table.rows).toEqual(new Map([['i1', 'queued']])); // durable row agrees
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'blocked' } });

    await c.flush();
    expect(ops).toEqual(['submit:i1']); //
  });

  it.each([
    { failing: ['i2'], left: ['i1:superseded', 'i3:queued'], name: 'is stored', sent: ['i3'] },
    { failing: ['i2', 'i3'], left: ['i1:queued'], name: 'fails too', sent: ['i1'] },
  ])(
    'a write that two emits replaced comes back only when both fail: the second $name',
    async ({ failing, left, sent }) => {
      const table = failingTable(...failing);
      const ops: string[] = [];
      const c = createWritePathCoordinator<Task, string>({
        entities: { tasks: 'id' },
        workspaceId: TEST_WS,
        persistence: table.persistence,
        submit: recordingPort(ops, () => ({
          kind: 'ack',
          serverRevision: 2,
          rebaseSiblings: true,
        })),
        initial: base(),
      });
      await c.emit(spec('i1', A, { status: 'blocked' }, 1));
      const failed = c.emit(spec('i2', A, { status: 'in_progress' }, 1));
      const last = c.emit(spec('i3', A, { status: 'done' }, 1)); // replaces i2, not stored yet
      const outcomes = await Promise.allSettled([failed, last]);
      expect(outcomes.map((it) => it.status === 'rejected')).toEqual([
        true,
        failing.includes('i3'),
      ]);

      expect(c.snapshot().intents.map((it) => `${it.id}:${it.status}`)).toEqual(left);
      expect([...table.rows].map(([id, status]) => `${id}:${status}`)).toEqual(left);
      await c.flush();
      expect(ops).toEqual(sent.map((id) => `submit:${id}`));
    }
  );

  it('a flush under way while a replacement fails sends the restored write once, and the rows agree', async () => {
    const B = asEntityId('B');
    const rows = new Map<string, string>();
    const insertGate = deferred<void>();
    const persistence: IntentPersistence<Task> = {
      async write(changes) {
        if (insertedBy(changes) === 'i2') {
          await insertGate.promise;
          throw new Error('out of memory');
        }
        writeStatuses(rows, changes);
      },
    };
    const z1Verdict = deferred<ServerResult<Task>>();
    const ops: string[] = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: recordingPort(ops, (intent) =>
        intent.id === 'z1'
          ? z1Verdict.promise
          : { kind: 'ack', serverRevision: 2, rebaseSiblings: true }
      ),
      initial: createLog<Task>({
        tasks: {
          A: { value: { status: 'todo' }, revision: 1 },
          B: { value: { status: 'todo' }, revision: 1 },
        },
      }),
    });

    await c.emit(spec('z1', B, { status: 'blocked' }, 1));
    await c.emit(spec('i1', A, { status: 'blocked' }, 1));
    const flushing = c.flush(); // claims z1 and parks on its submit, with i1 still ahead
    await vi.waitFor(() => expect(ops).toEqual(['submit:z1']), { timeout: scaledTimeout(1000) });

    const failed = c.emit(spec('i2', A, { status: 'done' }, 1));
    z1Verdict.resolve({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    // The flush's settle of z1 waits on the chain behind the parked insert: i1 is not sent meanwhile.
    await flushAsync();
    expect(statusOf(c, asIntentId('i1'))).toBe('superseded');
    expect(ops).toEqual(['submit:z1']);
    insertGate.resolve();
    await expect(failed).rejects.toThrow(/out of memory/);
    await flushing;

    // durable and in-memory state agree once the sequence settles.
    expect(statusOf(c, asIntentId('i1'))).toBe('confirmed');
    expect(rows.get('i1')).toBe(statusOf(c, asIntentId('i1')));
    expect(ops).toEqual(['submit:z1', 'submit:i1']);
  });
});

describe('an emit of an id whose first emit is still being stored', () => {
  const spec = (id: string, change: Partial<Task>, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId: A,
    change,
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt,
  });
  function gatedStore() {
    const inserts: string[] = [];
    let gate = Promise.withResolvers<void>();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: {
        async write(changes) {
          const inserted = insertedBy(changes);
          if (inserted === undefined) return;
          inserts.push(inserted);
          await gate.promise;
        },
      },
      submit: portReturning({ kind: 'reject' }),
      initial: base(),
    });
    return {
      c,
      inserts,
      settle(error?: Error) {
        if (error) gate.reject(error);
        else gate.resolve();
        gate = Promise.withResolvers<void>();
      },
    };
  }
  /** What each promise has done so far, without waiting for it. */
  async function progress(promises: ReadonlyArray<Promise<void>>): Promise<string[]> {
    const states = promises.map(() => 'waiting');
    promises.forEach((promise, i) => {
      promise.then(
        () => (states[i] = 'stored'),
        (error: Error) => (states[i] = error.message)
      );
    });
    await flushAsync();
    return states;
  }

  it('resolves only once the write is stored, and stores it once', async () => {
    const store = gatedStore();
    const both = [
      store.c.emit(spec('i1', { status: 'done' }, 1)),
      store.c.emit(spec('i1', { status: 'done' }, 1)),
    ];
    expect(await progress(both)).toEqual(['waiting', 'waiting']);
    store.settle();
    expect(await progress(both)).toEqual(['stored', 'stored']);
    await store.c.emit(spec('i1', { status: 'done' }, 1)); // stored: a no-op
    expect(store.inserts).toEqual(['i1']);
    expect(store.c.snapshot().intents).toHaveLength(1);
  });

  it('rejects with the write when it is not stored, without touching another emit; a retry can then succeed', async () => {
    const store = gatedStore();
    const both = [
      store.c.emit(spec('i1', { status: 'done' }, 1)),
      store.c.emit(spec('i1', { status: 'done' }, 1)),
    ];
    const other = store.c.emit(spec('i2', { note: 'kept' }, 2));
    await flushAsync();
    store.settle(new Error('out of memory'));
    expect(await progress([...both, other])).toEqual(['out of memory', 'out of memory', 'waiting']);
    expect(store.c.project('tasks', A)?.value).toEqual({ status: 'todo', note: 'kept' });
    store.settle();
    await other;

    const retried = store.c.emit(spec('i1', { status: 'done' }, 3));
    await flushAsync();
    store.settle();
    await retried;
    expect(store.inserts).toEqual(['i1', 'i2', 'i1']);
    expect(store.c.project('tasks', A)?.value).toEqual({ status: 'done', note: 'kept' });
  });
});

describe('overlapping flushes and one entity', () => {
  const B = asEntityId('B');
  const spec = (id: string, entityId: typeof A, status: string, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId,
    change: { status },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt,
  });
  const a1OnTheWire = (submitted: ReadonlyArray<string>) =>
    vi.waitFor(() => expect(submitted).toContain('a1'), { timeout: scaledTimeout(1000) });

  /**
   * An independent server model: optimistic concurrency on one revision counter per entity, the
   * first write (`a1`) parked until `release()`. `foreignAfterA1` lands someone else's write right
   * after `a1` applies, before its ack reaches the client.
   */
  function server(options: { foreignAfterA1?: boolean } = {}) {
    const submitted: string[] = [];
    const parked = deferred<void>();
    const revisions = new Map<string, number>([
      ['A', 1],
      ['B', 1],
    ]);
    const port: IntentSubmitPort<Task> = {
      async submit(intent) {
        submitted.push(intent.id);
        if (intent.id === 'a1') await parked.promise;
        const current = revisions.get(intent.entityId) ?? 0;
        if (intent.expectedRevision !== current) {
          return { kind: 'conflict', serverRevision: current, serverValue: { status: 'theirs' } };
        }
        revisions.set(intent.entityId, current + 1);
        if (intent.id === 'a1' && options.foreignAfterA1 === true) {
          revisions.set(intent.entityId, current + 2);
        }
        return { kind: 'ack', serverRevision: current + 1, rebaseSiblings: true };
      },
    };
    return { port, submitted, release: () => parked.resolve() };
  }

  const coordinator = (port: IntentSubmitPort<Task>) =>
    createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: fakePersistence().persistence,
      submit: port,
      initial: createLog<Task>({
        tasks: {
          A: { value: { status: 'todo' }, revision: 1 },
          B: { value: { status: 'todo' }, revision: 1 },
        },
      }),
    });

  it('holds a second write to an entity while its first is in flight, then sends it from the settling flush', async () => {
    const s = server();
    const c = coordinator(s.port);

    await c.emit(spec('a1', A, 'doing', 1));
    const first = c.flush(); // parks inside submit(a1)
    await a1OnTheWire(s.submitted);
    await c.emit(spec('a2', A, 'done', 2));
    await c.flush(); // the un-awaited flush every emit triggers; it returns while a1 is parked
    expect(s.submitted).toEqual(['a1']); // a2 is not on the wire beside a1

    s.release();
    await first;
    // sent by the flush that settled a1, with no further flush() call.
    expect(s.submitted).toEqual(['a1', 'a2']);
    expect(statusOf(c, asIntentId('a2'))).toBe('confirmed');
    expect(c.listConflicts()).toEqual([]); //
  });

  it('still sends a write to a different entity from the overlapping flush', async () => {
    const s = server();
    const c = coordinator(s.port);

    await c.emit(spec('a1', A, 'doing', 1));
    const first = c.flush();
    await a1OnTheWire(s.submitted);
    await c.emit(spec('a2', A, 'done', 2));
    await c.emit(spec('b1', B, 'doing', 3));
    await c.flush();
    expect(s.submitted).toEqual(['a1', 'b1']); //

    s.release();
    await first;
    expect(s.submitted).toEqual(['a1', 'b1', 'a2']);
    expect(c.listConflicts()).toEqual([]);
  });

  it('a foreign write landing between the held write and its predecessor still conflicts', async () => {
    const s = server({ foreignAfterA1: true });
    const c = coordinator(s.port);

    await c.emit(spec('a1', A, 'doing', 1));
    const first = c.flush();
    await a1OnTheWire(s.submitted);
    await c.emit(spec('a2', A, 'done', 2));
    await c.flush();
    s.release();
    await first;

    expect(s.submitted).toEqual(['a1', 'a2']);
    expect(c.listConflicts()).toMatchObject([
      { intentId: 'a2', expectedRevision: 2, serverRevision: 3 }, //
    ]);
  });
});

describe('a submit that throws', () => {
  const B = asEntityId('B');
  const spec = (id: string, entityId: typeof A, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId,
    change: { status: 'done' },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt,
  });
  const twoEntities = () =>
    createLog<Task>({
      tasks: {
        A: { value: { status: 'todo' }, revision: 1 },
        B: { value: { status: 'todo' }, revision: 1 },
      },
    });
  /** An adapter whose `readRevision` dereferences `body.data`, as a real one does: a 204 throws. */
  const mutation: EntityMutationAdapter = {
    createPath: () => '/tasks',
    updatePath: (_ws, entityId) => `/tasks/${entityId}`,
    readRevision: (body) => (body as { data: { revision: number } }).data.revision,
    readConflict: () => undefined,
  };

  it('an adapter that throws on a 2xx keeps that intent queued, since the server may have applied it, and the flush goes on to other entities', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const sent: string[] = [];
    const send: MutationSender = async ({ path }) => {
      sent.push(path);
      return path === '/tasks/A'
        ? { status: 204, body: null }
        : { status: 200, body: { data: { revision: 2 } } };
    };
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: fakePersistence().persistence,
      submit: createHttpIntentSubmitPort<Task>({ mutation, send, workspaceId: TEST_WS }),
      initial: twoEntities(),
      scheduleRetry: () => {},
    });
    await c.emit(spec('poison', A, 1));
    await c.emit(spec('healthy', B, 2));

    await c.flush();

    expect(sent).toEqual(['/tasks/A', '/tasks/B']); // B is sent in the same flush
    expect(c.listRejects()).toEqual([]);
    expect(c.listRetrying().map((r) => r.intentId)).toEqual(['poison']);
    expect(statusOf(c, asIntentId('healthy'))).toBe('confirmed');
  });

  const broken = (): never => {
    throw new TypeError('the adapter is wrong');
  };
  it.each<
    [string, 'refuses' | 'retries', Partial<EntityMutationAdapter>, 'create' | 'update', number]
  >([
    ['readRevision', 'retries', { readRevision: broken }, 'update', 200],
    ['readRevision', 'retries', { readRevision: () => undefined }, 'update', 204],
    ['readConflict', 'refuses', { readConflict: broken }, 'update', 409],
    ['updatePath', 'refuses', { updatePath: broken }, 'update', 200],
    ['createPath', 'refuses', { createPath: broken }, 'create', 200],
  ])(
    'a failing %s %s the write and is reported once, without the change or the body (%#)',
    async (callback, outcome, override, op, status) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const c = createWritePathCoordinator<Task, string>({
          entities: { tasks: 'id' },
          workspaceId: TEST_WS,
          persistence: fakePersistence().persistence,
          submit: createHttpIntentSubmitPort<Task>({
            mutation: { ...mutation, ...override },
            send: async () => ({ status, body: { secret: 'server text' } }),
            workspaceId: TEST_WS,
          }),
          initial: twoEntities(),
          scheduleRetry: () => {},
        });
        const entityId = op === 'create' ? asEntityId('new') : A;
        const expectedRevision = op === 'create' ? 0 : 1;
        const change = { note: 'user text' };
        await c.emit({ ...spec('a1', entityId, 1), change, expectedRevision, op });
        await c.flush();

        expect(c.listRejects().map((r) => r.reason)).toEqual(
          outcome === 'refuses' ? ['refused'] : []
        );
        expect(c.hasRetrying()).toBe(outcome === 'retries');
        expect(error).toHaveBeenCalledTimes(1);
        const reported = error.mock.calls[0]?.map(String).join(' ');
        expect(reported).toContain(callback);
        expect(reported).toContain('task.status.update');
        expect(reported).not.toMatch(/user text|server text/);
        if (Object.values(override).includes(broken)) {
          expect(reported).toContain('the adapter is wrong');
        }
      } finally {
        error.mockRestore();
      }
    }
  );

  it('a refusal by the server is not reported as a fault of the adapter', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const port = createHttpIntentSubmitPort<Task>({
        mutation,
        send: async () => ({ status: 422, body: {} }),
        workspaceId: TEST_WS,
      });
      const c = createWritePathCoordinator<Task, string>({
        entities: { tasks: 'id' },
        workspaceId: TEST_WS,
        persistence: fakePersistence().persistence,
        submit: port,
        initial: twoEntities(),
      });
      await c.emit(spec('a1', A, 1));
      await c.flush();
      expect(c.hasReject()).toBe(true);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it('a send() rejection requeues each write, goes on to the next entity, and is reported to onSubmitError', async () => {
    const { ops, persistence } = fakePersistence();
    const offline = new TypeError('Failed to fetch');
    const reported: Array<[IntentId, unknown]> = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: createHttpIntentSubmitPort<Task>({
        mutation,
        send: async () => {
          throw offline;
        },
        workspaceId: TEST_WS,
      }),
      initial: twoEntities(),
      onSubmitError: (intentId, error) => reported.push([intentId, error]),
    });
    await c.emit(spec('a1', A, 1));
    await c.emit(spec('b1', B, 2));

    await c.flush();

    expect(statusOf(c, asIntentId('a1'))).toBe('queued'); // offline: requeued
    expect(statusOf(c, asIntentId('b1'))).toBe('queued');
    // Requeued in memory; the stored rows stay pending.
    expect(ops.filter((op) => op.startsWith('update:'))).toEqual([
      'update:a1:pending:-',
      'update:b1:pending:-',
    ]);
    expect(c.hasReject()).toBe(false);
    // Reported to the hook. Every submit threw, so no attempt is counted: the device looks offline.
    expect(reported).toEqual([
      [asIntentId('a1'), offline],
      [asIntentId('b1'), offline],
    ]);
    expect(c.hasRetrying()).toBe(false);
  });
});

// A failure in a flush nobody awaits must still reach the application: a full or failing store
// otherwise stops every write without a word.
describe('flush failures reach the application', () => {
  it('hands a failure of the delayed flush after a retry verdict to onFlushError', async () => {
    const { persistence } = fakePersistence();
    const storeFull = new Error('out of memory');
    let failClaims = false;
    const scheduled: Array<() => void> = [];
    const flushErrors: unknown[] = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: {
        async write(changes) {
          if (statusWritten(changes) === 'pending' && failClaims) throw storeFull;
          await persistence.write(changes);
        },
      },
      submit: portReturning({ kind: 'retry', retryAfterMs: 10 }),
      initial: base(),
      onFlushError: (error) => flushErrors.push(error),
      scheduleRetry: (fn) => scheduled.push(fn),
    });
    await c.emit(emitSpec());
    await c.flush();

    failClaims = true;
    scheduled[0]?.();
    await vi.waitFor(() => expect(flushErrors).toEqual([storeFull]), {
      timeout: scaledTimeout(1000),
    });
    expect(statusOf(c, asIntentId('i1'))).toBe('queued');
  });
});

// One write that fails on every attempt (a body the transport cannot send, a request that always
// times out) must not hold back other entities' writes. Writes to its own entity stay behind it, in
// order. At the retry cap it is surfaced on `listRejects` as unanswered, and only the user's
// explicit retry or discard moves it on.
describe('a write that keeps failing', () => {
  const B = asEntityId('B');
  const POISON = asIntentId('a1');
  const LATER = asIntentId('a2');
  const twoEntities = () =>
    createLog<Task>({
      tasks: {
        A: { value: { status: 'todo' }, revision: 1 },
        B: { value: { status: 'todo' }, revision: 1 },
      },
    });
  const write = (id: string, entityId: typeof A, change: Partial<Task>) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId,
    change,
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt: 1,
  });

  /** A coordinator whose port throws for `a1` and acks every other write, recording the sends. */
  function poisoned(options: { initial?: IntentLog<Task> } = {}) {
    const { ops, persistence } = fakePersistence();
    const reported: IntentId[] = [];
    let revision = 1;
    const submit = recordingPort(ops, (intent) => {
      if (intent.id === POISON) throw new TypeError('Do not know how to serialize a BigInt');
      revision += 1;
      return { kind: 'ack', serverRevision: revision, rebaseSiblings: true };
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: options.initial ?? twoEntities(),
      retryAttemptCap: 2,
      onSubmitError: (intentId) => reported.push(intentId),
    });
    const sent = () => ops.filter((op) => op.startsWith('submit:'));
    return { c, ops, reported, sent };
  }

  it('sends the other entity in the same flush and holds the later write to its own entity', async () => {
    const { c, reported, sent } = poisoned();
    await c.emit(write('a1', A, { status: 'blocked' }));
    await c.emit(write('a2', A, { note: 'after the poison' }));
    await c.emit(write('b1', B, { status: 'done' }));

    await c.flush();

    expect(sent()).toEqual(['submit:a1', 'submit:b1']);
    expect(statusOf(c, asIntentId('b1'))).toBe('confirmed');
    expect(statusOf(c, LATER)).toBe('queued'); // never sent ahead of a1
    expect(reported).toEqual([POISON]);
    expect(c.listRetrying()).toEqual([expect.objectContaining({ intentId: POISON, attempt: 1 })]);
  });

  it('at the cap, surfaces the write as unanswered, keeps its overlay, and sends neither it nor the write behind it', async () => {
    const { c, sent } = poisoned();
    await c.emit(write('a1', A, { status: 'blocked' }));
    await c.emit(write('a2', A, { note: 'after the poison' }));
    await c.emit(write('b1', B, { status: 'done' }));
    await c.flush(); // attempt 1, b1 answered
    await c.emit({ ...write('b2', B, { status: 'archived' }), expectedRevision: 2 });
    await c.flush(); // attempt 2: the cap, b2 answered

    expect(c.listRejects()).toEqual([
      {
        intentId: POISON,
        op: 'update',
        entityTable: 'tasks',
        entityId: A,
        change: { status: 'blocked' },
        auditLabel: 'task.status.update',
        reason: 'unanswered',
      },
    ]);
    expect(c.hasReject()).toBe(true);
    expect(c.listRetrying()).toEqual([]);
    expect(c.project('tasks', A)).toMatchObject({
      value: { status: 'blocked', note: 'after the poison' },
      optimistic: true,
    });

    await c.acknowledgeReject(POISON); // an application acknowledging every notice drops nothing
    await c.flush();
    expect(sent()).toEqual(['submit:a1', 'submit:b1', 'submit:a1', 'submit:b2']);
    expect(statusOf(c, POISON)).toBe('queued');
    expect(statusOf(c, LATER)).toBe('queued');
  });

  it('retryUnanswered sends it again with its attempts reset, then the write held behind it', async () => {
    let poisonFails = true;
    const { ops, persistence } = fakePersistence();
    let revision = 1;
    const submit = recordingPort(ops, (intent) => {
      if (intent.id === POISON && poisonFails) throw new TypeError('Failed to fetch');
      revision += 1;
      return { kind: 'ack', serverRevision: revision, rebaseSiblings: true };
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: twoEntities(),
      retryAttemptCap: 1,
    });
    await c.emit(write('a1', A, { status: 'blocked' }));
    await c.emit(write('a2', A, { note: 'after the poison' }));
    await c.emit(write('b1', B, { status: 'done' }));
    await c.flush(); // the cap of 1: surfaced
    expect(c.listRejects().map((r) => r.reason)).toEqual(['unanswered']);

    poisonFails = false;
    c.retryUnanswered(POISON);
    expect(c.listRejects()).toEqual([]);
    await c.flush();

    expect(ops.filter((op) => op.startsWith('submit:'))).toEqual([
      'submit:a1',
      'submit:b1',
      'submit:a1',
      'submit:a2',
    ]);
    expect(statusOf(c, POISON)).toBe('confirmed');
    expect(statusOf(c, LATER)).toBe('confirmed');
  });

  it('discardUnanswered drops it in memory and durably, reverts its overlay, and frees the write behind it', async () => {
    const { c, ops, sent } = poisoned();
    await c.emit(write('a1', A, { status: 'blocked' }));
    await c.emit(write('a2', A, { note: 'after the poison' }));
    await c.emit(write('b1', B, { status: 'done' }));
    await c.flush();
    await c.emit({ ...write('b2', B, { status: 'archived' }), expectedRevision: 2 });
    await c.flush(); // the cap

    await c.discardUnanswered(POISON);

    expect(ops).toContain('remove:a1');
    expect(c.snapshot().intents.some((it) => it.id === POISON)).toBe(false);
    expect(c.listRejects()).toEqual([]);
    expect(c.project('tasks', A)).toMatchObject({
      value: { status: 'todo', note: 'after the poison' },
    });
    await c.flush();
    expect(sent().at(-1)).toBe('submit:a2');
    expect(statusOf(c, LATER)).toBe('confirmed');
  });

  it('a later write over every field of an unanswered write queues behind it instead of replacing it', async () => {
    const { c, sent } = poisoned();
    await c.emit(write('a1', A, { status: 'blocked' }));
    await c.emit(write('b1', B, { status: 'done' }));
    await c.flush();
    await c.emit({ ...write('b2', B, { status: 'archived' }), expectedRevision: 2 });
    await c.flush(); // the cap

    // The server may have applied a1, so only its `intent_id` can be replayed: a3 waits behind it.
    await c.emit(write('a3', A, { status: 'archived' }));
    await c.flush();
    expect(statusOf(c, POISON)).toBe('queued');
    expect(c.listRejects().map((r) => r.intentId)).toEqual([POISON]);
    expect(sent()).not.toContain('submit:a3');

    await c.discardUnanswered(POISON);
    await c.flush();
    expect(sent().at(-1)).toBe('submit:a3');
    expect(c.project('tasks', A)).toMatchObject({ value: { status: 'archived' } });
  });

  it('does not count a throw while every submit of the flush throws: an offline write is never surfaced', async () => {
    const { persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: {
        submit: async () => {
          throw new TypeError('Failed to fetch');
        },
      },
      initial: base(),
      retryAttemptCap: 2,
    });
    await c.emit(emitSpec());
    for (let i = 0; i < 5; i++) await c.flush();

    expect(c.hasReject()).toBe(false);
    expect(c.hasRetrying()).toBe(false);
    expect(statusOf(c, asIntentId('i1'))).toBe('queued');
  });

  it('waits out a retry verdict before sending it again, even when another flush runs first', async () => {
    const { ops, persistence } = fakePersistence();
    const scheduled: Array<() => void> = [];
    let aCalls = 0;
    const submit = recordingPort(ops, (intent) => {
      if (intent.entityId !== A) return { kind: 'ack', serverRevision: 2, rebaseSiblings: true };
      aCalls += 1;
      return aCalls === 1
        ? { kind: 'retry', retryAfterMs: 30_000 }
        : { kind: 'ack', serverRevision: aCalls + 1, rebaseSiblings: true };
    });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit,
      initial: twoEntities(),
      scheduleRetry: (fn) => scheduled.push(fn),
    });
    await c.emit(write('a1', A, { status: 'blocked' }));
    await c.emit(write('a2', A, { note: 'after the load shed' }));
    await c.flush();
    await c.emit(write('b1', B, { status: 'done' }));
    await c.flush(); // before the delay: b1 only

    expect(ops.filter((op) => op.startsWith('submit:'))).toEqual(['submit:a1', 'submit:b1']);

    scheduled[0]?.();
    await vi.waitFor(() => expect(statusOf(c, LATER)).toBe('confirmed'), {
      timeout: scaledTimeout(1000),
    });
    expect(ops.filter((op) => op.startsWith('submit:'))).toEqual([
      'submit:a1',
      'submit:b1',
      'submit:a1',
      'submit:a2',
    ]);
  });
});

// An ack can rebase, or a refused create can reject, a write whose emit is still inserting its row
// behind earlier durable writes. The insert carries the values from before the settle, so the
// settle's durable write must land after it, not on a row that does not exist yet.
describe('a settle while a later emit is still being written', () => {
  it('writes the rebased revision after the sibling insert that was still parked', async () => {
    const ops: string[] = [];
    const parked = deferred<void>();
    const parkInsertOf = asIntentId('i2'); // its insert waits until the test lets it land
    const persistence: IntentPersistence<Task> = {
      async write(changes) {
        if (insertedBy(changes) === parkInsertOf) await parked.promise;
        for (const it of changes) {
          if (it.op === 'insert') {
            ops.push(`insert:${it.intent.id}:expects ${it.intent.expectedRevision}`);
          } else if (it.op === 'update') {
            const { expectedRevision, serverRevision, status } = it.set;
            ops.push(
              expectedRevision === undefined
                ? `update:${it.ids.join(',')}:${status}:${serverRevision ?? '-'}`
                : `rebase:${it.ids.join(',')}:expects ${expectedRevision}`
            );
          }
        }
      },
    };
    const held = deferred<ServerResult<Task>>();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: { submit: () => held.promise },
      initial: base(),
    });
    await c.emit(emitSpec());
    const flushing = c.flush();
    await vi.waitFor(() => expect(statusOf(c, asIntentId('i1'))).toBe('pending'), {
      timeout: scaledTimeout(1000),
    });

    const emitting = c.emit({ ...emitSpec(), id: asIntentId('i2'), change: { note: 'later' } });
    held.resolve({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    await flushAsync();
    expect(statusOf(c, asIntentId('i1'))).toBe('pending'); // answered, not stored yet
    parked.resolve();
    await Promise.all([flushing, emitting]);
    expect(statusOf(c, asIntentId('i1'))).toBe('confirmed');

    expect(ops.slice(-3)).toEqual([
      'insert:i2:expects 1',
      'update:i1:confirmed:2',
      'rebase:i2:expects 2', // after the insert, so the row it rebases exists
    ]);
  });
});

describe('an edit of an unsent create pinned at the projected revision', () => {
  const NOTE = asEntityId('note');
  const create = (id: string, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId: NOTE,
    change: { status: 'draft' },
    op: 'create' as const,
    expectedRevision: 0,
    auditLabel: 'task.create',
    createdAt,
  });

  it('keeps the create queued and sends its POST before the PATCH', async () => {
    const ops: string[] = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: fakePersistence().persistence,
      submit: recordingPort(ops, (intent) => ({
        kind: 'ack',
        serverRevision: intent.auditLabel === 'task.create' ? 1 : 2,
        rebaseSiblings: true,
      })),
    });
    await c.emit(create('create', 1));
    // The natural adopter code: pin the edit at the revision the coordinator projects.
    const revision = c.project('tasks', NOTE)?.revision;
    await c.emit({
      id: asIntentId('rename'),
      entityTable: 'tasks',
      entityId: NOTE,
      change: { status: 'final' },
      op: (revision ?? 0) === 0 ? 'create' : 'update',
      expectedRevision: revision ?? 0,
      auditLabel: 'task.status.update',
      createdAt: 2,
    });

    expect(statusOf(c, asIntentId('create'))).toBe('queued'); //
    expect(revision).toBe(1); // the first stored revision, never the create sentinel 0
    await c.flush();
    expect(ops).toEqual(['submit:create', 'submit:rename']); // POST before PATCH
    expect(statusOf(c, asIntentId('rename'))).toBe('confirmed');
  });

  it('keeps an edit the store has when its create was not stored and is made again', async () => {
    type Row = { note?: string; title?: string };
    const sent: string[] = [];
    const { persistence } = fakePersistence();
    let isBroken = true;
    const c = createWritePathCoordinator<Row, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: {
        async write(changes, tx) {
          if (isBroken) throw new Error('the insert failed');
          await persistence.write(changes, tx);
        },
      },
      submit: {
        async submit(intent) {
          sent.push(intent.id);
          return { rebaseSiblings: true, serverRevision: sent.length, kind: 'ack' };
        },
      },
    });
    const make = (id: string, createdAt: number) =>
      c.emit({ ...create(id, createdAt), change: { title: 'mine' } });
    await expect(make('create', 1)).rejects.toThrow('the insert failed');
    isBroken = false;
    await c.emit({
      ...create('note', 2),
      auditLabel: 'task.note.update',
      change: { note: 'kept' },
      expectedRevision: 1,
      op: 'update',
    });
    await make('create again', 3);

    expect(c.project('tasks', NOTE)?.value).toEqual({ note: 'kept', title: 'mine' });
    await c.flush();
    expect(sent).toEqual(['create again', 'note']);
    expect(c.listRejects()).toEqual([]);
  });

  it('sends an edit first that comes back because its replacement was not stored', async () => {
    type Row = { done?: boolean; note?: string; title?: string };
    const sent: Array<[string, number]> = [];
    const { persistence } = fakePersistence();
    const c = createWritePathCoordinator<Row, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: {
        async write(changes, tx) {
          await Promise.resolve();
          if (changes.some((it) => it.op === 'insert' && it.intent.id === 'b')) {
            throw new Error('the insert failed');
          }
          await persistence.write(changes, tx);
        },
      },
      submit: {
        async submit({ expectedRevision, id }) {
          sent.push([id, expectedRevision]);
          return { rebaseSiblings: true, serverRevision: expectedRevision + 1, kind: 'ack' };
        },
      },
    });
    const edit = (id: string, change: Row) =>
      c.emit({
        ...create(id, 1),
        auditLabel: 'task.edit',
        change,
        expectedRevision: 1,
        op: 'update',
      });
    await edit('a', { done: true, title: 'a' });
    await edit('c', { note: 'n', title: 'c' });
    const flushed = c.flush();
    const replacing = edit('b', { done: false, title: 'b' }); // replaces `a` alone
    await expect(replacing).rejects.toThrow('the insert failed');
    await flushed;

    expect(sent).toEqual([
      ['a', 1],
      ['c', 2],
    ]);
  });

  it('takes the answer to an edit that was on its way when its row was made again', async () => {
    const sent: string[] = [];
    const { persistence } = fakePersistence();
    const parked = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    let isParked = false;
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: {
        async write(changes, tx) {
          if (isParked) {
            isParked = false;
            reached.resolve();
            await parked.promise;
          }
          await persistence.write(changes, tx);
        },
      },
      submit: {
        async submit(intent) {
          sent.push(intent.id);
          return intent.id === 'edit'
            ? { kind: 'reject' }
            : { rebaseSiblings: true, serverRevision: 1, kind: 'ack' };
        },
      },
    });
    await c.emit({
      ...create('edit', 1),
      auditLabel: 'task.status.update',
      expectedRevision: 1,
      op: 'update',
    });
    isParked = true;
    const flushed = c.flush();
    await reached.promise; // its claim is being stored
    const made = c.emit({ ...create('again', 2), change: {} });
    parked.resolve();
    await Promise.all([flushed, made]);
    await c.flush();

    expect(sent).toEqual(['edit', 'again']);
    expect(c.listRejects().map((it) => it.intentId)).toEqual(['edit']);
  });

  it('ignores an emit that is repeated after its write was replaced and collected', async () => {
    const sent: string[] = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: fakePersistence().persistence,
      submit: {
        async submit(intent) {
          sent.push(intent.id);
          return { rebaseSiblings: true, serverRevision: 2, kind: 'ack' };
        },
      },
    });
    const edit = (id: string, status: string) =>
      c.emit({
        ...create(id, 1),
        auditLabel: 'task.status.update',
        change: { status },
        expectedRevision: 1,
        op: 'update',
      });
    await edit('older', 'x');
    await edit('newer', 'y');
    await c.flush();
    await edit('older', 'x');
    await c.flush();
    expect(sent).toEqual(['newer']);
  });

  it('a second genuine create still supersedes a queued create', async () => {
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: fakePersistence().persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 1, rebaseSiblings: true }),
    });
    await c.emit(create('first', 1));
    await c.emit(create('second', 2));
    expect(statusOf(c, asIntentId('first'))).toBe('superseded'); //
    expect(statusOf(c, asIntentId('second'))).toBe('queued');
  });
});

describe('the coordinator base map under sync', () => {
  const B = 10_000;
  const seeded = () =>
    createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: fakePersistence().persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 1, rebaseSiblings: true }),
      initial: createLog<Task>({
        tasks: Object.fromEntries(
          Array.from({ length: B }, (_, i) => [
            `t${i}`,
            { value: { status: `task ${i}` }, revision: 1 },
          ])
        ),
      }),
    });
  /** Map entries written while `run` runs: a whole-map copy writes every entry through `set`. */
  async function mapWrites(run: () => Promise<void>): Promise<number> {
    const set = vi.spyOn(Map.prototype, 'set');
    try {
      await run();
      return set.mock.calls.length;
    } finally {
      set.mockRestore();
    }
  }

  it('a 1-row applySync over a 10k base copies no entries when no snapshot is outstanding', async () => {
    const c = seeded();
    // The first write copies the caller-owned `initial` map once; it is never written in place.
    await c.applySync('tasks', asEntityId('t0'), { status: 'warm' }, 2);

    const writes = await mapWrites(() =>
      c.applySync('tasks', asEntityId('t42'), { status: 'renamed' }, 2)
    );

    expect(writes).toBeLessThan(100); // not O(base): ~1 entry, not 10,000
    expect(c.snapshot().base.get(rowKey('tasks', asEntityId('t42')))).toMatchObject({
      value: { status: 'renamed' },
      revision: 2,
    });
    expect(c.snapshot().base.size).toBe(B);
  });

  it('a snapshot taken before a sync and the initial log keep the rows they held', async () => {
    const initial = createLog<Task>({ tasks: { A: { value: { status: 'todo' }, revision: 1 } } });
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: fakePersistence().persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 1, rebaseSiblings: true }),
      initial,
    });
    await c.applySync('tasks', A, { status: 'doing' }, 2);
    const before = c.snapshot();
    await c.applySync('tasks', A, { status: 'done' }, 3);

    expect(initial.base.get(rowKey('tasks', A))?.value).toEqual({ status: 'todo' });
    expect(before.base.get(rowKey('tasks', A))?.value).toEqual({ status: 'doing' });
    expect(c.snapshot().base.get(rowKey('tasks', A))?.value).toEqual({ status: 'done' });
  });

  it('a hard delete of an overlay-table row removes the entity from the base', async () => {
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: fakePersistence().persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 1, rebaseSiblings: true }),
      initial: createLog<Task>({
        tasks: {
          A: { value: { status: 'todo' }, revision: 1 },
          B: { value: { status: 'todo' }, revision: 1 },
        },
      }),
    });
    const sink = createSyncBackSink<Task>({ applyChanges: async () => {} }, c, {
      baseTable: 'tasks',
    });

    await sink.applyChanges('tasks', [{ op: 'delete', key: { id: 'A' } }]);
    await sink.applyChanges('comments', [{ op: 'delete', key: { id: 'B' } }]);

    expect(c.snapshot().base.has(rowKey('tasks', A))).toBe(false); //
    expect(c.snapshot().base.has(rowKey('tasks', asEntityId('B')))).toBe(true); // another table's delete
  });

  it('follows batch order: an upsert before the delete is dropped, one after it re-creates the row', async () => {
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence: fakePersistence().persistence,
      submit: portReturning({ kind: 'ack', serverRevision: 1, rebaseSiblings: true }),
      initial: createLog<Task>({ tasks: { D: { value: { status: 'old' }, revision: 3 } } }),
    });
    const sink = createSyncBackSink<Task>({ applyChanges: async () => {} }, c, {
      baseTable: 'tasks',
    });

    await sink.applyChanges('tasks', [
      { op: 'upsert', row: { id: 'C', status: 'gone', revision: 5 } },
      { op: 'delete', key: { id: 'C' } },
      { op: 'delete', key: { id: 'D' } },
      { op: 'upsert', row: { id: 'D', status: 'recreated', revision: 1 } },
    ]);

    expect(c.snapshot().base.has(rowKey('tasks', asEntityId('C')))).toBe(false);
    expect(c.snapshot().base.get(rowKey('tasks', asEntityId('D')))?.revision).toBe(1);
  });
});

// An application that got no answer to an emit may make it again, with the same id.
describe('an emit of an intent already in the log', () => {
  it('is ignored: the original is kept, and nothing is persisted, superseded or sent twice', async () => {
    const rows = new Map<string, string>();
    const persistence: IntentPersistence<Task> = {
      write: async (changes) => writeStatuses(rows, changes),
    };
    const ops: string[] = [];
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: recordingPort(ops, () => ({ kind: 'ack', serverRevision: 2, rebaseSiblings: true })),
      initial: base(),
    });
    const spec = {
      id: asIntentId('i1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'done' },
      op: 'update' as const,
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      createdAt: 1,
    };

    await c.emit(spec);
    await expect(c.emit(spec)).resolves.toBeUndefined();

    expect(c.snapshot().intents.map((it) => `${it.id}:${it.status}`)).toEqual(['i1:queued']);
    expect(rows).toEqual(new Map([['i1', 'queued']]));
    await c.flush();
    expect(ops).toEqual(['submit:i1']);
  });
});

describe('overlapping flushes settling different entities', () => {
  const B = asEntityId('B');
  const spec = (id: string, entityId: typeof A, createdAt: number) => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId,
    change: { status: 'doing' },
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.status.update',
    createdAt,
  });

  /** Two flushes in flight; a1's settle write is parked while b1 is answered with `b1Result`. */
  async function run(b1Result: ServerResult<Task>) {
    const ops: string[] = [];
    const a1Wire = deferred<void>();
    const b1Wire = deferred<void>();
    const a1Write = deferred<void>();
    const persistence: IntentPersistence<Task> = {
      async write(changes) {
        const [first] = changes;
        const conflict = first?.op === 'update' && first.set.conflict !== undefined;
        ops.push(`${describeWrite(changes)}${conflict ? ':conflict' : ''}`);
        if (describeWrite(changes) === 'update:a1:confirmed:2') await a1Write.promise;
      },
    };
    const port: IntentSubmitPort<Task> = {
      async submit(intent) {
        if (intent.id === 'a1') {
          await a1Wire.promise;
          return { kind: 'ack', serverRevision: 2, rebaseSiblings: true };
        }
        await b1Wire.promise;
        return b1Result;
      },
    };
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: port,
      initial: createLog<Task>({
        tasks: {
          A: { value: { status: 'todo' }, revision: 1 },
          B: { value: { status: 'todo' }, revision: 1 },
        },
      }),
    });
    await c.emit(spec('a1', A, 1));
    await c.emit(spec('b1', B, 2));
    const f1 = c.flush(); // claims a1
    const f2 = c.flush(); // skips a1, claims b1
    a1Wire.resolve();
    await vi.waitFor(() => expect(ops).toContain('update:a1:confirmed:2'), {
      timeout: scaledTimeout(1000),
    });
    b1Wire.resolve(); // f2 has b1's answer while f1 is still writing a1's
    await flushAsync();
    // Neither answer is stored yet, so neither shows.
    expect(statusOf(c, asIntentId('a1'))).toBe('pending');
    expect(statusOf(c, asIntentId('b1'))).toBe('pending');
    a1Write.resolve(); // settle writes land in order: f1's, then f2's
    await Promise.all([f1, f2]);
    return ops;
  }

  it('a flush never rewrites a row another flush already settled', async () => {
    const ops = await run({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    expect(ops.filter((op) => op.startsWith('update:b1:') && !op.includes(':pending:'))).toEqual([
      'update:b1:confirmed:2',
    ]);
  });

  it('a conflict settled by the second flush keeps its conflict snapshot', async () => {
    const ops = await run({
      kind: 'conflict',
      serverRevision: 5,
      serverValue: { status: 'theirs' },
    });
    expect(ops.filter((op) => op.startsWith('update:b1:') && !op.includes(':pending:'))).toEqual([
      'update:b1:rejected:-:conflict',
    ]);
  });
});

// A store core forwards these to its tabs (`createSyncStateFeed`), so each change is told once, and
// a transition that leaves the lists and the count as they were (a submit, a redundant
// acknowledgement) tells nothing.
describe('coordinator.subscribeSyncState', () => {
  it('tells each change once, never an equal state, and nothing once unsubscribed', async () => {
    const { persistence } = fakePersistence();
    const c = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      persistence,
      submit: portReturning({ kind: 'reject' }),
      initial: base(),
    });
    const told: Array<SyncState<Task>> = [];
    const off = c.subscribeSyncState((state) => told.push(state));
    await flushAsync();
    expect(told).toEqual([]);

    await c.emit(emitSpec());
    await flushAsync();
    await c.flush();
    await flushAsync();
    await c.acknowledgeReject(asIntentId('i1'));
    await c.acknowledgeReject(asIntentId('i1'));
    await flushAsync();
    off();
    await c.emit({ ...emitSpec(), id: asIntentId('i2') });
    await flushAsync();

    expect(told).toEqual([
      { conflicts: [], pending: 1, rejects: [], retrying: [] },
      {
        conflicts: [],
        pending: 0,
        rejects: [expect.objectContaining({ intentId: 'i1', reason: 'refused' })],
        retrying: [],
      },
      { conflicts: [], pending: 0, rejects: [], retrying: [] },
    ]);
    expect(c.syncState()).toEqual({ conflicts: [], pending: 1, rejects: [], retrying: [] });
  });
});

describe('emit and a change JSON cannot store', () => {
  function setup() {
    const stored: string[] = [];
    const { ops, persistence } = fakePersistence();
    const coordinator = createWritePathCoordinator<Task, string>({
      entities: { tasks: 'id' },
      workspaceId: TEST_WS,
      initial: base(),
      persistence: {
        async write(changes) {
          for (const it of changes) {
            if (it.op === 'insert') stored.push(JSON.stringify(it.intent.change));
          }
          await persistence.write(changes);
        },
      },
      submit: portReturning({ kind: 'reject' }),
    });
    const emit = (change: unknown) =>
      coordinator.emit({
        id: asIntentId('i1'),
        entityTable: 'tasks',
        entityId: A,
        change: change as Partial<Task>,
        op: 'update',
        expectedRevision: 1,
        auditLabel: 'task.status.update',
        createdAt: 1,
      });
    return { coordinator, emit, ops, stored };
  }

  const cycle: Record<string, unknown> = {};
  cycle['self'] = cycle;
  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a Map', new Map([[1, 2]])],
    ['a Set', new Set([1])],
    ['a Date', new Date(0)],
    ['a class instance', new (class Point {})()],
    ['a function', () => 0],
    ['a symbol', Symbol('s')],
    ['a bigint', 1n],
    ['undefined in an array', [undefined]],
    // oxlint-disable-next-line unicorn/no-new-array -- a sparse array is the case
    ['a hole in an array', new Array(1)],
    ['a nested NaN', { deep: [{ n: Number.NaN }] }],
    ['a cycle', cycle],
  ])('rejects %s and leaves the log untouched', async (_name, value) => {
    const { coordinator, emit, ops } = setup();
    const before = coordinator.project('tasks', A);

    await expect(emit({ status: 'done', note: value })).rejects.toThrow(
      'a change JSON cannot store, at field "note"'
    );

    expect(coordinator.project('tasks', A)).toEqual(before);
    expect(coordinator.syncState().pending).toBe(0);
    expect(ops).toEqual([]);
  });

  it.each([
    ['a Map', new Map([['status', 'done']])],
    ['a Date', new Date(0)],
    ['a class instance', new (class Change {})()],
    ['an array', ['done']],
  ])('rejects %s passed as the change itself', async (_name, value) => {
    const { emit, ops } = setup();
    await expect(emit(value)).rejects.toThrow('a change JSON cannot store');
    expect(ops).toEqual([]);
  });

  it('accepts a non-enumerable symbol key, as a store proxy has, and a `toJSON` data key', async () => {
    const { emit, stored } = setup();
    const nested = Object.defineProperty({ toJSON: 'x' }, Symbol('store-node'), { value: {} });
    const change = Object.defineProperty({ extra: nested }, Symbol('store-node'), { value: {} });

    await emit(change);

    expect(stored).toEqual([JSON.stringify({ extra: { toJSON: 'x' } })]);
  });

  it('shows the same value it stores: undefined keys dropped, -0 as 0', async () => {
    const { coordinator, emit, stored } = setup();
    const change = { status: 'done', note: undefined, extra: { gone: undefined, zero: -0 } };

    await emit(change);
    change.status = 'mutated after emit';

    expect(stored.map((row) => JSON.parse(row) as unknown)).toStrictEqual([
      { status: 'done', extra: { zero: 0 } },
    ]);
    expect(coordinator.project('tasks', A)?.value).toStrictEqual({
      status: 'done',
      extra: { zero: 0 },
    });
  });
});
