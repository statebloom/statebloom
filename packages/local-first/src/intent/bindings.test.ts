// Tests for the kernel-level write-path bindings in @statebloom/local-first: the list-form
// createSyncBackSinks that folds N per-entity overlays over a single base SyncSink without
// hand-nesting, plus the pure `toServerResult` table and `bootCoordinator`. The single-entity
// createSyncBackSink is covered by the host app.

import { describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from '../engine.js';
import type { SyncSink } from '../sync/sync-source.js';
import {
  createWritePathCoordinator,
  type IntentSubmitPort,
  type WritePathCoordinator,
} from './coordinator.js';
import {
  bootCoordinator,
  createHttpIntentSubmitPort,
  createSyncBackSink,
  createSyncBackSinks,
  toServerResult,
  type EntityMutationAdapter,
  type MutationResponse,
} from './bindings.js';
import { createLog } from './machine.js';
import type { IntentPersistence } from './store.js';
import { createPgliteIntentPersistence, loadConflicts, loadRejects } from './store.js';

interface Task {
  status: string;
  title: string;
}

const TASK = '33333333-3333-1333-8333-333333333333';
const COMMENT = '44444444-4444-1444-8444-444444444444';
const OTHER = '55555555-5555-1555-8555-555555555555';

// Mirrors the host app's fakeCoordinator() helper; kept local since
// test helpers do not cross package boundaries. The coordinator is called once per batch
// (applySyncBatch); the fake flattens each batch's entries into `calls` so the assertions below
// can read them per row.
function fakeCoordinator(): {
  calls: Array<{ entityId: string; revision: number; value: unknown }>;
  coordinator: Pick<WritePathCoordinator<Task>, 'applySyncBatch'>;
} {
  const calls: Array<{ entityId: string; revision: number; value: unknown }> = [];
  return {
    calls,
    coordinator: {
      applySyncBatch: vi.fn(async (entries) => {
        for (const { entityId, value, revision } of entries) {
          calls.push({ entityId, value, revision });
        }
      }),
    },
  };
}

// `toServerResult` is the HTTP-status to ServerResult decision table shared by the create (POST)
// and update (PATCH) branches of createHttpIntentSubmitPort.submit; the suite in
// the host app exercises every arm through the real port. These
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

  it('2xx with a readable revision -> ack', () => {
    const response: MutationResponse = { status: 200, body: { revision: 5 } };
    expect(toServerResult(response, fakeAdapter(), { allowConflict: true })).toEqual({
      type: 'ack',
      serverRevision: 5,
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
      expect(toServerResult(response, fakeAdapter(), { allowConflict: true }), `${status}`).toEqual(
        { type: 'retry', retryAfterMs: 2000 }
      );
    }
  });

  it('a retryable status carries its parsed Retry-After, else the default delay', () => {
    for (const status of [408, 429, 502, 503, 504]) {
      const parsed: MutationResponse = { status, body: {}, retryAfterMs: 7000 };
      expect(toServerResult(parsed, fakeAdapter(), { allowConflict: true }), `${status}`).toEqual({
        type: 'retry',
        retryAfterMs: 7000,
      });
      const absent: MutationResponse = { status, body: {} };
      expect(toServerResult(absent, fakeAdapter(), { allowConflict: true }), `${status}`).toEqual({
        type: 'retry',
        retryAfterMs: 2000,
      });
    }
  });

  // An expired session never evaluated the write. The submit port throws it, so the
  // coordinator's transport-failure path keeps the intent queued with its overlay.
  it('a 401 leaves the intent queued with its overlay and records no reject', async () => {
    const engine = await intentsEngine();
    const onSubmitError = vi.fn();
    const coordinator = createWritePathCoordinator<Task>({
      initial: createLog<Task>({
        [TASK]: { revision: 1, value: { status: 'active', title: 'base' } },
      }),
      onSubmitError,
      persistence: createPgliteIntentPersistence<Task>(engine, WS),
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
      entityId: asEntityId(TASK),
      change: { title: 'edited' },
      expectedRevision: 1,
      auditLabel: 'task.title.update',
      ts: 1,
    });

    await coordinator.flush();

    expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['queued']);
    expect(coordinator.project(asEntityId(TASK))).toMatchObject({
      value: { title: 'edited' },
      optimistic: true,
    });
    expect(onSubmitError).toHaveBeenCalledWith(id, expect.any(Error));
    expect(coordinator.hasReject()).toBe(false);
    expect(coordinator.listRejects()).toEqual([]);
    expect(await loadRejects<Task>(engine, WS)).toEqual([]);
    const durable = await engine.query<{ status: string }>('SELECT status FROM intents');
    expect(durable.rows).toEqual([{ status: 'queued' }]);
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
      { entityId: OTHER, revision: 9, value: { id: OTHER, revision: 9, status: 'x', title: 'g' } },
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
      { entityId: TASK, revision: 2, value: { id: TASK, revision: 2, status: 'todo', title: 't' } },
    ]);
    const baseOrder = baseApply.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;
    const tasksApplySyncBatchMock = tasks.coordinator.applySyncBatch as unknown as ReturnType<
      typeof vi.fn
    >;
    const tasksOrder =
      tasksApplySyncBatchMock.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;
    expect(baseOrder).toBeLessThan(tasksOrder);
  });

  it('ignores deletes for every entry, mirroring the single-entity behavior', async () => {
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

// The host (the host app's store worker) runs the load-shed re-flush through its own request
// queue, so it needs the coordinator `bootCoordinator` builds to use its scheduler.
describe('bootCoordinator', () => {
  it('hands scheduleRetry to the coordinator it boots', async () => {
    const empty = async () => ({ rows: [] });
    const engine: PgliteEngine = {
      close: async () => {},
      exec: async () => {},
      query: empty,
      transaction: (fn) => fn({ copyFrom: async () => {}, exec: async () => {}, query: empty }),
    };
    const scheduleRetry = vi.fn();
    const coordinator = await bootCoordinator<Task>({
      userId: 'user-1',
      engine,
      scheduleRetry,
      submit: { submit: async () => ({ type: 'retry', retryAfterMs: 7 }) },
      workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
    });
    await coordinator.emit({
      id: asIntentId('aaaaaaaa-1111-4111-8111-111111111111'),
      entityId: asEntityId(TASK),
      change: { status: 'done' },
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      ts: 1,
    });
    await coordinator.flush();
    expect(scheduleRetry).toHaveBeenCalledWith(expect.any(Function), 7);
  });
});

// The durable log is rehydrated in `ts` order, not heap order. Every status UPDATE moves a row in
// the heap, so in heap order a create that was requeued after an offline flush would rehydrate
// after the edit emitted behind it, and the edit would be sent first and rejected. The DDL is the
// `intents` table of the generated client schema, kept local: the kernel is app-agnostic and must
// not import the host app.
const INTENTS_DDL = `CREATE TABLE intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  change jsonb NOT NULL,
  expected_revision integer NOT NULL,
  audit_label text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'pending', 'confirmed', 'rejected', 'superseded', 'abandoned')),
  server_revision integer,
  conflict_snapshot jsonb,
  ts bigint NOT NULL
);
CREATE INDEX intents_entity_id_idx ON intents (entity_id);
CREATE INDEX intents_status_idx ON intents (status);
CREATE INDEX intents_workspace_id_idx ON intents (workspace_id);`;

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const CREATE_ID = asIntentId('aaaaaaaa-1111-4111-8111-111111111111');
const EDIT_ID = asIntentId('bbbbbbbb-1111-4111-8111-111111111111');

async function intentsEngine(): Promise<PgliteEngine> {
  const engine = await openEngine({ dataDir: 'memory://' });
  await engine.exec(INTENTS_DDL);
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
        return { type: 'ack', serverRevision: 1 };
      }
      return created.has(intent.entityId) ? { type: 'ack', serverRevision: 2 } : { type: 'reject' };
    },
  };
}

