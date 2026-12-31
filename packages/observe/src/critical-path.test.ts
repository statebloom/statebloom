import { describe, expect, it } from 'vitest';
import { createTraceBuffer } from './buffer.js';
import { redact } from './redact.js';
import { criticalPath } from './critical-path.js';
import {
  decodeTraceContext,
  encodeTraceContext,
  traced,
  type TraceEvent,
  type TraceContext,
} from './trace.js';

function span(
  spanId: string,
  t: number,
  durationMs: number,
  extra: { parentSpanId?: string; queuedMs?: number; traceId?: string } = {}
): TraceEvent {
  return {
    boundary: 'b',
    op: spanId,
    params: redact({}),
    t,
    durationMs,
    ok: true,
    traceId: extra.traceId ?? 'T',
    spanId,
    ...(extra.parentSpanId === undefined ? {} : { parentSpanId: extra.parentSpanId }),
    ...(extra.queuedMs === undefined ? {} : { queuedMs: extra.queuedMs }),
  };
}

const view = (events: TraceEvent[], id = 'T') =>
  criticalPath(events, id)?.steps.map((s) => [s.event.spanId, s.selfMs, s.queuedMs]);

describe('criticalPath', () => {
  it('splits a sequential chain into self time per span', () => {
    // root [0,100]: a [10,40] then b [40,90]; root's own time is 10 + 10.
    const events = [
      span('root', 0, 100),
      span('a', 10, 30, { parentSpanId: 'root' }),
      span('b', 40, 50, { parentSpanId: 'root' }),
    ];
    expect(view(events)).toEqual([
      ['root', 20, 0],
      ['a', 30, 0],
      ['b', 50, 0],
    ]);
    const path = criticalPath(events, 'T');
    expect(path?.totalMs).toBe(100);
    expect(path?.untracedMs).toBe(0);
  });

  it('keeps only the slower branch of a fan-out/join', () => {
    const events = [
      span('root', 0, 100),
      span('fast', 10, 20, { parentSpanId: 'root' }), // [10,30]
      span('slow', 10, 80, { parentSpanId: 'root' }), // [10,90]
    ];
    expect(view(events)?.map(([id]) => id)).toEqual(['root', 'slow']);
  });

  it('attributes the non-overlapping head of a partially overlapping sibling to the path', () => {
    // a [0,60] and b [50,100] overlap on [50,60]: b is last, so a owns only [0,50].
    const events = [
      span('root', 0, 100),
      span('a', 0, 60, { parentSpanId: 'root' }),
      span('b', 50, 50, { parentSpanId: 'root' }),
    ];
    expect(view(events)).toEqual([
      ['a', 50, 0],
      ['b', 50, 0],
    ]);
    const path = criticalPath(events, 'T');
    expect(path?.totalMs).toBe(100);
    expect(path?.steps.reduce((sum, s) => sum + s.selfMs, 0)).toBe(100);
  });

  it('counts queue wait on the path separately from run time', () => {
    const events = [span('q', 10, 20, { queuedMs: 5 })]; // interval [5,30]
    const path = criticalPath(events, 'T');
    expect(path?.totalMs).toBe(25);
    expect(view(events)).toEqual([['q', 20, 5]]);
    expect(path?.steps[0]?.share).toBe(1);
  });

  it('treats a span whose parent is missing as a root and reports gaps as untraced', () => {
    const events = [span('x', 0, 10, { parentSpanId: 'evicted' }), span('y', 30, 10)];
    const path = criticalPath(events, 'T');
    expect(path?.steps.map((s) => s.event.spanId)).toEqual(['x', 'y']);
    expect(path?.untracedMs).toBe(20);
    expect(path?.totalMs).toBe(40);
  });

  it('extends a parent to enclose a child that outlives it through clock skew', () => {
    const events = [span('p', 0, 50), span('c', 40, 30, { parentSpanId: 'p' })]; // c ends at 70
    const path = criticalPath(events, 'T');
    // window is [0,70]; c is on the path for 40..70, p for 0..40.
    expect(path?.totalMs).toBe(70);
    expect(view(events)).toEqual([
      ['p', 40, 0],
      ['c', 30, 0],
    ]);
  });

  it('ignores other traces and returns undefined for an unknown one', () => {
    const events = [span('a', 0, 10), span('z', 0, 99, { traceId: 'other' })];
    expect(criticalPath(events, 'T')?.totalMs).toBe(10);
    expect(criticalPath(events, 'nope')).toBeUndefined();
  });

  it('survives a self-parented span', () => {
    expect(view([span('loop', 0, 10, { parentSpanId: 'loop' })])).toEqual([['loop', 10, 0]]);
  });
});

describe('trace context through traced()', () => {
  it('links child spans to the parent and records queue time, end to end', async () => {
    const buf = createTraceBuffer();
    let now = 0;
    const clock = () => now;
    let n = 0;
    const base = { clock, now: clock, newId: () => `i${(n += 1)}`, enabled: true };

    await traced(
      'cmd',
      'submit',
      {},
      buf.sink,
      async (ctx: TraceContext) => {
        now = 10;
        await traced(
          'sync',
          'send',
          {},
          buf.sink,
          async () => {
            now = 40;
          },
          { ...base, parent: ctx, enqueuedAt: 5 }
        );
        now = 60;
      },
      { ...base }
    );

    const [root] = buf.all().filter((e) => e.parentSpanId === undefined);
    expect(root?.traceId).toBe('i1');
    const path = buf.criticalPath('i1');
    expect(path?.steps.map((s) => s.event.op)).toEqual(['submit', 'send']);
    expect(buf.trace('i1')).toHaveLength(2);
    expect(buf.trace('i1').find((e) => e.op === 'send')?.queuedMs).toBe(5);
  });

  it('round-trips and rejects malformed encoded contexts', () => {
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
    for (const ctx of [
      { traceId: 'abc1', spanId: 'def_2' },
      { traceId: uuid, spanId: uuid.toUpperCase() },
    ])
      expect(decodeTraceContext(encodeTraceContext(ctx))).toEqual(ctx);
    const texts = ['', 'a', 'a/b/c', 'a b/c', 'a/<script>', '/x', 'call-me-at/noon', 'a/b\n'];
    for (const bad of [...texts, `a/${uuid}-x`, `a/x${uuid}`, `${uuid}\n/a`])
      expect(decodeTraceContext(bad)).toBeUndefined();
  });
});
