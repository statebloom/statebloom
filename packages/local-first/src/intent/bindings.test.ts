// Tests for the kernel-level write-path bindings in @statebloom/local-first: the list-form
// createSyncBackSinks that folds N per-entity overlays over a single base SyncSink without
// hand-nesting, plus the pure `toServerResult` table and `bootCoordinator`.

import { describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId, type IntentId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { optimisticEntity, type EntityOverlayDescriptor } from '../projection/entity-overlay.js';
import type { RowChange, SyncSink } from '../sync/sync-source.js';
import {
  createWritePathCoordinator,
  type IntentSubmitPort,
  type WritePathCoordinator,
} from './coordinator.js';
import {
  bootCoordinator,
  createDispatchingSubmitPort,
  createHttpIntentSubmitPort,
  createSyncBackSink,
  createSyncBackSinks,
  toServerResult,
  type BootReport,
  type EntityMutationAdapter,
  type MutationResponse,
  type MutationSender,
} from './bindings.js';
import { createLog, type ServerResult, type SyncBaseEntry } from './machine.js';
import { readQuarantinedIntents } from './quarantine.js';
import { idKey, rowKey } from '../id-key.js';
import type { IntentPersistence } from './store.js';
import { createPgliteIntentPersistence, loadConflicts, loadIntents, loadRejects } from './store.js';
import { ensureIntentsTable } from './table.js';

interface Task {
  status: string;
  title: string;
}

const TASK = '33333333-3333-1333-8333-333333333333';
const COMMENT = '44444444-4444-1444-8444-444444444444';
const OTHER = '55555555-5555-1555-8555-555555555555';

// A fake coordinator. The coordinator is called once per batch
// (applySyncBatch); the fake flattens each batch's rows into `calls` and its deletes into
// `deleted` so the assertions below can read them per entry.
function fakeCoordinator(): {
  calls: Array<{ entityId: string; revision: number; value: unknown }>;
  coordinator: Pick<WritePathCoordinator<Task>, 'applySyncBatch'>;
  deleted: string[];
} {
  const calls: Array<{ entityId: string; revision: number; value: unknown }> = [];
  const deleted: string[] = [];
  return {
    calls,
    deleted,
    coordinator: {
      applySyncBatch: vi.fn(async (entries: ReadonlyArray<SyncBaseEntry<Task>>) => {
        for (const entry of entries) {
          if ('deleted' in entry) deleted.push(entry.entityId);
          else
            calls.push({
              entityId: entry.entityId,
              value: entry.value,
              revision: entry.revision,
            });
        }
      }),
    },
  };
}

// `toServerResult` is the HTTP-status to ServerResult decision table shared by the create (POST)
// and update (PATCH) branches of createHttpIntentSubmitPort.submit. These
// call the pure table directly with fabricated responses.
describe('toServerResult', () => {
  function fakeAdapter(over: Partial<EntityMutationAdapter> = {}): EntityMutationAdapter {
    return {
      createAuditLabel: 'x.create',
      createPath: () => '/x',
      updatePath: (_ws, entityId) => `/x/${entityId}`,
      readRevision: (body) => (body as { revision?: number }).revision,
      readConflict: (body) =>
        (body as { conflict?: { currentRevision: number; currentValue: unknown } }).conflict,
      ...over,
    };
  }

  // `readRevision` cannot tell the revision this write produced from the row's current one, so its
  // ack never rebases the writes queued behind it.
  it('2xx with a readable revision -> ack that does not rebase', () => {
    const response: MutationResponse = { status: 200, body: { revision: 5 } };
    expect(toServerResult(response, fakeAdapter(), { allowConflict: true })).toEqual({
      type: 'ack',
      serverRevision: 5,
      rebaseSiblings: false,
    });
  });

  it('2xx without a readable revision -> reject', () => {
    const response: MutationResponse = { status: 201, body: {} };
    expect(toServerResult(response, fakeAdapter(), { allowConflict: false })).toEqual({
      type: 'reject',
    });
  });

  it('409 + allowConflict + a readable conflict -> conflict', () => {
    const response: MutationResponse = {
      status: 409,
      body: { conflict: { currentRevision: 3, currentValue: { status: 'active' } } },
    };
    expect(toServerResult(response, fakeAdapter(), { allowConflict: true })).toEqual({
      type: 'conflict',
      currentRevision: 3,
      currentValue: { status: 'active' },
    });
  });

  it('409 + !allowConflict -> reject (the create-branch asymmetry)', () => {
    const response: MutationResponse = {
      status: 409,
      body: { conflict: { currentRevision: 3, currentValue: { status: 'active' } } },
    };
    expect(toServerResult(response, fakeAdapter(), { allowConflict: false })).toEqual({
      type: 'reject',
    });
  });

  it('409 + allowConflict + an unreadable conflict -> reject', () => {
    const response: MutationResponse = { status: 409, body: {} };
    expect(toServerResult(response, fakeAdapter(), { allowConflict: true })).toEqual({
      type: 'reject',
    });
  });

  // The server evaluated the write and refused it. 403 here is a generic 403; the
  // `session_user_mismatch` 403 is thrown by the host's transport before it reaches this table.
  it('409 + a conflict snapshot that is not an object -> reject', () => {
    for (const currentValue of [null, undefined, 'active', 7, []]) {
      const result = toServerResult<Task>(
        { status: 409, body: { conflict: { currentRevision: 3, currentValue } } },
        fakeAdapter(),
        { allowConflict: true }
      );
      expect(result).toEqual({ type: 'reject' });
    }
  });

  it('400/403/404/410/413/418/422/500 -> reject', () => {
    for (const status of [400, 403, 404, 410, 413, 418, 422, 500]) {
      const response: MutationResponse = { status, body: {} };
      expect(toServerResult(response, fakeAdapter(), { allowConflict: true }), `${status}`).toEqual(
        { type: 'reject' }
      );
    }
  });

  it('503 + service_overloaded -> retry, reading Retry-After off the response', () => {
    const response: MutationResponse = {
      status: 503,
      body: { error: { code: 'service_overloaded', message: 'busy' } },
      retryAfterMs: 3000,
    };
    expect(toServerResult(response, fakeAdapter(), { allowConflict: true })).toEqual({
      type: 'retry',
      retryAfterMs: 3000,
    });
  });

  it('503 + service_overloaded without a parsed Retry-After falls back to the default delay', () => {
    const response: MutationResponse = {
      status: 503,
      body: { error: { code: 'service_overloaded', message: 'busy' } },
    };
    expect(toServerResult(response, fakeAdapter(), { allowConflict: true })).toEqual({
      type: 'retry',
      retryAfterMs: 2000,
    });
  });

  // A timeout, rate limit, gateway failure or unavailable service is a write the server never
  // evaluated; it retries instead of reverting the optimistic write.
  it('408/429/502/503/504 -> retry', () => {
    const bodies: ReadonlyArray<[number, unknown]> = [
      [408, {}],
      [429, { error: { code: 'rate_limited', message: 'slow down' } }],
      [502, '<html>Bad Gateway</html>'],
      [503, { error: { message: 'db down' } }],
      [504, null],
    ];
    for (const [status, body] of bodies) {
      const response: MutationResponse = { status, body };
      expect(
        toServerResult(response, fakeAdapter(), { allowConflict: true }),
        `${status}`
      ).toMatchObject({ type: 'retry', retryAfterMs: 2000 });
    }
  });

  it('only a 429 stops the other writes too', () => {
    const limited = [408, 429, 502, 503, 504].filter((status) => {
      const result = toServerResult({ status, body: {} }, fakeAdapter(), { allowConflict: true });
      return result.type === 'retry' && result.rateLimited === true;
    });
    expect(limited).toEqual([429]);
  });

  it('a retryable status carries its parsed Retry-After, else the default delay', () => {
    for (const status of [408, 429, 502, 503, 504]) {
      const parsed: MutationResponse = { status, body: {}, retryAfterMs: 7000 };
      expect(
        toServerResult(parsed, fakeAdapter(), { allowConflict: true }),
        `${status}`
      ).toMatchObject({ type: 'retry', retryAfterMs: 7000 });
      const absent: MutationResponse = { status, body: {} };
      expect(
        toServerResult(absent, fakeAdapter(), { allowConflict: true }),
        `${status}`
      ).toMatchObject({ type: 'retry', retryAfterMs: 2000 });
    }
  });

  // An expired session never evaluated the write. The submit port throws it, so the
  // coordinator's transport-failure path keeps the intent queued with its overlay.
  it('a 401 leaves the intent queued with its overlay and records no reject', async () => {
    const engine = await intentsEngine();
    const onSubmitError = vi.fn();
    const coordinator = createWritePathCoordinator<Task, string>({
      entities: ENTITIES,
      initial: createLog<Task>({
        tasks: {
          [TASK]: { revision: 1, value: { status: 'active', title: 'base' } },
        },
      }),
      onSubmitError,
      persistence: createPgliteIntentPersistence<Task>(engine, WS, ENTITIES),
      submit: createHttpIntentSubmitPort<Task>({
        mutation: fakeAdapter(),
        send: async () => ({ status: 401, body: { error: { code: 'unauthorized' } } }),
        workspaceId: WS,
      }),
      workspaceId: WS,
    });
    const id = asIntentId('cccccccc-6002-4002-8002-000000000401');
    await coordinator.emit({
      id,
      entityTable: 'tasks',
      entityId: asEntityId(TASK),
      change: { title: 'edited' },
      expectedRevision: 1,
      auditLabel: 'task.title.update',
      ts: 1,
    });

    await coordinator.flush();

    expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['queued']);
    expect(coordinator.project('tasks', asEntityId(TASK))).toMatchObject({
      value: { title: 'edited' },
      optimistic: true,
    });
    expect(onSubmitError).toHaveBeenCalledWith(id, expect.any(Error));
    expect(coordinator.hasReject()).toBe(false);
    expect(coordinator.listRejects()).toEqual([]);
    expect(await loadRejects<Task>(engine, WS)).toEqual([]);
    // The row stays `pending`: the intent was handed to the port, so a reload still replays it
    // and a later write does not supersede it.
    const durable = await engine.query<{ status: string }>('SELECT status FROM intents');
    expect(durable.rows).toEqual([{ status: 'pending' }]);
  });

  // A replay's body carries the row's current revision (`readRevision`'s answer) beside the
  // revision the intent's own write produced; the ack must land at the latter.
  it('toServerResult prefers readAck over readRevision', () => {
    const response: MutationResponse = { status: 200, body: { revision: 3 } };
    const acking = fakeAdapter({ readAck: () => ({ rebaseSiblings: true, serverRevision: 2 }) });
    expect(toServerResult(response, acking, { allowConflict: true })).toEqual({
      type: 'ack',
      serverRevision: 2,
      rebaseSiblings: true,
    });

    const noRebase = fakeAdapter({ readAck: () => ({ rebaseSiblings: false, serverRevision: 3 }) });
    expect(toServerResult(response, noRebase, { allowConflict: true })).toEqual({
      type: 'ack',
      serverRevision: 3,
      rebaseSiblings: false,
    });

    // `undefined` from readAck defers to readRevision, exactly as an adapter without the method.
    const deferring = fakeAdapter({ readAck: () => undefined });
    expect(toServerResult(response, deferring, { allowConflict: true })).toEqual({
      type: 'ack',
      serverRevision: 3,
      rebaseSiblings: false,
    });
  });
});