/**
 * Session 1 emits a create then an edit of the new task and goes offline during the flush: the
 * create is claimed (queued -> pending) and requeued (-> queued), which moves its row behind the
 * edit's in the heap. Session 2 boots on the same engine, as a persistent `dataDir` does.
 */
async function rebootAfterOfflineCreateAndEdit(
  createTs: number,
  editTs: number
): Promise<{ log: ReadonlyArray<string>; sent: string[]; session2: WritePathCoordinator<Task> }> {
  const engine = await intentsEngine();
  const session1 = await bootCoordinator<Task>({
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
    entityId: asEntityId(TASK),
    change: { title: 'draft' },
    expectedRevision: 0,
    auditLabel: 'task.create',
    ts: createTs,
  });
  await session1.emit({
    id: EDIT_ID,
    entityId: asEntityId(TASK),
    change: { title: 'final' },
    expectedRevision: 1,
    auditLabel: 'task.title.update',
    ts: editTs,
  });
  await session1.flush();

  const sent: string[] = [];
  const session2 = await bootCoordinator<Task>({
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

describe('bootCoordinator after a crash mid-submit', () => {
  it('replays a write the worker died holding in flight, and keeps its optimistic overlay', async () => {
    const engine = await intentsEngine();
    let sawSubmit!: () => void;
    const inFlight = new Promise<void>((resolve) => {
      sawSubmit = resolve;
    });
    const session1 = await bootCoordinator<Task>({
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
      entityId: asEntityId(TASK),
      change: { title: 'unsent' },
      expectedRevision: 1,
      auditLabel: 'task.title.update',
      ts: 1,
    });
    void session1.flush();
    await inFlight;

    const sent: string[] = [];
    const session2 = await bootCoordinator<Task>({
      userId: 'user-1',
      engine,
      base: { [TASK]: { value: { status: 'open', title: 'server' }, revision: 1 } },
      submit: {
        submit: async (intent) => {
          sent.push(intent.id);
          return { type: 'ack', serverRevision: 2 };
        },
      },
      workspaceId: WS,
    });
    expect(session2.snapshot().intents.map((it) => it.status)).toEqual(['queued']);
    expect(session2.project(asEntityId(TASK))?.value.title).toBe('unsent');
    await session2.flush();
    expect(sent).toEqual([EDIT_ID]);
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
    const session1 = await bootCoordinator<Task>({
      userId: 'user-1',
      engine,
      submit: offline,
      workspaceId: WS,
    });
    await session1.emit({
      id: FIRST,
      entityId: asEntityId(TASK),
      change: { title: 'first' },
      expectedRevision: 1,
      auditLabel: 'task.title.update',
      ts: 100,
    });
    await session1.emit({
      id: SECOND,
      entityId: asEntityId(TASK),
      change: { status: 'done' },
      expectedRevision: 1,
      auditLabel: 'task.status.update',
      ts: 100,
    });
    const before = session1.snapshot().intents.map((it) => `${it.id}@${it.ts}`);

    const session2 = await bootCoordinator<Task>({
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
    const persistence = createPgliteIntentPersistence<Task>(engine, WS);
    const spec = (id: typeof EARLY, expectedRevision: number, ts: number) => ({
      id,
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
      await persistence.insert(intent);
    }
    for (const id of [...REJECT_ORDER].reverse()) {
      await persistence.update(id, 'rejected', snapshot?.revision, snapshot);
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

describe('createSyncBackSink reset handling against a real coordinator', () => {
  const A = asEntityId('A');
  const B = asEntityId('B');
  const row = (id: string, revision: number) => ({ id, revision, status: 'todo', title: id });
  const noopBase: SyncSink = { applyChanges: async () => {} };

  function setup(submit?: IntentSubmitPort<Task>) {
    const persistence: IntentPersistence<Task> = {
      insert: async () => {},
      update: async () => {},
      remove: async () => {},
      removeByWorkspace: async () => {},
    };
    const coordinator = createWritePathCoordinator<Task>({
      workspaceId: asWorkspaceId('11111111-1111-1111-1111-111111111111'),
      persistence,
      submit: submit ?? { submit: async () => ({ type: 'ack', serverRevision: 2 }) },
    });
    const sink = createSyncBackSink<Task>(noopBase, coordinator, { overlayTable: 'tasks' });
    return { coordinator, sink };
  }
  const baseIds = (c: WritePathCoordinator<Task>) => [...c.snapshot().base.keys()].sort();

  it('a reset drops base rows the new snapshot omits', async () => {
    const { coordinator, sink } = setup();
    await sink.applyChanges('tasks', [
      { op: 'upsert', row: row('A', 1) },
      { op: 'upsert', row: row('B', 1) },
    ]);
    expect(baseIds(coordinator)).toEqual(['A', 'B']);
    await sink.applyChanges('tasks', [{ op: 'reset' }, { op: 'upsert', row: row('B', 2) }]);
    expect(baseIds(coordinator)).toEqual(['B']);
    expect(coordinator.snapshot().base.get(B)?.revision).toBe(2);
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

  it('a reset on a table that is not the overlay table leaves base unchanged', async () => {
    const { coordinator, sink } = setup();
    await sink.applyChanges('tasks', [{ op: 'upsert', row: row('A', 1) }]);
    await sink.applyChanges('projects', [{ op: 'reset' }]);
    expect(baseIds(coordinator)).toEqual(['A']);
  });

  it('a confirmed intent for a dropped entity survives the reset', async () => {
    const { coordinator, sink } = setup();
    await sink.applyChanges('tasks', [{ op: 'upsert', row: row('A', 1) }]);
    await coordinator.emit({
      id: asIntentId('a1'),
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

describe('createSyncBackSink with custom id/revision columns', () => {
  const noopBase: SyncSink = { applyChanges: async () => {} };
  const noteRow = (id: string, version: number) => ({ note_id: id, version, title: id });
  const N1 = asEntityId('n1');

  function realCoordinator() {
    const persistence: IntentPersistence<Task> = {
      insert: async () => {},
      update: async () => {},
      remove: async () => {},
      removeByWorkspace: async () => {},
    };
    return createWritePathCoordinator<Task>({
      workspaceId: asWorkspaceId('11111111-1111-1111-1111-111111111111'),
      persistence,
      submit: { submit: async () => ({ type: 'ack', serverRevision: 6 }) },
    });
  }
  const options = { overlayTable: 'notes', idColumn: 'note_id', revisionColumn: 'version' };

  it('createSyncBackSink lets a confirmed intent go for a table with custom id/revision columns', async () => {
    const c = realCoordinator();
    const sink = createSyncBackSink<Task>(noopBase, c, options);
    await sink.applyChanges('notes', [{ op: 'upsert', row: noteRow('n1', 5) }]);
    await c.emit({
      id: asIntentId('i1'),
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
    expect([...c.snapshot().base.keys()]).toEqual(['n2']);
  });

  it('a delete earlier than an upsert in the same batch does not hide the upsert', async () => {
    const c = realCoordinator();
    const sink = createSyncBackSink<Task>(noopBase, c, options);
    await sink.applyChanges('notes', [
      { op: 'delete', key: { note_id: 'n1' } },
      { op: 'upsert', row: noteRow('n1', 5) },
    ]);
    expect([...c.snapshot().base.keys()]).toEqual(['n1']);
  });

  it('reset still empties the base with custom columns', async () => {
    const c = realCoordinator();
    const sink = createSyncBackSink<Task>(noopBase, c, options);
    await sink.applyChanges('notes', [{ op: 'upsert', row: noteRow('n1', 5) }]);
    await sink.applyChanges('notes', [{ op: 'reset' }, { op: 'upsert', row: noteRow('n2', 5) }]);
    expect([...c.snapshot().base.keys()]).toEqual(['n2']);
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

  it('warns and skips upserts missing the columns or with a non-string id', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fake = fakeCoordinator();
      const sink = createSyncBackSink<Task>(noopBase, fake.coordinator, options);
      await sink.applyChanges('notes', [
        { op: 'upsert', row: { id: 'n1', revision: 2 } },
        { op: 'upsert', row: { note_id: 7, version: 2 } },
        { op: 'upsert', row: noteRow('n3', 2) },
      ]);
      expect(fake.calls.map((c) => c.entityId)).toEqual(['n3']);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('note_id');
      await sink.applyChanges('notes', [{ op: 'upsert', row: noteRow('n4', 2) }]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});
