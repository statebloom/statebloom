// Trace propagation across the worker boundary and into the write path. The page and a traced store
// core run in one process, joined by a fake `WorkerLike` that structured-clones every message the way
// `postMessage` does, so a context that survives here survives the real boundary.
import { describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import {
  createTraceBuffer,
  encodeTraceContext,
  resourceUsage,
  type TraceBuffer,
  type TraceEvent,
} from '@statebloom/observe';
import { createStore, type StoreHandle, type WorkerLike } from './client.js';
import { createWritePathCoordinator, type IntentSubmitPort } from './intent/coordinator.js';
import { createPgliteIntentPersistence, intentFromRow } from './intent/store.js';
import type { PgliteEngine } from './engine.js';
import { createLeader } from './multitab/leader.js';
import { channelMessageSchema } from './multitab/protocol.js';
import {
  bootTabs,
  createChannelBus,
  flushAsync,
  readyAtBoot,
  waitFor,
} from './multitab/testing.js';
import type { StoreCore, StoreEvent, StoreRequest, TraceCarrier } from './protocol.js';
import {
  traceNetwork,
  traceParent,
  withTracing,
  type BeginRequest,
  type TraceSettings,
} from './trace.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const ROWS = [{ op: 'upsert' as const, row: { id: 'r1' } }];
const TIMING = { phases: { 'engine-ready': 50, 'schema-loaded': 80 }, totalMs: 90 };

/**
 * A store core that answers boot, subscribe (one reset) and sync (acked after a short wait). It
 * begins each request as soon as `handle` is called: it has no queue of its own.
 */
function makeCore(
  emit: (event: StoreEvent) => void,
  begin: BeginRequest = (req) => req
): StoreCore {
  return {
    async dispose() {},
    async handle(request) {
      const req = begin(request);
      if (req.kind === 'boot') emit({ kind: 'ready', timing: TIMING, warm: false });
      if (req.kind === 'subscribe') {
        emit({
          kind: 'delta',
          subscriptionId: req.subscriptionId,
          delta: { type: 'reset', result: { rows: [], start: 0, count: 0 } },
        });
      }
      if (req.kind === 'sync' && req.syncId !== undefined) {
        await Promise.resolve();
        emit({ kind: 'synced', syncId: req.syncId });
      }
    },
  };
}

/** One buffer for both sides, and one logical clock they share: every read is a later instant. */
function rig(): {
  buffer: TraceBuffer;
  /** The page's `trace` option. */
  page: { buffer: TraceBuffer; clock: () => number; now: () => number };
  /** The worker's settings. */
  worker: TraceSettings;
} {
  const buffer = createTraceBuffer();
  let tick = 0;
  const clock = (): number => ++tick;
  return {
    buffer,
    page: { buffer, clock, now: clock },
    worker: { sink: buffer.sink, clock, now: clock },
  };
}

interface Harness {
  /** Every request the page posted, as the worker received it. */
  received: StoreRequest[];
  store: StoreHandle;
  worker: WorkerLike;
}

/**
 * Boots a store against `createCore`, which may wrap `makeCore` in `withTracing`. Messages are
 * structured-cloned both ways. `trace` is the page's option; omit it to trace nothing.
 */
async function boot(
  createCore: (emit: (event: StoreEvent) => void) => StoreCore,
  trace?: { buffer: TraceBuffer; clock?: () => number; enabled?: boolean; now?: () => number }
): Promise<Harness> {
  let onmessage: ((e: { data: StoreEvent }) => void) | null = null;
  const received: StoreRequest[] = [];
  const core = createCore((event) => {
    const copy = structuredClone(event);
    queueMicrotask(() => onmessage?.({ data: copy }));
  });
  const worker: WorkerLike = {
    get onmessage() {
      return onmessage;
    },
    set onmessage(fn) {
      onmessage = fn;
    },
    postMessage(req: StoreRequest) {
      const copy = structuredClone(req);
      received.push(copy);
      void core.handle(copy);
    },
    terminate() {},
  };
  const store = await createStore({
    userId: 'user-1',
    dataDir: 'memory://',
    schedule: (fn) => fn(),
    worker,
    workspaceId: WS,
    ...(trace === undefined ? {} : { trace }),
  });
  return { store, worker, received };
}

const tracedCore = (settings: TraceSettings) => withTracing(makeCore, settings);

const label = (e: TraceEvent): string => `${e.boundary}/${e.op}`;
const isGauge = (e: TraceEvent): boolean => e.ok && e.gauge !== undefined;
const find = (events: ReadonlyArray<TraceEvent>, wanted: string): TraceEvent => {
  const event = events.find((e) => label(e) === wanted);
  if (event === undefined)
    throw new Error(`no ${wanted} span in [${events.map(label).join(', ')}]`);
  return event;
};

describe('a trace across the worker boundary', () => {
  it('reassembles one critical path from the page and the worker for a sync', async () => {
    const { buffer, page, worker } = rig();
    const { store } = await boot(tracedCore(worker), page);

    await store.applyChanges('tasks', ROWS);
    await flushAsync();

    const send = find(buffer.all(), 'sync/send');
    const events = buffer.trace(send.traceId);
    expect(events.map(label).sort()).toEqual(['sync/ack', 'sync/send', 'worker/sync']);
    const handled = find(events, 'worker/sync');
    expect(handled.parentId).toBe(send.spanId);
    expect([send.params, handled.params]).toEqual([{ changes: 1 }, { changes: 1 }]);
    expect(find(events, 'sync/ack').parentId).toBe(handled.spanId);

    const path = buffer.criticalPath(send.traceId);
    expect(path?.steps.map((step) => label(step.event))).toContain('worker/sync');
    expect(path?.steps.every((step) => step.event.traceId === send.traceId)).toBe(true);
  });

  it('carries a query through the worker and back into the frame it delivers', async () => {
    const { buffer, page, worker } = rig();
    const { store } = await boot(tracedCore(worker), page);

    await store.source<unknown, unknown>('tasks').query({});

    const query = find(buffer.all(), 'store/query');
    const events = buffer.trace(query.traceId);
    expect(events.map(label).sort()).toEqual([
      'projection/frame',
      'store/query',
      'worker/subscribe',
    ]);
    const handled = find(events, 'worker/subscribe');
    expect(handled.parentId).toBe(query.spanId);
    expect(find(events, 'projection/frame').parentId).toBe(handled.spanId);
    expect(find(events, 'projection/frame').params).toEqual({ deltas: 1 });
  });

  it('hands the core the worker span as the request context, so its own spans nest under it', async () => {
    const { buffer, page, worker } = rig();
    const seen: Array<string | undefined> = [];
    const spying = (emit: (event: StoreEvent) => void, begin: BeginRequest): StoreCore =>
      makeCore(emit, (req) => {
        const run = begin(req);
        seen.push(run.trace);
        return run;
      });
    const { store } = await boot(withTracing(spying, worker), page);

    await store.applyChanges('tasks', ROWS);

    const handled = find(buffer.all(), 'worker/sync');
    expect(seen.at(-1)).toBe(
      encodeTraceContext({ traceId: handled.traceId, spanId: handled.spanId })
    );
  });

  it('records the worker boot phases as children of the boot span', async () => {
    const { buffer, page, worker } = rig();
    await boot(tracedCore(worker), page);
    await waitFor(() => buffer.all().some((e) => label(e) === 'boot/schema-loaded'));

    const bootSpan = find(buffer.all(), 'boot/store');
    const events = buffer.trace(bootSpan.traceId);
    expect(events.map(label).sort()).toEqual([
      'boot/engine-ready',
      'boot/schema-loaded',
      'boot/store',
      'worker/boot',
    ]);
    const engine = find(events, 'boot/engine-ready');
    const schema = find(events, 'boot/schema-loaded');
    expect(engine.parentId).toBe(bootSpan.spanId);
    expect([engine.durationMs, schema.durationMs]).toEqual([50, 30]);
    expect(schema.t - engine.t).toBe(50);
    expect(schema.t + schema.durationMs - (engine.t + engine.durationMs)).toBe(30);
  });

  it('shows the page spans and the worker spans together in the inspection snapshot', async () => {
    const { buffer, page, worker } = rig();
    const inspecting = (emit: (event: StoreEvent) => void, begin: BeginRequest): StoreCore => {
      const core = makeCore(emit, begin);
      return {
        ...core,
        async handle(req) {
          if (req.kind === 'inspect') {
            emit({
              kind: 'inspection',
              snapshot: { intents: [], conflicts: [], subscriptions: [], traces: buffer.all() },
            });
            return;
          }
          await core.handle(req);
        },
      };
    };
    const { store } = await boot(withTracing(inspecting, worker), page);
    await store.applyChanges('tasks', ROWS);

    const { traces } = await store.inspect();

    expect(new Set(traces.map((e) => e.boundary))).toEqual(new Set(['boot', 'sync', 'worker']));
  });
});

describe('a message without a usable trace context', () => {
  it.each([
    ['absent', undefined],
    ['empty', ''],
    ['not a context', 'garbage'],
    ['too many parts', 'a/b/c'],
    ['missing span id', 'a/'],
    ['characters outside the id alphabet', 'a b/c-d'],
    ['over the length bound', `${'x'.repeat(200)}/y`],
    ['not a string', 42],
  ])('%s gives no parent and does not throw', (_name, trace) => {
    expect(traceParent({ trace } as unknown as TraceCarrier)).toBeUndefined();
  });

  it('reads a well-formed context back', () => {
    expect(traceParent({ trace: 'ab12/cd34' })).toEqual({ traceId: 'ab12', spanId: 'cd34' });
  });

  it.each([
    ['absent', undefined],
    ['malformed', 'a/b/c'],
  ])('the worker handles a request whose context is %s as a root span', async (_n, trace) => {
    const { buffer, worker } = rig();
    const core = tracedCore(worker)(() => {});

    await core.handle({ kind: 'flush', ...(trace === undefined ? {} : { trace }) });

    const [only, ...rest] = buffer.all();
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ boundary: 'worker', op: 'flush', ok: true });
    expect(only?.parentId).toBeUndefined();
  });

  it('the page settles a sync whose ack carries a malformed context', async () => {
    const { buffer, page } = rig();
    // A worker that predates the field, or a corrupted message: the ack's context is junk.
    const junk = (emit: (event: StoreEvent) => void): StoreCore => {
      const core = makeCore(() => {});
      return {
        ...core,
        async handle(req) {
          if (req.kind === 'boot') emit({ kind: 'ready', timing: TIMING, warm: false });
          if (req.kind === 'sync' && req.syncId !== undefined) {
            emit({ kind: 'synced', syncId: req.syncId, trace: 'not/a/context' });
          }
          if (req.kind === 'subscribe') {
            emit({
              kind: 'delta',
              subscriptionId: req.subscriptionId,
              delta: { type: 'reset', result: { rows: [], start: 0, count: 0 } },
              trace: '???',
            });
          }
        },
      };
    };
    const { store } = await boot(junk, page);

    await expect(store.applyChanges('tasks', ROWS)).resolves.toBeUndefined();
    await store.source<unknown, unknown>('tasks').query({});

    const labels = buffer.all().map(label);
    expect(labels).not.toContain('sync/ack');
    expect(labels).toContain('sync/send');
    // The frame still arrives, as its own trace.
    expect(find(buffer.all(), 'projection/frame').parentId).toBeUndefined();
  });

  it('a peer that never sends the field still works against a traced page', async () => {
    const { buffer, page } = rig();
    const { store } = await boot(makeCore, page);

    await store.applyChanges('tasks', ROWS);

    expect(buffer.all().map(label)).toContain('sync/send');
    expect(buffer.all().map(label)).not.toContain('sync/ack');
  });
});

