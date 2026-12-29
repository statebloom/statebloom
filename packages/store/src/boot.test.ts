import { describe, expect, it } from 'vitest';
import { createBootTimer } from './boot.js';
import * as root from './index.js';

describe('boot timing', () => {
  it('records phase durations against an injected clock', () => {
    let t = 0;
    const timer = createBootTimer(() => t);
    t = 5;
    timer.mark('engine-ready');
    t = 12;
    timer.mark('schema-loaded');
    t = 20;
    timer.mark('first-query');
    const timing = timer.finish();
    expect(timing.phases).toEqual({ 'engine-ready': 5, 'schema-loaded': 12, 'first-query': 20 });
    expect(timing.totalMs).toBe(20);
  });

  it('exports no boot budget: a host sets its own', () => {
    expect(root).not.toHaveProperty('BOOT_BUDGET_MS');
    expect(root).not.toHaveProperty('withinBudget');
  });
});