describe('createSyncBackSinks', () => {
  it('drives only the matching entry per table with a 2-entry list (tasks + comments)', async () => {
    const tasks = fakeCoordinator();
    const comments = fakeCoordinator();
    const baseApply = vi.fn(async () => {});
    const base: SyncSink = { applyChanges: baseApply };

    const sink = createSyncBackSinks<Task>(base, [
      { coordinator: tasks.coordinator, overlayTable: 'tasks' },
      { coordinator: comments.coordinator, overlayTable: 'comments' },
    ]);

    await sink.applyChanges('tasks', [
      { op: 'upsert', row: { id: TASK, revision: 4, status: 'blocked', title: 't' } },
    ]);
    await sink.applyChanges('comments', [
      { op: 'upsert', row: { id: COMMENT, revision: 1, status: 'n/a', title: 'c' } },
    ]);

    // Each entry's coordinator only fires for its own overlay table.
    expect(tasks.calls).toEqual([
      {
        entityId: TASK,
        revision: 4,
        value: { id: TASK, revision: 4, status: 'blocked', title: 't' },
      },
    ]);
    expect(comments.calls).toEqual([
      {
        entityId: COMMENT,
        revision: 1,
        value: { id: COMMENT, revision: 1, status: 'n/a', title: 'c' },
      },
    ]);

    // The base sink's applyChanges is called exactly once per applyChanges invocation, never once
    // per entry — the fold shares a single base write, it does not fan it out.
    expect(baseApply).toHaveBeenCalledTimes(2);
  });

  it('scales to a 3-entry list — a genuinely N-entity case, not just N=2', async () => {
    const a = fakeCoordinator();
    const b = fakeCoordinator();
    const c = fakeCoordinator();
    const baseApply = vi.fn(async () => {});
    const base: SyncSink = { applyChanges: baseApply };

    const sink = createSyncBackSinks<Task>(base, [
      { coordinator: a.coordinator, overlayTable: 'alpha' },
      { coordinator: b.coordinator, overlayTable: 'beta' },
      { coordinator: c.coordinator, overlayTable: 'gamma' },
    ]);

    await sink.applyChanges('gamma', [
      { op: 'upsert', row: { id: OTHER, revision: 9, status: 'x', title: 'g' } },
    ]);

    expect(a.calls).toEqual([]);
    expect(b.calls).toEqual([]);
    expect(c.calls).toEqual([
      {
        entityId: OTHER,
        revision: 9,
        value: { id: OTHER, revision: 9, status: 'x', title: 'g' },
      },
    ]);
    expect(baseApply).toHaveBeenCalledTimes(1);
  });

  it('passes a table matching no entry straight through, untouched by any coordinator', async () => {
    const tasks = fakeCoordinator();
    const comments = fakeCoordinator();
    const baseApply = vi.fn(async () => {});
    const base: SyncSink = { applyChanges: baseApply };

    const sink = createSyncBackSinks<Task>(base, [
      { coordinator: tasks.coordinator, overlayTable: 'tasks' },
      { coordinator: comments.coordinator, overlayTable: 'comments' },
    ]);

    await sink.applyChanges('projects', [{ op: 'upsert', row: { id: 'p1' } }]);

    expect(tasks.calls).toEqual([]);
    expect(comments.calls).toEqual([]);
    expect(baseApply).toHaveBeenCalledWith('projects', [{ op: 'upsert', row: { id: 'p1' } }]);
  });

  it('always writes the base row before ANY entry applySyncBatch, regardless of list order (equivalence to manual nesting)', async () => {
    const tasks = fakeCoordinator();
    const comments = fakeCoordinator();
    const baseApply = vi.fn(async () => {});
    const base: SyncSink = { applyChanges: baseApply };

    // List order is comments-then-tasks here, which is semantically irrelevant: each entry
    // only reacts to its own table, so ordering the list differently must not change behavior.
    const sink = createSyncBackSinks<Task>(base, [
      { coordinator: comments.coordinator, overlayTable: 'comments' },
      { coordinator: tasks.coordinator, overlayTable: 'tasks' },
    ]);

    await sink.applyChanges('tasks', [
      { op: 'upsert', row: { id: TASK, revision: 2, status: 'todo', title: 't' } },
    ]);

    expect(comments.calls).toEqual([]);
    expect(tasks.calls).toEqual([
      {
        entityId: TASK,
        revision: 2,
        value: { id: TASK, revision: 2, status: 'todo', title: 't' },
      },
    ]);
    const baseOrder = baseApply.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;
    const tasksApplySyncBatchMock = tasks.coordinator.applySyncBatch as unknown as ReturnType<
      typeof vi.fn
    >;
    const tasksOrder =
      tasksApplySyncBatchMock.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;
    expect(baseOrder).toBeLessThan(tasksOrder);
  });

  it("hands each table's deletes to its own entry only, as rows are", async () => {
    const tasks = fakeCoordinator();
    const comments = fakeCoordinator();
    const base: SyncSink = { applyChanges: vi.fn(async () => {}) };

    const sink = createSyncBackSinks<Task>(base, [
      { coordinator: tasks.coordinator, overlayTable: 'tasks' },
      { coordinator: comments.coordinator, overlayTable: 'comments' },
    ]);

    await sink.applyChanges('tasks', [{ op: 'delete', key: { id: TASK } }]);
    await sink.applyChanges('comments', [{ op: 'delete', key: { id: COMMENT } }]);

    expect(tasks.calls).toEqual([]);
    expect(comments.calls).toEqual([]);
    expect(tasks.deleted).toEqual([TASK]);
    expect(comments.deleted).toEqual([COMMENT]);
    expect(base.applyChanges).toHaveBeenCalledTimes(2);
  });

  it('with an empty entry list behaves as a pass-through to base (degenerate N=0 case)', async () => {
    const baseApply = vi.fn(async () => {});
    const base: SyncSink = { applyChanges: baseApply };
    const sink = createSyncBackSinks<Task>(base, []);

    await sink.applyChanges('tasks', [
      { op: 'upsert', row: { id: TASK, revision: 1, status: 'todo', title: 't' } },
    ]);

    expect(baseApply).toHaveBeenCalledWith('tasks', [
      { op: 'upsert', row: { id: TASK, revision: 1, status: 'todo', title: 't' } },
    ]);
  });
});

// The host (a consumer's store worker) runs the load-shed re-flush through its own request
// queue, so it needs the coordinator `bootCoordinator` builds to use its scheduler.
describe('bootCoordinator', () => {
  it('hands scheduleRetry to the coordinator it boots', async () => {
    const empty = async () => ({ rows: [] });
    const engine: PgliteEngine = {
      close: async () => {},
      exec: async () => {},
      query: empty,
      read: empty,
      transaction: (fn) => fn({ copyFrom: async () => {}, exec: async () => {}, query: empty }),
    };
    const scheduleRetry = vi.fn();
    const coordinator = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      scheduleRetry,
      submit: { submit: async () => ({ type: 'retry', retryAfterMs: 7 }) },
      workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
    });
    await coordinator.emit({
      id: asIntentId('aaaaaaaa-1111-4111-8111-111111111111'),
      entityTable: 'tasks',
      entityId: asEntityId(TASK),
      change: { status: 'done' },
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      ts: 1,
    });
    await coordinator.flush();
    expect(scheduleRetry).toHaveBeenCalledWith(expect.any(Function), 7);
  });

  it('gives up a request at submitTimeoutMs and cancels it through the signal of send', async () => {
    vi.useFakeTimers();
    try {
      const empty = async () => ({ rows: [] });
      const engine: PgliteEngine = {
        close: async () => {},
        exec: async () => {},
        query: empty,
        read: empty,
        transaction: (fn) => fn({ copyFrom: async () => {}, exec: async () => {}, query: empty }),
      };
      const workspaceId = asWorkspaceId('22222222-2222-4222-8222-222222222222');
      let signal: AbortSignal | undefined;
      const port = createHttpIntentSubmitPort<Task>({
        mutation: {
          createAuditLabel: 'task.create',
          createPath: () => '/tasks',
          readConflict: () => undefined,
          readRevision: () => 2,
          updatePath: () => '/tasks/1',
        },
        send: (request) => {
          signal = request.signal;
          return Promise.withResolvers<MutationResponse>().promise;
        },
        workspaceId,
      });
      const coordinator = await bootCoordinator<Task, string>({
        entities: ENTITIES,
        userId: 'user-1',
        engine,
        submit: createDispatchingSubmitPort(port, {}),
        submitTimeoutMs: 1000,
        workspaceId,
      });
      await coordinator.emit({
        id: asIntentId('aaaaaaaa-1111-4111-8111-111111111111'),
        entityTable: 'tasks',
        entityId: asEntityId(TASK),
        change: { status: 'done' },
        expectedRevision: 1,
        auditLabel: 'task.status.update',
        ts: 1,
      });
      const flushing = coordinator.flush();
      await vi.advanceTimersByTimeAsync(999);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await flushing;
      expect(signal?.aborted).toBe(true);
      expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['queued']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('hands onSubmitError and retryAttemptCap to the coordinator it boots', async () => {
    const empty = async () => ({ rows: [] });
    const engine: PgliteEngine = {
      close: async () => {},
      exec: async () => {},
      query: empty,
      read: empty,
      transaction: (fn) => fn({ copyFrom: async () => {}, exec: async () => {}, query: empty }),
    };
    const poison = asIntentId('aaaaaaaa-1111-4111-8111-111111111111');
    const unsendable = new TypeError('Do not know how to serialize a BigInt');
    const reported: unknown[] = [];
    const coordinator = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      onSubmitError: (intentId, error) => reported.push([intentId, error]),
      retryAttemptCap: 1,
      submit: {
        submit: async (intent) => {
          if (intent.id === poison) throw unsendable;
          return { type: 'ack', serverRevision: 2, rebaseSiblings: true };
        },
      },
      workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
    });
    const write = (id: string, entityId: string) => ({
      id: asIntentId(id),
      entityTable: 'tasks',
      entityId: asEntityId(entityId),
      change: { status: 'done' },
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      ts: 1,
    });
    await coordinator.emit(write(poison, TASK));
    await coordinator.emit(write('bbbbbbbb-1111-4111-8111-111111111111', 'other-task'));
    await coordinator.flush();

    expect(reported).toEqual([[poison, unsendable]]);
    // One failed attempt, while the server answered the other write, reaches a cap of 1.
    expect(coordinator.listRejects()).toEqual([
      expect.objectContaining({ intentId: poison, reason: 'unanswered' }),
    ]);
  });

  it('hands a failure of its boot flush to onFlushError, and the write stays queued', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const schema = { entities: ENTITIES, sql: TASKS_DDL, version: 1 };
    const workspaceId = asWorkspaceId('22222222-2222-4222-8222-222222222222');
    const offline: IntentSubmitPort<Task> = {
      submit: async () => {
        throw new Error('offline');
      },
    };
    const first = await bootCoordinator<Task, string>({
      engine,
      schema,
      submit: offline,
      userId: 'u',
      workspaceId,
    });
    await first.emit({
      id: asIntentId('aaaaaaaa-1111-4111-8111-111111111111'),
      entityTable: 'tasks',
      entityId: asEntityId(TASK),
      change: { status: 'done' },
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      ts: 1,
    });
    const diskFull = new Error('QuotaExceededError');
    // The store refuses every status write from here on, as a full one does.
    const full: PgliteEngine = {
      ...engine,
      query: (sql, params) =>
        sql.startsWith('UPDATE intents') ? Promise.reject(diskFull) : engine.query(sql, params),
    };
    const flushErrors: unknown[] = [];

    const second = await bootCoordinator<Task, string>({
      engine: full,
      onFlushError: (error) => flushErrors.push(error),
      schema,
      submit: offline,
      userId: 'u',
      workspaceId,
    });

    await vi.waitFor(() => expect(flushErrors).toEqual([diskFull]));
    expect(second.snapshot().intents.map((it) => it.status)).toEqual(['queued']);
    await engine.close();
  });
});