describe('tracing off', () => {
  it.each([
    ['no option', undefined],
    ['enabled: false', { buffer: createTraceBuffer(), enabled: false }],
  ])('posts requests with no trace field and records nothing: %s', async (_name, trace) => {
    const { store, received } = await boot(makeCore, trace);

    await store.applyChanges('tasks', ROWS);
    await store.source<unknown, unknown>('tasks').query({});

    expect(received.map((req) => req.kind)).toContain('sync');
    expect(received.every((req) => !('trace' in req))).toBe(true);
    expect(trace?.buffer.all() ?? []).toEqual([]);
  });

  it('hands the core its requests unchanged and records nothing when disabled', async () => {
    const sink = vi.fn();
    const run: StoreRequest[] = [];
    const request: StoreRequest = { kind: 'flush', trace: 'tr/sp' };
    const core = withTracing(
      (_emit, begin) => ({
        async dispose() {},
        async handle(req) {
          run.push(begin(req));
        },
      }),
      { sink, enabled: false }
    )(() => {});

    await core.handle(request);

    expect(run).toEqual([request]);
    expect(run[0]).toBe(request);
    expect(sink).not.toHaveBeenCalled();
  });

  it('does not stamp events when the worker is not tracing', async () => {
    const events: StoreEvent[] = [];
    const settings: TraceSettings = { sink: () => {}, enabled: false };
    const core = withTracing(makeCore, settings)((event) => events.push(event));
    await core.handle({ kind: 'subscribe', subscriptionId: 's', projection: 'p', params: {} });
    expect(events.map((e) => 'trace' in e)).toEqual([false]);
  });

  it('rethrows a failed post to the caller and records the span as an error', async () => {
    const { buffer, page } = rig();
    const { store, worker } = await boot(makeCore, page);
    worker.postMessage = () => {
      throw new Error('DataCloneError');
    };

    expect(() => store.flush()).toThrow('DataCloneError');
    await flushAsync();

    const flush = find(buffer.all(), 'store/flush');
    expect(flush.ok).toBe(false);
  });
});

