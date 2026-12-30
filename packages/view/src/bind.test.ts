import { describe, expect, it, vi } from 'vitest';
import type { ProjectionDelta, ProjectionSource } from '@statebloom/boundaries';
import { bindProjection } from './bind.js';
import { coalesce } from './coalesce.js';
import { type VirtualListColumn, createVirtualList } from './virtual-list.js';

// Instrumentation: wrap the real `coalesce` (still delegating to it, so every test's observable
// behaviour is unchanged) and record how many deltas each call receives. This is the one call-site
// difference between buffering every delta and coalescing the whole batch once at flush (a hidden
// tab suspends rAF for hours, so that single call could carry thousands of accumulated deltas) and
// folding each delta into a running delta as it arrives (each call carries at most the running
// delta plus the one new arrival). `vi.hoisted` is required because `vi.mock` factories are hoisted
// above normal module-level statements.
const { coalesceCallSizes } = vi.hoisted(() => ({ coalesceCallSizes: [] as number[] }));

vi.mock('./coalesce', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./coalesce.js')>();
  return {
    ...actual,
    coalesce: <Row>(deltas: ReadonlyArray<ProjectionDelta<Row>>) => {
      coalesceCallSizes.push(deltas.length);
      return actual.coalesce(deltas);
    },
  };
});

interface Row {
  id: string;
}
interface Params {
  workspaceId: string;
}

// A fake ProjectionSource whose deltas we drive by hand.
function fakeSource() {
  let listener: ((d: ProjectionDelta<Row>) => void) | null = null;
  let unsubscribed = false;
  const source: ProjectionSource<Params, Row> = {
    query: async () => ({ rows: [], start: 0, count: 0 }),
    subscribe(_params, onChange) {
      listener = onChange;
      return () => {
        unsubscribed = true;
        listener = null;
      };
    },
  };
  return {
    source,
    emit: (d: ProjectionDelta<Row>) => listener?.(d),
    get unsubscribed() {
      return unsubscribed;
    },
  };
}

// A manual frame scheduler: captures the pending flush so the test fires the "frame".
function manualScheduler() {
  let pending: (() => void) | null = null;
  return {
    schedule: (flush: () => void) => {
      pending = flush;
    },
    frame: () => {
      const f = pending;
      pending = null;
      f?.();
    },
  };
}

describe('bindProjection', () => {
  it('coalesces a burst within one frame into a single apply', () => {
    const { source, emit } = fakeSource();
    const sched = manualScheduler();
    const applied: ProjectionDelta<Row>[] = [];
    bindProjection(
      source,
      { workspaceId: 'ws' },
      { apply: (d) => applied.push(d) },
      {
        schedule: sched.schedule,
      }
    );
    emit({ kind: 'count', count: 1 });
    emit({ kind: 'count', count: 2 });
    emit({ kind: 'count', count: 3 });
    expect(applied).toHaveLength(0); // nothing until the frame fires
    sched.frame();
    expect(applied).toEqual([{ kind: 'count', count: 3 }]); // one coalesced apply
  });

  it('schedules a fresh flush for each subsequent frame', () => {
    const { source, emit } = fakeSource();
    const sched = manualScheduler();
    const applied: ProjectionDelta<Row>[] = [];
    bindProjection(
      source,
      { workspaceId: 'ws' },
      { apply: (d) => applied.push(d) },
      {
        schedule: sched.schedule,
      }
    );
    emit({ kind: 'count', count: 1 });
    sched.frame();
    emit({ kind: 'count', count: 2 });
    sched.frame();
    expect(applied).toEqual([
      { kind: 'count', count: 1 },
      { kind: 'count', count: 2 },
    ]);
  });

  it('stops applying after unsubscribe', () => {
    const { source, emit, unsubscribed } = fakeSource();
    void unsubscribed;
    const sched = manualScheduler();
    const applied: ProjectionDelta<Row>[] = [];
    const off = bindProjection(
      source,
      { workspaceId: 'ws' },
      { apply: (d) => applied.push(d) },
      {
        schedule: sched.schedule,
      }
    );
    emit({ kind: 'count', count: 1 });
    off();
    sched.frame();
    expect(applied).toHaveLength(0);
  });

  it('drives a real VirtualList from the source', () => {
    const { source, emit } = fakeSource();
    const sched = manualScheduler();
    const container = document.createElement('div');
    document.body.append(container);
    const columns: VirtualListColumn<Row>[] = [{ key: 'id', cell: (r) => r.id }];
    const list = createVirtualList<Row>({ container, rowHeight: 20, columns, viewportHeight: 100 });
    bindProjection(source, { workspaceId: 'ws' }, list, { schedule: sched.schedule });
    emit({ kind: 'reset', result: { rows: [{ id: 'a' }, { id: 'b' }], start: 0, count: 2 } });
    sched.frame();
    expect(container.getAttribute('aria-rowcount')).toBe('3');
    list.dispose();
  });

  // rAF is suspended for hidden/backgrounded tabs, but this is a sync-driven app, so a
  // backgrounded tab keeps receiving deltas indefinitely. Buffering each delta until the suspended
  // frame fires would grow memory linearly with sync traffic while hidden, and the eventual flush
  // would run `coalesce()` over the entire accumulated batch. The binding folds each delta into a
  // single running delta as it arrives, so `coalesce()` never processes more than the running delta
  // plus one new arrival, however large N gets.
  it('does not buffer a large hidden-tab burst into one big coalesce call', () => {
    const { source, emit } = fakeSource();
    const sched = manualScheduler();
    const applied: ProjectionDelta<Row>[] = [];
    bindProjection(
      source,
      { workspaceId: 'ws' },
      { apply: (d) => applied.push(d) },
      { schedule: sched.schedule }
    );

    // Simulate a tab hidden for a long time: thousands of deltas arrive before rAF ever fires.
    const burst: ProjectionDelta<Row>[] = [];
    for (let i = 0; i < 3000; i++) {
      burst.push({ kind: 'count', count: i });
    }

    coalesceCallSizes.length = 0;
    for (const d of burst) emit(d);
    expect(applied).toHaveLength(0); // still nothing until the (suspended) frame fires

    sched.frame();

    // A buffering implementation would call `coalesce(batch)` once at flush with the entire
    // accumulated array (length 3000 here). The incremental fold never hands `coalesce` more than 2
    // deltas (the running delta and the newest arrival) at a time, regardless of N, so this bounds
    // what is held in memory while waiting for the frame, not just the final output.
    expect(coalesceCallSizes.length).toBeGreaterThan(0);
    expect(Math.max(...coalesceCallSizes)).toBeLessThanOrEqual(2);

    // Behaviour equivalence: what is applied once the frame fires must be identical to what a full
    // batch `coalesce()` over the same sequence produces, so the bounded-memory fold does not drop or
    // reorder information despite never holding the whole burst.
    expect(applied).toHaveLength(1);
    expect(applied[0]).toEqual(coalesce(burst));
  });

  it('coalesces a mixed reset/window/patch/count burst incrementally, matching full-batch coalesce', () => {
    const { source, emit } = fakeSource();
    const sched = manualScheduler();
    const applied: ProjectionDelta<Row>[] = [];
    bindProjection(
      source,
      { workspaceId: 'ws' },
      { apply: (d) => applied.push(d) },
      { schedule: sched.schedule }
    );

    const burst: ProjectionDelta<Row>[] = [
      { kind: 'reset', result: { rows: [{ id: 'seed-0' }, { id: 'seed-1' }], start: 0, count: 2 } },
      { kind: 'patch', changes: [{ pos: 0, row: { id: 'p0' } }], count: 2 },
      { kind: 'window', start: 0, rows: [{ id: 'w0' }, { id: 'w1' }] },
      { kind: 'patch', changes: [{ pos: 1, row: null }], count: 1 },
      { kind: 'count', count: 5 },
    ];

    for (const d of burst) emit(d);
    expect(applied).toHaveLength(0);

    sched.frame();

    expect(applied).toHaveLength(1);
    expect(applied[0]).toEqual(coalesce(burst));
  });
});

