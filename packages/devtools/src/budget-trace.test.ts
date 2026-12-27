// `measureBudget` (`@statebloom/view/latency-budget`) with `@statebloom/observe`'s span and buffer: the composition
// an inspector reads when an overrun report arrives. Lives here because devtools depends on both.
import { describe, expect, it } from 'vitest';
import { measureBudgetAsync, type BudgetReport } from '@statebloom/view/latency-budget';
import { createTraceBuffer, startSpan, traced, type CriticalPath } from '@statebloom/observe';

describe('measureBudget with an observe trace span', () => {
  it('onReport receives a trace id the buffer resolves to the critical path of that run', async () => {
    const buffer = createTraceBuffer();
    let wall = 1000;
    const clockOptions = { enabled: true, now: () => wall, clock: () => wall };
    const reports: BudgetReport[] = [];
    const paths: Array<CriticalPath | undefined> = [];

    await measureBudgetAsync(
      'open-task-panel',
      100,
      async (trace) => {
        wall = 1010;
        await traced(
          'store',
          'query',
          {},
          buffer.sink,
          async () => {
            wall = 1240;
          },
          { ...clockOptions, ...(trace === undefined ? {} : { parent: trace }) }
        );
        wall = 1250;
      },
      {
        mode: 'lenient',
        now: () => wall,
        span: (name) => startSpan('budget', name, {}, buffer.sink, clockOptions),
        onReport: (report) => {
          reports.push(report);
          paths.push(buffer.criticalPath(report.traceId ?? ''));
        },
      }
    );

    expect(reports).toMatchObject([{ withinBudget: false, durationMs: 250 }]);
    expect(reports[0]?.traceId).toBeTruthy();
    const steps = paths[0]?.steps.map((s) => [s.event.boundary, s.event.op, s.selfMs]);
    expect(steps).toEqual([
      ['budget', 'open-task-panel', 20],
      ['store', 'query', 230],
    ]);
  });
});