// The durable log is rehydrated in `ts` order, not heap order. Every status UPDATE moves a row in
// the heap, so in heap order a create that was requeued after an offline flush would rehydrate
// after the edit emitted behind it, and the edit would be sent first and rejected.
const TASKS_DDL = 'CREATE TABLE tasks (id uuid PRIMARY KEY);';
const ENTITIES = { tasks: 'id' };

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const CREATE_ID = asIntentId('aaaaaaaa-1111-4111-8111-111111111111');
const EDIT_ID = asIntentId('bbbbbbbb-1111-4111-8111-111111111111');

async function intentsEngine(): Promise<PgliteEngine> {
  const engine = await openEngine({ dataDir: 'memory://' });
  await ensureIntentsTable(engine);
  await engine.exec(TASKS_DDL);
  return engine;
}

/** A server that only knows a task once its create has been acked: an edit sent first is rejected. */
function serverThatNeedsTheCreateFirst(sent: string[]): IntentSubmitPort<Task> {
  const created = new Set<string>();
  return {
    submit: async (intent) => {
      sent.push(intent.auditLabel);
      if (intent.expectedRevision === 0) {
        created.add(intent.entityId);
        return { type: 'ack', serverRevision: 1, rebaseSiblings: true };
      }
      return created.has(intent.entityId)
        ? { type: 'ack', serverRevision: 2, rebaseSiblings: true }
        : { type: 'reject' };
    },
  };
}

/**
 * Session 1 emits a create then an edit of the new task and goes offline during the flush: the
 * create is claimed (queued -> pending), which moves its row behind the edit's in the heap, and
 * requeued in memory only (its row stays pending). Session 2 boots on the same engine, as a
 * persistent `dataDir` does.
 */
async function rebootAfterOfflineCreateAndEdit(
  createTs: number,
  editTs: number
): Promise<{
  log: ReadonlyArray<string>;
  sent: string[];
  session2: WritePathCoordinator<Task, string>;
}> {
  const engine = await intentsEngine();
  const session1 = await bootCoordinator<Task, string>({
    entities: ENTITIES,
    userId: 'user-1',
    engine,
    submit: {
      submit: async () => {
        throw new Error('offline');
      },
    },
    workspaceId: WS,
  });
  await session1.emit({
    id: CREATE_ID,
    entityTable: 'tasks',
    entityId: asEntityId(TASK),
    change: { title: 'draft' },
    expectedRevision: 0,
    auditLabel: 'task.create',
    ts: createTs,
  });
  await session1.emit({
    id: EDIT_ID,
    entityTable: 'tasks',
    entityId: asEntityId(TASK),
    change: { title: 'final' },
    expectedRevision: 1,
    auditLabel: 'task.title.update',
    ts: editTs,
  });
  await session1.flush();

  const sent: string[] = [];
  const session2 = await bootCoordinator<Task, string>({
    entities: ENTITIES,
    userId: 'user-1',
    engine,
    submit: serverThatNeedsTheCreateFirst(sent),
    workspaceId: WS,
  });
  return {
    log: session2.snapshot().intents.map((it) => `${it.auditLabel}:${it.status}`),
    sent,
    session2,
  };
}

describe('bootCoordinator reclaims the log', () => {
  const row = (
    id: string,
    entityId: string,
    status: Intent<Partial<Task>>['status'],
    ts: number,
    serverRevision?: number
  ): Intent<Partial<Task>> => ({
    id: asIntentId(id),
    entityTable: 'tasks',
    entityId: asEntityId(entityId),
    change: { title: id.slice(0, 8) },
    expectedRevision: 1,
    auditLabel: 'task.title.update',
    status,
    ts,
    ...(serverRevision === undefined ? {} : { serverRevision }),
  });
  const SUPERSEDED = '10000000-1111-4111-8111-111111111111';
  const ABANDONED = '20000000-1111-4111-8111-111111111111';
  const CONFIRMED_SYNCED = '30000000-1111-4111-8111-111111111111';
  const CONFIRMED_AHEAD = '40000000-1111-4111-8111-111111111111';
  const QUEUED = '50000000-1111-4111-8111-111111111111';
  const PENDING = '60000000-1111-4111-8111-111111111111';
  const REJECTED = '70000000-1111-4111-8111-111111111111';

  async function engineWithEveryStatus(): Promise<PgliteEngine> {
    const engine = await intentsEngine();
    const persistence = createPgliteIntentPersistence<Task>(engine, WS, ENTITIES);
    await persistence.write([{ op: 'insert', intent: row(SUPERSEDED, TASK, 'superseded', 1) }]);
    await persistence.write([{ op: 'insert', intent: row(ABANDONED, TASK, 'abandoned', 2) }]);
    await persistence.write([
      { op: 'insert', intent: row(CONFIRMED_SYNCED, OTHER, 'confirmed', 3, 2) },
    ]);
    await persistence.write([
      { op: 'insert', intent: row(CONFIRMED_AHEAD, TASK, 'confirmed', 4, 2) },
    ]);
    await persistence.write([{ op: 'insert', intent: row(QUEUED, TASK, 'queued', 5) }]);
    await persistence.write([{ op: 'insert', intent: row(PENDING, COMMENT, 'pending', 6) }]);
    await persistence.write([{ op: 'insert', intent: row(REJECTED, COMMENT, 'rejected', 7) }]);
    return engine;
  }

  it('deletes superseded and abandoned rows and collects a confirmed write its base caught up with', async () => {
    const engine = await engineWithEveryStatus();
    const submit = vi.fn(async () => ({ type: 'reject' }) as const);

    const coordinator = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      base: {
        tasks: {
          [TASK]: { value: { status: 'open', title: 'server' }, revision: 1 },
          [OTHER]: { value: { status: 'open', title: 'server' }, revision: 2 },
        },
      },
      submit: { submit },
      workspaceId: WS,
    });

    const kept = [CONFIRMED_AHEAD, QUEUED, PENDING, REJECTED];
    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual(kept);
    expect(coordinator.listRejects().map((r) => r.intentId)).toEqual([REJECTED]);
    const stored = await engine.query<{ id: string }>('SELECT id FROM intents ORDER BY ts');
    expect(stored.rows.map((r) => r.id)).toEqual(kept);
    expect(submit).not.toHaveBeenCalled();
    await engine.close();
  });

  it('loadIntents does not read superseded or abandoned rows', async () => {
    const engine = await engineWithEveryStatus();
    expect((await loadIntents<Task>(engine, WS)).map((it) => it.id)).toEqual([
      CONFIRMED_SYNCED,
      CONFIRMED_AHEAD,
      QUEUED,
      PENDING,
      REJECTED,
    ]);
    await engine.close();
  });
});

describe('replacing an unsent write', () => {
  const FIRST = asIntentId('11111111-1111-4111-8111-111111111111');
  const SECOND = asIntentId('22222222-1111-4111-8111-111111111111');
  const REPLACEMENT = asIntentId('33333333-1111-4111-8111-111111111111');
  const write = (id: IntentId, change: Partial<Task>, ts: number) => ({
    id,
    entityTable: 'tasks',
    entityId: asEntityId(TASK),
    change,
    expectedRevision: 3,
    auditLabel: 'task.title.update',
    ts,
  });
  const boot = (engine: PgliteEngine, submit: IntentSubmitPort<Task>['submit']) =>
    bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      submit: { submit },
      workspaceId: WS,
    });
  const offline = async () => {
    throw new Error('offline');
  };
  async function stored(engine: PgliteEngine) {
    const res = await engine.query<Record<string, unknown>>(
      'SELECT id, change, expected_revision, status, ts::int AS ts FROM intents ORDER BY ts'
    );
    return res.rows;
  }

  it('that fails keeps the stored writes, though nothing can be written after the failure', async () => {
    const engine = await intentsEngine();
    let dead = false;
    // A worker that dies as the replacement is refused: every later statement of it fails.
    const dying: PgliteEngine = {
      ...engine,
      async query<Row>(sql: string, params?: ReadonlyArray<unknown>) {
        if (dead) throw new Error('worker died');
        try {
          return await engine.query<Row>(sql, params);
        } catch (error) {
          dead = true;
          throw error;
        }
      },
    };
    const session1 = await boot(dying, offline);
    await session1.emit(write(FIRST, { title: 'saved' }, 1));
    await session1.emit(write(SECOND, { status: 'saved' }, 2));
    const before = await stored(engine);
    await engine.exec(
      `ALTER TABLE intents ADD CONSTRAINT refuse_replacement CHECK (id <> '${REPLACEMENT}');`
    );

    await expect(
      session1.emit(write(REPLACEMENT, { status: 'new', title: 'new' }, 3))
    ).rejects.toThrow('refuse_replacement');
    expect(dead).toBe(true);
    expect(await stored(engine)).toEqual(before);

    const sent: Array<Partial<Task>> = [];
    const session2 = await boot(engine, async (intent) => {
      sent.push(intent.change);
      return { type: 'ack', serverRevision: intent.expectedRevision + 1, rebaseSiblings: true };
    });
    await session2.flush();
    expect(sent).toEqual([{ title: 'saved' }, { status: 'saved' }]);
    await engine.close();
  });

  it('that succeeds leaves only the replacement to a fresh boot', async () => {
    const engine = await intentsEngine();
    const session1 = await boot(engine, offline);
    await session1.emit(write(FIRST, { title: 'saved' }, 1));
    await session1.emit(write(SECOND, { status: 'saved' }, 2));
    await session1.emit(write(REPLACEMENT, { status: 'new', title: 'new' }, 3));
    expect((await stored(engine)).map((row) => row['status'])).toEqual([
      'superseded',
      'superseded',
      'queued',
    ]);

    const session2 = await boot(engine, offline);
    expect(session2.snapshot().intents.map((it) => it.id)).toEqual([REPLACEMENT]);
    await engine.close();
  });
});

describe('a stale edit beside an own acked write', () => {
  const OWN = asIntentId('11111111-2222-4111-8111-111111111111');
  const STALE = asIntentId('22222222-2222-4111-8111-111111111111');

  it.each([
    { emitted: 'before the ack', reboot: false },
    { emitted: 'before the ack', reboot: true },
    { emitted: 'after the ack', reboot: false },
    { emitted: 'after the ack', reboot: true },
  ])(
    'emitted $emitted (reboot before its flush: $reboot) conflicts with the foreign write it never saw',
    async ({ emitted, reboot }) => {
      const engine = await intentsEngine();
      // Another writer changed the title at revision 2, after the user opened a draft at revision 1.
      const server = { revision: 2, value: { status: 'open', title: 'foreign' } as Task };
      const answer = Promise.withResolvers<void>();
      const received = Promise.withResolvers<void>();
      const submit: IntentSubmitPort<Task>['submit'] = async (intent) => {
        if (intent.id === OWN) {
          received.resolve();
          await answer.promise;
        }
        if (intent.expectedRevision !== server.revision) {
          return {
            type: 'conflict',
            currentRevision: server.revision,
            currentValue: server.value,
          };
        }
        server.revision += 1;
        server.value = { ...server.value, ...intent.change };
        return { type: 'ack', serverRevision: server.revision, rebaseSiblings: true };
      };
      const boot = () =>
        bootCoordinator<Task, string>({
          entities: ENTITIES,
          userId: 'user-1',
          engine,
          base: { tasks: { [TASK]: { value: { status: 'open', title: 'foreign' }, revision: 2 } } },
          submit: { submit },
          workspaceId: WS,
        });
      const edit = (id: IntentId, change: Partial<Task>, expectedRevision: number, ts: number) => ({
        id,
        entityTable: 'tasks',
        entityId: asEntityId(TASK),
        change,
        expectedRevision,
        auditLabel: 'task.title.update',
        ts,
      });
      const stale = edit(STALE, { title: 'stale draft' }, 1, 2);

      let coordinator = await boot();
      await coordinator.emit(edit(OWN, { status: 'done' }, 2, 1));
      const flushed = coordinator.flush();
      await received.promise;
      if (emitted === 'before the ack') await coordinator.emit(stale);
      answer.resolve();
      await flushed;
      if (emitted === 'after the ack') await coordinator.emit(stale);
      const row = await engine.query<{ expected_revision: number }>(
        'SELECT expected_revision FROM intents WHERE id = $1',
        [STALE]
      );
      expect(row.rows).toEqual([{ expected_revision: 1 }]);

      if (reboot) coordinator = await boot();
      await coordinator.flush();
      await vi.waitFor(() => expect(coordinator.hasConflict()).toBe(true));

      expect(server).toEqual({ revision: 3, value: { status: 'done', title: 'foreign' } });
      expect(coordinator.listConflicts()).toMatchObject([
        {
          intentId: STALE,
          expectedRevision: 1,
          serverRevision: 3,
          serverValue: { title: 'foreign' },
          change: { title: 'stale draft' },
        },
      ]);
      await engine.close();
    }
  );
});