// A source with `subscribeFrames` (the kernel store handle) already coalesces per frame, so the
// binding applies each frame's deltas in that frame; waiting for a frame of its own as well would
// apply every delta one frame late.
describe('bindProjection over a source that delivers per frame', () => {
  function framedSource() {
    let onFrame: ((deltas: ReadonlyArray<ProjectionDelta<Row>>) => void) | null = null;
    const source: ProjectionSource<Params, Row> = {
      query: async () => ({ rows: [], start: 0, count: 0 }),
      subscribe: () => {
        throw new Error('a per-frame source is bound through subscribeFrames');
      },
      subscribeFrames(_params, listener) {
        onFrame = listener;
        return () => {
          onFrame = null;
        };
      },
    };
    return { source, frame: (deltas: ReadonlyArray<ProjectionDelta<Row>>) => onFrame?.(deltas) };
  }

  it("applies a frame's deltas in that frame, coalesced to one apply", () => {
    const { source, frame } = framedSource();
    const sched = manualScheduler();
    const applied: ProjectionDelta<Row>[] = [];
    const unbind = bindProjection(
      source,
      { workspaceId: 'ws' },
      { apply: (d) => applied.push(d) },
      { schedule: sched.schedule }
    );
    const burst: ProjectionDelta<Row>[] = [
      { kind: 'reset', result: { rows: [{ id: 'a' }], start: 0, count: 1 } },
      { kind: 'patch', changes: [{ pos: 0, row: { id: 'A' } }], count: 2 },
    ];
    frame(burst);
    expect(applied).toEqual([coalesce(burst)]);

    unbind();
    frame([{ kind: 'count', count: 5 }]);
    expect(applied).toHaveLength(1);
  });

  it('still waits for its own frame over a source without subscribeFrames', () => {
    const { source, emit } = fakeSource();
    const sched = manualScheduler();
    const applied: ProjectionDelta<Row>[] = [];
    bindProjection(
      source,
      { workspaceId: 'ws' },
      { apply: (d) => applied.push(d) },
      { schedule: sched.schedule }
    );
    emit({ kind: 'count', count: 1 });
    emit({ kind: 'count', count: 2 });
    expect(applied).toHaveLength(0);
    sched.frame();
    expect(applied).toEqual([{ kind: 'count', count: 2 }]);
  });
});
