// The interaction scenarios: their results file and its comparison with a baseline on made-up numbers,
// and the refusal of a measured run. `pnpm bench:interactions --smoke` plays them in a browser.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareTiming, incomparable, unusable } from '../gate/timing-compare.mjs';
import { INTERACTION_UNITS, INTERACTIONS_GATED, SCENARIOS } from '../interactions/config.mjs';
import { REPO_ROOT } from './config.mjs';
import { shuffledRounds } from './schedule.mjs';
import { interactionStatistics } from './summary.mjs';
import { syntheticResults } from './synthetic-results.mjs';

// Round medians of 98, 99, 100, 101 and 102 percent of `centre`, and no long task.
const run = (centre: number, spread = 1) =>
  syntheticResults({
    suite: 'interactions',
    value: (_library, id, round) =>
      id.endsWith('.long-tasks') ? 0 : centre * (1 + ((round - 3) * spread) / 100),
  });

describe('interaction statistics', () => {
  it('gives each value of each scenario its unit, CPU rate, median and spread', () => {
    const statistics = interactionStatistics(run(100));
    expect(Object.keys(statistics)).toEqual(Object.keys(INTERACTION_UNITS));
    expect(Object.keys(statistics)).toHaveLength(3 * Object.keys(SCENARIOS).length);
    expect(statistics['open-dialog.paint']).toMatchObject({
      cpuRate: SCENARIOS['open-dialog'].cpuRate,
      iqr: 2,
      max: 102,
      median: 100,
      min: 98,
      n: 15,
      rounds: 5,
      unit: 'ms',
    });
    expect(statistics['scroll-rows.memory']?.unit).toBe('MiB');
  });
});

describe('interaction comparison', () => {
  it('compares a time and the memory of every scenario, and no long tasks', () => {
    const compared = compareTiming(run(100), run(104));
    expect(compared.map(({ id }) => id)).toEqual(INTERACTIONS_GATED);
    expect(compared).toHaveLength(2 * Object.keys(SCENARIOS).length);
    expect(compared.every(({ ok }) => ok)).toBe(true);
  });

  it('rejects one slower scenario and names it', () => {
    const slower = run(100);
    for (const sample of slower.samples) {
      if (sample.benchmark !== 'cold-store.paint') continue;
      sample.values = sample.values.map((value) => value * 1.1);
    }
    const failing = compareTiming(run(100), slower).filter(({ ok }) => !ok);
    expect(failing.map(({ id }) => id)).toEqual(['cold-store.paint']);
  });

  it('gives no verdict on a noisy, short or unchecked run', () => {
    expect(unusable(run(100))).toEqual([]);
    expect(unusable(run(100, 8)).join()).toContain('the machine was not quiet');
    const short = syntheticResults({ rounds: 4, suite: 'interactions', value: () => 1 });
    expect(unusable(short).join()).toContain('filter-grid.paint: 4 rounds; at least 5');
    expect(unusable({ ...run(100), preflight: [] }).join()).toContain('preflight');
  });

  it('does not compare runs of other hardware, another CPU rate or the other suite', () => {
    const baseline = run(100);
    expect(incomparable(baseline, run(100))).toEqual([]);
    const elsewhere = run(100);
    elsewhere.environment.hardware = 'Test2,2';
    expect(incomparable(baseline, elsewhere)).toEqual(['hardware: baseline Test1,1, now Test2,2']);
    const unthrottled = structuredClone(baseline);
    unthrottled.settings.scenarios['open-dialog'].cpuRate = 1;
    expect(incomparable(baseline, unthrottled).join()).toContain('settings');
    expect(incomparable(baseline, syntheticResults({ value: () => 1 })).join()).toContain('suite');
  });
});

describe('interaction run', () => {
  it('plays every scenario once per round, not always in the same order', () => {
    const items = Object.keys(SCENARIOS);
    const units = shuffledRounds({ items, rounds: 4, seed: 7 });
    expect(units).toEqual(shuffledRounds({ items, rounds: 4, seed: 7 }));
    const orders = [1, 2, 3, 4].map((wanted) =>
      units.filter(({ round }) => round === wanted).map(({ item }) => item)
    );
    for (const order of orders) expect(order.toSorted()).toEqual(items.toSorted());
    expect(new Set(orders.map(String)).size).toBeGreaterThan(1);
  });

  it('is refused in CI before a browser starts', () => {
    const script = join(REPO_ROOT, 'benchmarks/interactions/run.mjs');
    const { status, stderr, stdout } = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      // A browser that was started would not be found, which exits 2.
      env: { ...process.env, CI: 'true', PLAYWRIGHT_BROWSERS_PATH: '/nonexistent' },
    });
    expect(stderr).toContain('timing never runs in CI');
    expect(stdout).toBe('');
    expect(status).toBe(1);
  });
});