// The store fails or the worker dies while the server's answer to a write is being stored. Every case
// runs on a real PGlite log and ends with a fresh boot over the same rows.
describe('an answer that is not stored', () => {
  const CREATE = asIntentId('11111111-3333-4111-8111-111111111111');
  const EDIT_1 = asIntentId('22222222-3333-4111-8111-111111111111');
  const EDIT_2 = asIntentId('33333333-3333-4111-8111-111111111111');
  const ELSEWHERE = asIntentId('44444444-3333-4111-8111-111111111111');
  const LATE = asIntentId('55555555-3333-4111-8111-111111111111');
  type Verdict = ServerResult<Task>;
  const write = (
    id: IntentId,
    entityId: string,
    change: Partial<Task>,
    expectedRevision: number,
    ts: number
  ) => ({
    id,
    entityTable: 'tasks',
    entityId: asEntityId(entityId),
    change,
    expectedRevision,
    auditLabel: expectedRevision === 0 ? 'task.create' : 'task.title.update',
    ts,
  });
  const boot = (
    engine: PgliteEngine,
    submit: IntentSubmitPort<Task>['submit'],
    base?: Record<string, { revision: number; value: Task }>
  ) =>
    bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      submit: { submit },
      workspaceId: WS,
      ...(base === undefined ? {} : { base: { tasks: base } }),
    });
  const never = () => new Promise<never>(() => {});
  async function rows(engine: PgliteEngine) {
    const res = await engine.query<{ expected_revision: number; id: string; status: string }>(
      'SELECT id, status, expected_revision FROM intents ORDER BY ts'
    );
    return res.rows.map((row) => [row.id, row.status, row.expected_revision]);
  }
  /**
   * `engine` whose statements fail from the first one `when` matches, until `heal()`. With `after`,
   * that first statement still runs: the worker died right behind it.
   */
  function failing(engine: PgliteEngine, when: (sql: string, params: unknown[]) => boolean) {
    const state = { after: false, armed: false, failed: 0 };
    const wrapped: PgliteEngine = {
      ...engine,
      async query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
        if (state.failed > 0 || (state.armed && when(sql, [...params]))) {
          state.failed += 1;
          if (state.after && state.failed === 1) await engine.query(sql, params);
          throw new Error('disk full');
        }
        return engine.query<Row>(sql, params);
      },
    };
    const heal = () => Object.assign(state, { armed: false, failed: 0 });
    return { engine: wrapped, heal, state };
  }
  const settles = (id: IntentId) => (sql: string, params: unknown[]) =>
    sql.includes('UPDATE intents') &&
    !sql.includes('INSERT') &&
    params.some((it) => Array.isArray(it) && it.includes(id)) &&
    !params.includes('pending');

  it.each([
    { name: 'refusal', verdict: { type: 'reject' } as Verdict },
    {
      name: 'conflict',
      verdict: {
        type: 'conflict',
        currentRevision: 4,
        currentValue: { status: 'open', title: 'theirs' },
      } as Verdict,
    },
  ])(
    'a worker that dies right after storing the $name of a create never sends the edits held behind it',
    async ({ verdict }) => {
      const engine = await intentsEngine();
      const dying = failing(engine, settles(CREATE));
      dying.state.after = true;
      const session1 = await boot(dying.engine, async (intent) =>
        intent.id === CREATE ? verdict : never()
      );
      await session1.emit(write(CREATE, TASK, { title: 'new' }, 0, 1));
      await session1.emit(write(EDIT_1, TASK, { title: 'renamed' }, 1, 2));
      await session1.emit(write(EDIT_2, TASK, { status: 'done' }, 1, 3));
      await session1.emit(write(ELSEWHERE, OTHER, { title: 'other' }, 0, 4));
      dying.state.armed = true;
      await expect(session1.flush()).rejects.toThrow('disk full');

      expect(await rows(engine)).toEqual([
        [CREATE, 'rejected', 0],
        [EDIT_1, 'rejected', 1],
        [EDIT_2, 'rejected', 1],
        [ELSEWHERE, 'queued', 0],
      ]);
      const sent: string[] = [];
      const session2 = await boot(engine, async (intent) => {
        sent.push(intent.id);
        return { type: 'ack', serverRevision: 1, rebaseSiblings: true };
      });
      await session2.flush();
      await vi.waitFor(() => expect(sent).toEqual([ELSEWHERE]));
      const listed = session2.listRejects().map((it) => it.intentId);
      const conflicts = session2.listConflicts().map((it) => it.intentId);
      expect([...conflicts, ...listed]).toEqual([CREATE, EDIT_1, EDIT_2]);
      expect(conflicts).toEqual(verdict.type === 'conflict' ? [CREATE] : []);
      await engine.close();
    }
  );

  it.each([
    {
      name: 'ack',
      verdict: { type: 'ack', serverRevision: 2, rebaseSiblings: true } as Verdict,
      settled: [
        [EDIT_1, 'confirmed', 1],
        [EDIT_2, 'queued', 2],
      ],
    },
    {
      name: 'refusal',
      verdict: { type: 'reject' } as Verdict,
      settled: [
        [EDIT_1, 'rejected', 1],
        [EDIT_2, 'queued', 1],
      ],
    },
    {
      name: 'conflict',
      verdict: {
        type: 'conflict',
        currentRevision: 4,
        currentValue: { status: 'open', title: 'theirs' },
      } as Verdict,
      settled: [
        [EDIT_1, 'rejected', 1],
        [EDIT_2, 'queued', 1],
      ],
    },
  ])(
    'a failed store of an $name announces nothing, and the next flush settles the write without a reboot',
    async ({ verdict, settled }) => {
      const engine = await intentsEngine();
      const base = { [TASK]: { value: { status: 'open', title: 'server' }, revision: 1 } };
      const disk = failing(engine, settles(EDIT_1));
      const sent: string[] = [];
      let answerSecond = false;
      const coordinator = await boot(
        disk.engine,
        async (intent) => {
          sent.push(intent.id);
          if (intent.id === EDIT_1) return verdict;
          if (!answerSecond) throw new Error('offline');
          return { type: 'reject' };
        },
        base
      );
      await coordinator.emit(write(EDIT_1, TASK, { title: 'mine' }, 1, 1));
      const flushed = coordinator.flush();
      disk.state.armed = true;
      const second = coordinator.emit(write(EDIT_2, TASK, { status: 'done' }, 1, 2));
      const outcomes = await Promise.allSettled([flushed, second]);
      expect(outcomes[0].status).toBe('rejected');

      // Memory still agrees with the disk: the write is unanswered and shows, and nothing is listed.
      expect(coordinator.syncState().rejects).toEqual([]);
      expect(coordinator.listConflicts()).toEqual([]);
      expect(coordinator.project('tasks', asEntityId(TASK))?.value.title).toBe('mine');
      expect((await rows(engine))[0]).toEqual([EDIT_1, 'pending', 1]);

      disk.heal();
      if (outcomes[1].status === 'rejected') {
        await coordinator.emit(write(EDIT_2, TASK, { status: 'done' }, 1, 2));
      }
      await coordinator.flush();
      expect(sent.slice(0, 2)).toEqual([EDIT_1, EDIT_1]); // replayed by its id, ahead of the later write
      const stored = await rows(engine);
      // EDIT_2 went out and was not answered, so its row is `pending`.
      expect(stored).toEqual(
        settled.map(([id, status, revision]) => [
          id,
          status === 'queued' ? 'pending' : status,
          revision,
        ])
      );
      expect(coordinator.listConflicts()).toHaveLength(verdict.type === 'conflict' ? 1 : 0);
      expect(coordinator.listRejects()).toHaveLength(verdict.type === 'reject' ? 1 : 0);

      answerSecond = true;
      const session2 = await boot(engine, never, base);
      expect(session2.listConflicts()).toEqual(coordinator.listConflicts());
      expect(session2.listRejects()).toEqual(coordinator.listRejects());
      await engine.close();
    }
  );

  it('an edit made while the refusal of its create is being stored is refused with it, stored and in memory', async () => {
    const engine = await intentsEngine();
    const parked = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    const slow: PgliteEngine = {
      ...engine,
      async query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
        if (settles(CREATE)(sql, [...params])) {
          reached.resolve();
          await parked.promise;
        }
        return engine.query<Row>(sql, params);
      },
    };
    const sent: string[] = [];
    const coordinator = await boot(slow, async (intent) => {
      sent.push(intent.id);
      return { type: 'reject' };
    });
    await coordinator.emit(write(CREATE, TASK, { title: 'new' }, 0, 1));
    await coordinator.emit(write(EDIT_1, TASK, { title: 'renamed' }, 1, 2));
    const flushed = coordinator.flush();
    await reached.promise;
    const late = coordinator.emit(write(LATE, TASK, { title: 'renamed again' }, 1, 3)); // replaces EDIT_1
    parked.resolve();
    await Promise.all([flushed, late]);
    await coordinator.flush();

    expect(sent).toEqual([CREATE]);
    expect((await rows(engine)).filter(([, status]) => status !== 'superseded')).toEqual([
      [CREATE, 'rejected', 0],
      [LATE, 'rejected', 1],
    ]);
    expect(coordinator.listRejects().map((it) => it.intentId)).toEqual([CREATE, LATE]);
    const session2 = await boot(engine, async (intent) => {
      sent.push(intent.id);
      return { type: 'reject' };
    });
    await session2.flush();
    expect(sent).toEqual([CREATE]);
    await engine.close();
  });

  it('a write put back by a failed replacement stays refused when its create was refused meanwhile', async () => {
    const engine = await intentsEngine();
    const answer = Promise.withResolvers<Verdict>();
    const received = Promise.withResolvers<void>();
    const sent: string[] = [];
    const coordinator = await boot(engine, async (intent) => {
      sent.push(intent.id);
      received.resolve();
      return answer.promise;
    });
    await coordinator.emit(write(CREATE, TASK, { title: 'new' }, 0, 1));
    const flushed = coordinator.flush();
    await received.promise;
    await coordinator.emit(write(EDIT_1, TASK, { title: 'renamed' }, 1, 2));
    await engine.exec(`ALTER TABLE intents ADD CONSTRAINT refuse_late CHECK (id <> '${LATE}');`);
    answer.resolve({ type: 'reject' });
    await Promise.resolve(); // the settle is on its way when the replacement is made
    const late = coordinator.emit(write(LATE, TASK, { title: 'renamed again' }, 1, 3));
    await expect(late).rejects.toThrow('refuse_late');
    await flushed;
    await coordinator.flush();

    expect(sent).toEqual([CREATE]);
    expect(await rows(engine)).toEqual([
      [CREATE, 'rejected', 0],
      [EDIT_1, 'rejected', 1],
    ]);
    expect(coordinator.listRejects().map((it) => it.intentId)).toEqual([CREATE, EDIT_1]);
    await engine.close();
  });
});