describe('the worker request queue', () => {
  /** A core that runs one request at a time, as the store core does; the first waits on `gate`. */
  function serialCore(gate: Promise<void>, run: StoreRequest[] = []) {
    return (_emit: (event: StoreEvent) => void, begin: BeginRequest): StoreCore => {
      let queue = Promise.resolve();
      let first = true;
      return {
        async dispose() {},
        handle(req) {
          queue = queue.then(async () => {
            run.push(begin(req));
            if (first) {
              first = false;
              await gate;
            }
          });
          return queue;
        },
      };
    };
  }

  it('reports the wait from a request reaching the worker to the core starting it as queuedMs (injected clock)', async () => {
    let now = 0;
    const buffer = createTraceBuffer();
    const gate = Promise.withResolvers<void>();
    const core = withTracing(serialCore(gate.promise), {
      sink: buffer.sink,
      clock: () => now,
      now: () => now,
    })(() => {});

    // Both arrive at 100; the flush holds the core until 130, so the sync waits 30.
    now = 100;
    const flush = core.handle({ kind: 'flush' });
    const sync = core.handle({ kind: 'sync', table: 'tasks', changes: ROWS });
    await flushAsync();
    now = 130;
    gate.resolve();
    await Promise.all([flush, sync]);

    const spans = buffer.all().filter((e) => !isGauge(e));
    expect(spans.map((e) => [label(e), e.t, e.queuedMs, e.durationMs])).toEqual([
      ['worker/flush', 100, 0, 30],
      ['worker/sync', 130, 30, 0],
    ]);
    const usage = resourceUsage(buffer.all(), {
      from: 100,
      to: 130,
      resources: { worker: ['worker'] },
    });
    expect(usage).toEqual([
      expect.objectContaining({
        resource: 'worker',
        busyMs: 30,
        utilization: 1,
        waitMs: 30,
        maxQueueDepth: 1,
        meanQueueDepth: 1,
      }),
    ]);
  });

  it('samples the requests waiting for the core as the worker/queued gauge, which resourceUsage reports before any of them runs (injected clock)', async () => {
    let now = 0;
    const buffer = createTraceBuffer();
    const gate = Promise.withResolvers<void>();
    const core = withTracing(serialCore(gate.promise), {
      sink: buffer.sink,
      clock: () => now,
      now: () => now,
    })(() => {});
    const resources = { worker: ['worker'] };

    // Three arrive at 100; the flush begins and holds the core, so the two syncs wait.
    now = 100;
    const handled = [
      core.handle({ kind: 'flush' }),
      core.handle({ kind: 'sync', table: 'tasks', changes: ROWS }),
      core.handle({ kind: 'sync', table: 'tasks', changes: ROWS }),
    ];
    await flushAsync();
    now = 120;

    // No span has ended, so the spans alone read an idle queue; the gauge reads the backlog.
    expect(resourceUsage(buffer.all(), { from: 100, to: 120, resources })).toEqual([
      expect.objectContaining({
        resource: 'worker',
        ops: 0,
        waitMs: 0,
        maxQueueDepth: 0,
        queueLength: 2, //
        maxQueueLength: 3,
      }),
    ]);

    now = 130;
    gate.resolve();
    await Promise.all(handled);

    expect(
      buffer
        .all()
        .filter(isGauge)
        .map((e) => [label(e), e.t, e.ok && e.gauge])
    ).toEqual([
      ['worker/queued', 100, 1],
      ['worker/queued', 100, 2],
      ['worker/queued', 100, 3],
      ['worker/queued', 100, 2],
      ['worker/queued', 130, 1],
      ['worker/queued', 130, 0],
    ]);
    expect(resourceUsage(buffer.all(), { from: 100, to: 130, resources })).toEqual([
      expect.objectContaining({ ops: 3, queueLength: 0, maxQueueLength: 3 }),
    ]);
  });

  it('records nothing in production with `enabled` omitted, and the core runs the request as it came', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const sink = vi.fn();
      const run: StoreRequest[] = [];
      const request: StoreRequest = { kind: 'flush', trace: 'tr/sp' };
      const core = withTracing(serialCore(Promise.resolve(), run), { sink })(() => {});

      await core.handle(request);

      expect(run[0]).toBe(request);
      expect(sink).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('the write path', () => {
  const ENTITY = asEntityId('A');
  const intentId = asIntentId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

  function coordinatorOver(trace: TraceSettings) {
    const inserted: Array<Intent<Partial<{ title: string }>>> = [];
    const submit: IntentSubmitPort<{ title: string }> = {
      submit: async () => ({ type: 'ack', serverRevision: 1, rebaseSiblings: true }),
    };
    const coordinator = createWritePathCoordinator<{ title: string }, string>({
      entities: { notes: 'id' },
      persistence: {
        async insert(intent) {
          inserted.push(intent);
        },
        async update() {},
        async remove() {},
      },
      submit,
      trace,
      workspaceId: WS,
    });
    return { coordinator, inserted };
  }

  it('joins the persist and the later submit to the trace the intent was emitted in', async () => {
    const { buffer, worker } = rig();
    const { coordinator } = coordinatorOver(worker);
    const root = { traceId: 'tr1', spanId: 'sp1' };

    await coordinator.emit({
      id: intentId,
      entityTable: 'notes',
      entityId: ENTITY,
      change: { title: 'x' },
      expectedRevision: 0,
      auditLabel: 'task.create',
      ts: 1,
      trace: encodeTraceContext(root),
    });
    // Flushed later, in a call that carries no context of its own.
    await coordinator.flush();

    const events = buffer.trace('tr1');
    expect(events.map(label).sort()).toEqual(['intent/persist', 'sync/submit']);
    expect(events.every((e) => e.parentId === 'sp1')).toBe(true);
  });

  it('reports an intent\u2019s wait in the queue as the submit\u2019s queuedMs, from emit or from its requeue (injected clock)', async () => {
    let now = 0;
    const buffer = createTraceBuffer();
    const settings: TraceSettings = { sink: buffer.sink, clock: () => now, now: () => now };
    let offline = true;
    const coordinator = createWritePathCoordinator<{ title: string }, string>({
      entities: { notes: 'id' },
      persistence: {
        async insert() {},
        async update() {},
        async remove() {},
      },
      submit: {
        submit: async () => {
          now += 5;
          if (offline) throw new Error('offline');
          return { type: 'ack', serverRevision: 1, rebaseSiblings: true };
        },
      },
      trace: settings,
      workspaceId: WS,
    });

    now = 100;
    await coordinator.emit({
      id: intentId,
      entityTable: 'notes',
      entityId: ENTITY,
      change: { title: 'x' },
      expectedRevision: 0,
      auditLabel: 'task.create',
      ts: 1,
    });
    // Enqueued at 100, first sent at 130: 30 in the queue. The send fails at 135 and requeues it.
    now = 130;
    await coordinator.flush();
    // Requeued at 135, sent again at 160: 25 in the queue.
    offline = false;
    now = 160;
    await coordinator.flush();

    const submits = buffer.all().filter((e) => label(e) === 'sync/submit');
    expect(submits.map((e) => [e.t, e.queuedMs, e.durationMs, e.ok])).toEqual([
      [130, 30, 5, false],
      [160, 25, 5, true],
    ]);
    const usage = resourceUsage(buffer.all(), {
      from: 100,
      to: 165,
      resources: { 'intent-queue': ['intent:persist', 'intent:queued', 'sync:submit'] },
    });
    expect(usage).toEqual([
      expect.objectContaining({
        resource: 'intent-queue',
        busyMs: 10,
        waitMs: 55,
        maxQueueDepth: 1,
        errors: 1,
      }),
    ]);
  });

  it('samples the queued intents as the intent/queued gauge, so an offline backlog reads nonzero before any submit runs (injected clock)', async () => {
    let now = 0;
    const buffer = createTraceBuffer();
    const coordinator = createWritePathCoordinator<{ title: string }, string>({
      entities: { notes: 'id' },
      persistence: {
        async insert() {},
        async update() {},
        async remove() {},
      },
      submit: {
        submit: async () => {
          now += 5;
          throw new Error('offline');
        },
      },
      trace: { sink: buffer.sink, clock: () => now, now: () => now },
      workspaceId: WS,
    });
    const emit = (n: number) =>
      coordinator.emit({
        id: asIntentId(`aaaaaaaa-aaaa-4aaa-8aaa-00000000000${n}`),
        entityTable: 'notes',
        entityId: asEntityId(`E-${n}`),
        change: { title: 'x' },
        expectedRevision: 0,
        auditLabel: 'task.create',
        ts: 1,
      });
    const resources = { 'intent-queue': ['intent', 'sync:submit'] };

    now = 100;
    await emit(1);
    now = 110;
    await emit(2);
    now = 120;
    await emit(3);

    // Offline, nothing has been submitted: no span carries a wait, and the gauge holds all three.
    expect(resourceUsage(buffer.all(), { from: 100, to: 140, resources })).toEqual([
      expect.objectContaining({
        resource: 'intent-queue',
        waitMs: 0,
        maxQueueDepth: 0,
        queueLength: 3, //
        maxQueueLength: 3,
      }),
    ]);

    // A flush takes the first intent at 150; its submit fails at 155 and puts it back. The flush
    // goes on to the other two entities, whose submits fail at 160 and 165.
    now = 150;
    await coordinator.flush();

    expect(
      buffer
        .all()
        .filter(isGauge)
        .map((e) => [label(e), e.t, e.ok && e.gauge])
    ).toEqual([
      ['intent/queued', 100, 1],
      ['intent/queued', 110, 2],
      ['intent/queued', 120, 3],
      ['intent/queued', 150, 2],
      ['intent/queued', 155, 3],
      ['intent/queued', 155, 2],
      ['intent/queued', 160, 3],
      ['intent/queued', 160, 2],
      ['intent/queued', 165, 3],
    ]);
    expect(resourceUsage(buffer.all(), { from: 100, to: 170, resources })).toEqual([
      expect.objectContaining({ waitMs: 135, errors: 3, queueLength: 3, maxQueueLength: 3 }),
    ]);
  });

  it('reports a persist\u2019s wait behind the emits ahead of it as its queuedMs (injected clock)', async () => {
    let now = 0;
    const buffer = createTraceBuffer();
    const firstInsert = Promise.withResolvers<void>();
    let inserts = 0;
    const coordinator = createWritePathCoordinator<{ title: string }, string>({
      entities: { notes: 'id' },
      persistence: {
        async insert() {
          inserts += 1;
          if (inserts === 1) await firstInsert.promise;
        },
        async update() {},
        async remove() {},
      },
      submit: { submit: async () => ({ type: 'ack', serverRevision: 1, rebaseSiblings: true }) },
      trace: { sink: buffer.sink, clock: () => now, now: () => now },
      workspaceId: WS,
    });
    const emit = (id: string) =>
      coordinator.emit({
        id: asIntentId(id),
        entityTable: 'notes',
        entityId: asEntityId(`E-${id}`),
        change: { title: 'x' },
        expectedRevision: 0,
        auditLabel: 'task.create',
        ts: 1,
      });

    now = 10;
    const first = emit('aaaaaaaa-aaaa-4aaa-8aaa-000000000001');
    const second = emit('aaaaaaaa-aaaa-4aaa-8aaa-000000000002');
    await flushAsync();
    now = 50;
    firstInsert.resolve();
    await Promise.all([first, second]);

    const persists = buffer.all().filter((e) => label(e) === 'intent/persist');
    expect(persists.map((e) => [e.t, e.queuedMs, e.durationMs])).toEqual([
      [10, 0, 40],
      [50, 40, 0],
    ]);
  });

  it('an intent with no context, or a malformed one, is persisted and submitted', async () => {
    const { buffer, worker } = rig();
    const { coordinator } = coordinatorOver(worker);
    const emit = (id: string, trace?: string) =>
      coordinator.emit({
        id: asIntentId(id),
        entityTable: 'notes',
        entityId: asEntityId(`E-${id}`),
        change: { title: 'x' },
        expectedRevision: 0,
        auditLabel: 'task.create',
        ts: 1,
        ...(trace === undefined ? {} : { trace }),
      });

    await emit('i1');
    await emit('i2', 'not a context');
    await coordinator.flush();

    expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual([
      'confirmed',
      'confirmed',
    ]);
    expect(buffer.all().every((e) => e.parentId === undefined)).toBe(true);
  });

  it('writes the same row for a traced intent as for an untraced one', async () => {
    const queries: Array<{ params: unknown[]; sql: string }> = [];
    const engine = {
      query: async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });
        return { rows: [] };
      },
    } as unknown as PgliteEngine;
    const persistence = createPgliteIntentPersistence<{ title: string }>(engine, WS, {
      notes: 'id',
    });
    const intent: Intent<Partial<{ title: string }>> = {
      id: intentId,
      entityTable: 'notes',
      entityId: ENTITY,
      change: { title: 'x' },
      expectedRevision: 0,
      auditLabel: 'task.create',
      status: 'queued',
      ts: 1,
    };

    await persistence.insert(intent);
    const { coordinator, inserted } = coordinatorOver({ sink: () => {} });
    await coordinator.emit({ ...intent, trace: 'tr1/sp1' });
    await persistence.insert(inserted[0]!);

    expect(queries[0]?.sql).not.toMatch(/trace/i);
    expect(queries[1]).toEqual(queries[0]);
  });

  it('reads an intent row that has no trace field', () => {
    // The column set a row had before trace contexts: no `trace` key anywhere.
    const legacyRow = {
      id: intentId,
      entity_table: 'notes',
      entity_id: 'A',
      workspace_id: WS,
      change: { title: 'x' },
      expected_revision: 3,
      audit_label: 'task.update',
      status: 'pending',
      server_revision: null,
      conflict_snapshot: null,
      ts: 1700,
    };

    expect(intentFromRow<{ title: string }>(legacyRow)).toEqual({
      id: intentId,
      entityTable: 'notes',
      entityId: 'A',
      change: { title: 'x' },
      expectedRevision: 3,
      auditLabel: 'task.update',
      status: 'pending',
      ts: 1700,
    });
  });
});

