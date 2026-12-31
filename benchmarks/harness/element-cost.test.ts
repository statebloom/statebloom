// The element-cost scenario is measured only when asked for, and never in CI.
// `pnpm bench:element-cost --smoke` plays it in a browser.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MEASURED, METRICS } from '../element-cost/config.mjs';
import { REPO_ROOT } from './config.mjs';
import { elementCostVerdict } from './summary.mjs';

const run = (...args: string[]) =>
  spawnSync(process.execPath, [join(REPO_ROOT, 'benchmarks/element-cost/run.mjs'), ...args], {
    encoding: 'utf8',
    // A browser that was started would not be found, which exits 2.
    env: { ...process.env, CI: 'true', PLAYWRIGHT_BROWSERS_PATH: '/nonexistent' },
  });

type Summary = Record<string, Record<string, { median: number }>>;

/** Every figure of a run, `define-view` at `ratio(metric, count)` times `lit`. */
const summaryOf = (ratio: (metric: string, count: number) => number): Summary => {
  const summary: Summary = { 'define-view': {}, lit: {} };
  for (const metric of Object.keys(METRICS)) {
    for (const count of MEASURED.counts) {
      summary.lit[`${metric}.${count}`] = { median: 10 };
      summary['define-view'][`${metric}.${count}`] = { median: 10 * ratio(metric, count) };
    }
  }
  return summary;
};

describe('element-cost verdict', () => {
  it('passes at exactly 1.5 times lit', () => {
    expect(elementCostVerdict(summaryOf(() => 1.5)).pass).toBe(true);
  });

  it.each(['mount', 'remove', 'memory'])('fails on %s above 1.5 times lit', (metric) => {
    for (const count of [1000, 10_000]) {
      const slow = (m: string, c: number) => (m === metric && c === count ? 1.501 : 1);
      expect(elementCostVerdict(summaryOf(slow)).pass).toBe(false);
    }
  });

  it('does not judge update or a count of 100', () => {
    const summary = summaryOf((metric, count) => (metric === 'update' || count === 100 ? 9 : 1));
    expect(elementCostVerdict(summary).pass).toBe(true);
  });

  it.each(['define-view', 'lit'])('gives no verdict without a needed figure of %s', (variant) => {
    const summary = summaryOf(() => 1);
    delete summary[variant]['memory.10000'];
    expect(() => elementCostVerdict(summary)).toThrow('memory.10000');
  });
});

describe('element-cost run', () => {
  it('measures only with --measure', () => {
    const { status, stderr } = run();
    expect(stderr).toContain('pass either --smoke or --measure');
    expect(status).toBe(2);
  });

  it('is refused in CI before a browser starts', () => {
    const { status, stderr, stdout } = run('--measure');
    expect(stderr).toContain('timing never runs in CI');
    expect(stdout).toBe('');
    expect(status).toBe(1);
  });
});