describe('a dismissal the store does not take', () => {
  const FIRST = asIntentId('11111111-4444-4111-8111-111111111111');
  const HELD = asIntentId('22222222-4444-4111-8111-111111111111');
  const BESIDE = asIntentId('33333333-4444-4111-8111-111111111111');
  const edit = (id: IntentId, title: string, ts: number) => ({
    id,
    entityTable: 'tasks',
    entityId: asEntityId(TASK),
    change: { title },
    expectedRevision: 1,
    auditLabel: 'task.title.update',
    ts,
  });
  const BASE = {
    tasks: { [TASK]: { value: { status: 'open', title: 'server' }, revision: 1 } },
  };
  const ids = async (engine: PgliteEngine) =>
    (await engine.query<{ id: string }>('SELECT id FROM intents ORDER BY ts')).rows.map(
      (row) => row.id
    );
  /** `engine` whose first delete of a row by id waits for `gate`, and fails if that rejects. */
  function gatedDelete(engine: PgliteEngine, gate: Promise<void>) {
    let first = true;
    const reached = Promise.withResolvers<void>();
    const deletes = { count: 0 };
    const wrapped: PgliteEngine = {
      ...engine,
      async query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
        if (sql.startsWith('DELETE FROM intents WHERE id')) {
          deletes.count += 1;
          if (first) {
            first = false;
            reached.resolve();
            await gate;
          }
        }
        return engine.query<Row>(sql, params);
      },
    };
    return { deletes, engine: wrapped, reached: reached.promise };
  }

  it('keeps an unanswered write listed when its discard fails, and a second discard removes it for good', async () => {
    const engine = await intentsEngine();
    const gate = Promise.withResolvers<void>();
    const gated = gatedDelete(engine, gate.promise);
    const sent: string[] = [];
    // The attempt at FIRST counts, since the server confirms another write in the same flush.
    const submit: IntentSubmitPort<Task>['submit'] = async (intent) => {
      sent.push(intent.id);
      return intent.id === BESIDE
        ? { type: 'ack', serverRevision: 2, rebaseSiblings: true }
        : { type: 'retry', retryAfterMs: 0 };
    };
    const coordinator = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine: gated.engine,
      base: BASE,
      retryAttemptCap: 1,
      scheduleRetry: () => {},
      submit: { submit },
      workspaceId: WS,
    });
    await coordinator.emit(edit(FIRST, 'mine', 1));
    await coordinator.emit({ ...edit(BESIDE, 'other', 2), entityId: asEntityId(OTHER) });
    await coordinator.flush();
    await coordinator.emit(edit(HELD, 'later', 3));
    expect(coordinator.listRejects().map((it) => it.reason)).toEqual(['unanswered']);
    const told: number[] = [];
    coordinator.subscribeSyncState((state) => told.push(state.rejects.length));

    const discarded = coordinator.discardUnanswered(FIRST);
    const again = coordinator.discardUnanswered(FIRST);
    await gated.reached;
    // While the delete is under way nothing sends the write, or the one held behind it.
    coordinator.retryUnanswered(FIRST);
    await coordinator.gc();
    // One step at a time: a sync waits its turn behind the delete.
    const synced = coordinator.applySync(
      'tasks',
      asEntityId(OTHER),
      { status: 'x', title: 'y' },
      1
    );
    gate.reject(new Error('disk full'));
    await expect(discarded).rejects.toThrow('disk full');
    await expect(again).rejects.toThrow('disk full');
    await synced;
    await coordinator.flush();
    expect(sent).toEqual([FIRST, BESIDE]);
    expect(coordinator.listRejects().map((it) => it.intentId)).toEqual([FIRST]);
    expect(told).not.toContain(0);
    expect(await ids(engine)).toEqual([FIRST, BESIDE, HELD]);

    await coordinator.discardUnanswered(FIRST);
    expect(coordinator.listRejects()).toEqual([]);
    expect(await ids(engine)).toEqual([BESIDE, HELD]);
    const deletes = gated.deletes.count;
    await coordinator.discardUnanswered(FIRST); // gone: nothing to do
    expect(gated.deletes.count).toBe(deletes);

    const session2Sent: string[] = [];
    const session2 = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      base: BASE,
      submit: {
        submit: async (intent) => {
          session2Sent.push(intent.id);
          return { type: 'ack', serverRevision: 2, rebaseSiblings: true };
        },
      },
      workspaceId: WS,
    });
    await session2.flush();
    await vi.waitFor(() => expect(session2Sent).toEqual([HELD]));
    await engine.close();
  });

  it.each(['reject', 'conflict'] as const)(
    'keeps a %s listed when dismissing it fails, and dismisses it for good the second time',
    async (kind) => {
      const engine = await intentsEngine();
      const gate = Promise.withResolvers<void>();
      const gated = gatedDelete(engine, gate.promise);
      const coordinator = await bootCoordinator<Task, string>({
        entities: ENTITIES,
        userId: 'user-1',
        engine: gated.engine,
        base: BASE,
        submit: {
          submit: async () =>
            kind === 'reject'
              ? { type: 'reject' }
              : {
                  type: 'conflict',
                  currentRevision: 4,
                  currentValue: { status: 'open', title: 'theirs' },
                },
        },
        workspaceId: WS,
      });
      await coordinator.emit(edit(FIRST, 'mine', 1));
      await coordinator.flush();
      const listed = () =>
        [...coordinator.listRejects(), ...coordinator.listConflicts()].map((it) => it.intentId);
      const dismiss = () =>
        kind === 'reject'
          ? coordinator.acknowledgeReject(FIRST)
          : coordinator.resolveConflict(FIRST);

      const dismissed = dismiss();
      await gated.reached;
      expect(listed()).toEqual([FIRST]);
      gate.reject(new Error('disk full'));
      await expect(dismissed).rejects.toThrow('disk full');
      expect(listed()).toEqual([FIRST]);
      expect(await ids(engine)).toEqual([FIRST]);

      await dismiss();
      expect(listed()).toEqual([]);
      expect(await ids(engine)).toEqual([]);
      const session2 = await bootCoordinator<Task, string>({
        entities: ENTITIES,
        userId: 'user-1',
        engine,
        submit: { submit: () => new Promise(() => {}) },
        workspaceId: WS,
      });
      expect(session2.snapshot().intents).toEqual([]);
      await engine.close();
    }
  );
});

describe('bootCoordinator after a crash mid-submit', () => {
  it('replays a write the worker died holding in flight, and keeps its optimistic overlay', async () => {
    const engine = await intentsEngine();
    let sawSubmit!: () => void;
    const inFlight = new Promise<void>((resolve) => {
      sawSubmit = resolve;
    });
    const session1 = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      // Never settles: the worker is killed with the request on the wire.
      submit: {
        submit: () => {
          sawSubmit();
          return new Promise(() => {});
        },
      },
      workspaceId: WS,
    });
    await session1.emit({
      id: EDIT_ID,
      entityTable: 'tasks',
      entityId: asEntityId(TASK),
      change: { title: 'unsent' },
      expectedRevision: 1,
      auditLabel: 'task.title.update',
      ts: 1,
    });
    void session1.flush();
    await inFlight;

    const sent: string[] = [];
    const session2 = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      base: { tasks: { [TASK]: { value: { status: 'open', title: 'server' }, revision: 1 } } },
      submit: {
        submit: async (intent) => {
          sent.push(intent.id);
          return { type: 'ack', serverRevision: 2, rebaseSiblings: true };
        },
      },
      workspaceId: WS,
    });
    expect(session2.snapshot().intents.map((it) => it.status)).toEqual(['queued']);
    expect(session2.project('tasks', asEntityId(TASK))?.value.title).toBe('unsent');
    await session2.flush();
    expect(sent).toEqual([EDIT_ID]);
  });
});

// Two edits of one task, the second made while the first is on the wire, against a server that
// enforces the revision check: a 2xx carries `{ revision, applied }`, the revision this write
// produced; a stale `expected_revision` gets a 409 with the current row.
describe('a write queued behind another write to its entity', () => {
  const FIRST = asIntentId('dddddddd-3801-4801-8801-000000000001');
  const SECOND = asIntentId('dddddddd-3801-4801-8801-000000000002');
  const edit = (id: typeof FIRST, title: string, ts: number) => ({
    id,
    entityTable: 'tasks',
    entityId: asEntityId(TASK),
    change: { title },
    expectedRevision: 1,
    auditLabel: 'task.title.update',
    ts,
  });
  const revisionOf = (body: unknown): number | undefined =>
    typeof body === 'object' &&
    body !== null &&
    'revision' in body &&
    typeof body.revision === 'number'
      ? body.revision
      : undefined;
  const adapter = (proves: boolean): EntityMutationAdapter => ({
    createAuditLabel: 'task.create',
    createPath: () => '/tasks',
    updatePath: (_ws, entityId) => `/tasks/${entityId}`,
    readRevision: revisionOf,
    ...(proves
      ? {
          readAck: (body: unknown) => {
            const serverRevision = revisionOf(body);
            return serverRevision === undefined
              ? undefined
              : { rebaseSiblings: true, serverRevision };
          },
        }
      : {}),
    readConflict: (body) =>
      typeof body === 'object' && body !== null && 'conflict' in body
        ? (body.conflict as { currentRevision: number; currentValue: unknown })
        : undefined,
  });
  /** The server, with the first request parked until `release` so the second edit is made then. */
  function server() {
    let revision = 1;
    let title = 'server';
    const sent: Array<{ expected: unknown; intent: unknown }> = [];
    const parked = Promise.withResolvers<void>();
    const onWire = Promise.withResolvers<void>();
    const send: MutationSender = async ({ body }) => {
      sent.push({ intent: body['intent_id'], expected: body['expected_revision'] });
      if (sent.length === 1) {
        onWire.resolve();
        await parked.promise;
      }
      if (body['expected_revision'] !== revision) {
        return {
          status: 409,
          body: {
            conflict: { currentRevision: revision, currentValue: { status: 'open', title } },
          },
        };
      }
      revision += 1;
      title = String(body['title']);
      return { status: 200, body: { revision } };
    };
    return { onWire: onWire.promise, release: () => parked.resolve(), send, sent };
  }
  const base = {
    tasks: { [TASK]: { value: { status: 'open', title: 'server' }, revision: 1 } },
  };

  it('keeps the revision its predecessor ack rebased it onto across a reload before its flush', async () => {
    const engine = await intentsEngine();
    const net = server();
    const submit = createHttpIntentSubmitPort<Task>({
      mutation: adapter(true),
      send: net.send,
      workspaceId: WS,
    });
    const session1 = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      base,
      submit,
      workspaceId: WS,
    });
    await session1.emit(edit(FIRST, 'first', 1));
    const flushing = session1.flush();
    await net.onWire;
    await session1.emit(edit(SECOND, 'second', 2));
    net.release();
    await flushing;
    expect(session1.snapshot().intents.map((it) => it.status)).toEqual(['confirmed', 'queued']);

    const session2 = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      base,
      submit,
      workspaceId: WS,
    });
    expect(session2.snapshot().intents.find((it) => it.id === SECOND)?.expectedRevision).toBe(2);
    await session2.flush();

    expect(net.sent).toEqual([
      { intent: FIRST, expected: 1 },
      { intent: SECOND, expected: 2 },
    ]);
    expect(session2.hasConflict()).toBe(false);
  });

  it('without a proven ack, is sent at its own revision and surfaces a resolvable conflict, once', async () => {
    const engine = await intentsEngine();
    const net = server();
    const coordinator = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      base,
      submit: createHttpIntentSubmitPort<Task>({
        mutation: adapter(false),
        send: net.send,
        workspaceId: WS,
      }),
      workspaceId: WS,
    });
    await coordinator.emit(edit(FIRST, 'first', 1));
    const flushing = coordinator.flush();
    await net.onWire;
    await coordinator.emit(edit(SECOND, 'second', 2));
    net.release();
    await flushing;
    await coordinator.flush();
    await coordinator.flush();

    expect(net.sent).toEqual([
      { intent: FIRST, expected: 1 },
      { intent: SECOND, expected: 1 },
    ]);
    // The server's row, which carries the first edit, is shown, not overwritten by the second.
    expect(coordinator.listConflicts()).toMatchObject([
      { intentId: SECOND, expectedRevision: 1, serverRevision: 2, serverValue: { title: 'first' } },
    ]);
    expect(coordinator.project('tasks', asEntityId(TASK))?.value.title).toBe('first');
    await coordinator.resolveConflict(SECOND);
    expect(coordinator.hasConflict()).toBe(false);
    expect(await loadConflicts<Task>(engine, WS)).toEqual([]);
  });
});