describe('the inbound network', () => {
  it('reports snapshot fetches, stream connected time, reconnects and their failures as network utilization and errors (injected clock)', () => {
    let now = 0;
    const buffer = createTraceBuffer();
    const network = traceNetwork({ sink: buffer.sink, clock: () => now, now: () => now });

    now = 0;
    network.connecting();
    const snapshot = network.request('snapshot');
    now = 10;
    network.connected();
    now = 20;
    snapshot.end();
    now = 40;
    network.alive();
    now = 60;
    network.dropped('stream dropped');
    now = 70;
    network.refused('retryable');
    now = 90;
    network.connected();
    const retried = network.request('snapshot');
    now = 95;
    retried.fail('retryable');
    now = 100;
    network.stopped();

    expect(
      buffer.all().map((e) => [label(e), e.t, e.durationMs, e.queuedMs, e.ok ? 'ok' : e.error.kind])
    ).toEqual([
      ['sync/connect', 10, 0, 10, 'ok'],
      ['sync/snapshot', 0, 20, undefined, 'ok'],
      ['sync/stream', 10, 30, undefined, 'ok'],
      ['sync/stream', 40, 20, undefined, 'sync'],
      ['sync/reconnect', 70, 0, 10, 'sync'],
      ['sync/reconnect', 90, 0, 20, 'ok'],
      ['sync/snapshot', 90, 5, undefined, 'sync'],
      ['sync/stream', 90, 10, undefined, 'ok'],
    ]);
    const usage = resourceUsage(buffer.all(), {
      from: 0,
      to: 100,
      resources: {
        network: ['sync:snapshot', 'sync:stream', 'sync:connect', 'sync:reconnect', 'sync:submit'],
      },
    });
    expect(usage).toEqual([
      {
        resource: 'network',
        windowMs: 100,
        ops: 8,
        // U: [0, 60] (a snapshot, then the stream) and [90, 100].
        busyMs: 70,
        utilization: 0.7,
        // Time spent waiting to connect: [0, 10], [60, 70] and [70, 90].
        waitMs: 40,
        maxQueueDepth: 1,
        meanQueueDepth: 0.4,
        // E: the drop, the refused reopen and the failed snapshot.
        errors: 3,
        errorsByKind: { sync: 3 },
      },
    ]);
  });

  it('records a request that settled before the adapter held the settings at its own times', () => {
    const buffer = createTraceBuffer();
    const network = traceNetwork({ sink: buffer.sink, clock: () => 500, now: () => 500 });

    network.ran('snapshot', { t: 100, durationMs: 40 });
    network.ran('snapshot', { t: 120, durationMs: 10 }, 'retryable');

    expect(buffer.all().map((e) => [label(e), e.t, e.durationMs, e.ok])).toEqual([
      ['sync/snapshot', 100, 40, true],
      ['sync/snapshot', 120, 10, false],
    ]);
  });

  it('keeps the failure text an adapter passes, which can quote user data, out of the trace', () => {
    const buffer = createTraceBuffer();
    const network = traceNetwork({ sink: buffer.sink, clock: () => 0, now: () => 0 });
    const reason = '403 for erin@example.com: {"token":"s3cr3t"}';

    network.connected();
    network.dropped(reason);
    network.refused(reason);
    network.request('snapshot').fail(reason);
    network.ran('snapshot', { t: 0, durationMs: 1 }, reason);

    expect(JSON.stringify(buffer.all())).not.toMatch(/example\.com|s3cr3t/);
    expect(buffer.errors().map((e) => [label(e), e.error])).toEqual([
      ['sync/stream', { kind: 'sync', message: 'stream dropped' }],
      ['sync/reconnect', { kind: 'sync', message: 'connect refused' }],
      ['sync/snapshot', { kind: 'sync', message: 'request failed' }],
      ['sync/snapshot', { kind: 'sync', message: 'request failed' }],
    ]);
  });
});

