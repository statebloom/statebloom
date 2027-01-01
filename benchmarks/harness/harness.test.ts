// The benchmark's statistics, verdict, order, estimate and preflight, on made-up data.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { COMPARISON, LIBRARIES, MEMORY, OPERATIONS, PAGE_LOAD } from './config.mjs';
import { browsersIn, isThrottled, judge } from './preflight.mjs';
import { openRun } from './run-store.mjs';
import { estimateDuration, iterationsOf, schedule } from './schedule.mjs';
import { geometricMean, median, quantile, relativeDeviation, summarize } from './summary.mjs';
import { syntheticResults } from './synthetic-results.mjs';

const verdictOf = (value: (library: string, benchmark: string) => number) => {
  const { verdict } = summarize(syntheticResults({ value }));
  if (verdict === null) throw new Error('expected a verdict');
  return verdict;
};

// Lit 10, Solid 20, Preact 30, Vue 40, React 50 in everything, so the median library is Preact.
const others = (library: string) => 10 * (COMPARISON.indexOf(library) + 1);

describe('statistics', () => {
  it('interpolates quantiles and takes the median of even and odd counts', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(quantile([10, 20, 30, 40], 0.25)).toBe(17.5);
  });

  it('takes the geometric mean and refuses a value that has none', () => {
    expect(geometricMean([1, 10, 100])).toBeCloseTo(10);
    expect(() => geometricMean([1, 0])).toThrow('above 0');
    expect(() => geometricMean([])).toThrow('at least one');
  });

  it('has no deviation for a single round', () => {
    expect(relativeDeviation([5])).toBeUndefined();
    expect(relativeDeviation([9, 10, 11])).toBeCloseTo(0.1);
  });

  it('reports the spread of all samples and the noise of the round medians', () => {
    const results = syntheticResults({
      rounds: 3,
      value: (_library, _benchmark, round, index) =>
        [90, 100, 110][round - 1]! + [-5, 0, 5][index]!,
    });
    const stats = summarize(results).libraries['lit']!.benchmarks['01_run1k']!;
    expect(stats).toMatchObject({ n: 9, rounds: 3, median: 100, min: 85, max: 115 });
    expect(stats.iqr).toBe(stats.q3 - stats.q1);
    expect(stats.noise).toBeCloseTo(0.1);
  });
});

describe('verdict', () => {
  it('is fast at exactly the median library', () => {
    const verdict = verdictOf((library) => (library === 'statebloom' ? 30 : others(library)));
    expect(verdict.fast).toBe(true);
    expect(verdict.operations.failing).toEqual([]);
  });

  it.each([
    ['update', (id: string) => OPERATIONS.includes(id)],
    ['startup', (id: string) => id === '43_first-paint'],
    ['memory', (id: string) => MEMORY.includes(id)],
    ['transferred', (id: string) => id === '42_size-compressed'],
  ])('is not fast when only %s is worse than the median', (metric, isWorse) => {
    const verdict = verdictOf((library, id) =>
      library === 'statebloom' ? (isWorse(id) ? 31 : 30) : others(library)
    );
    expect(verdict.fast).toBe(false);
    expect(
      Object.entries(verdict.metrics)
        .filter(([, { fast }]) => !fast)
        .map(([name]) => name)
    ).toEqual([metric]);
  });

  it('names an operation past 1.5 times the median although every metric passes', () => {
    const verdict = verdictOf((library, id) => {
      if (library !== 'statebloom') return others(library);
      return id === '04_select1k' ? 45.1 : 20;
    });
    expect(Object.values(verdict.metrics).every(({ fast }) => fast)).toBe(true);
    expect(verdict.operations.failing).toEqual(['04_select1k']);
    expect(verdict.fast).toBe(false);
  });

  it('accepts an operation at exactly 1.5 times the median', () => {
    const verdict = verdictOf((library, id) => {
      if (library !== 'statebloom') return others(library);
      return id === '04_select1k' ? 45 : 20;
    });
    expect(verdict.fast).toBe(true);
  });

  it('gives no verdict when a library or a benchmark is missing', () => {
    const withoutVue = syntheticResults({ value: () => 1 });
    withoutVue.samples = withoutVue.samples.filter(({ library }) => library !== 'vue');
    expect(summarize(withoutVue).verdict).toBeNull();
    const withoutMemory = syntheticResults({ value: () => 1 });
    withoutMemory.samples = withoutMemory.samples.filter(
      ({ library, benchmark }) => library !== 'statebloom' || benchmark !== MEMORY[0]
    );
    expect(summarize(withoutMemory).verdict).toBeNull();
  });
});