describe('bootCoordinator rehydrates the intent log in ts order', () => {
  it('sends the create before the edit after a reload, and both confirm', async () => {
    const { log, sent, session2 } = await rebootAfterOfflineCreateAndEdit(100, 101);

    expect(log).toEqual(['task.create:queued', 'task.title.update:queued']);

    await session2.flush();

    expect(sent).toEqual(['task.create', 'task.title.update']);
    expect(session2.snapshot().intents.map((it) => it.status)).toEqual(['confirmed', 'confirmed']);
    expect(session2.hasReject()).toBe(false);
  });

  it('keeps a same-millisecond create ahead of its edit', async () => {
    const { log, sent, session2 } = await rebootAfterOfflineCreateAndEdit(100, 100);

    expect(log).toEqual(['task.create:queued', 'task.title.update:queued']);

    await session2.flush();

    expect(sent).toEqual(['task.create', 'task.title.update']);
    expect(session2.snapshot().intents.map((it) => it.status)).toEqual(['confirmed', 'confirmed']);
  });

  // Two edits emitted in the same millisecond, the first with the higher id. `createIntent`
  // bumps the second's `ts` past the first's, so the durable rows carry emit order in `ts` and a
  // reload replays them in emit order, not in id order (which is also the SQL overlay's fold order).
  it('replays same-millisecond edits in emit order after a reload', async () => {
    const FIRST = asIntentId('ffffffff-3333-4333-8333-333333333333');
    const SECOND = asIntentId('11111111-3333-4333-8333-333333333333');
    const offline: IntentSubmitPort<Task> = {
      submit: async () => {
        throw new Error('offline');
      },
    };
    const engine = await intentsEngine();
    const session1 = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      submit: offline,
      workspaceId: WS,
    });
    await session1.emit({
      id: FIRST,
      entityTable: 'tasks',
      entityId: asEntityId(TASK),
      change: { title: 'first' },
      expectedRevision: 1,
      auditLabel: 'task.title.update',
      ts: 100,
    });
    await session1.emit({
      id: SECOND,
      entityTable: 'tasks',
      entityId: asEntityId(TASK),
      change: { status: 'done' },
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      ts: 100,
    });
    const before = session1.snapshot().intents.map((it) => `${it.id}@${it.ts}`);

    const session2 = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      submit: offline,
      workspaceId: WS,
    });

    expect(before).toEqual([`${FIRST}@100`, `${SECOND}@101`]);
    expect(session2.snapshot().intents.map((it) => `${it.id}@${it.ts}`)).toEqual(before);
  });

  // Three rejected rows share ts 20: an edit with a low id, an edit with a higher id and a create
  // with the highest id, so the create-first rule (not the id) is what puts the create ahead.
  // Their statuses are updated in reverse of the expected order, so heap order is the reverse too.
  const EARLY = asIntentId('dddddddd-1111-4111-8111-111111111111');
  const EDIT_LOW = asIntentId('11111111-2222-4222-8222-222222222222');
  const EDIT_HIGH = asIntentId('22222222-2222-4222-8222-222222222222');
  const TIE_CREATE = asIntentId('ffffffff-2222-4222-8222-222222222222');
  const REJECT_ORDER = [EARLY, TIE_CREATE, EDIT_LOW, EDIT_HIGH];

  async function seedRejected(
    engine: PgliteEngine,
    snapshot: { revision: number; value: unknown } | undefined
  ): Promise<void> {
    const persistence = createPgliteIntentPersistence<Task>(engine, WS, ENTITIES);
    const spec = (id: typeof EARLY, expectedRevision: number, ts: number) => ({
      id,
      entityTable: 'tasks',
      entityId: asEntityId(TASK),
      change: { title: id },
      expectedRevision,
      auditLabel: 'task.title.update',
      status: 'queued' as const,
      ts,
    });
    for (const intent of [
      spec(EDIT_HIGH, 1, 20),
      spec(EDIT_LOW, 1, 20),
      spec(TIE_CREATE, 0, 20),
      spec(EARLY, 1, 10),
    ]) {
      await persistence.write([{ op: 'insert', intent }]);
    }
    for (const id of [...REJECT_ORDER].reverse()) {
      await persistence.write([
        {
          op: 'update',
          ids: [id],
          set: { status: 'rejected', ...(snapshot !== undefined && { conflict: snapshot }) },
        },
      ]);
    }
  }

  it('rehydrates conflicts in ts order, a create first within a tie, then by id', async () => {
    const engine = await intentsEngine();
    await seedRejected(engine, { revision: 5, value: { title: 'server' } });

    const conflicts = await loadConflicts<Task>(engine, WS);

    expect(conflicts.map((c) => c.intentId)).toEqual(REJECT_ORDER);
  });

  it('rehydrates plain rejects in ts order, a create first within a tie, then by id', async () => {
    const engine = await intentsEngine();
    await seedRejected(engine, undefined);

    const rejects = await loadRejects<Task>(engine, WS);

    expect(rejects.map((r) => r.intentId)).toEqual(REJECT_ORDER);
  });
});

// A row the log cannot hold is never sent. Left in `intents`, the SQL overlay would keep showing it
// with nothing able to clear it; the boot moves it to the quarantine instead.
describe('bootCoordinator and an unparseable intent row', () => {
  const NOTE = '66666666-6666-1666-8666-666666666666';
  const BROKEN = 'cccccccc-1111-4111-8111-111111111111';
  const noteOverlay: EntityOverlayDescriptor<never> = {
    baseTable: 'notes',
    scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' }],
    passthroughTypes: {} as Record<never, never>,
  };

  /** The entity ids the SQL overlay of `notes` returns. */
  async function overlaidIds(engine: PgliteEngine): Promise<string[]> {
    const qb = createQueryBuilder<object>();
    const compiled = qb
      .selectFrom(optimisticEntity(qb, noteOverlay, ['title']).$castTo<{ id: string }>().as('t'))
      .select('t.id as id')
      .compile();
    const { rows } = await engine.query<{ id: string }>(compiled.sql, compiled.parameters);
    return rows.map((row) => row.id);
  }

  it('moves it from intents to the quarantine: the overlay stops showing it and the boot reports it', async () => {
    const engine = await intentsEngine();
    await engine.exec(`CREATE TABLE notes (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL,
      title text,
      revision integer NOT NULL DEFAULT 0,
      deleted_at timestamptz
    );`);
    // A queued create whose `ts` is past Number.MAX_SAFE_INTEGER: PGlite reads it as a bigint, which
    // the row contract refuses.
    await engine.query(
      `INSERT INTO intents (id, entity_table, entity_id, workspace_id, change, expected_revision, audit_label, status, ts)
       VALUES ($1, 'notes', $2, $3, $4::jsonb, 0, 'note.create', 'queued', 9007199254740993)`,
      [BROKEN, NOTE, WS, JSON.stringify({ title: 'never sent', workspace_id: WS })]
    );
    expect(await overlaidIds(engine)).toEqual([NOTE]);

    const reports: BootReport[] = [];
    const submit = vi.fn(async () => ({
      type: 'ack' as const,
      rebaseSiblings: false,
      serverRevision: 1,
    }));
    const coordinator = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      engine,
      onBootReport: (report) => reports.push(report),
      submit: { submit },
      userId: 'user-1',
      workspaceId: WS,
    });

    expect(coordinator.snapshot().intents).toEqual([]);
    expect(reports).toEqual([{ schema: null, quarantinedAtLoad: 1, revoked: [] }]);
    expect(await overlaidIds(engine)).toEqual([]);
    const quarantined = await readQuarantinedIntents(engine);
    expect(quarantined).toHaveLength(1);
    expect(quarantined[0]).toMatchObject({
      intent: { id: BROKEN, audit_label: 'note.create', status: 'queued' },
      reason: 'ts (invalid_type)',
      schemaVersion: null,
    });
    await coordinator.flush();
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('createSyncBackSink reset handling against a real coordinator', () => {
  const A = asEntityId('A');
  const B = asEntityId('B');
  const row = (id: string, revision: number) => ({ id, revision, status: 'todo', title: id });
  const noopBase: SyncSink = { applyChanges: async () => {} };

  function setup(submit?: IntentSubmitPort<Task>) {
    const persistence: IntentPersistence<Task> = {
      write: async () => {},
    };
    const coordinator = createWritePathCoordinator<Task, string>({
      entities: ENTITIES,
      workspaceId: asWorkspaceId('11111111-1111-1111-1111-111111111111'),
      persistence,
      submit: submit ?? {
        submit: async () => ({ type: 'ack', serverRevision: 2, rebaseSiblings: true }),
      },
    });
    const sink = createSyncBackSink<Task>(noopBase, coordinator, { overlayTable: 'tasks' });
    return { coordinator, sink };
  }
  const baseIds = (c: WritePathCoordinator<Task>) =>
    [...c.snapshot().base.values()].map((it) => it.entityId).sort();

  it('a reset drops base rows the new snapshot omits', async () => {
    const { coordinator, sink } = setup();
    await sink.applyChanges('tasks', [
      { op: 'upsert', row: row('A', 1) },
      { op: 'upsert', row: row('B', 1) },
    ]);
    expect(baseIds(coordinator)).toEqual(['A', 'B']);
    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row('B', 2) }]);
    expect(baseIds(coordinator)).toEqual(['B']);
    expect(coordinator.snapshot().base.get(rowKey('tasks', B))?.revision).toBe(2);
  });

  it('upserts before a reset in the same batch are not adopted, those after are', async () => {
    const { coordinator, sink } = setup();
    await sink.applyChanges('tasks', [
      { op: 'upsert', row: row('A', 1) },
      { op: 'reset' },
      { op: 'upsert', row: row('B', 1) },
    ]);
    expect(baseIds(coordinator)).toEqual(['B']);
  });

  it('a reset of one table leaves the base rows of another table on the same coordinator', async () => {
    const { coordinator } = setup();
    const sink = createSyncBackSinks<Task>(noopBase, [
      { coordinator, overlayTable: 'tasks' },
      { coordinator, overlayTable: 'comments' },
    ]);
    await sink.applyChanges('tasks', [
      { op: 'upsert', row: row('A', 1) },
      { op: 'upsert', row: row('B', 1) },
    ]);
    await sink.applyChanges('comments', [{ op: 'upsert', row: row('C', 1) }]);
    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row('B', 2) }]);
    expect(baseIds(coordinator)).toEqual(['B', 'C']);
    expect(coordinator.snapshot().base.get(rowKey('tasks', B))?.revision).toBe(2);
  });

  it('a reset on a table that is not the overlay table leaves base unchanged', async () => {
    const { coordinator, sink } = setup();
    await sink.applyChanges('tasks', [{ op: 'upsert', row: row('A', 1) }]);
    await sink.applyChanges('projects', [{ op: 'reset' }]);
    expect(baseIds(coordinator)).toEqual(['A']);
  });

  // A reset is followed by a snapshot that may continue in later batches, so an entity this batch
  // does not carry may still arrive: a reset alone collects no intent. A `snapshot-end` or a hard
  // delete does (see the suites below).
  it('a confirmed intent for a dropped entity survives the reset', async () => {
    const { coordinator, sink } = setup();
    await sink.applyChanges('tasks', [{ op: 'upsert', row: row('A', 1) }]);
    await coordinator.emit({
      id: asIntentId('a1'),
      entityTable: 'tasks',
      entityId: A,
      change: { status: 'done' },
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      ts: 1,
    });
    await coordinator.flush();
    expect(coordinator.snapshot().intents.map((i) => i.status)).toEqual(['confirmed']);
    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row('B', 1) }]);
    expect(baseIds(coordinator)).toEqual(['B']);
    expect(coordinator.snapshot().intents.map((i) => i.status)).toEqual(['confirmed']);
  });
});