describe('across tabs', () => {
  it('a follower\u2019s request and the leader\u2019s ack keep their trace context', async () => {
    const bus = createChannelBus();
    const leaderChannel = bus.open();
    const followerChannel = bus.open();
    const acks: unknown[] = [];
    followerChannel.onmessage = (e) => {
      const msg = channelMessageSchema.parse(e.data);
      if (msg.type === 'event') acks.push(msg.event);
    };
    const handled: StoreRequest[] = [];
    const leader = createLeader({
      channel: leaderChannel,
      clientId: 'leader',
      emitToTab: () => {},
      createCore: readyAtBoot((emit) => ({
        async dispose() {},
        async handle(req) {
          handled.push(req);
          if (req.kind === 'sync' && req.syncId !== undefined) {
            emit({ kind: 'synced', syncId: req.syncId, trace: 'tr/leaderspan' });
          }
        },
      })),
    });
    await bootTabs(leader, ['follower']);
    acks.length = 0;

    leader.onChannelMessage({
      type: 'req',
      clientId: 'follower',
      req: { kind: 'sync', syncId: 'sync-1', table: 'tasks', changes: ROWS, trace: 'tr/pagespan' },
    });
    await waitFor(() => acks.length > 0);

    expect(handled[0]?.trace).toBe('tr/pagespan');
    expect(acks).toEqual([{ kind: 'synced', syncId: 'sync-1', trace: 'tr/leaderspan' }]);
  });
});
