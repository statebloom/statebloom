// Latency-budget instrumentation. The gate follows the codebase's "fail loud in dev/test, calm in
// production" precedent: a strict-mode overrun throws a descriptive error; a
// lenient-mode overrun reports the fact and degrades calmly.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LatencyBudgetError,
  assertWithinBudget,
  getBudgetMode,
  measureBudget,
  measureBudgetAsync,
  setBudgetMode,
  type BudgetReport,
  type BudgetSpan,
} from './latency-budget.js';

// A deterministic clock: each call returns the next queued timestamp, so a test can force any
// measured duration without doing real work (which would be flaky on a loaded CI runner).
function fakeClock(...timestamps: number[]): () => number {
  let i = 0;
  return () => timestamps[Math.min(i++, timestamps.length - 1)] ?? 0;
}

afterEach(() => {
  setBudgetMode('strict');
});

describe('measureBudget (sync)', () => {
  it('returns the callback value and does not throw when within budget', () => {
    const now = fakeClock(0, 40); // 40ms elapsed, budget 100ms
    const value = measureBudget('open-task-panel', 100, () => 42, { now, mode: 'strict' });
    expect(value).toBe(42);
  });

  it('throws a descriptive LatencyBudgetError in strict mode when over budget', () => {
    const now = fakeClock(0, 250); // 250ms elapsed, budget 100ms
    let caught: unknown;
    try {
      measureBudget('open-task-panel', 100, () => 42, { now, mode: 'strict' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(LatencyBudgetError);
    const message = (caught as Error).message;
    expect(message).toContain('open-task-panel'); // names the measurement
    expect(message).toContain('250'); // actual duration
    expect(message).toContain('100'); // budget
    expect((caught as LatencyBudgetError).report.withinBudget).toBe(false);
  });

  it('does NOT throw in lenient mode over budget; still returns the value', () => {
    const now = fakeClock(0, 250);
    const reports: BudgetReport[] = [];
    const value = measureBudget('open-task-panel', 100, () => 'ok', {
      now,
      mode: 'lenient',
      onReport: (r) => reports.push(r),
    });
    expect(value).toBe('ok');
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      name: 'open-task-panel',
      budgetMs: 100,
      withinBudget: false,
    });
    expect(reports[0]?.durationMs).toBe(250);
  });

  it('invokes onReport even when within budget (telemetry sees every measurement)', () => {
    const now = fakeClock(0, 10);
    const reports: BudgetReport[] = [];
    measureBudget('keypress', 16, () => undefined, { now, onReport: (r) => reports.push(r) });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ name: 'keypress', withinBudget: true, durationMs: 10 });
  });
});

describe('measureBudgetAsync', () => {
  it('resolves the callback value when within budget', async () => {
    const now = fakeClock(0, 50);
    const value = await measureBudgetAsync('load-shape', 200, async () => 'rows', {
      now,
      mode: 'strict',
    });
    expect(value).toBe('rows');
  });

  it('rejects with LatencyBudgetError in strict mode when the promise takes too long', async () => {
    const now = fakeClock(0, 500);
    await expect(
      measureBudgetAsync('load-shape', 200, async () => 'rows', { now, mode: 'strict' })
    ).rejects.toBeInstanceOf(LatencyBudgetError);
  });

  it('resolves calmly in lenient mode over budget and reports the overrun', async () => {
    const now = fakeClock(0, 500);
    const reports: BudgetReport[] = [];
    const value = await measureBudgetAsync('load-shape', 200, async () => 'rows', {
      now,
      mode: 'lenient',
      onReport: (r) => reports.push(r),
    });
    expect(value).toBe('rows');
    expect(reports[0]?.withinBudget).toBe(false);
  });
});

describe('assertWithinBudget (gate primitive)', () => {
  it('throws in strict mode and is silent within budget', () => {
    const within: BudgetReport = { name: 'x', budgetMs: 100, durationMs: 10, withinBudget: true };
    const over: BudgetReport = { name: 'x', budgetMs: 100, durationMs: 300, withinBudget: false };
    expect(() => assertWithinBudget(within, { mode: 'strict' })).not.toThrow();
    expect(() => assertWithinBudget(over, { mode: 'strict' })).toThrow(LatencyBudgetError);
  });

  it('does not throw in lenient mode over budget', () => {
    const over: BudgetReport = { name: 'x', budgetMs: 100, durationMs: 300, withinBudget: false };
    expect(() => assertWithinBudget(over, { mode: 'lenient' })).not.toThrow();
  });
});

describe('module mode', () => {
  it('defaults measurements to the module mode when no per-call mode is given', () => {
    setBudgetMode('lenient');
    expect(getBudgetMode()).toBe('lenient');
    const now = fakeClock(0, 999);
    // No per-call mode → falls back to the lenient module mode → no throw.
    expect(() => measureBudget('x', 1, () => 0, { now })).not.toThrow();
  });

  it('a per-call mode overrides the module mode', () => {
    setBudgetMode('lenient');
    const now = fakeClock(0, 999);
    expect(() => measureBudget('x', 1, () => 0, { now, mode: 'strict' })).toThrow(
      LatencyBudgetError
    );
  });
});

