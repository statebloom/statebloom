// One trace from the page through the worker into the view: a subscription's frame is delivered inside
// the `projection:frame` span, the view host that frame updates schedules its render from there, and
// the scheduled `view:flush` and `view:commit` join the same trace.
import { describe, expect, it } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createTraceBuffer, type TraceBuffer, type TraceEvent } from '@statebloom/observe';
import { MountHost } from '@statebloom/view/controllers';
import { createStore, type StoreHandle, type WorkerLike } from './client.js';
import { flushAsync } from './multitab/testing.js';
import type { StoreCore, StoreEvent, StoreRequest } from './protocol.js';
import { withTracing, type BeginRequest } from './trace.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');

function makeCore(emit: (event: StoreEvent) => void, begin: BeginRequest): StoreCore {
  return {
    async dispose() {},
    async handle(request) {
      const req = begin(request);
      if (req.kind === 'boot') {
        emit({ kind: 'ready', timing: { phases: { 'engine-ready': 5 }, totalMs: 6 }, warm: false });
      }
      if (req.kind === 'subscribe') {
        emit({
          kind: 'delta',
          subscriptionId: req.subscriptionId,
          delta: { type: 'reset', result: { rows: [], start: 0, count: 0 } },
        });
      }
    },
  };
}

/** One buffer and one logical clock for the page, the worker and the view host. */
async function boot(traceOn: boolean): Promise<{
  buffer: TraceBuffer;
  store: StoreHandle;
}> {
  const buffer = createTraceBuffer();
  let tick = 0;
  const clock = (): number => ++tick;
  const settings = { sink: buffer.sink, clock, now: clock };
  let onmessage: ((e: { data: StoreEvent }) => void) | null = null;
  const core = withTracing(
    makeCore,
    settings
  )((event) => {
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
      void core.handle(structuredClone(req));
    },
    terminate() {},
  };
  const store = await createStore({
    userId: 'user-1',
    dataDir: 'memory://',
    schedule: (fn) => fn(),
    worker,
    workspaceId: WS,
    ...(traceOn ? { trace: { buffer, clock, now: clock } } : {}),
  });
  return { buffer, store };
}

const label = (e: TraceEvent): string => `${e.boundary}/${e.op}`;
const find = (events: ReadonlyArray<TraceEvent>, wanted: string): TraceEvent => {
  const event = events.find((e) => label(e) === wanted);
  if (event === undefined) throw new Error(`no ${wanted} in [${events.map(label).join(', ')}]`);
  return event;
};

/** Subscribe a view host to the store's frames; its renders are queued so the test runs them later. */
async function subscribeView(store: StoreHandle): Promise<{
  flushView: () => void;
}> {
  const queue: Array<() => void> = [];
  const host = new MountHost(
    () => {},
    (flush) => queue.push(flush)
  );
  host.connect();
  while (queue.length > 0) queue.shift()!(); // the first render, scheduled before any frame
  const source = store.source<unknown, unknown>('tasks');
  source.subscribeFrames?.({}, () => host.requestUpdate());
  await flushAsync();
  return {
    flushView: () => {
      while (queue.length > 0) queue.shift()!();
    },
  };
}

describe('a trace from the store into the view', () => {
  it('chains subscribe, worker, frame, view flush and view commit in one trace', async () => {
    const { buffer, store } = await boot(true);
    const { flushView } = await subscribeView(store);
    flushView();

    const subscribe = find(buffer.all(), 'store/subscribe');
    const events = buffer.trace(subscribe.traceId);
    const handled = find(events, 'worker/subscribe');
    const frame = find(events, 'projection/frame');
    const flush = find(events, 'view/flush');
    const commit = find(events, 'view/commit');
    expect(handled.parentId).toBe(subscribe.spanId);
    expect(frame.parentId).toBe(handled.spanId);
    expect(flush.parentId).toBe(frame.spanId);
    expect(commit.parentId).toBe(flush.spanId);
    expect(flush.queuedMs).toBeGreaterThan(0);

    const path = buffer.criticalPath(subscribe.traceId);
    expect(path?.steps.map((step) => label(step.event))).toContain('view/commit');
  });

  it('records no view span when the store is not tracing', async () => {
    const { buffer, store } = await boot(false);
    const { flushView } = await subscribeView(store);
    flushView();
    expect(
      buffer
        .all()
        .map(label)
        .filter((l) => l.startsWith('view/'))
    ).toEqual([]);
  });
});
