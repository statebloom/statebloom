// @vitest-environment happy-dom
// Node only: browser mode cannot `vi.doMock` a module the page has already imported.
// A render scheduled from inside a traced op shows up in that op's trace: `view:flush` (child of the
// op, with the scheduler wait as `queuedMs`) and `view:commit` (child of the flush). Outside a
// recorded traced op, nothing is emitted. The span code loads asynchronously after the hosts
// (`flush-trace.ts`), so every suite here waits for that load before it schedules anything, except
// the one that pins what happens before it.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup } from '@statebloom/testing';
import { type TraceBuffer, type TraceEvent } from '@statebloom/observe';

afterEach(cleanup);

// The hosts imported above started loading the span code when they were evaluated.
beforeAll(() => vi.dynamicImportSettled());

/** The traced op's settings: a logical clock where every read is a later instant. */
function settings(): { clock: () => number; newId: () => string; now: () => number } {
  let tick = 0;
  let id = 0;
  return { clock: () => ++tick, now: () => 1000, newId: () => `id${++id}` };
}

function only(buffer: TraceBuffer, op: string): TraceEvent {
  const found = buffer.all().filter((e) => e.op === op);
  expect(found).toHaveLength(1);
  return found[0]!;
}

describe('loading the span code', () => {
  afterEach(() => {
    vi.doUnmock('./flush-trace-impl.js');
    vi.resetModules();
  });

  it('loses the spans of an update scheduled before the code has loaded, and records later ones', async () => {
    const held = Promise.withResolvers<void>();
    vi.resetModules();
    vi.doMock('./flush-trace-impl.js', async (importOriginal) => {
      await held.promise;
      return importOriginal();
    });
    // Fresh copies (a dynamic import is the only way to re-evaluate a module after the reset), so
    // the hosts start the held load now and share one observe with it.
    const observe = await import('@statebloom/observe');
    const { MountHost: FreshMountHost } = await import('./reactive-controller.js');

    const buffer = observe.createTraceBuffer();
    const queue: Array<() => void> = [];
    let renders = 0;
    const host = new FreshMountHost(
      () => (renders += 1),
      (flush) => queue.push(flush)
    );
    host.connect();
    const flushAll = (): void => {
      while (queue.length > 0) queue.shift()!();
    };
    flushAll();
    const traceUpdate = (): Promise<void> =>
      observe.traced(
        'store',
        'frame',
        {},
        buffer.sink,
        async () => host.requestUpdate(),
        settings()
      );

    // Before the load settles: the update renders, but untraced.
    await traceUpdate();
    flushAll();
    expect(renders).toBe(2);
    expect(buffer.all().map((e) => e.op)).toEqual(['frame']);

    held.resolve();
    await vi.dynamicImportSettled();

    await traceUpdate();
    flushAll();
    expect(renders).toBe(3);
    const frames = buffer.all().filter((e) => e.op === 'frame');
    expect(frames).toHaveLength(2);
    const flush = only(buffer, 'flush');
    expect(flush).toMatchObject({ traceId: frames[1]!.traceId, parentSpanId: frames[1]!.spanId });
    expect(only(buffer, 'commit')).toMatchObject({ parentSpanId: flush.spanId });
  });
});