// The gate contract for a budget an application declares. The clock is fake: no real interaction is
// timed here.
describe('application budget contract', () => {
  const name = 'render-list';
  const budgetMs = 50;

  it('strict mode throws LatencyBudgetError on an overrun', () => {
    const now = fakeClock(0, budgetMs * 4); // comfortably over budget, deterministic
    expect(() => measureBudget(name, budgetMs, () => undefined, { now, mode: 'strict' })).toThrow(
      LatencyBudgetError
    );
  });

  it('lenient mode does not throw on an overrun, and reports it', () => {
    const now = fakeClock(0, budgetMs * 4);
    const reports: BudgetReport[] = [];
    const value = measureBudget(name, budgetMs, () => 'ok', {
      now,
      mode: 'lenient',
      onReport: (r) => reports.push(r),
    });
    expect(value).toBe('ok'); // the result still passes through calmly
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ name, budgetMs, withinBudget: false });
  });
});

describe('real-clock smoke (no injected now)', () => {
  it('measures a trivial synchronous call within a generous budget', () => {
    const spy = vi.fn(() => 7);
    const value = measureBudget('trivial', 10_000, spy, { mode: 'strict' });
    expect(value).toBe(7);
    expect(spy).toHaveBeenCalledOnce();
  });
});

// A span that records its lifecycle, standing in for `@statebloom/observe`'s `startSpan` result.
function recordingSpan(traceId: string, recording = true) {
  const calls: string[] = [];
  const span: BudgetSpan = {
    context: { traceId, spanId: `${traceId}-root` },
    recording,
    end: () => calls.push('end'),
    fail: (thrown) => calls.push(`fail:${String(thrown)}`),
  };
  return { span, calls };
}

describe('measureBudget trace span', () => {
  it('hands fn the span context and closes the span before onReport sees its trace id', () => {
    const { span, calls } = recordingSpan('T1');
    const names: string[] = [];
    let seen: unknown;
    measureBudget(
      'open-task-panel',
      100,
      (trace) => {
        seen = trace;
      },
      {
        now: fakeClock(0, 250),
        mode: 'lenient',
        span: (name) => {
          names.push(name);
          return span;
        },
        onReport: (r) => calls.push(`report:${r.traceId}`),
      }
    );
    expect(names).toEqual(['open-task-panel']);
    expect(seen).toEqual({ traceId: 'T1', spanId: 'T1-root' });
    expect(calls).toEqual(['end', 'report:T1']);
  });

  it('keeps the trace id on the strict-mode overrun error', () => {
    const { span } = recordingSpan('T2');
    let caught: unknown;
    try {
      measureBudget('keypress', 16, () => 1, {
        now: fakeClock(0, 40),
        mode: 'strict',
        span: () => span,
      });
    } catch (err) {
      caught = err;
    }
    expect((caught as LatencyBudgetError).report.traceId).toBe('T2');
  });

  it('carries the trace id from measureBudgetAsync too', async () => {
    const { span } = recordingSpan('T3');
    const reports: BudgetReport[] = [];
    await measureBudgetAsync('load-shape', 200, async () => 'rows', {
      now: fakeClock(0, 10),
      span: () => span,
      onReport: (r) => reports.push(r),
    });
    expect(reports[0]?.traceId).toBe('T3');
  });

  it('leaves traceId off when no span is configured, tracing is off, or the trace is unsampled', () => {
    const reports: BudgetReport[] = [];
    const options = { now: fakeClock(0, 10), onReport: (r: BudgetReport) => reports.push(r) };
    measureBudget('a', 100, () => 1, options);
    measureBudget('b', 100, () => 1, { ...options, span: () => undefined });
    measureBudget('c', 100, () => 1, { ...options, span: () => recordingSpan('T4', false).span });
    expect(reports.map((r) => 'traceId' in r)).toEqual([false, false, false]);
  });

  it('fails the span and re-throws when fn throws or rejects, with no report', async () => {
    const reports: BudgetReport[] = [];
    const sync = recordingSpan('T5');
    expect(() =>
      measureBudget(
        'x',
        100,
        () => {
          throw new Error('boom');
        },
        { span: () => sync.span, onReport: (r) => reports.push(r) }
      )
    ).toThrow('boom');
    const rejected = recordingSpan('T6');
    await expect(
      measureBudgetAsync('y', 100, () => Promise.reject(new Error('late')), {
        span: () => rejected.span,
        onReport: (r) => reports.push(r),
      })
    ).rejects.toThrow('late');
    expect(sync.calls).toEqual(['fail:Error: boom']);
    expect(rejected.calls).toEqual(['fail:Error: late']);
    expect(reports).toEqual([]);
  });
});