describe('schedule', () => {
  const plan = {
    seed: 7,
    settings: { rounds: 4, cpuIterations: 3, pageLoads: 2 },
    libraries: Object.keys(LIBRARIES),
    additionalRuns: { '04_select1k': 10 },
  };

  it('measures every pair once per round and repeats the same order for the same seed', () => {
    const units = schedule(plan);
    expect(units).toEqual(schedule(plan));
    expect(units).toHaveLength(4 * 6 * (OPERATIONS.length + MEMORY.length + 2));
    const pairs = units
      .filter(({ round, benchmark }) => round === 2 && benchmark !== PAGE_LOAD)
      .map(({ benchmark, library }) => `${benchmark} ${library}`);
    expect(new Set(pairs).size).toBe(6 * (OPERATIONS.length + MEMORY.length));
  });

  it('changes the order of the libraries between rounds', () => {
    const orderIn = (wanted: number) =>
      schedule(plan)
        .filter(({ round, benchmark }) => round === wanted && benchmark === '01_run1k')
        .map(({ library }) => library)
        .join();
    expect(new Set([1, 2, 3, 4].map(orderIn)).size).toBeGreaterThan(1);
  });

  it('keeps the share of extra runs upstream gives a noisy operation', () => {
    expect(iterationsOf(15, 10)).toBe(25);
    expect(iterationsOf(3, 10)).toBe(5);
    expect(schedule(plan).find(({ benchmark }) => benchmark === '04_select1k')?.iterations).toBe(5);
  });

  it('estimates from one iteration of each benchmark', () => {
    const planned = [
      { benchmark: 'a', iterations: 3 },
      { benchmark: 'b', iterations: 1 },
    ];
    const timed = [
      { benchmark: 'a', durationMs: 100 },
      { benchmark: 'a', durationMs: 300 },
      { benchmark: 'b', durationMs: 50 },
    ];
    expect(estimateDuration(planned, timed)).toBe(650);
    expect(() => estimateDuration(planned, timed.slice(0, 2))).toThrow('b was not timed');
  });
});

describe('preflight', () => {
  const quiet = {
    platform: 'darwin',
    ci: false,
    cores: 10,
    load1: 1.5,
    load5: 1.9,
    browsers: [] as string[],
    onMainsPower: true,
    lowPowerMode: false,
    throttled: false,
    uncommitted: false,
  };

  it('accepts a quiet machine', () => {
    expect(judge(quiet)).toEqual([]);
  });

  it.each([
    [{ load1: 2.1 }, 'load average'],
    [{ load5: 2.1 }, 'load average'],
    [{ browsers: ['Safari'] }, 'Safari'],
    [{ onMainsPower: false }, 'mains power'],
    [{ lowPowerMode: true }, 'Low Power Mode'],
    [{ throttled: true }, 'thermal'],
    [{ uncommitted: true }, 'uncommitted'],
    [{ accessibility: true }, 'accessibility'],
    [{ ci: true }, 'CI'],
    [{ platform: 'linux' }, 'macOS'],
  ])('refuses %o', (change, reason) => {
    const reasons = judge({ ...quiet, ...change });
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain(reason);
  });

  it('ignores the load the run itself makes once it is under way, and still sees a browser', () => {
    expect(judge({ ...quiet, load1: 9 }, { midRun: true })).toEqual([]);
    expect(judge({ ...quiet, browsers: ['Arc'] }, { midRun: true })).toHaveLength(1);
  });

  it('finds browsers among processes and leaves out Safari agents', () => {
    const processes = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper',
      '/System/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari',
      '/System/Library/PrivateFrameworks/SafariShared.framework/Support/SafariBookmarksSyncAgent',
      '/usr/sbin/searchpartyd',
    ].join('\n');
    expect(browsersIn(processes)).toEqual(['Google Chrome', 'Safari']);
  });

  it('reads throttling from pmset', () => {
    const calm =
      'Note: No thermal warning level has been recorded\nNote: No performance warning level has been recorded';
    expect(isThrottled(calm)).toBe(false);
    expect(isThrottled('CPU_Scheduler_Limit \t= 100\nCPU_Speed_Limit \t= 100')).toBe(false);
    expect(isThrottled('CPU_Speed_Limit \t= 70')).toBe(true);
    expect(isThrottled('Thermal warning level = 1')).toBe(true);
  });
});

describe('unfinished runs', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'statebloom-benchmark-run-'));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));
  const identity = { git: { sha: 'a' }, settings: { rounds: 2 } };
  const start = (name: string) => {
    const run = openRun(join(scratch, name), identity, { restart: false });
    run.recordPreflight({ round: 1 });
    run.recordUnit({ id: 1 });
    run.recordUnit({ id: 2 });
    return run.header;
  };

  it('continues with the same seed after the units already measured', () => {
    const { seed, startedAt } = start('continued');
    const again = openRun(join(scratch, 'continued'), identity, { restart: false });
    expect(again.header).toMatchObject({ seed, startedAt, preflight: [{ round: 1 }] });
    expect(again.done).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('refuses to continue on another commit, and starts over when told to', () => {
    start('changed');
    const dir = join(scratch, 'changed');
    const other = { ...identity, git: { sha: 'b' } };
    expect(() => openRun(dir, other, { restart: false })).toThrow('in: git');
    expect(openRun(dir, other, { restart: true }).done).toEqual([]);
  });
});