// The server acknowledged a create, then the row left the feed (deleted, or moved out of scope)
// before it was delivered. Nothing would bring the row that lets the confirmed intent go, so the
// delete does.
describe('createSyncBackSink and a hard delete of an entity with confirmed intents', () => {
  const NEW = asEntityId(TASK);
  const create = (id: typeof CREATE_ID) => ({
    id,
    entityTable: 'tasks',
    entityId: NEW,
    change: { status: 'open', title: 'new' },
    expectedRevision: 0,
    auditLabel: 'task.create',
    ts: 1,
  });
  const noopBase: SyncSink = { applyChanges: async () => {} };
  const durableIds = async (engine: PgliteEngine) =>
    (await engine.query<{ id: string }>('SELECT id FROM intents ORDER BY id')).rows.map(
      (r) => r.id
    );

  async function setup(submit: IntentSubmitPort<Task>) {
    const engine = await intentsEngine();
    const coordinator = createWritePathCoordinator<Task, string>({
      entities: ENTITIES,
      workspaceId: WS,
      persistence: createPgliteIntentPersistence<Task>(engine, WS, ENTITIES),
      submit,
    });
    const sink = createSyncBackSink<Task>(noopBase, coordinator, { overlayTable: 'tasks' });
    return { coordinator, engine, sink };
  }

  it('collects a confirmed create whose row never synced, in memory and durably', async () => {
    const { coordinator, engine, sink } = await setup({
      submit: async () => ({ type: 'ack', serverRevision: 1, rebaseSiblings: true }),
    });
    await coordinator.emit(create(CREATE_ID));
    await coordinator.flush();
    expect(coordinator.project('tasks', NEW)?.value.title).toBe('new');

    await sink.applyChanges('tasks', [{ op: 'delete', key: { id: TASK } }]);

    expect(coordinator.snapshot().intents).toEqual([]);
    expect(coordinator.project('tasks', NEW)).toBeUndefined();
    expect(await durableIds(engine)).toEqual([]);
  });

  it('keeps a confirmed create when the batch re-creates the row after the delete', async () => {
    const { coordinator, engine, sink } = await setup({
      submit: async () => ({ type: 'ack', serverRevision: 2, rebaseSiblings: true }),
    });
    await coordinator.emit(create(CREATE_ID));
    await coordinator.flush();

    await sink.applyChanges('tasks', [
      { op: 'delete', key: { id: TASK } },
      { op: 'upsert', row: { id: TASK, revision: 1, status: 'open', title: 'older' } },
    ]);

    expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['confirmed']);
    expect(await durableIds(engine)).toEqual([CREATE_ID]);
  });

  it('leaves a create the server has not answered: queued, or pending on the wire', async () => {
    const held = Promise.withResolvers<ServerResult<Task>>();
    const { coordinator, engine, sink } = await setup({ submit: () => held.promise });
    const statuses = () => coordinator.snapshot().intents.map((it) => it.status);
    const deleteRow = () => sink.applyChanges('tasks', [{ op: 'delete', key: { id: TASK } }]);
    await coordinator.emit(create(CREATE_ID));
    await deleteRow();
    expect(statuses()).toEqual(['queued']);

    const flushing = coordinator.flush();
    await vi.waitFor(() => expect(statuses()).toEqual(['pending']));
    await deleteRow();
    expect(statuses()).toEqual(['pending']);

    held.resolve({ type: 'reject' });
    await flushing;
    expect(coordinator.listRejects().map((r) => r.intentId)).toEqual([CREATE_ID]);
    expect(await durableIds(engine)).toEqual([CREATE_ID]);
  });
});

// A `reset` starts a snapshot that may span several batches; `snapshot-end` closes it. A create
// the server acknowledged before the reset and that the completed snapshot did not deliver is gone
// from the server's feed, so the marker collects it as a delete would.
describe('createSyncBackSink and the end of a snapshot', () => {
  const NEW = asEntityId(TASK);
  const SECOND_ID = asIntentId('cccccccc-1111-4111-8111-111111111111');
  const create = (id: typeof CREATE_ID, entityId = TASK, entityTable = 'tasks') => ({
    id,
    entityTable,
    entityId: asEntityId(entityId),
    change: { status: 'open', title: 'new' },
    expectedRevision: 0,
    auditLabel: 'item.create',
    ts: 1,
  });
  const row = (id: string, revision: number) => ({ id, revision, status: 'open', title: id });
  const ackAt = (serverRevision: number): IntentSubmitPort<Task> => ({
    submit: async () => ({ type: 'ack', serverRevision, rebaseSiblings: true }),
  });
  const noopBase: SyncSink = { applyChanges: async () => {} };
  const durableIds = async (engine: PgliteEngine) =>
    (await engine.query<{ id: string }>('SELECT id FROM intents ORDER BY id')).rows.map(
      (r) => r.id
    );

  async function setup(submit: IntentSubmitPort<Task>) {
    const engine = await intentsEngine();
    const coordinator = createWritePathCoordinator<Task, string>({
      entities: ENTITIES,
      workspaceId: WS,
      persistence: createPgliteIntentPersistence<Task>(engine, WS, ENTITIES),
      submit,
    });
    const sink = createSyncBackSink<Task>(noopBase, coordinator, { overlayTable: 'tasks' });
    const statuses = () => coordinator.snapshot().intents.map((it) => it.status);
    return { coordinator, engine, sink, statuses };
  }

  it('collects a confirmed create a snapshot of several batches did not deliver, in memory and durably', async () => {
    const { coordinator, engine, sink, statuses } = await setup(ackAt(1));
    await coordinator.emit(create(CREATE_ID));
    await coordinator.flush();

    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row(OTHER, 1) }]);
    await sink.applyChanges('tasks', [{ op: 'upsert', row: row(COMMENT, 1) }]);
    expect(statuses()).toEqual(['confirmed']);
    expect(coordinator.project('tasks', NEW)?.value.title).toBe('new');

    await sink.applyChanges('tasks', [{ op: 'snapshot-end' }]);

    expect(coordinator.snapshot().intents).toEqual([]);
    expect(coordinator.project('tasks', NEW)).toBeUndefined();
    expect(await durableIds(engine)).toEqual([]);
    expect([...coordinator.snapshot().base.values()].map((it) => it.entityId).sort()).toEqual([
      COMMENT,
      OTHER,
    ]);
    await engine.close();
  });

  it('keeps a create confirmed while the snapshot arrives, until its row arrives after the marker', async () => {
    const { coordinator, engine, sink, statuses } = await setup(ackAt(1));
    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row(OTHER, 1) }]);
    await coordinator.emit(create(CREATE_ID));
    await coordinator.flush();

    await sink.applyChanges('tasks', [
      { op: 'upsert', row: row(COMMENT, 1) },
      { op: 'snapshot-end' },
    ]);
    expect(statuses()).toEqual(['confirmed']);
    expect(coordinator.project('tasks', NEW)?.value.title).toBe('new');
    expect(await durableIds(engine)).toEqual([CREATE_ID]);

    await sink.applyChanges('tasks', [{ op: 'upsert', row: row(TASK, 1) }]);
    expect(coordinator.snapshot().intents).toEqual([]);
    expect(coordinator.project('tasks', NEW)?.optimistic).toBe(false);
    await engine.close();
  });

  it('collects nothing for a feed that never sends snapshot-end', async () => {
    const { coordinator, engine, sink, statuses } = await setup(ackAt(1));
    await coordinator.emit(create(CREATE_ID));
    await coordinator.flush();

    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row(OTHER, 1) }]);
    await sink.applyChanges('tasks', [{ op: 'upsert', row: row(COMMENT, 1) }]);

    expect(statuses()).toEqual(['confirmed']);
    expect(await durableIds(engine)).toEqual([CREATE_ID]);
    await engine.close();
  });

  // The record of such a feed's snapshot is never closed, so it must not grow with the table.
  it('holds no id of the rows a snapshot delivers when no create was confirmed before it', async () => {
    const { engine, sink } = await setup(ackAt(1));
    await sink.applyChanges('tasks', [{ op: 'reset' }]);
    const add = vi.spyOn(Set.prototype, 'add');
    try {
      for (const id of [OTHER, COMMENT, TASK]) {
        await sink.applyChanges('tasks', [{ op: 'upsert', row: row(id, 1) }]);
      }
      const added = add.mock.calls.map(([value]) =>
        typeof value === 'string' ? idKey(value) : ''
      );
      for (const id of [OTHER, COMMENT, TASK]) expect(added).not.toContain(idKey(id));
    } finally {
      add.mockRestore();
    }
    await engine.close();
  });

  it('collects a create the snapshot delivered and the feed then deleted', async () => {
    const { coordinator, engine, sink, statuses } = await setup(ackAt(2));
    await coordinator.emit(create(CREATE_ID));
    await coordinator.flush();
    // The row is older than the create's answer, so only the snapshot can tell that the row is gone.
    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row(TASK, 1) }]);
    expect(statuses()).toEqual(['confirmed']);
    await sink.applyChanges('tasks', [{ op: 'delete', key: { id: TASK } }, { op: 'snapshot-end' }]);
    expect(await durableIds(engine)).toEqual([]);
    await engine.close();
  });

  it('a second reset before the marker starts the snapshot again', async () => {
    // Acknowledged at revision 2, so the first snapshot's row at revision 1 does not let it go.
    const { coordinator, engine, sink, statuses } = await setup(ackAt(2));
    await coordinator.emit(create(CREATE_ID));
    await coordinator.flush();
    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row(TASK, 1) }]);
    // Confirmed while the first snapshot arrives: that snapshot cannot judge it, the next one can.
    await coordinator.emit(create(SECOND_ID, OTHER));
    await coordinator.flush();
    expect(statuses()).toEqual(['confirmed', 'confirmed']);

    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row(COMMENT, 1) }]);
    await sink.applyChanges('tasks', [{ op: 'snapshot-end' }]);

    expect(coordinator.snapshot().intents).toEqual([]);
    expect(await durableIds(engine)).toEqual([]);
    await engine.close();
  });

  it('a marker after a reload in the middle of a snapshot collects nothing', async () => {
    const { coordinator, engine, sink } = await setup(ackAt(1));
    await coordinator.emit(create(CREATE_ID));
    await coordinator.flush();
    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row(OTHER, 1) }]);

    const reloaded = await bootCoordinator<Task, string>({
      entities: ENTITIES,
      userId: 'user-1',
      engine,
      submit: ackAt(1),
      workspaceId: WS,
    });
    const reloadedSink = createSyncBackSink<Task>(noopBase, reloaded, { overlayTable: 'tasks' });
    await reloadedSink.applyChanges('tasks', [{ op: 'snapshot-end' }]);

    expect(reloaded.snapshot().intents.map((it) => it.status)).toEqual(['confirmed']);
    expect(await durableIds(engine)).toEqual([CREATE_ID]);
    await engine.close();
  });

  it('collects only its own creates when its coordinator serves another table too', async () => {
    const engine = await intentsEngine();
    await engine.exec('CREATE TABLE comments (id uuid PRIMARY KEY);');
    const entities = { ...ENTITIES, comments: 'id' };
    const coordinator = createWritePathCoordinator<Task, string>({
      entities,
      workspaceId: WS,
      persistence: createPgliteIntentPersistence<Task>(engine, WS, entities),
      submit: ackAt(1),
    });
    // One label for both, so nothing but the table tells them apart.
    await coordinator.emit(create(CREATE_ID, TASK, 'tasks'));
    await coordinator.emit(create(SECOND_ID, COMMENT, 'comments'));
    await coordinator.flush();
    const sink = createSyncBackSinks<Task>(noopBase, [
      { coordinator, overlayTable: 'tasks' },
      { coordinator, overlayTable: 'comments' },
    ]);

    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'snapshot-end' }]);

    expect(coordinator.snapshot().intents.map((it) => it.id)).toEqual([SECOND_ID]);
    expect(await durableIds(engine)).toEqual([SECOND_ID]);
    await engine.close();
  });

  // The base table has written the batch and the process dies before the intents it collects are
  // deleted, while the feed's cursor has moved past the batch. The next boot must not load the
  // create back.
  it.each([
    ['a delete', [{ op: 'delete', key: { id: TASK } }]],
    ['a snapshot that omits it', [{ op: 'reset' }, { op: 'snapshot-end' }]],
  ] as const)(
    'leaves no confirmed create for the next boot when the process dies after the base table wrote %s',
    async (_, batch) => {
      const engine = await intentsEngine();
      const persistence = createPgliteIntentPersistence<Task>(engine, WS, ENTITIES);
      let written = false;
      const coordinator = createWritePathCoordinator<Task, string>({
        entities: ENTITIES,
        workspaceId: WS,
        persistence: {
          write: async (changes) => {
            if (written) throw new Error('the process died');
            await persistence.write(changes);
          },
        },
        submit: ackAt(1),
      });
      const base: SyncSink = {
        applyChanges: async () => {
          written = true;
        },
      };
      const sink = createSyncBackSink<Task>(base, coordinator, { overlayTable: 'tasks' });
      await coordinator.emit(create(CREATE_ID));
      await coordinator.flush();

      // How the call settles is never seen by the process that died.
      await sink.applyChanges('tasks', batch).catch(() => {});

      const rebooted = await bootCoordinator<Task, string>({
        entities: ENTITIES,
        userId: 'user-1',
        engine,
        submit: ackAt(1),
        workspaceId: WS,
      });
      expect(rebooted.snapshot().intents).toEqual([]);
      expect(rebooted.project('tasks', NEW)).toBeUndefined();
      await engine.close();
    }
  );
});

