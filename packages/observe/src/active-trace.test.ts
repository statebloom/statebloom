// `activeTrace()` hands a consumer the recorded `traced()` span it runs inside, so work it schedules
// can join the trace later without the traced function passing a context down.
import { describe, expect, it } from 'vitest';
import { createTraceBuffer } from './buffer.js';
import { activeTrace, sampleTrace, startSpan, traced } from './trace.js';

/** A logical clock where every read is a later instant, and sequential ids. */
function settings(): { clock: () => number; newId: () => string; now: () => number } {
  let tick = 0;
  let id = 0;
  return { clock: () => ++tick, now: () => 1000, newId: () => `id${++id}` };
}

describe('activeTrace', () => {
  it('is undefined outside any traced op', () => {
    expect(activeTrace()).toBeUndefined();
  });

  it('lets work scheduled inside a traced op open child spans later, with the wait as queuedMs', async () => {
    const buffer = createTraceBuffer();
    const s = settings();
    let later: (() => void) | undefined;
    await traced(
      'store',
      'frame',
      {},
      buffer.sink,
      async () => {
        const captured = activeTrace();
        expect(captured).toBeDefined();
        later = () => {
          startSpan('view', 'flush', {}, captured!.sink, captured!.options)?.end();
        };
      },
      s
    );
    later?.();
    const [outer, child] = buffer.all();
    expect(outer?.op).toBe('frame');
    expect(child).toMatchObject({
      boundary: 'view',
      op: 'flush',
      traceId: outer?.traceId,
      parentSpanId: outer?.spanId,
      ok: true,
    });
    // `enqueuedAt` was read inside the op, so the span that starts afterwards reports a wait.
    expect(child?.queuedMs).toBeGreaterThan(0);
  });

  it('covers only the synchronous part of the traced function', async () => {
    const buffer = createTraceBuffer();
    const seen: Array<boolean> = [];
    await traced(
      'store',
      'frame',
      {},
      buffer.sink,
      async () => {
        seen.push(activeTrace() !== undefined);
        await Promise.resolve();
        seen.push(activeTrace() !== undefined);
      },
      settings()
    );
    expect(seen).toEqual([true, false]);
    expect(activeTrace()).toBeUndefined();
  });

  it('names the innermost span while nested, and restores the outer one', async () => {
    const buffer = createTraceBuffer();
    const s = settings();
    const parents: Array<string | undefined> = [];
    const parentOf = (): string | undefined => {
      const parent = activeTrace()?.options.parent;
      return typeof parent === 'object' ? parent.spanId : undefined;
    };
    await traced(
      'a',
      'outer',
      {},
      buffer.sink,
      async () => {
        parents.push(parentOf());
        void traced('a', 'inner', {}, buffer.sink, async () => void parents.push(parentOf()), s);
        parents.push(parentOf());
      },
      s
    );
    const spans = buffer.all();
    const outer = spans.find((e) => e.op === 'outer');
    const inner = spans.find((e) => e.op === 'inner');
    expect(parents).toEqual([outer?.spanId, inner?.spanId, outer?.spanId]);
  });

  it('is cleared when the traced function throws synchronously', async () => {
    const buffer = createTraceBuffer();
    await expect(
      traced(
        'store',
        'frame',
        {},
        buffer.sink,
        () => {
          throw new Error('boom');
        },
        settings()
      )
    ).rejects.toThrow('boom');
    expect(activeTrace()).toBeUndefined();
    expect(buffer.all()).toHaveLength(1);
  });

  it('is undefined when tracing is off', async () => {
    const buffer = createTraceBuffer();
    let captured: unknown = 'unset';
    await traced(
      'store',
      'frame',
      {},
      buffer.sink,
      async () => {
        captured = activeTrace();
      },
      { enabled: false }
    );
    expect(captured).toBeUndefined();
    expect(buffer.all()).toHaveLength(0);
  });

  it('is undefined inside a trace that sampling skipped', async () => {
    const buffer = createTraceBuffer();
    const unsampled = Array.from({ length: 64 }, (_, i) => `t${i}`).find(
      (id) => !sampleTrace(id, 0.5)
    );
    let captured: unknown = 'unset';
    await traced(
      'store',
      'frame',
      {},
      buffer.sink,
      async () => {
        captured = activeTrace();
      },
      { enabled: false, sampleRate: 0.5, newId: () => unsampled ?? 't0' }
    );
    expect(captured).toBeUndefined();
    expect(buffer.all()).toHaveLength(0);
  });
});
