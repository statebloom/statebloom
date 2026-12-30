import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTraceBuffer } from './buffer.js';
import {
  MAIN_THREAD_BOUNDARY,
  observeMainThread,
  withPerformanceMeasures,
  type MainThreadEntry,
  type MainThreadObserverConstructor,
  type PerformanceMeasurer,
} from './performance.js';
import { redact } from './redact.js';
import { traced, type TraceEvent } from './trace.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function fakePerformance(timeOrigin = 1_000_000) {
  const measures: Array<{ detail?: unknown; duration?: number; name: string; start?: number }> = [];
  const cleared: string[] = [];
  const perf: PerformanceMeasurer = {
    timeOrigin,
    measure: (name, options) => {
      measures.push({ name, ...options });
    },
    clearMeasures: (name) => {
      cleared.push(name ?? '');
    },
  };
  return { perf, measures, cleared };
}

function span(
  traceId: string,
  spanId: string,
  t: number,
  durationMs: number,
  parentSpanId?: string
): TraceEvent {
  return {
    boundary: 'store',
    op: spanId,
    params: redact({}),
    t,
    durationMs,
    ok: true,
    traceId,
    spanId,
    ...(parentSpanId === undefined ? {} : { parentSpanId }),
  };
}

describe('withPerformanceMeasures', () => {
  it('writes each span of a traced action as a named measure carrying its trace id', async () => {
    const { perf, measures, cleared } = fakePerformance(1_000_000);
    const buffer = createTraceBuffer();
    const sink = withPerformanceMeasures(buffer.sink, { performance: perf });
    let now = 1_000_100;
    let clock = 0;
    const options = { enabled: true, now: () => now, clock: () => clock };
    await traced(
      'command',
      'act',
      {},
      sink,
      async (root) => {
        now = 1_000_110;
        clock = 10;
        await traced(
          'store',
          'emit',
          {},
          sink,
          async () => {
            clock = 30;
          },
          { ...options, parent: root, enqueuedAt: 4 }
        );
        clock = 50;
      },
      options
    );

    const [child, root] = buffer.all();
    expect(measures).toEqual([
      {
        name: 'store:emit queued',
        start: 104,
        duration: 6,
        detail: {
          traceId: root?.traceId,
          spanId: child?.spanId,
          parentSpanId: root?.spanId,
          ok: true,
        },
      },
      {
        name: 'store:emit',
        start: 110,
        duration: 20,
        detail: {
          traceId: root?.traceId,
          spanId: child?.spanId,
          parentSpanId: root?.spanId,
          ok: true,
        },
      },
      {
        name: 'command:act',
        start: 100,
        duration: 50,
        detail: { traceId: root?.traceId, spanId: root?.spanId, ok: true },
      },
    ]);
    expect(cleared).toEqual(['store:emit queued', 'store:emit', 'command:act']);
  });

  it('writes a measure the real Node performance timeline holds with retainEntries', async () => {
    const buffer = createTraceBuffer();
    const sink = withPerformanceMeasures(buffer.sink, { retainEntries: true });
    await traced('command', 'observe-node-probe', {}, sink, async () => {}, { enabled: true });
    const entries = performance.getEntriesByName('command:observe-node-probe', 'measure');
    performance.clearMeasures('command:observe-node-probe');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ detail: { traceId: buffer.all()[0]?.traceId } });
  });

  it('skips a span that starts before the timeline origin and still forwards it', () => {
    const { perf, measures } = fakePerformance(1_000_000);
    const events: TraceEvent[] = [];
    withPerformanceMeasures((e) => events.push(e), { performance: perf })(span('T', 'a', 5, 1));
    expect(measures).toEqual([]);
    expect(events).toHaveLength(1);
  });

  it('returns the sink itself where the Performance API is absent', () => {
    vi.stubGlobal('performance', undefined);
    const sink = (): void => {};
    expect(withPerformanceMeasures(sink)).toBe(sink);
  });
});

function fakeObserver(supported: ReadonlyArray<string> = ['longtask', 'event']) {
  const state: {
    callback?: (list: { getEntries: () => ReadonlyArray<MainThreadEntry> }) => void;
    disconnected: boolean;
    observed: Array<{ durationThreshold?: number; type: string }>;
  } = { disconnected: false, observed: [] };
  class Observer {
    static readonly supportedEntryTypes = supported;
    constructor(callback: (list: { getEntries: () => ReadonlyArray<MainThreadEntry> }) => void) {
      state.callback = callback;
    }
    observe(options: { durationThreshold?: number; type: string }): void {
      state.observed.push(options);
    }
    disconnect(): void {
      state.disconnected = true;
    }
  }
  const emit = (...entries: MainThreadEntry[]): void =>
    state.callback?.({ getEntries: () => entries });
  const ctor: MainThreadObserverConstructor = Observer;
  return { ctor, state, emit };
}

const longtask = (startTime: number, duration: number): MainThreadEntry => ({
  entryType: 'longtask',
  name: 'self',
  startTime,
  duration,
});