// A page may write a UUID in another spelling than the column that prints it for the feed.
describe('createSyncBackSink and the spelling of an id', () => {
  const LOWER = '33333333-3333-1333-8333-aaaaaaaaaaaa';
  const UPPER = LOWER.toUpperCase();
  const row = (id: string) => ({ id, revision: 1, status: 'open', title: 'new' });

  /** A sink over a coordinator that holds the create of `id`, confirmed at `serverRevision`. */
  async function confirmed(id: string, serverRevision: number) {
    const coordinator = createWritePathCoordinator<Task, string>({
      entities: ENTITIES,
      workspaceId: WS,
      persistence: { write: async () => {} },
      submit: { submit: async () => ({ type: 'ack', serverRevision, rebaseSiblings: true }) },
    });
    await coordinator.emit({
      id: CREATE_ID,
      entityTable: 'tasks',
      entityId: asEntityId(id),
      change: { status: 'open', title: 'new' },
      expectedRevision: 0,
      auditLabel: 'task.create',
      ts: 1,
    });
    await coordinator.flush();
    const base: SyncSink = { applyChanges: async () => {} };
    const sink = createSyncBackSink<Task>(base, coordinator, { overlayTable: 'tasks' });
    return { coordinator, sink };
  }

  it.each([
    ['upper', 'lower', UPPER, LOWER],
    ['lower', 'upper', LOWER, UPPER],
  ])(
    'a snapshot keeps the row of an entity written in %s case and delivered in %s case',
    async (_page, _feed, written, delivered) => {
      const { coordinator, sink } = await confirmed(written, 1);
      await sink.applyChanges('tasks', [
        { op: 'reset' },
        { op: 'upsert', row: row(delivered) },
        { op: 'snapshot-end' },
      ]);
      expect(coordinator.project('tasks', asEntityId(written))).toMatchObject({
        optimistic: false,
        revision: 1,
      });
    }
  );

  it('a row delivered after a delete in the other spelling keeps the create the row is older than', async () => {
    const { coordinator, sink } = await confirmed(LOWER, 2);
    await sink.applyChanges('tasks', [
      { op: 'delete', key: { id: LOWER } },
      { op: 'upsert', row: row(UPPER) },
    ]);
    expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['confirmed']);
  });
});

// The feed delivers the delete of an entity while its create is still on the wire. The server then
// confirms the create, and no row will come to let the confirmed intent go.
describe('a delete that arrives while the create is unanswered', () => {
  const NEW = asEntityId(TASK);
  const noopBase: SyncSink = { applyChanges: async () => {} };

  async function deleteWhilePending(after: ReadonlyArray<RowChange>) {
    const engine = await intentsEngine();
    const held = Promise.withResolvers<ServerResult<Task>>();
    const coordinator = createWritePathCoordinator<Task, string>({
      entities: ENTITIES,
      workspaceId: WS,
      persistence: createPgliteIntentPersistence<Task>(engine, WS, ENTITIES),
      submit: { submit: () => held.promise },
    });
    const sink = createSyncBackSink<Task>(noopBase, coordinator, { overlayTable: 'tasks' });
    await coordinator.emit({
      id: CREATE_ID,
      entityTable: 'tasks',
      entityId: NEW,
      change: { status: 'open', title: 'new' },
      expectedRevision: 0,
      auditLabel: 'task.create',
      ts: 1,
    });
    const flushing = coordinator.flush();
    await vi.waitFor(() =>
      expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['pending'])
    );
    await sink.applyChanges('tasks', [{ op: 'delete', key: { id: TASK } }, ...after]);
    held.resolve({ type: 'ack', serverRevision: 2, rebaseSiblings: true });
    await flushing;
    const stored = await engine.query<{ id: string }>('SELECT id FROM intents');
    await engine.close();
    return { coordinator, stored: stored.rows.map((r) => r.id) };
  }

  it('collects the create once the server confirms it, in memory and durably', async () => {
    const { coordinator, stored } = await deleteWhilePending([]);
    expect(coordinator.snapshot().intents).toEqual([]);
    expect(coordinator.project('tasks', NEW)).toBeUndefined();
    expect(stored).toEqual([]);
  });

  it('keeps it when a row for the entity arrives after the delete', async () => {
    const { coordinator, stored } = await deleteWhilePending([
      { op: 'upsert', row: { id: TASK, revision: 1, status: 'open', title: 'older' } },
    ]);
    expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['confirmed']);
    expect(stored).toEqual([CREATE_ID]);
  });
});

describe('createSyncBackSink with custom id/revision columns', () => {
  const noopBase: SyncSink = { applyChanges: async () => {} };
  const noteRow = (id: string, version: number) => ({ note_id: id, version, title: id });
  const N1 = asEntityId('n1');

  function realCoordinator() {
    const persistence: IntentPersistence<Task> = {
      write: async () => {},
    };
    return createWritePathCoordinator<Task, string>({
      entities: { notes: 'note_id' },
      workspaceId: asWorkspaceId('11111111-1111-1111-1111-111111111111'),
      persistence,
      submit: { submit: async () => ({ type: 'ack', serverRevision: 6, rebaseSiblings: true }) },
    });
  }
  const options = { overlayTable: 'notes', idColumn: 'note_id', revisionColumn: 'version' };

  it('createSyncBackSink lets a confirmed intent go for a table with custom id/revision columns', async () => {
    const c = realCoordinator();
    const sink = createSyncBackSink<Task>(noopBase, c, options);
    await sink.applyChanges('notes', [{ op: 'upsert', row: noteRow('n1', 5) }]);
    await c.emit({
      id: asIntentId('i1'),
      entityTable: 'notes',
      entityId: N1,
      change: { title: 'x' },
      expectedRevision: 5,
      auditLabel: 'note.title.update',
      ts: 1,
    });
    await c.flush();
    expect(c.snapshot().intents.map((i) => i.status)).toEqual(['confirmed']);
    await sink.applyChanges('notes', [{ op: 'upsert', row: noteRow('n1', 6) }]);
    await c.gc();
    expect(c.snapshot().intents).toEqual([]);
  });

  it('a delete keyed on the custom id column drops the base row', async () => {
    const c = realCoordinator();
    const sink = createSyncBackSink<Task>(noopBase, c, options);
    await sink.applyChanges('notes', [
      { op: 'upsert', row: noteRow('n1', 5) },
      { op: 'upsert', row: noteRow('n2', 5) },
    ]);
    await sink.applyChanges('notes', [{ op: 'delete', key: { note_id: 'n1' } }]);
    expect([...c.snapshot().base.values()].map((it) => it.entityId)).toEqual(['n2']);
  });

  it('a delete earlier than an upsert in the same batch does not hide the upsert', async () => {
    const c = realCoordinator();
    const sink = createSyncBackSink<Task>(noopBase, c, options);
    await sink.applyChanges('notes', [
      { op: 'delete', key: { note_id: 'n1' } },
      { op: 'upsert', row: noteRow('n1', 5) },
    ]);
    expect([...c.snapshot().base.values()].map((it) => it.entityId)).toEqual(['n1']);
  });

  it('reset still empties the base with custom columns', async () => {
    const c = realCoordinator();
    const sink = createSyncBackSink<Task>(noopBase, c, options);
    await sink.applyChanges('notes', [{ op: 'upsert', row: noteRow('n1', 5) }]);
    await sink.applyChanges('notes', [{ op: 'reset' }, { op: 'upsert', row: noteRow('n2', 5) }]);
    expect([...c.snapshot().base.values()].map((it) => it.entityId)).toEqual(['n2']);
  });

  it('createSyncBackSinks gives each table its own columns', async () => {
    const notes = fakeCoordinator();
    const tasks = fakeCoordinator();
    const sink = createSyncBackSinks<Task>(noopBase, [
      { coordinator: notes.coordinator, ...options },
      { coordinator: tasks.coordinator, overlayTable: 'tasks' },
    ]);
    await sink.applyChanges('notes', [{ op: 'upsert', row: noteRow('n1', 3) }]);
    await sink.applyChanges('tasks', [
      { op: 'upsert', row: { id: 't1', revision: 4, title: 't', status: 'todo' } },
    ]);
    expect(notes.calls.map((c) => [c.entityId, c.revision])).toEqual([['n1', 3]]);
    expect(tasks.calls.map((c) => [c.entityId, c.revision])).toEqual([['t1', 4]]);
  });

  it('warns and skips upserts missing the columns, and takes an integer id as text', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fake = fakeCoordinator();
      const sink = createSyncBackSink<Task>(noopBase, fake.coordinator, options);
      await sink.applyChanges('notes', [
        { op: 'upsert', row: { id: 'n1', revision: 2 } },
        { op: 'upsert', row: { note_id: 7, version: 2 } },
        { op: 'upsert', row: { note_id: 7.5, version: 2 } },
        { op: 'upsert', row: noteRow('n3', 2) },
      ]);
      expect(fake.calls.map((c) => c.entityId)).toEqual(['7', 'n3']);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('note_id');
      await sink.applyChanges('notes', [{ op: 'upsert', row: noteRow('n4', 2) }]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});