describe('observeMainThread', () => {
  it('attributes a longtask to the overlapping trace as wait time on its critical path', () => {
    const { ctor, emit } = fakeObserver();
    const buffer = createTraceBuffer();
    const main = observeMainThread(buffer.sink, { observer: ctor, timeOrigin: 0 });
    // Trace A: root [0,200] with child [50,150]; trace B ends before the task.
    main.sink(span('A', 'child', 50, 100, 'root'));
    main.sink(span('A', 'root', 0, 200));
    main.sink(span('B', 'other', 0, 40));
    emit(longtask(100, 80));

    const blocked = buffer.all().filter((e) => e.op === 'blocked:longtask');
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({
      boundary: MAIN_THREAD_BOUNDARY,
      traceId: 'A',
      parentSpanId: 'child',
      t: 150,
      queuedMs: 50,
      durationMs: 0,
    });
    const path = buffer.criticalPath('A');
    const step = path?.steps.find((s) => s.event.op === 'blocked:longtask');
    expect(step?.queuedMs).toBe(50);
    expect(buffer.trace('B').some((e) => e.op === 'blocked:longtask')).toBe(false);
  });

  it('attributes a longtask to a span that completes after the task is reported', () => {
    const { ctor, emit } = fakeObserver();
    const events: TraceEvent[] = [];
    const main = observeMainThread((e) => events.push(e), { observer: ctor, timeOrigin: 1000 });
    emit(longtask(10, 60)); // wall [1010, 1070]
    main.sink(span('A', 'long', 1000, 500));
    main.sink(span('A', 'parent', 900, 700)); // same trace: attributed once
    const blocked = events.filter((e) => e.op === 'blocked:longtask');
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ traceId: 'A', parentSpanId: 'long', queuedMs: 60 });
  });

  it('passes over a zero-duration span inside the task for one that overlapped it', () => {
    const { ctor, emit } = fakeObserver();
    const events: TraceEvent[] = [];
    const main = observeMainThread((e) => events.push(e), { observer: ctor, timeOrigin: 0 });
    main.sink(span('A', 'instant', 1040, 0, 'root'));
    main.sink(span('A', 'root', 1000, 80));
    emit(longtask(1000, 80));
    const blocked = events.filter((e) => e.op === 'blocked:longtask');
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ traceId: 'A', parentSpanId: 'root', queuedMs: 80 });
  });

  it('emits each longtask once as main-thread run time in its own trace', () => {
    const { ctor, emit } = fakeObserver();
    const events: TraceEvent[] = [];
    observeMainThread((e) => events.push(e), { observer: ctor, timeOrigin: 1000 });
    emit(longtask(10, 60.5));
    expect(events).toMatchObject([
      {
        boundary: MAIN_THREAD_BOUNDARY,
        op: 'longtask',
        t: 1010,
        durationMs: 60.5,
        params: { durationMs: 60.5 },
      },
    ]);
  });

  it('feeds an event-timing entry as input delay (wait) plus processing and paint', () => {
    const { ctor, emit, state } = fakeObserver();
    const events: TraceEvent[] = [];
    observeMainThread((e) => events.push(e), { observer: ctor, timeOrigin: 0 });
    emit({
      entryType: 'event',
      name: 'click',
      interactionId: 7,
      startTime: 100,
      processingStart: 130.5,
      processingEnd: 170.25,
      duration: 120,
    });
    expect(events).toMatchObject([
      {
        op: 'event:click',
        t: 130.5,
        queuedMs: 30.5,
        durationMs: 89.5,
        params: {
          interactionId: 7,
          inputDelayMs: 30.5,
          processingMs: 39.75,
          presentationMs: 49.75,
        },
      },
    ]);
    expect(state.observed).toEqual([
      { type: 'longtask' },
      { type: 'event', durationThreshold: 40 },
    ]);
  });

  it('is a no-op where longtask and event timing are unsupported, and disconnects', () => {
    const sink = (): void => {};
    expect(observeMainThread(sink, { observer: fakeObserver([]).ctor }).sink).toBe(sink);
    vi.stubGlobal('PerformanceObserver', undefined);
    expect(observeMainThread(sink).sink).toBe(sink);

    const { ctor, state } = fakeObserver(['longtask']);
    observeMainThread(sink, { observer: ctor }).disconnect();
    expect(state.observed).toEqual([{ type: 'longtask' }]);
    expect(state.disconnected).toBe(true);
  });

  it('keeps a bounded number of spans and pending longtasks', () => {
    const { ctor, emit } = fakeObserver();
    const events: TraceEvent[] = [];
    const main = observeMainThread((e) => events.push(e), {
      observer: ctor,
      timeOrigin: 0,
      recentSpans: 1,
      pendingEntries: 1,
    });
    main.sink(span('A', 'a', 0, 100));
    main.sink(span('B', 'b', 200, 10)); // evicts A
    emit(longtask(10, 20), longtask(300, 20)); // the second evicts the first
    main.sink(span('C', 'c', 0, 50)); // overlaps only the evicted first task
    expect(events.filter((e) => e.op === 'blocked:longtask')).toEqual([]);
  });
});
